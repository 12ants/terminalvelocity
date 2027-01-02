/**
 * The trees, as instances. Near the player a tree is a trunk, a crown of its form
 * (vegetation.ts' TreeForm) and a patch of shade round its roots, each modelled once and
 * turned, squashed, leant and coloured per tree. Past that it is under ten triangles in one
 * piece (createFarTreeInstances), so a wood reads as a wood out to the haze. A crown is modelled inside the unit outline its form has in TREE_CROWN_SHAPES,
 * since the lamps, the pavement and the camera measure trees by that outline and a bough
 * past it would hang in what they had found clear.
 */
import * as THREE from 'three';

import { FOLIAGE_MUTING, muteColor, type Muting } from '@/world/mutedPalette';
import { FAR_TREE_RANKS_KEY, TREE_KEYS_KEY, treeKey } from '@/world/props/farTrees';
import { applyGroundShadePull } from '@/world/render/depthBias';
import { rainedOn } from '@/world/render/shaderLighting';
import { currentRegion, type Region } from '@/world/region';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { TREE_CROWN_SHAPES, treeFormOf, type Bush, type TreeForm, type TreePlacement } from '@/world/terrain/vegetation';

/** Multi-stop foliage palettes, mixed per instance by a tree's own `tint` so a stand
 * reads as a mix of ages rather than one repeated model. Lighter than the needles they
 * stand for: a crown's own shade (the forms' vertex colours) takes about half of it away,
 * and a spruce given its real colour stood black in the noon sun. */
const FOLIAGE: Readonly<Record<TreeForm, readonly number[]>> = {
  spruce: [0x3a6547, 0x47704c, 0x578052, 0x678a56],
  pine: [0x547b55, 0x638757, 0x76955c, 0x869d66],
  broadleaf: [0x557f42, 0x67934e, 0x82a856, 0x9bab4e, 0xb48a47],
  birch: [0x6a8f3f, 0x7d9f49, 0x95ab50, 0xb0a74a],
  palm: [0x5f8a3e, 0x769a48, 0x8fa552, 0xa9a45a],
  cypress: [0x36583a, 0x426642, 0x4f7348],
  umbrella: [0x4d7340, 0x628549, 0x7a9653],
};
/** Round-crowned trees by region: olives and dusty planes, then the wet tropics' deep green,
 * which never turns. */
const REGIONAL_BROADLEAF: Readonly<Partial<Record<Region, readonly number[]>>> = {
  mediterranean: [0x66794f, 0x7d8d62, 0x8f9c74, 0x6f8c48],
  desert: [0x6f7c4c, 0x858c5a, 0x9a9a68],
  tropical: [0x3c7236, 0x4c8740, 0x62994a, 0x7da94f],
};
const BARK: Readonly<Record<TreeForm, readonly number[]>> = {
  spruce: [0x3b2d22, 0x54443a],
  // The upper trunk of a Scots pine, which is most of what shows under its crown.
  pine: [0x7d4f33, 0xa0683f],
  broadleaf: [0x453829, 0x6b5c4b],
  birch: [0xb9b5aa, 0xdad6cb],
  palm: [0x7a6a55, 0x9c8b72],
  cypress: [0x54463a, 0x6d5d4e],
  umbrella: [0x6b4a36, 0x8c6549],
};

const foliageOf = (form: TreeForm): readonly number[] =>
  (form === 'broadleaf' ? REGIONAL_BROADLEAF[currentRegion()] : undefined) ?? FOLIAGE[form];

/** Trunk length over height: into the crown, never through its top. */
const TRUNK_REACH: Readonly<Record<TreeForm, number>> = {
  spruce: 0.3, pine: 0.86, broadleaf: 0.64, birch: 0.8, palm: 0.85, cypress: 0.4, umbrella: 0.84,
};

/** Colours a palette is worked out in ahead. Muting one goes to sRGB and back, which was most
 * of what building a cell of a thousand trees took. */
const PALETTE_STEPS = 64;
const sampledPalettes = new Map<readonly number[], Float32Array>();

function samplePalette(palette: readonly number[], muting: Muting | null): Float32Array {
  let sampled = sampledPalettes.get(palette);
  if (sampled) return sampled;
  sampled = new Float32Array(PALETTE_STEPS * 3);
  const color = new THREE.Color();
  const to = new THREE.Color();
  for (let step = 0; step < PALETTE_STEPS; step += 1) {
    const scaled = (step / (PALETTE_STEPS - 1)) * (palette.length - 1);
    const index = Math.min(palette.length - 2, Math.floor(scaled));
    color.setHex(palette[index]).lerp(to.setHex(palette[index + 1]), scaled - index);
    if (muting) muteColor(color, muting);
    color.toArray(sampled, step * 3);
  }
  sampledPalettes.set(palette, sampled);
  return sampled;
}

/** The colour `t` (0..1) of the way along a palette. */
function paletteColor(sampled: Float32Array, t: number, out: THREE.Color): THREE.Color {
  return out.fromArray(sampled, Math.round(Math.max(0, Math.min(1, t)) * (PALETTE_STEPS - 1)) * 3);
}
const foliagePalette = (form: TreeForm): Float32Array => samplePalette(foliageOf(form), FOLIAGE_MUTING);

/** Deterministic 0..1 hash from two tree scalars so per-instance variation needs no extra fields. */
function treeHash(a: number, b: number, salt: number): number {
  const s = Math.sin(a * 12.9898 + b * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

type Point = readonly [number, number, number];

/** Triangles with a shade each corner, whose normals lean from the facet's own toward
 * `centre`-outward: bare facets read as cut stone, and one smooth ball as a balloon. */
class Foliage {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];

  triangle(corners: readonly [Point, Point, Point], shades: readonly [number, number, number], centre: Point, soft: number): void {
    const [a, b, c] = corners;
    _face.set(b[0] - a[0], b[1] - a[1], b[2] - a[2])
      .cross(_edge.set(c[0] - a[0], c[1] - a[1], c[2] - a[2])).normalize();
    corners.forEach((corner, index) => {
      _out.set(corner[0] - centre[0], corner[1] - centre[1], corner[2] - centre[2]).normalize().multiplyScalar(soft)
        .addScaledVector(_face, 1 - soft).normalize();
      this.position.push(...corner);
      this.normal.push(_out.x, _out.y, _out.z);
      // Shade runs green a little less than red and blue: deep foliage is greener, not grey.
      const shade = shades[index];
      this.color.push(shade, Math.min(1, shade * 1.04), shade * 0.96);
    });
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    return geometry;
  }
}
const _face = new THREE.Vector3();
const _edge = new THREE.Vector3();
const _out = new THREE.Vector3();

/** Tiers of drooping boughs, each a ragged skirt with a dark underside, from y 0 to 1. */
function createSpruceCrown(): THREE.BufferGeometry {
  const foliage = new Foliage();
  /** Where the line between two tips passes, a quarter turn apart and as ragged as they come. */
  const NOTCH = 0.68;
  const tiers = 4;
  const boughs = 4;
  for (let tier = 0; tier < tiers; tier += 1) {
    const from = tier / tiers;
    const bottom = from * 0.94;
    const top = Math.min(1, bottom + (tier === tiers - 1 ? 1 : 0.42 - 0.08 * from));
    const reach = (1 - from) ** 0.88 * 0.98;
    // Off the axis a touch, tier by tier, so the outline is not a turned chess piece.
    const wander = 0.035 * (1 - from);
    const x = Math.cos(tier * 2.4) * wander;
    const z = Math.sin(tier * 2.4) * wander;
    const crown: Point = [x, top, z];
    const heart: Point = [x, bottom + 0.055, z];
    const rim = Array.from({ length: boughs * 2 }, (_value, at): Point => {
      const angle = (at / (boughs * 2)) * Math.PI * 2 + tier * 0.9;
      const tip = at % 2 === 0;
      const ragged = 1 - 0.14 * treeHash(tier, at, 1);
      const out = (reach - wander) * (tip ? ragged : NOTCH);
      return [x + Math.cos(angle) * out, bottom, z + Math.sin(angle) * out];
    });
    rim.forEach((point, at) => {
      const next = rim[(at + 1) % rim.length];
      const shadeOf = (index: number) => (index % 2 === 0 ? 1 : 0.7);
      foliage.triangle([crown, next, point], [0.62, shadeOf(at + 1), shadeOf(at)], [x, bottom - 0.15, z], 0.35);
      // Underneath from tip to tip, past the notch: half the triangles. The notches lie
      // on those lines and no higher than the tips, or the sky shows through between.
      if (at % 2 === 0) foliage.triangle([heart, point, rim[(at + 2) % rim.length]], [0.28, 0.45, 0.45], [x, top, z], 0.2);
    });
  }
  return foliage.build();
}

interface Clump { at: Point; size: Point }
/** How far into another clump counts as hidden in it, as the square of its own radius: short
 * of the whole, since the other is a few flat facets inside its round outline. */
const BURIED = 0.7;

/**
 * Clumps of leaves on boughs' ends: each a few facets for its mass, and sprays of leaves
 * standing off it, single triangles facing mostly outward. The sprays are what makes it a
 * tree; the outline of the masses alone is that of a cut gem. Lit from the crown's middle
 * out and dark beneath, as a crown shades itself, and pulled in to the unit ball.
 */
function leafClumps(foliage: Foliage, clumps: readonly Clump[], sprays: number, spraySize: number, salt: number): void {
  const inside = (point: THREE.Vector3): Point => {
    if (point.length() > 1) point.normalize();
    return [point.x, point.y, point.z];
  };
  const shadeAt = (point: Point, own: number) =>
    Math.min(1, (0.3 + 0.34 * Math.hypot(...point) + 0.2 * (point[1] + 1) / 2 + 0.24 * own));
  const point = new THREE.Vector3();
  const out = new THREE.Vector3();
  const side = new THREE.Vector3();
  const along = new THREE.Vector3();
  /** Inside another clump, where nobody sees it: a third of the masses' facets are. */
  const buried = (placed: Point, own: number) => clumps.some(({ at, size }, index) => index !== own
    && ((placed[0] - at[0]) / size[0]) ** 2 + ((placed[1] - at[1]) / size[1]) ** 2 + ((placed[2] - at[2]) / size[2]) ** 2 < BURIED);
  clumps.forEach(({ at, size }, index) => {
    const ball = new THREE.IcosahedronGeometry(1, 0);
    ball.rotateX(index * 1.3 + salt).rotateY(index * 2.1);
    const position = ball.getAttribute('position');
    // Lit about a point below the clump, so its top is bright and its foot is not.
    const centre: Point = [at[0] * 0.6, at[1] - size[1] * 0.5, at[2] * 0.6];
    for (let face = 0; face < position.count; face += 3) {
      const corners = [0, 1, 2].map((corner) => {
        point.fromBufferAttribute(position, face + corner);
        const own = (point.y + 1) / 2;
        point.set(at[0] + point.x * size[0], at[1] + point.y * size[1], at[2] + point.z * size[2]);
        const placed = inside(point);
        return { placed, shade: shadeAt(placed, own) * 0.82 };
      });
      if (corners.every(({ placed }) => buried(placed, index))) continue;
      foliage.triangle(
        [corners[0].placed, corners[1].placed, corners[2].placed],
        [corners[0].shade, corners[1].shade, corners[2].shade], centre, 0.7,
      );
    }
    ball.dispose();
    for (let spray = 0; spray < sprays; spray += 1) {
      const y = 1 - (1.75 * (spray + 0.5)) / sprays;
      const angle = spray * 2.39996 + treeHash(index, spray, salt) * 1.4;
      const wide = Math.sqrt(Math.max(0, 1 - y * y));
      out.set(Math.cos(angle) * wide, y, Math.sin(angle) * wide);
      side.set(-Math.sin(angle), 0.5 * (treeHash(spray, index, salt + 1) - 0.5), Math.cos(angle)).normalize();
      // Lifted off the clump's face at the tip and tucked into it at the stalk.
      along.crossVectors(out, side).multiplyScalar(-1).addScaledVector(out, 0.55).normalize();
      const reach = spraySize * (0.75 + 0.5 * treeHash(spray, index, salt + 2));
      const corner = (sideways: number, lengthways: number, shade: number) => {
        point.set(
          at[0] + out.x * size[0] * 0.93 + (side.x * sideways + along.x * lengthways) * reach,
          at[1] + out.y * size[1] * 0.93 + (side.y * sideways + along.y * lengthways) * reach,
          at[2] + out.z * size[2] * 0.93 + (side.z * sideways + along.z * lengthways) * reach,
        );
        const placed = inside(point);
        return { placed, shade: shadeAt(placed, (y + 1) / 2) * shade };
      };
      const a = corner(-0.75, -0.4, 0.8);
      if (buried(a.placed, index)) continue;
      const b = corner(0.75, -0.35, 0.9);
      const c = corner(0.15, 0.95, 1.12);
      // Wound to face outward whichever way round the three came out.
      _face.subVectors(_edge.set(...b.placed), point.set(...a.placed));
      const facing = _face.cross(_edge.set(...c.placed).sub(point)).dot(out) >= 0;
      const order = facing ? [a, b, c] : [a, c, b];
      foliage.triangle(
        [order[0].placed, order[1].placed, order[2].placed],
        [Math.min(1, order[0].shade), Math.min(1, order[1].shade), Math.min(1, order[2].shade)], centre, 0.75,
      );
    }
  });
}

/** A round head of boughs, broadest just under the middle. */
function createBroadleafCrown(): THREE.BufferGeometry {
  const foliage = new Foliage();
  const clumps: Clump[] = [
    { at: [0.04, 0.5, -0.03], size: [0.46, 0.44, 0.46] },
    { at: [0, -0.1, 0], size: [0.55, 0.6, 0.55] },
  ];
  for (let bough = 0; bough < 4; bough += 1) {
    const angle = bough * ((Math.PI * 2) / 4) + 0.3 * treeHash(bough, 1, 2);
    const y = -0.22 + 0.42 * treeHash(bough, 2, 3);
    clumps.push({ at: [Math.cos(angle) * 0.5, y, Math.sin(angle) * 0.5], size: [0.47, 0.45, 0.47] });
  }
  leafClumps(foliage, clumps.filter((_clump, index) => index !== 1), 5, 0.3, 3);
  return foliage.build();
}

/** Taller and looser: clumps up a spiral, the low ones hanging. */
function createBirchCrown(): THREE.BufferGeometry {
  const foliage = new Foliage();
  const clumps = Array.from({ length: 5 }, (_value, index): Clump => {
    const t = index / 4;
    const angle = index * 2.2;
    const out = 0.42 * (1 - t) ** 0.7;
    const wide = 0.5 - 0.24 * t;
    return { at: [Math.cos(angle) * out, -0.6 + 1.28 * t, Math.sin(angle) * out], size: [wide, 0.42 - 0.08 * t, wide] };
  });
  leafClumps(foliage, clumps, 5, 0.28, 5);
  return foliage.build();
}

/** Flat pads of needles at different heights round the top of a bare trunk. */
function createPineCrown(): THREE.BufferGeometry {
  const foliage = new Foliage();
  leafClumps(foliage, [
    { at: [0.05, 0.62, 0], size: [0.55, 0.34, 0.52] },
    { at: [0.42, 0.18, 0.2], size: [0.5, 0.25, 0.46] },
    { at: [-0.4, 0.28, 0.24], size: [0.5, 0.26, 0.46] },
    { at: [-0.08, 0.05, -0.46], size: [0.5, 0.23, 0.48] },
    { at: [-0.4, -0.6, 0.06], size: [0.4, 0.18, 0.36] },
  ], 4, 0.26, 7);
  return foliage.build();
}

/** Arched fronds round a small heart, each folded along its rib and drawn from both sides,
 * since from the street a palm is mostly its undersides. */
function createPalmCrown(): THREE.BufferGeometry {
  const foliage = new Foliage();
  const fronds = 9;
  for (let frond = 0; frond < fronds; frond += 1) {
    const angle = frond * 2.39996;
    // The young ones stand in the middle, the old ones hang under them.
    const old = frond / (fronds - 1);
    const lift = 0.62 - 0.72 * old;
    const reach = 0.72 + 0.2 * old + 0.06 * treeHash(frond, 1, 9);
    const along = (out: number, y: number, sideways: number): Point => {
      const inside = 1 / Math.max(1, Math.hypot(out, y, sideways));
      return [
        (Math.cos(angle) * out - Math.sin(angle) * sideways) * inside,
        y * inside,
        (Math.sin(angle) * out + Math.cos(angle) * sideways) * inside,
      ];
    };
    const rib = [along(0.02, 0, 0), along(reach * 0.4, lift * 0.85, 0), along(reach * 0.75, lift * 0.75 - 0.08, 0), along(reach, lift * 0.4 - 0.34, 0)];
    for (const side of [1, -1]) {
      const near = along(reach * 0.36, lift * 0.85 - 0.12, side * 0.17);
      const far = along(reach * 0.72, lift * 0.75 - 0.24, side * 0.15);
      const faces: Array<[Point, Point, Point]> = [
        [rib[0], rib[1], near], [rib[1], rib[2], far], [rib[1], far, near], [rib[2], rib[3], far],
      ];
      for (const [a, b, c] of faces) {
        const upper: [Point, Point, Point] = side > 0 ? [a, c, b] : [a, b, c];
        const under: [Point, Point, Point] = side > 0 ? [a, b, c] : [a, c, b];
        foliage.triangle(upper, [0.8, 0.95, 0.9], [0, -0.9, 0], 0.5);
        foliage.triangle(under, [0.42, 0.5, 0.5], [0, 0.9, 0], 0.4);
      }
    }
  }
  return foliage.build();
}

/** A closed flame of foliage from the ground up. */
function createCypressCrown(): THREE.BufferGeometry {
  const foliage = new Foliage();
  const girth = [0.62, 0.84, 0.88, 0.76, 0.52, 0.26];
  leafClumps(foliage, girth.map((wide, index): Clump => ({
    at: [0.05 * Math.cos(index * 2.2), -0.72 + index * 0.3, 0.05 * Math.sin(index * 2.2)], size: [wide, 0.3, wide],
  })), 4, 0.24, 11);
  return foliage.build();
}

/** One broad shelf of foliage, flat beneath and domed on top. */
function createUmbrellaCrown(): THREE.BufferGeometry {
  const foliage = new Foliage();
  const clumps: Clump[] = [{ at: [0, 0.35, 0], size: [0.62, 0.5, 0.62] }];
  for (let bough = 0; bough < 4; bough += 1) {
    const angle = bough * ((Math.PI * 2) / 4) + 0.4 * treeHash(bough, 4, 2);
    clumps.push({ at: [Math.cos(angle) * 0.58, 0.02 + 0.16 * treeHash(bough, 5, 3), Math.sin(angle) * 0.58], size: [0.44, 0.36, 0.44] });
  }
  leafClumps(foliage, clumps, 5, 0.26, 13);
  return foliage.build();
}

const CROWNS: Readonly<Record<TreeForm, () => THREE.BufferGeometry>> = {
  spruce: createSpruceCrown, pine: createPineCrown, broadleaf: createBroadleafCrown, birch: createBirchCrown,
  palm: createPalmCrown, cypress: createCypressCrown, umbrella: createUmbrellaCrown,
};

/** Each crown as first modelled. A batch takes a copy, because a batch's geometry is
 * disposed with its cell, and there are dozens of cells. */
const modelled = new Map<TreeForm, THREE.BufferGeometry>();
function crownGeometry(form: TreeForm): THREE.BufferGeometry {
  let crown = modelled.get(form);
  if (!crown) modelled.set(form, crown = CROWNS[form]());
  return crown.clone();
}

/** A trunk with a flared foot, tapering all the way up, open where the crown hides it. The
 * foot's 1.25 is the one treeTrunkRadius measures by. Four sides,
 * shaded round: every tree has one, and it is a pixel or two across for all but the nearest. */
function createTrunk(): THREE.BufferGeometry {
  const rings: ReadonlyArray<readonly [number, number]> = [[1.25, 0], [0.92, 0.07], [0.42, 1]];
  return new THREE.LatheGeometry(rings.map(([radius, y]) => new THREE.Vector2(radius, y)), 4);
}

/** Leant the same way as its trunk, or the two come apart. */
function treeTurn(tree: TreePlacement, euler: THREE.Euler, out: THREE.Quaternion): THREE.Quaternion {
  euler.set(
    (treeHash(tree.tint, tree.yaw, 4) - 0.5) * 0.08,
    tree.yaw,
    (treeHash(tree.tint, tree.yaw, 5) - 0.5) * 0.08,
    'YXZ',
  );
  return out.setFromEuler(euler);
}

const TREE_TITLES: Record<string, string> = {
  spruce: 'Spruce', pine: 'Pine', birch: 'Birch', palm: 'Palm', cypress: 'Cypress', umbrella: 'Stone pine',
};

const ROOT_SIDES = 6;
/** Metres the patch reaches past the trunk's foot, and the crown's part in it. */
const ROOT_REACH = { least: 0.3, perCrown: 0.17, most: 0.95 } as const;
/** The same in a wood, where the patch is the tree's whole shadow and has to seat it. */
const WOOD_SHADE_REACH = { least: 0.35, perCrown: 0.24, most: 1.25 } as const;
/** Lifted clear of the triangle it lies on, metres: the pull does the rest. */
const ROOT_LIFT = 0.015;

/** A ragged flat disc, darkest at the bark, where litter lies and no grass grows, and nothing
 * at its edge: one fan, since under a wood there are hundreds and each lies on the last. */
function createRootShade(): THREE.BufferGeometry {
  const position: number[] = [0, 0, 0];
  const color: number[] = [1, 1, 1, 1];
  const index: number[] = [];
  for (let side = 0; side < ROOT_SIDES; side += 1) {
    const angle = (side / ROOT_SIDES) * Math.PI * 2;
    const reach = 0.72 + 0.28 * treeHash(side, 2, 17);
    position.push(Math.cos(angle) * reach, 0, Math.sin(angle) * reach);
    color.push(1, 1, 1, 0);
    index.push(0, 1 + ((side + 1) % ROOT_SIDES), 1 + side);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 4));
  geometry.setIndex(index);
  return geometry;
}

export const ROOT_SHADE_NAME = 'world:root-shade';
export const WOOD_SHADE_NAME = 'world:wood-shade';
const ROOT_KEYS_KEY = 'rootKeys';

/** How far a wood's patch may be drawn out away from the light, over its own reach. */
const WOOD_SHADE_STRETCH = 0.6;
/** Away from the light over the ground, as long as the patches are drawn out. One for every
 * world: it is the sky's, and the material it goes to is made once. */
const woodShadeAway = { value: new THREE.Vector2() };

/** Turns the woods' patches away from the key light: long under a low one, short under a high
 * one and round under a closed sky. */
export function setWoodShadeLight(toLight: THREE.Vector3, cloudCover = 0): void {
  const flat = Math.hypot(toLight.x, toLight.z);
  if (flat < 1e-3) {
    woodShadeAway.value.set(0, 0);
    return;
  }
  const long = Math.min(WOOD_SHADE_STRETCH, flat / Math.max(0.1, toLight.y)) * (1 - Math.min(1, cloudCover));
  woodShadeAway.value.set(-toLight.x / flat, -toLight.z / flat).multiplyScalar(long);
}

/** Draws the half of each patch that lies away from the light further out. The patches stand
 * unturned (createRootShadeInstances), so their own axes are the world's. */
function stretchedFromLight<T extends THREE.Material>(material: T): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.uWoodShadeAway = woodShadeAway;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uWoodShadeAway;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float woodStretch = length(uWoodShadeAway);
        if (woodStretch > 0.0) transformed.xz += uWoodShadeAway * max(0.0, dot(transformed.xz, uWoodShadeAway / woodStretch));`);
  };
  material.customProgramCacheKey = () => `${key()}|woodShade`;
  return material;
}
export const UNDERGROWTH_NAME = 'world:undergrowth';

export interface TreeMaterials {
  crown: THREE.Material;
  trunk: THREE.Material;
  roots: THREE.Material;
  /** A wood's roots: the same patch, and all the shadow its trees throw. */
  woodShade: THREE.Material;
  undergrowth: THREE.Material;
  far: THREE.Material;
  /** The far model of a tree dissolving into its detailed one. */
  farFading: THREE.Material;
  /** A wood's trees near the player: the far model, which never dissolves. */
  low: THREE.Material;
}

/** Leaves and bark turn dark in the rain and hardly shine. With the shine of a roof, whose
 * smooth slope it was made for, a crown looked cast in plastic. */
const TREE_RAIN_SHINE = 0.12;

/** One set for every cell of trees: with a set each, a park's cells were a dozen materials
 * for the renderer to change between where there are four. */
export function createTreeMaterials(): TreeMaterials {
  return {
    crown: rainedOn(new THREE.MeshStandardMaterial({ roughness: 0.92, vertexColors: true, flatShading: true }), TREE_RAIN_SHINE),
    trunk: rainedOn(new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }), TREE_RAIN_SHINE),
    // Unlit: it only takes light away, by day and under a lamp alike.
    roots: applyGroundShadePull(new THREE.MeshBasicMaterial({
      color: 0x0c0a06, vertexColors: true, transparent: true, opacity: 0.34, depthWrite: false,
    })),
    woodShade: stretchedFromLight(applyGroundShadePull(new THREE.MeshBasicMaterial({
      color: 0x0c0a06, vertexColors: true, transparent: true, opacity: 0.44, depthWrite: false,
    }))),
    undergrowth: rainedOn(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), TREE_RAIN_SHINE),
    far: rainedOn(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), TREE_RAIN_SHINE),
    farFading: rainedOn(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), TREE_RAIN_SHINE),
    // Both sides: the model has no underside, and one can stand beneath these.
    low: rainedOn(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), TREE_RAIN_SHINE),
  };
}

/**
 * The batches of createTreeInstances a tree is drawn in, each in the order of the trees given.
 * A wood's trees are one simple model each, close up too: hundreds stand round the player at
 * once, and what one sees of a wood is how many there are.
 */
export function treePartsOf(tree: TreePlacement): readonly string[] {
  return tree.stand ? LOW_PARTS[FAR_SHAPE[treeFormOf(tree)]] : DETAILED_PARTS[treeFormOf(tree)];
}

/** One batch of trees: a draw for the trunks and one for each form among them, and one for
 * each simple shape among a wood's. */
export function createTreeInstances(trees: readonly TreePlacement[], materials: TreeMaterials = createTreeMaterials()): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:trees';
  if (!trees.length) return group;

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();

  const batch = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material, count: number) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.name = `world:trees:${name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // One record a batch, not a tree: there are thousands, rebuilt as the player moves.
    mesh.userData[INSPECTION_USER_DATA_KEY] = {
      id: mesh.name, category: 'object', title: TREE_TITLES[name] ?? 'Tree', source: 'runtime', properties: { kind: 'tree' },
    } satisfies WorldInspectionRecord;
    group.add(mesh);
    return mesh;
  };

  for (const form of Object.keys(CROWNS) as TreeForm[]) {
    const stand = trees.filter((tree) => !tree.stand && treeFormOf(tree) === form);
    if (!stand.length) continue;
    const crowns = batch(form, crownGeometry(form), materials.crown, stand.length);
    // On the crowns and not the trunks: one of a tree's parts is enough to know it by.
    crowns.userData[TREE_KEYS_KEY] = keysOf(stand);
    const shape = TREE_CROWN_SHAPES[form];
    const foliage = foliagePalette(form);
    stand.forEach((tree, index) => {
      // Never past 1 across: a crown inside tree.radius cannot intrude on a lamp's clearance.
      scale.set(
        tree.radius * (0.8 + 0.2 * treeHash(tree.tint, tree.yaw, 1)),
        tree.height * shape.extent * (0.88 + 0.12 * treeHash(tree.tint, tree.yaw, 3)),
        tree.radius * (0.8 + 0.2 * treeHash(tree.tint, tree.yaw, 2)),
      );
      // Up the leaning trunk, not straight up from its foot.
      treeTurn(tree, euler, quaternion);
      position.set(0, tree.height * shape.base, 0).applyQuaternion(quaternion);
      position.set(position.x + tree.x, position.y + tree.y, position.z + tree.z);
      crowns.setMatrixAt(index, matrix.compose(position, quaternion, scale));
      crowns.setColorAt(index, paletteColor(foliage, tree.tint, color));
    });
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  }

  for (const shape of LOW_SHAPES) {
    const stand = trees.filter((tree) => tree.stand && FAR_SHAPE[treeFormOf(tree)] === shape);
    if (!stand.length) continue;
    // A copy: a batch frees its geometry with it, and the far trees draw with theirs.
    const low = batch(`low-${shape}`, createFarTree(shape), materials.low, stand.length);
    // Takes no shadow, as the far trees take none: the shaded ones broke out in dots as the one
    // turned into the other.
    low.receiveShadow = false;
    // Nor throws one: the patch at its roots is its shadow (createRootShadeInstances).
    low.castShadow = false;
    placeSimpleTrees(low, stand);
  }

  const detailed = trees.filter((tree) => !tree.stand);
  if (!detailed.length) return group;
  const trunks = batch('trunks', createTrunk(), materials.trunk, detailed.length);
  detailed.forEach((tree, index) => {
    const form = treeFormOf(tree);
    const radius = Math.max(0.06, tree.radius * 0.09);
    scale.set(radius, tree.height * TRUNK_REACH[form], radius);
    position.set(tree.x, tree.y, tree.z);
    trunks.setMatrixAt(index, matrix.compose(position, treeTurn(tree, euler, quaternion), scale));
    trunks.setColorAt(index, paletteColor(samplePalette(BARK[form], null), treeHash(tree.tint, tree.yaw, 6), color));
  });
  if (trunks.instanceColor) trunks.instanceColor.needsUpdate = true;
  return group;
}

/**
 * The shade round the roots of `trees`, as one draw for all of them. With `wood` they are a
 * wood's, whose trees throw no shadow but this: hundreds of crowns in the shadow map, drawn
 * again every few steps, came to a dark tangle on the ground.
 */
export function createRootShadeInstances(trees: readonly TreePlacement[], material: THREE.Material, wood = false): THREE.InstancedMesh {
  const roots = new THREE.InstancedMesh(createRootShade(), material, trees.length);
  roots.name = wood ? WOOD_SHADE_NAME : ROOT_SHADE_NAME;
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const spin = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const slope = new THREE.Vector3();
  // Not under TREE_KEYS_KEY, which says that a tree is drawn.
  roots.userData[ROOT_KEYS_KEY] = keysOf(trees);
  const { least, perCrown, most } = wood ? WOOD_SHADE_REACH : ROOT_REACH;
  trees.forEach((tree, index) => {
    const reach = tree.radius * 0.11 + Math.min(most, least + tree.radius * perCrown);
    const wide = reach * (0.85 + 0.3 * treeHash(tree.tint, tree.yaw, 7));
    scale.set(wide, 1, wood ? wide : reach * (0.85 + 0.3 * treeHash(tree.tint, tree.yaw, 8)));
    position.set(tree.x, tree.y + ROOT_LIFT, tree.z);
    slope.set(-(tree.slopeX ?? 0), 1, -(tree.slopeZ ?? 0)).normalize();
    quaternion.setFromUnitVectors(up, slope);
    if (!wood) quaternion.multiply(spin.setFromAxisAngle(up, tree.yaw));
    roots.setMatrixAt(index, matrix.compose(position, quaternion, scale));
  });
  return roots;
}

/** Takes away the patch of the tree of this key (treeKey), if it is among `roots`. */
export function liftRootShade(roots: THREE.InstancedMesh, key: number): void {
  const index = (roots.userData[ROOT_KEYS_KEY] as Float64Array | undefined)?.indexOf(key) ?? -1;
  if (index < 0) return;
  // To a point where it lay: nearTrees finds it by its place, and gathers again for this.
  const { array } = roots.instanceMatrix;
  for (let word = 0; word < 12; word += 1) array[index * 16 + word] = 0;
  roots.instanceMatrix.needsUpdate = true;
}

/** Young spruce and juniper: darker than the crowns, whose shade they stand in. */
const UNDERGROWTH: readonly number[] = [0x2f4a30, 0x36533a, 0x415f3a, 0x52683c];

/** Two young spruces from one spot, the taller a metre high, in eight triangles with
 * their corners shared: one closed mound read as a boulder. Their feet go under the ground,
 * which on a slope is not where their tree's says it is. */
function createBush(): THREE.BufferGeometry {
  const sides = 4;
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const corner = (x: number, y: number, z: number, out: readonly [number, number], shade: number): number => {
    _out.set(out[0], 0.55, out[1]).normalize();
    position.push(x, y, z);
    normal.push(_out.x, _out.y, _out.z);
    color.push(shade, Math.min(1, shade * 1.04), shade * 0.96);
    return position.length / 3 - 1;
  };
  for (const [height, wide, x, z] of [[1, 0.66, -0.14, 0.12], [0.62, 0.52, 0.4, -0.3]] as const) {
    const tip = corner(x * 1.15, height, z * 1.15, [0, 0], 1);
    const rim = Array.from({ length: sides }, (_value, side) => {
      const angle = ((side + height) / sides) * Math.PI * 2;
      const out = wide * (1 - 0.3 * treeHash(side, height, 23));
      return corner(x + Math.cos(angle) * out, -0.24, z + Math.sin(angle) * out, [Math.cos(angle), Math.sin(angle)], 0.4);
    });
    rim.forEach((at, side) => index.push(tip, rim[(side + 1) % sides], at));
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  return geometry;
}

/** The low growth of a wood, as one draw for all of it. */
export function createUndergrowthInstances(bushes: readonly Bush[], material: THREE.Material): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(createBush(), material, bushes.length);
  mesh.name = UNDERGROWTH_NAME;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const palette = samplePalette(UNDERGROWTH, FOLIAGE_MUTING);
  bushes.forEach((bush, index) => {
    position.set(bush.x, bush.y, bush.z);
    quaternion.setFromAxisAngle(up, bush.yaw);
    mesh.setMatrixAt(index, matrix.compose(position, quaternion, scale.set(bush.radius, bush.height, bush.radius)));
    mesh.setColorAt(index, paletteColor(palette, bush.tint, color));
  });
  return mesh;
}

/** What a tree is from afar, and a wood's near the player too: a cone, or a ball low or high up
 * a trunk. */
type FarShape = 'cone' | 'round' | 'high';
const FAR_SHAPE: Readonly<Record<TreeForm, FarShape>> = {
  spruce: 'cone', cypress: 'cone', broadleaf: 'round', birch: 'round', pine: 'high', palm: 'high', umbrella: 'high',
};
export const farShapeOf = (tree: TreePlacement): FarShape => FAR_SHAPE[treeFormOf(tree)];
/** Where each shape's crown starts, is widest and ends, over the tree's height. Inside
 * TREE_CROWN_SHAPES, with LOWER_REACH, or its corners hang in the lamps found clear of it. */
const FAR_CROWN: Readonly<Record<FarShape, readonly [foot: number, girth: number, top: number]>> = {
  cone: [0.06, 0.3, 0.98], round: [0.46, 0.66, 0.96], high: [0.56, 0.76, 0.99],
};
/** How far out the lower ring of a round crown reaches, over the tree's radius. */
const LOWER_REACH = { round: 0.7, high: 0.82 } as const;
/** What turns a crown's green into bark, as a vertex colour. */
const BARK_OVER_GREEN = [0.55, 0.24, 0.2] as const;
/**
 * A whole tree in eight to twelve triangles, a metre high and one in radius, trunk included.
 * There are thousands: so the corners are shared, shaded round, which is a third of the
 * vertices facets take, a crown has no underside, and the trunk is three slivers. A round one
 * takes two rings: with one it was a kite on a string.
 *
 * One model, whichever side of the near trees' edge it is drawn on. A wood had one of its own
 * from afar, closed down to the ground, and walking up to it each tree dissolved into another.
 */
function createFarTree(shape: FarShape): THREE.BufferGeometry {
  const [foot, girth, top] = FAR_CROWN[shape];
  const position: number[] = [];
  const normal: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const corner = (at: Point, middle: number, shade: number): number => {
    _out.set(at[0], at[1] - middle, at[2]).normalize();
    position.push(...at);
    normal.push(_out.x, _out.y, _out.z);
    color.push(shade, Math.min(1, shade * 1.04), shade * 0.96);
    return position.length / 3 - 1;
  };
  const ring = (sides: number, y: number, out: number, turn: number, shade: number) => Array.from({ length: sides }, (_value, side) => {
    const angle = ((side + turn) / sides) * Math.PI * 2;
    const reach = out * (1 - 0.14 * treeHash(side, y, 19));
    return corner([Math.cos(angle) * reach, y, Math.sin(angle) * reach], girth, shade);
  });
  const sides = shape === 'cone' ? 5 : 3;
  const crownTop = corner([shape === 'cone' ? 0 : 0.1, top, 0], girth, 0.76);
  if (shape === 'cone') {
    const rim = ring(sides, foot, 0.96, 0, 0.52);
    rim.forEach((at, side) => index.push(crownTop, rim[(side + 1) % sides], at));
  } else {
    const low = ring(sides, foot + (girth - foot) * 0.35, LOWER_REACH[shape], 0, 0.42);
    const high = ring(sides, girth + (top - girth) * 0.4, 0.96, 0.5, 0.67);
    low.forEach((at, side) => {
      const after = (side + 1) % sides;
      index.push(at, high[side], low[after], low[after], high[side], high[after], crownTop, high[after], high[side]);
    });
  }
  const from = color.length;
  const trunkTop = corner([0, girth, 0], 0, 0.3);
  const trunk = ring(3, 0, 0.1, 0, 0.3);
  // Over the crown's green, which tints the whole model: brown enough for bark up close.
  for (let at = from; at < color.length; at += 3) [color[at], color[at + 1], color[at + 2]] = BARK_OVER_GREEN;
  trunk.forEach((at, side) => index.push(trunkTop, trunk[(side + 1) % 3], at));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  return geometry;
}

const LOW_SHAPES: readonly FarShape[] = ['cone', 'round', 'high'];
const LOW_PARTS: Readonly<Record<FarShape, readonly string[]>> = { cone: ['low-cone'], round: ['low-round'], high: ['low-high'] };
const DETAILED_PARTS = Object.fromEntries(
  (Object.keys(FAR_SHAPE) as TreeForm[]).map((form) => [form, ['trunks', form]]),
) as unknown as Readonly<Record<TreeForm, readonly string[]>>;

const keysOf = (trees: readonly TreePlacement[]): Float64Array => Float64Array.from(trees, ({ x, z }) => treeKey(x, z));

/** Stands one whole-tree model at each of `trees`. */
function placeSimpleTrees(mesh: THREE.InstancedMesh, trees: readonly TreePlacement[]): void {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();
  mesh.userData[TREE_KEYS_KEY] = keysOf(trees);
  trees.forEach((tree, index) => {
    position.set(tree.x, tree.y, tree.z);
    mesh.setMatrixAt(index, matrix.compose(position, treeTurn(tree, euler, quaternion), scale.set(tree.radius, tree.height, tree.radius)));
    mesh.setColorAt(index, paletteColor(foliagePalette(treeFormOf(tree)), tree.tint, color));
  });
}

/** Which of a wood's trees are left out first with distance (FAR_TREE_RANKS_KEY). */
const farRankOf = (tree: TreePlacement): number => (tree.stand ? treeHash(tree.tint, tree.yaw, 11) : 0);

const modelledFar = new Map<FarShape, THREE.BufferGeometry>();

/** One cell of trees as they are from afar, which farTrees.ts draws the ones in view out of:
 * a batch a shape, with no shadow either way. The shapes' geometry is shared by every batch, so a batch frees its instances and no more. */
export function createFarTreeInstances(trees: readonly TreePlacement[], material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:far-trees';
  const stands = new Map<FarShape, TreePlacement[]>();
  for (const tree of trees) {
    const shape = farShapeOf(tree);
    const stand = stands.get(shape);
    if (stand) stand.push(tree);
    else stands.set(shape, [tree]);
  }
  for (const [shape, stand] of stands) {
    let model = modelledFar.get(shape);
    if (!model) modelledFar.set(shape, model = createFarTree(shape));
    const mesh = new THREE.InstancedMesh(model, material, stand.length);
    mesh.name = `world:far-trees:${shape}`;
    placeSimpleTrees(mesh, stand);
    mesh.userData[FAR_TREE_RANKS_KEY] = Float32Array.from(stand, farRankOf);
    group.add(mesh);
  }
  return group;
}
