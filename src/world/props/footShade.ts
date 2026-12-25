/**
 * The soft dark patch round the foot of whatever stands on the ground: lamp posts, benches,
 * bins, shelters, parked cars, and the walls of the houses.
 *
 * Where a thing meets the ground it keeps the sky's light off it, and dirt gathers that no
 * broom and no rain reaches. The sun's shadow map draws neither: on an overcast day, at noon
 * or in another house's shade, a post ended at the pavement as if cut off and set on top.
 * Darkening it on screen (ambient occlusion) costs every pixel several reads of the depth on
 * every frame; but nothing here moves, so it is known when the street layer is built. One
 * mesh and one draw for all of it, that only takes light away, by day and under a lamp alike.
 *
 * What is knocked over leaves its patch: it is dirt as much as shade. Trees have their own
 * (createRootShadeInstances), and the player's is lightShadows.ts's, which moves.
 */
import * as THREE from 'three';

import { pointInRing } from '@/world/geo';
import type { LocalPoint, WorldBuilding } from '@/world/types';
import { withGroundSurfacePull } from '@/world/render/depthBias';
import { forEachBuildingNear, isInsideAnyBuilding } from '@/world/roads/roadClearance';
import { LAMP_HALO_RENDER_ORDER } from './lampHalos';
import type { WorldProp } from './propRegistry';

/** What a prop's patch is worked out from. */
export type FootedProp = Pick<WorldProp, 'kind' | 'position' | 'yaw' | 'colliders'>;

/** One patch: four corners on the ground, wound to face up, and where each lies about what
 * casts it: `at` metres from the middle of a box of half extents `half`. */
export interface FootPatch {
  corners: readonly THREE.Vector3[];
  at: ReadonlyArray<readonly [number, number]>;
  half: readonly [number, number];
  /** Metres it reaches past the box, and how much light it takes at the foot. */
  reach: number;
  strength: number;
}

type GroundAt = (x: number, z: number) => number;

/** Metres from the camera they are gone by: past it one is a few pixels, and in the haze. */
const FURTHEST = 110;
/** Where they begin to go, as a share of that. */
const FADES_FROM = 0.55;
/** Clear of the ground's own triangles; the pull does the rest. */
const LIFT = 0.02;

/** Only what comes this near the ground touches it: a board between its pillars does not. */
const TOUCHES = 0.2;
/** A prop's patch reaches further the taller it is, up to a point: metres. */
const PROP_REACH = { least: 0.32, perMetre: 0.12, most: 0.75 } as const;
const PROP_STRENGTH = 0.64;
/** Feet nearer together than this lie in one patch: two would darken the ground twice. */
const JOINED = 0.35;
/** Bridge railings stand on a deck's edge, and trees have their own. */
const WITHOUT: ReadonlySet<string> = new Set(['railing', 'tree']);

const WALL_REACH = { least: 0.45, perMetre: 0.1, most: 1.15 } as const;
const WALL_STRENGTH = 0.52;
/** A long wall is laid in lengths, for the ground to bend under it. */
const WALL_LENGTH = 10;
const SHORTEST_WALL = 0.25;
/** How far a corner at a house's corner may run out, in reaches: a needle's mitre has no end. */
const LONGEST_MITRE = 2;
/** Walls between two yields of the build. */
const WALLS_PER_YIELD = 24;

/** The most a patch rises or falls across its reach. Steeper is a kerb's edge or a cutting's,
 * and one corner over it would tip the rest of the patch into the pavement. */
const STEEPEST = 0.3;

const clampReach = (height: number, by: { least: number; perMetre: number; most: number }) => (
  Math.min(by.most, by.least + height * by.perMetre)
);

function onGround(x: number, z: number, footY: number, away: number, groundAt: GroundAt): THREE.Vector3 {
  const ground = groundAt(x, z);
  const y = Math.abs(ground - footY) <= 0.04 + away * STEEPEST ? ground : footY;
  return new THREE.Vector3(x, y + LIFT, z);
}

interface Rect { minX: number; maxX: number; minZ: number; maxZ: number; height: number }

/** Where a prop touches the ground, in its own frame. */
function feetOf(prop: FootedProp): Rect[] {
  const feet: Rect[] = [];
  for (const { shape, offset } of prop.colliders) {
    if (shape.kind !== 'box') continue;
    const { x, y, z } = shape.halfExtents;
    if (offset.y - y > TOUCHES) continue;
    let foot: Rect = { minX: offset.x - x, maxX: offset.x + x, minZ: offset.z - z, maxZ: offset.z + z, height: offset.y + y };
    for (let index = feet.length - 1; index >= 0; index -= 1) {
      const other = feet[index];
      if (other.minX - foot.maxX > JOINED || foot.minX - other.maxX > JOINED
        || other.minZ - foot.maxZ > JOINED || foot.minZ - other.maxZ > JOINED) continue;
      foot = {
        minX: Math.min(foot.minX, other.minX), maxX: Math.max(foot.maxX, other.maxX),
        minZ: Math.min(foot.minZ, other.minZ), maxZ: Math.max(foot.maxZ, other.maxZ),
        height: Math.max(foot.height, other.height),
      };
      feet.splice(index, 1);
      // Grown, it may reach one it was clear of.
      index = feet.length;
    }
    feet.push(foot);
  }
  return feet;
}

/** The patches under `props`. Pure. */
export function planPropShade(props: readonly FootedProp[], groundAt: GroundAt): FootPatch[] {
  const patches: FootPatch[] = [];
  for (const prop of props) {
    if (WITHOUT.has(prop.kind)) continue;
    const { x, y, z } = prop.position;
    const cos = Math.cos(prop.yaw);
    const sin = Math.sin(prop.yaw);
    for (const foot of feetOf(prop)) {
      const reach = clampReach(foot.height, PROP_REACH);
      const half: [number, number] = [(foot.maxX - foot.minX) / 2, (foot.maxZ - foot.minZ) / 2];
      const midX = (foot.minX + foot.maxX) / 2;
      const midZ = (foot.minZ + foot.maxZ) / 2;
      const at = ([[-1, -1], [-1, 1], [1, 1], [1, -1]] as const)
        .map(([sideX, sideZ]) => [sideX * (half[0] + reach), sideZ * (half[1] + reach)] as const);
      const corners = at.map(([alongX, alongZ]) => {
        const localX = midX + alongX;
        const localZ = midZ + alongZ;
        // Three's turn about +y, which the props are placed by.
        return onGround(x + localX * cos + localZ * sin, z - localX * sin + localZ * cos, y, Math.hypot(localX, localZ), groundAt);
      });
      patches.push({ corners, at, half, reach, strength: PROP_STRENGTH });
    }
  }
  return patches;
}

interface Wall { from: LocalPoint; to: LocalPoint; dirX: number; dirZ: number; outX: number; outZ: number; length: number; open: boolean }

/** The walls round one ring of a footprint, those that stand in another house not `open`. */
function wallsOf(ring: readonly LocalPoint[], hole: boolean, stands: (index: number, x: number, z: number) => boolean): Wall[] {
  let twiceArea = 0;
  ring.forEach((a, index) => {
    const b = ring[(index + 1) % ring.length];
    twiceArea += a.x * b.z - b.x * a.z;
  });
  // Out of the house: away from an outer ring, into a courtyard.
  const side = twiceArea > 0 !== hole ? 1 : -1;
  const walls: Wall[] = [];
  ring.forEach((from, index) => {
    const to = ring[(index + 1) % ring.length];
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    // A ring's last point is its first again, and a wall of no length has no direction.
    if (length < 0.01) return;
    const dirX = (to.x - from.x) / length;
    const dirZ = (to.z - from.z) / length;
    const outX = dirZ * side;
    const outZ = -dirX * side;
    const open = length >= SHORTEST_WALL
      && stands(index, (from.x + to.x) / 2 + outX * 0.3, (from.z + to.z) / 2 + outZ * 0.3);
    walls.push({ from, to, dirX, dirZ, outX, outZ, length, open });
  });
  return walls;
}

/** Where a wall's strip ends at the corner it shares with `next`, per metre out: along the line
 * that halves the corner, so that two strips meet there and neither lies on the other. Square
 * where the next wall has no strip. */
function mitre(wall: Wall, next: Wall): [number, number] {
  if (!next.open) return [wall.outX, wall.outZ];
  const along = 1 + wall.outX * next.outX + wall.outZ * next.outZ;
  const x = (wall.outX + next.outX) / Math.max(along, 1e-3);
  const z = (wall.outZ + next.outZ) / Math.max(along, 1e-3);
  return Math.hypot(x, z) > LONGEST_MITRE ? [wall.outX, wall.outZ] : [x, z];
}

/** The patches along the walls of the houses within `reach` of (x, z). */
export function* planWallShadeJob(
  buildings: WorldBuilding[],
  x: number,
  z: number,
  reach: number,
  groundAt: GroundAt,
  /** Whether a wall's shade has ground to lie on there: no water. */
  dry: (x: number, z: number) => boolean = () => true,
): Generator<void, FootPatch[], void> {
  const near = new Set<WorldBuilding>();
  forEachBuildingNear({ minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach }, buildings, (building) => {
    // A part that starts in the air touches nothing.
    if (!(building.minHeight && building.minHeight > 0)) near.add(building);
  });
  const patches: FootPatch[] = [];
  let laid = 0;
  for (const building of near) {
    const wide = clampReach(building.height, WALL_REACH);
    for (const [which, ring] of building.rings.entries()) {
      if (ring.length < 3) continue;
      const walls = wallsOf(ring, which > 0, (index, midX, midZ) => (
        (midX - x) ** 2 + (midZ - z) ** 2 <= reach * reach
        && !(which === 0 && building.partyEdges?.[index])
        && !isInsideAnyBuildingBut(midX, midZ, buildings, which > 0 ? building : null)
        && dry(midX, midZ)
      ));
      for (let index = 0; index < walls.length; index += 1) {
        const wall = walls[index];
        if (!wall.open) continue;
        laid += 1;
        if (laid % WALLS_PER_YIELD === 0) yield;
        const start = mitre(wall, walls[(index + walls.length - 1) % walls.length]);
        const end = mitre(wall, walls[(index + 1) % walls.length]);
        const lengths = Math.ceil(wall.length / WALL_LENGTH);
        // A wall shorter than its corners' mitres would cross over itself.
        const lean = ([mx, mz]: readonly [number, number]) => (mx * wall.dirX + mz * wall.dirZ) * wide;
        const crossed = wall.length + lean(end) - lean(start) < 0;
        const foot = (step: number): [THREE.Vector3, THREE.Vector3] => {
          const t = step / lengths;
          const [mx, mz] = !crossed && step === 0 ? start : !crossed && step === lengths ? end : [wall.outX, wall.outZ];
          const atX = wall.from.x + (wall.to.x - wall.from.x) * t;
          const atZ = wall.from.z + (wall.to.z - wall.from.z) * t;
          const footY = groundAt(atX + wall.outX * 0.1, atZ + wall.outZ * 0.1);
          return [
            new THREE.Vector3(atX, footY + LIFT, atZ),
            onGround(atX + mx * wide, atZ + mz * wide, footY, wide, groundAt),
          ];
        };
        let last = foot(0);
        for (let step = 1; step <= lengths; step += 1) {
          const now = foot(step);
          // Which way round faces up depends on which side of the wall is out.
          const up = wall.dirZ * wall.outX - wall.dirX * wall.outZ > 0;
          const [a, b] = up ? [last, now] : [now, last];
          patches.push({
            corners: [a[0], b[0], b[1], a[1]],
            at: [[0, 0], [0, 0], [0, wide], [0, wide]],
            half: [0, 0],
            reach: wide,
            strength: WALL_STRENGTH,
          });
          last = now;
        }
      }
    }
  }
  return patches;
}

/** A courtyard's own house holds the courtyard, for a test that knows only outer rings. */
function isInsideAnyBuildingBut(x: number, z: number, buildings: WorldBuilding[], but: WorldBuilding | null): boolean {
  if (!but) return isInsideAnyBuilding(x, z, buildings);
  let inside = false;
  forEachBuildingNear({ minX: x, maxX: x, minZ: z, maxZ: z }, buildings, (building) => {
    inside ||= building !== but && Boolean(building.rings[0]) && pointInRing({ x, z }, building.rings[0]);
  });
  return inside;
}

const VERTEX_SHADER = `
  uniform float uReach;
  attribute vec4 aFoot;
  attribute vec2 aShade;
  varying vec4 vFoot;
  varying vec2 vShade;
  varying vec2 vGround;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vFoot = aFoot;
    vGround = position.xz;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vShade = vec2(aShade.x, aShade.y * (1.0 - smoothstep(uReach * ${FADES_FROM}, uReach, length(mvPosition.xyz))));
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

/** The mesh stands at a multiple of this, metres, and the noise repeats by it: the dirt lies
 * where it lay when the layer is built again round another point, and the numbers stay small
 * enough for a phone. */
const TILE = 64;
/** Blotches of dirt this wide, metres; a whole number of them to a tile. */
const BLOTCH = 0.4;

const FRAGMENT_SHADER = `
  varying vec4 vFoot;
  varying vec2 vShade;
  varying vec2 vGround;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  float footHash(vec2 cell) {
    vec3 p = fract(vec3(mod(cell, ${(TILE / BLOTCH).toFixed(1)}).xyx) * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  void main() {
    float away = length(max(abs(vFoot.xy) - vFoot.zw, 0.0)) / vShade.x;
    if (away >= 1.0 || vShade.y < 0.004) discard;
    vec2 at = vGround / ${BLOTCH.toFixed(2)};
    vec2 cell = floor(at);
    vec2 t = at - cell;
    t = t * t * (3.0 - 2.0 * t);
    float dirt = mix(
      mix(footHash(cell), footHash(cell + vec2(1.0, 0.0)), t.x),
      mix(footHash(cell + vec2(0.0, 1.0)), footHash(cell + vec2(1.0, 1.0)), t.x), t.y);
    // Black, so that it only takes light away: any colour of its own glows in a house's shade.
    // Dark in the corner itself and quickly less, its edge as uneven as swept dirt's.
    float shade = max(0.0, 1.0 - away * (1.0 + 0.55 * dirt));
    gl_FragColor = vec4(0.0, 0.0, 0.0, shade * sqrt(shade) * vShade.y);

    #include <logdepthbuf_fragment>
  }
`;

export const FOOT_SHADE_NAME = 'world:foot-shade';

/** One for every street layer: a program is compiled once. */
export function createFootShadeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: withGroundSurfacePull(FRAGMENT_SHADER),
    uniforms: { uReach: { value: FURTHEST } },
    transparent: true,
    depthWrite: false,
  });
}

/** Has the patches gone by where the props themselves are, `propDistance` metres off: beyond
 * it a patch would lie there with nothing standing on it. */
export function setFootShadeReach(material: THREE.ShaderMaterial, propDistance: number): void {
  material.uniforms.uReach.value = Math.min(FURTHEST, propDistance);
}

/** Every patch as one mesh, or null for none. (x, z) is somewhere near them. */
export function createFootShade(patches: readonly FootPatch[], material: THREE.Material, x: number, z: number): THREE.Mesh | null {
  if (!patches.length) return null;
  const originX = Math.round(x / TILE) * TILE;
  const originZ = Math.round(z / TILE) * TILE;
  const position = new Float32Array(patches.length * 12);
  const foot = new Float32Array(patches.length * 16);
  const shade = new Float32Array(patches.length * 8);
  const index = new Uint32Array(patches.length * 6);
  patches.forEach((patch, which) => {
    patch.corners.forEach((corner, side) => {
      const vertex = which * 4 + side;
      position.set([corner.x - originX, corner.y, corner.z - originZ], vertex * 3);
      foot.set([...patch.at[side], ...patch.half], vertex * 4);
      shade.set([patch.reach, patch.strength], vertex * 2);
    });
    const first = which * 4;
    index.set([first, first + 1, first + 2, first, first + 2, first + 3], which * 6);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aFoot', new THREE.BufferAttribute(foot, 4));
  geometry.setAttribute('aShade', new THREE.BufferAttribute(shade, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = FOOT_SHADE_NAME;
  mesh.position.set(originX, 0, originZ);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  // After the roads, which blend and write no depth, and under the masts' shadows and the
  // lights' glow.
  mesh.renderOrder = LAMP_HALO_RENDER_ORDER - 0.6;
  mesh.raycast = () => {};
  return mesh;
}
