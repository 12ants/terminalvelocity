/**
 * Grass blades round the player, bent by the wind (render/wind.ts).
 *
 * Every blade is a single triangle, two or three to a tuft, and none is placed on the CPU.
 * The geometry is a fixed lattice of slots that never changes; the vertex shader wraps each
 * slot onto the lattice cell of its residue nearest the player, so the tufts stay where
 * they are in the world as the lattice slides under them, and nothing is uploaded as the
 * player moves but the grass field's strips (grassField.ts). From the field it reads where
 * the ground is, how tall the tufts are, how many stand, and their colour. Everything else
 * (a blade's turn, its lean, its height in the tuft) is hashed from the cell.
 *
 * Two rings: a dense one of fine blades close to, and one at half its density with blades
 * twice as wide beyond it, crossing over by thinning one as the other fills in, so the
 * count of blades drawn falls off with the pixels they would cover. Past the outer ring the
 * blades would be under a pixel, and a meadow's gusts are left to its colour
 * (surfacePattern.ts' sway).
 *
 * Lit as the ground is (straight up, both sides): a blade is darker at its root and lighter
 * at its tip than the ground it stands on, so it reads against it without changing what
 * colour the ground reads as from further off. Off at the performance tier.
 */
import * as THREE from 'three';

import { withLampPools, type LampLightUniforms } from '@/world/render/shaderLighting';
import { getWindUniforms, windGlsl } from '@/world/render/wind';
import { createGrassField, type GrassField, type GrassGround } from './grassField';
import { getSurfaceNoise, SURFACE_NOISE_SPREAD } from './surfacePattern';

export interface GrassRing {
  name: string;
  /** Metres between two tufts' cells. */
  spacing: number;
  /** Slots along a side of the lattice: it reaches half of `slots * spacing` either way. */
  slots: number;
  blades: number;
  /** Metres across a blade's root. */
  width: number;
  /** Metres a blade's root stands out from the tuft's middle. */
  spread: number;
  /** Metres from the player the ring thins in over, and thins out over:
   * (in from, in to, out from, out to). */
  fade: readonly [number, number, number, number];
}

/**
 * Under SwiftShader a blade costs about as much for its three vertices as for its pixels,
 * and a vertex the same whether its blade stands or not: so the count is what is tuned. Fine
 * blades close to; past 6.5 m two to a tuft, twice as wide, at half the density, which under
 * the PS2 look's 448 lines is still two pixels a blade at 10 m. The outer ring ends at 17 m,
 * where its blades are a pixel or two and the meadow's own colour carries the wind on: it
 * reached 21 m, for two fifths more vertices than these 39 thousand.
 */
export const GRASS_RINGS: readonly GrassRing[] = [
  { name: 'near', spacing: 0.3, slots: 44, blades: 3, width: 0.045, spread: 0.04, fade: [-2, -1, 5, 6.5] },
  { name: 'far', spacing: 0.6, slots: 60, blades: 2, width: 0.085, spread: 0.08, fade: [5, 6.5, 13.5, 17] },
];

/** Metres past the outer ring's reach a camera still draws the blades from. Further, from
 * the air or a camera left behind, every blade is under a pixel or two: the rings are not
 * drawn at all, rather than drawn for their vertices' cost and nothing seen. */
const CAMERA_REACH = 20;

/** The grass field: half-metre texels, 48 m a side, 6 m past the outer ring's lattice for
 * the strips coming in to be worked out before they are reached. */
export const GRASS_FIELD = { size: 96, texel: 0.5 } as const;

/** Metres a blade's root is sunk into the ground, under the centimetres a filtered
 * height differs from the mesh it stands on. */
const ROOT_SINK = 0.03;
/** A blade's colour at its root and at its tip, as a multiple of the ground's: shaded in
 * the tuft at the root, catching the sun and a little yellower at the tip. Lit as the ground
 * is, this is all that sets a blade apart from the ground behind it. */
const ROOT_SHADE = 0.6;
const TIP_LIGHT = [1.5, 1.46, 1.22] as const;
/** How much lighter or darker one blade is than the next, either way. */
const BLADE_SHADE = 0.14;
/** How much lighter a tip is in a gust of one standard deviation, in a full wind. */
const GUST_SHEEN = 0.08;

const glslFloat = (value: number) => value.toFixed(4);

const TUFT_VERTEX_PARS = /* glsl */ `
uniform sampler2D uGrassField;
uniform sampler2D uGrassColor;
uniform sampler2D uSurfaceNoise;
// (field span, base height, player x, player z)
uniform vec4 uGrassWindow;
// (spacing, slots, blade width, spread)
uniform vec4 uGrassRing;
// (in from, in to, out from, out to)
uniform vec4 uGrassFade;
varying vec3 vGrassColor;
${windGlsl(SURFACE_NOISE_SPREAD)}
// Hoskins' hash: no sin(), whose argument here would be a cell index kilometres out.
float grassHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

/**
 * In place of begin_vertex. `position` is not a position: x and y are the slot, z the
 * blade and its corner (blade * 3 + corner: the root's two corners, then the tip).
 */
const TUFT_VERTEX = /* glsl */ `
vec3 transformed;
{
  float spacing = uGrassRing.x;
  float slots = uGrassRing.y;
  float blade = floor(position.z / 3.0 + 0.01);
  float corner = position.z - blade * 3.0;
  // The cell of this slot's residue nearest the player: the lattice slides, the tufts stay.
  vec2 first = floor(uGrassWindow.zw / spacing) - floor(slots * 0.5);
  vec2 cell = first + mod(position.xy - first, slots);
  vec2 root = (cell + 0.5 + (vec2(grassHash(cell), grassHash(cell + 17.31)) - 0.5) * 0.9) * spacing;
  vec2 fieldAt = root / uGrassWindow.x;
  vec4 field = texture2D(uGrassField, fieldAt);

  float reach = distance(root, uGrassWindow.zw);
  float keep = field.z * smoothstep(uGrassFade.x, uGrassFade.y, reach) * (1.0 - smoothstep(uGrassFade.z, uGrassFade.w, reach));
  // Grown in over a band of the threshold rather than switched, so a tuft at the edge of a
  // ring or a lawn comes up out of the ground instead of appearing.
  float rank = grassHash(cell + 5.17);
  float grow = smoothstep(rank, rank + 0.12, keep);
  float seed = grassHash(cell + blade * 7.13 + 0.5);
  float height = field.y * grow * (0.65 + 0.7 * seed);

  float ground = field.x + uGrassWindow.y - ${glslFloat(ROOT_SINK)};
  // A blade not standing is its three corners at its root, which draws nothing. Most slots
  // hold one (past a ring's fade, on a road, thinned out of a lawn), and the vertices are
  // most of what the grass costs: they stop here, before the wind, the colour and the trig.
  transformed = vec3(root.x, ground, root.y);
  vGrassColor = vec3(0.0);
  if (height > 0.004) {
    float turn = grassHash(cell + blade * 3.71 + 9.1) * 6.2832;
    vec2 outward = vec2(cos(turn), sin(turn));
    vec2 side = vec2(-outward.y, outward.x);
    vec2 base = root + outward * uGrassRing.w;
    float halfWidth = uGrassRing.z * (0.75 + 0.5 * seed) * 0.5;

    // Pressed downwind by the gust over it, fluttering about that; a lawn's short blades
    // stiffer than a meadow's. Worked out for the root corners too, which do not move:
    // neighbouring vertices are shaded together, and branching the root's off saved nothing.
    float gust = clamp(windGust(root), -2.0, 2.0);
    float push = uWind.z * (0.3 + 0.7 * smoothstep(-1.2, 1.5, gust));
    float flutter = sin(uWind.w + dot(root, vec2(0.83, 0.57)) + blade * 1.9) * (0.08 + 0.12 * uWind.z);
    float bend = (push + flutter) * mix(0.3, 1.0, smoothstep(0.04, 0.3, field.y));
    vec2 tip = base + outward * height * (0.18 + 0.3 * grassHash(cell + blade + 2.2)) + uWind.xy * bend * height;
    // A bent blade is shorter, not longer: its tip comes down as it goes over.
    float lift = height * (1.0 - 0.45 * bend * bend);

    vec2 at = corner < 0.5 ? base - side * halfWidth : (corner < 1.5 ? base + side * halfWidth : tip);
    transformed = vec3(at.x, ground + (corner > 1.5 ? lift : 0.0), at.y);

    vec3 soil = texture2D(uGrassColor, fieldAt).rgb * (1.0 + (seed - 0.5) * ${glslFloat(BLADE_SHADE * 2)});
    vGrassColor = soil * (corner > 1.5
      ? vec3(${TIP_LIGHT.map(glslFloat).join(', ')}) * (1.0 + ${glslFloat(GUST_SHEEN)} * max(gust, 0.0) * uWind.z)
      : vec3(${glslFloat(ROOT_SHADE)}));
  }
}
`;

export interface GrassUniforms {
  [name: string]: THREE.IUniform;
  uGrassField: THREE.IUniform<THREE.Texture>;
  uGrassColor: THREE.IUniform<THREE.Texture>;
  uGrassWindow: THREE.IUniform<THREE.Vector4>;
  uSurfaceNoise: THREE.IUniform<THREE.Texture>;
}

/** Where a ring's material keeps its own uniforms. */
export const GRASS_RING_UNIFORMS_KEY = 'grassRing';

/** A MeshStandardMaterial drawing `ring` from the field `shared` points at, lit as the
 * ground is, the lamps' pools included. One program for both rings. */
export function createGrassTuftMaterial(ring: GrassRing, shared: GrassUniforms, lampPools: LampLightUniforms): THREE.MeshStandardMaterial {
  const material = withLampPools(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, side: THREE.DoubleSide }), lampPools);
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const own = {
    uGrassRing: { value: new THREE.Vector4(ring.spacing, ring.slots, ring.width, ring.spread) },
    uGrassFade: { value: new THREE.Vector4(...ring.fade) },
  };
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, shared, own, getWindUniforms());
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${TUFT_VERTEX_PARS}`)
      // Straight up, as the ground's normal is.
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', TUFT_VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrassColor;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vGrassColor;')
      // Both faces lit from above: a blade's back is not its underside.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  material.customProgramCacheKey = () => `${key()}|grassTufts`;
  material.userData[GRASS_RING_UNIFORMS_KEY] = own;
  return material;
}

/** The ring's lattice: one triangle a blade, its vertices carrying slot, blade and corner
 * (see TUFT_VERTEX). Built once; nothing in it changes. */
export function createGrassTuftGeometry(ring: GrassRing): THREE.BufferGeometry {
  const corners = ring.blades * 3;
  const positions = new Float32Array(ring.slots * ring.slots * corners * 3);
  let offset = 0;
  for (let j = 0; j < ring.slots; j += 1) {
    for (let i = 0; i < ring.slots; i += 1) {
      for (let corner = 0; corner < corners; corner += 1) {
        positions[offset] = i;
        positions[offset + 1] = j;
        positions[offset + 2] = corner;
        offset += 3;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  const slots = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', slots);
  // Three draws a standard material over a geometry with no normals flat-shaded, a normal
  // per face out of the screen derivatives, which is a blade lit edge-on. The shader never
  // reads this (its normal is straight up), so it is the slots' own buffer, dropped by the
  // compiler and never uploaded twice.
  geometry.setAttribute('normal', slots);
  // Its positions are slots, not places: any bounds worked out from them would be wrong.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return geometry;
}

export interface GrassLayer {
  /** Both rings; outside every rebuild, like the skyline. */
  readonly group: THREE.Group;
  readonly field: GrassField;
  /** What grows where, from a new build; null for none. */
  setGround(ground: GrassGround | null): void;
  /** The same ground, asked again: something it reads (the pavements) has changed. */
  refresh(): void;
  /** Where the player is: the field and the rings follow. */
  setFocus(x: number, z: number): void;
  /** Works out what the field still needs for up to `budgetMs`, and uploads what changed. */
  fill(budgetMs: number): void;
  /** Draws the rings for `camera` only where they would show: with grass round the player,
   * and the camera near enough to it. Before every render, once three has placed it. */
  cull(camera: THREE.Camera): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

export function createGrassLayer(lampPools: LampLightUniforms): GrassLayer {
  const field = createGrassField(GRASS_FIELD);
  const span = field.size * field.texel;
  const texture = <T extends THREE.DataTexture>(made: T): T => {
    made.wrapS = THREE.RepeatWrapping;
    made.wrapT = THREE.RepeatWrapping;
    made.minFilter = THREE.LinearFilter;
    made.magFilter = THREE.LinearFilter;
    made.generateMipmaps = false;
    made.needsUpdate = true;
    return made;
  };
  const values = texture(new THREE.DataTexture(field.values, field.size, field.size, THREE.RGBAFormat, THREE.HalfFloatType));
  values.colorSpace = THREE.NoColorSpace;
  const colors = texture(new THREE.DataTexture(field.colors, field.size, field.size, THREE.RGBAFormat, THREE.UnsignedByteType));
  colors.colorSpace = THREE.SRGBColorSpace;
  const shared: GrassUniforms = {
    uGrassField: { value: values },
    uGrassColor: { value: colors },
    uGrassWindow: { value: new THREE.Vector4(span, 0, 0, 0) },
    uSurfaceNoise: { value: getSurfaceNoise() },
  };
  const group = new THREE.Group();
  group.name = 'world:grass';
  const meshes: THREE.Mesh[] = [];
  for (const ring of GRASS_RINGS) {
    const mesh = new THREE.Mesh(createGrassTuftGeometry(ring), createGrassTuftMaterial(ring, shared, lampPools));
    mesh.name = `world:grass:${ring.name}`;
    // It surrounds the camera wherever it is, and is placed in the shader. Not culled in
    // pieces either: measured, the part behind the camera is clipped before it costs much,
    // and sixteen draws a ring would cost a GPU more than they saved.
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    group.add(mesh);
    meshes.push(mesh);
  }
  let ground: GrassGround | null = null;
  let enabled = true;

  return {
    group,
    field,
    setGround(next) {
      ground = next;
      if (enabled) field.setGround(next);
    },
    refresh() {
      if (enabled && ground) field.setGround(ground);
    },
    setFocus(x, z) {
      shared.uGrassWindow.value.z = x;
      shared.uGrassWindow.value.w = z;
      if (enabled) field.moveTo(x, z);
    },
    fill(budgetMs) {
      if (!enabled) return;
      field.fill(budgetMs);
      if (!field.takeChanged()) return;
      values.needsUpdate = true;
      colors.needsUpdate = true;
      shared.uGrassWindow.value.y = field.base();
    },
    cull(camera) {
      if (!enabled) return;
      const x = shared.uGrassWindow.value.z;
      const z = shared.uGrassWindow.value.w;
      const underfoot = field.heightAt(x, z);
      const y = Number.isNaN(underfoot) ? field.base() : underfoot;
      const at = camera.matrixWorld.elements;
      const reach = GRASS_RINGS[GRASS_RINGS.length - 1].fade[3] + CAMERA_REACH;
      group.visible = field.grassy() > 0 && (at[12] - x) ** 2 + (at[13] - y) ** 2 + (at[14] - z) ** 2 < reach * reach;
    },
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      group.visible = next;
      // Picked up again from wherever the player is by then.
      field.setGround(next ? ground : null);
      if (next) field.moveTo(shared.uGrassWindow.value.z, shared.uGrassWindow.value.w);
    },
    dispose() {
      group.removeFromParent();
      for (const mesh of meshes) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      values.dispose();
      colors.dispose();
    },
  };
}
