/**
 * A field of grass round the player, bent by the wind (render/wind.ts): one instanced draw of
 * tufts, four blades each, in the places grassPatches.ts planted. Made to look like the fields
 * of Breath of the Wild, as leonel asked (2026-12-28): few, broad, knee-high blades of flat
 * colour, dark at the root and a sunlit yellow green at the tip, all leaning with a wind that
 * rolls through them in pale bands. What makes it a field is colour and movement, not detail,
 * so a blade is two triangles.
 *
 * The first version (2026-11-29) was a lattice wrapped round the player in the vertex shader:
 * 39 thousand vertices whatever there was to see, behind the camera and on bare streets too,
 * each reading two textures and hashing its place. Here the CPU knows which tufts stand and
 * which are in view, and those are all that is drawn; what a tuft needs is in its instance,
 * twenty bytes. The buffers are written again when the camera has turned a few degrees or
 * moved a metre, a few dozen copies of memory.
 *
 * Tufts are thinned with distance and what is left drawn wider, so the grass covers as much
 * while a blade never falls under a pixel, and their colour goes over into the ground's: the
 * meadow's own patches carry on where the last blade ends.
 *
 * Lit as the ground is, a tuft at a time and in the vertex shader (groundLight): all a pixel
 * has left to do is the fog. A blade's greens are multiples of the ground's colour, and go over
 * into it with distance. Off at the performance tier.
 */
import * as THREE from 'three';

import { GROUND_LIGHT_UNIFORMS, GROUND_LIGHT_VERTEX_GLSL, type LampLightUniforms } from '@/world/render/shaderLighting';
import { windAt, windGlsl } from '@/world/render/wind';
import type { GrassGround } from './grassGround';
import {
  createGrassPatches, GRASS_FULL, GRASS_LAST, GRASS_MOST, GRASS_REACH, TALLEST_TUFT, type GrassPatches,
} from './grassPatches';
import { getSurfaceNoise, SURFACE_NOISE_SPREAD } from './surfacePattern';

/** A tuft's blades: the way each leans (radians), how far its root is from the middle and its
 * tip out from its root (metres, and of its height), its height and its width (of the tuft's
 * and of BLADE_WIDTH). Every tuft is these four, turned. Their roots are spread over the ground
 * a tuft has to itself: a field reads as blades, not as bunches. */
const BLADES = [
  { lean: 0.3, out: 0.05, over: 0.12, height: 1.1, width: 1 },
  { lean: 1.9, out: 0.16, over: 0.38, height: 0.9, width: 1.1 },
  { lean: 3.4, out: 0.19, over: 0.25, height: 1, width: 0.95 },
  { lean: 4.9, out: 0.15, over: 0.45, height: 0.8, width: 1.15 },
] as const;
/** A blade's corners: how far up it, and which way across and how much of its root's width. The
 * third stands out on the side the blade bends away from, which is all it takes to look curved:
 * two triangles. */
const CORNERS = [[0, -0.5], [0, 0.5], [0.5, 0.46], [1, 0]] as const;
const FACES = [0, 1, 2, 0, 2, 3] as const;
/** Metres across a blade's root close to, and how much of that is added for each metre of
 * distance. */
const BLADE_WIDTH = 0.031;
const WIDER_PER_METER = 0.11;
/** How far a blade turns its flat side to the camera, 0..1: one seen from its edge covers
 * nothing, and it took twice as many to fill the field. */
const FACING = 0.6;

/** Metres a blade's root is sunk into the ground, under the centimetres its height, worked
 * out between two samples, differs from the mesh it stands on. */
const ROOT_SINK = 0.03;
/** A blade's colour at its root, halfway and at its tip, as a multiple of the ground's: a deep
 * green in the shade of the others, up to a sunlit yellow green (leonel, 2026-12-28: "like in
 * breath of the wild"). Of the ground's, so that dry ground still grows dry grass. */
const ROOT_LIGHT = [0.5, 0.66, 0.38] as const;
const MIDDLE_LIGHT = [0.95, 1.18, 0.55] as const;
const TIP_LIGHT = [1.8, 1.88, 0.9] as const;
/** What a tip gains where a gust presses it over: the pale bands that roll across the field. */
const GUST_SHEEN = 0.42;
/** The waves a wind sends through the grass: metres from one to the next, and how far each
 * bends it over in a still air and for a full wind on top. */
const WAVE = { length: 7, still: 0.06, wind: 0.2 } as const;
/** How far over a blade goes at most, in its heights: a full wind takes it nearly there, and a
 * player can ask for five times that. */
const MOST_BEND = 1.35;
/** The grass is shorter the further from the player it stands (leonel, 2026-12-27): whole to so
 * many metres, and what is left of its height at the end of the reach, where it lies down into
 * the ground rather than ending at an edge. */
const TAPER = { from: 5, left: 0.35 } as const;
/** Metres from the player over which the blades go over into the ground's own colour, by when they
 * are few enough to see it between them. */
const FADE = { from: 4, to: 15 } as const;
/** Seconds the grass takes to draw in under a player who gets on something, and to come out. */
const GETTING_OFF = 0.5;
/** Metres round the player's middle the blades are pressed aside in. */
const PARTED = { full: 0.2, none: 0.65 } as const;

const glslFloat = (value: number) => value.toFixed(4);

const TUFT_VERTEX_PARS = /* glsl */ `
${GROUND_LIGHT_VERTEX_GLSL}
attribute vec2 bladeReach;
attribute vec2 bladeCorner;
attribute vec3 tuftRoot;
attribute vec4 tuftShape;
attribute vec3 tuftTint;
uniform sampler2D uSurfaceNoise;
uniform float uGrassReach;
uniform float uGrassFull;
uniform float uGrassSize;
// Height, width, wind and contrast.
uniform vec4 uGrassLook;
uniform vec2 uGrassBody;
uniform vec2 uGrassMiddle;
varying vec3 vGrassColor;
${windGlsl(SURFACE_NOISE_SPREAD)}
// grassShare in grassPatches.ts, which leaves out whole runs of tufts by it.
float grassShare(float away) {
  float near = uGrassFull / max(away, uGrassFull);
  return ${glslFloat(GRASS_MOST)} * near * near
    * clamp((${glslFloat(GRASS_REACH)} * uGrassReach - away) / (${glslFloat(GRASS_LAST)} * uGrassReach), 0.0, 1.0);
}
`;

/**
 * In place of begin_vertex. `position` is a blade's root in the tuft, its y how tall the blade
 * is; `bladeReach` how far over its tip hangs, in heights of the tuft; `bladeCorner` where on
 * the blade the corner is: how far up, and across in widths of the root.
 */
const TUFT_VERTEX = /* glsl */ `
vec3 transformed;
{
  float away = distance(tuftRoot, cameraPosition);
  float fromMiddle = distance(tuftRoot.xz, uGrassMiddle);
  float share = grassShare(fromMiddle);
  // The last in the order to stand at this distance are on their way into the ground.
  float grow = clamp((share - tuftShape.y) / (0.25 * share + 0.001), 0.0, 1.0);
  float taper = mix(1.0, ${glslFloat(TAPER.left)}, clamp((fromMiddle - ${glslFloat(TAPER.from)} * uGrassSize) / max(${glslFloat(GRASS_REACH)} * uGrassReach - ${glslFloat(TAPER.from)} * uGrassSize, 0.1), 0.0, 1.0));
  float whole = tuftShape.x * ${glslFloat(TALLEST_TUFT)} * uGrassSize * uGrassLook.x;
  float height = taper * whole * grow;
  vec2 turn = tuftShape.zw * 2.0 - 1.0;
  mat2 turned = mat2(turn.x, turn.y, -turn.y, turn.x);
  vec2 at = tuftRoot.xz + turned * position.xz * uGrassSize;
  // From where the ground is seen as a surface, a blade is as light as it. A lawn's are a few
  // pixels each, and stood out from it as gravel does.
  float contrast = mix(0.45, 1.0, smoothstep(0.05, 0.42, whole));
  contrast *= 1.0 - smoothstep(${glslFloat(FADE.from)}, ${glslFloat(FADE.to)}, fromMiddle / uGrassReach);
  contrast *= uGrassLook.w;
  float up = bladeCorner.x;
  // Turned toward the camera, its bulge to the side it bends away from on the screen.
  vec2 lean = turned * bladeReach;
  vec2 right = vec2(viewMatrix[0][0], viewMatrix[2][0]);
  right *= dot(lean, right) > 0.0 ? -1.0 : 1.0;
  vec2 across = normalize(vec2(-lean.y, lean.x));
  across *= dot(across, right) < 0.0 ? -1.0 : 1.0;
  across = normalize(mix(across, right, ${glslFloat(FACING)}));
  at += across * (bladeCorner.y * ${glslFloat(BLADE_WIDTH)} * uGrassSize * uGrassLook.y * clamp(whole * 6.0, 0.4, 1.0) * (1.0 + ${glslFloat(WIDER_PER_METER)} * away) * (0.8 + 0.2 * taper) * step(0.001, grow));
  vec3 light = vec3(${ROOT_LIGHT.map(glslFloat).join(', ')});
  float lift = 0.0;
  if (up > 0.0) {
    // Pressed downwind by the gust over it, fluttering about that; a lawn's short blades
    // stiffer than a meadow's.
    float gust = clamp(windGust(tuftRoot.xz), -2.0, 2.0);
    float push = uWind.z * (0.2 + 0.6 * smoothstep(-1.2, 1.5, gust));
    // Downwind, each tuft a little out of step with its neighbours.
    float wave = sin(uWind.w - dot(tuftRoot.xz, uWind.xy) * ${glslFloat(2 * Math.PI / WAVE.length)} + tuftShape.y * 1.5 + position.y * 2.0);
    float bend = (push + wave * (${glslFloat(WAVE.still)} + ${glslFloat(WAVE.wind)} * uWind.z)) * mix(0.3, 1.0, smoothstep(0.04, 0.5, height));
    // Bent further than this its tip would come out under its root.
    bend = clamp(bend * uGrassLook.z, ${glslFloat(-MOST_BEND)}, ${glslFloat(MOST_BEND)});
    vec2 aside = tuftRoot.xz - uGrassBody;
    float parted = 1.0 - smoothstep(${glslFloat(PARTED.full)}, ${glslFloat(PARTED.none)}, length(aside));
    // Over by the square of the way up, so it curves.
    at += (lean + uWind.xy * bend + aside / max(length(aside), 0.05) * parted) * height * up * up;
    // A bent blade is shorter, not longer: its tip comes down as it goes over.
    lift = position.y * height * up * (1.0 - 0.45 * bend * bend * up) * (1.0 - 0.75 * parted * up);
    light = (up < 1.0 ? vec3(${MIDDLE_LIGHT.map(glslFloat).join(', ')}) : vec3(${TIP_LIGHT.map(glslFloat).join(', ')})) * (1.0 + up * ${glslFloat(GUST_SHEEN)} * max(gust + wave, 0.0) * uWind.z * min(uGrassLook.z, 1.0));
  }
  transformed = vec3(at.x, tuftRoot.y - ${glslFloat(ROOT_SINK)} * uGrassSize + lift, at.y);
  // Folded away, it draws nothing: a tuft gathered for a step the camera has not taken yet.
  vGrassColor = grow > 0.0 ? groundLight(tuftRoot, tuftTint * tuftTint) * max(mix(vec3(1.0), light, contrast), 0.0) : vec3(0.0);
}
`;

export interface GrassUniforms {
  [name: string]: THREE.IUniform;
  uSurfaceNoise: THREE.IUniform<THREE.Texture>;
  /** The reach, as grassShare takes it: the size, and what is left of it at the quality. */
  uGrassReach: THREE.IUniform<number>;
  /** GrassPatches.setSize. */
  /** Metres out to which all of it stands (GrassPatches.full). */
  uGrassFull: THREE.IUniform<number>;
  uGrassSize: THREE.IUniform<number>;
  /** GrassLook's height, width, wind and contrast. */
  uGrassLook: THREE.IUniform<THREE.Vector4>;
  /** Where the player stands: x and z. */
  uGrassBody: THREE.IUniform<THREE.Vector2>;
  /** The middle of the grass: the player, or the camera. */
  uGrassMiddle: THREE.IUniform<THREE.Vector2>;
  /** The world's wind (render/wind.ts), but on a clock of the grass's own speed. */
  uWind: THREE.IUniform<THREE.Vector4>;
  uWindDrift: THREE.IUniform<THREE.Vector2>;
}

/** The light is in already, so this is only what every pixel of the scene ends on. */
const TUFT_FRAGMENT = /* glsl */ `
varying vec3 vGrassColor;
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(vGrassColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

/** Draws the tufts. One of three's own lit materials underneath, for the lights, the shadow
 * maps and the fog it is handed each frame. */
export function createGrassTuftMaterial(uniforms: GrassUniforms, lampPools: LampLightUniforms): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, lampPools, GROUND_LIGHT_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <shadowmap_pars_vertex>', `#include <shadowmap_pars_vertex>\n${TUFT_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', TUFT_VERTEX);
    shader.fragmentShader = TUFT_FRAGMENT;
  };
  material.customProgramCacheKey = () => 'grassTufts';
  return material;
}

/** One tuft, and the instances' buffers over what grassPatches.ts gathers. */
export function createGrassTuftGeometry(patches: Pick<GrassPatches, 'out'>): THREE.InstancedBufferGeometry {
  const vertices = BLADES.length * CORNERS.length;
  const positions = new Float32Array(vertices * 3);
  const reaches = new Float32Array(vertices * 2);
  const places = new Float32Array(vertices * 2);
  BLADES.forEach(({ lean, out, over, height, width }, blade) => {
    const x = Math.cos(lean);
    const z = Math.sin(lean);
    CORNERS.forEach(([up, across], corner) => {
      const at = blade * CORNERS.length + corner;
      positions.set([x * out, height, z * out], at * 3);
      reaches.set([x * over, z * over], at * 2);
      places.set([up, across * width], at * 2);
    });
  });
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(BLADES.flatMap((_, blade) => FACES.map((corner) => blade * CORNERS.length + corner)));
  const position = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', position);
  // Three takes a lit geometry with no normals to be flat-shaded, another program. Nothing reads
  // this, so it is the positions' own buffer.
  geometry.setAttribute('normal', position);
  geometry.setAttribute('bladeReach', new THREE.BufferAttribute(reaches, 2));
  geometry.setAttribute('bladeCorner', new THREE.BufferAttribute(places, 2));
  const { roots, shapes, tints } = patches.out;
  geometry.setAttribute('tuftRoot', new THREE.InstancedBufferAttribute(roots, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('tuftShape', new THREE.InstancedBufferAttribute(shapes, 4, true).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('tuftTint', new THREE.InstancedBufferAttribute(tints, 4, true).setUsage(THREE.DynamicDrawUsage));
  geometry.instanceCount = 0;
  // Only what is in view is ever in it.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return geometry;
}

const INSTANCED = ['tuftRoot', 'tuftShape', 'tuftTint'] as const;

export type GrassOrigin = 'player' | 'camera';

/** What the player sets of the grass, each number 1 as it was made. */
export interface GrassLook {
  /** The circle, the blades and the ground between them, all together. */
  grassSize: number;
  /** How far out it goes, with the blades as they are. */
  grassArea: number;
  /** What it stands round. The camera is some metres behind the player, so a small circle round
   * it is out of the picture. */
  grassOrigin: GrassOrigin;
  /** How tall the blades are, for their size. */
  grassHeight: number;
  /** How many stand on the same ground. */
  grassDensity: number;
  /** How broad a blade is. */
  grassWidth: number;
  /** How far the wind bends it. */
  grassWind: number;
  /** How fast the wind goes through it. */
  grassWindSpeed: number;
  /** How much darker its root and lighter its tip are than the ground. */
  grassContrast: number;
}

export interface GrassLayer {
  /** Outside every rebuild, like the skyline. */
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertMaterial>;
  /** What grows where, from a new build; null for none. */
  setGround(ground: GrassGround | null): void;
  /** The same ground, asked again: something it reads (the pavements) has changed. */
  refresh(): void;
  /** Where the player is: the grass stands round them, and parts at their feet. */
  setFocus(x: number, z: number): void;
  /** Whether the player walks: in a vehicle or on a horse there is no grass round them, which
   * would only be hidden under it (leonel, 2026-12-27: "only while on foot"). */
  setOnFoot(onFoot: boolean): void;
  /** Nothing is rebuilt: at most it is planted again, in a few frames, so a slider can be
   * dragged. */
  setLook(look: GrassLook): void;
  /** The animation clock (setAnimationTime's). */
  setTime(seconds: number): void;
  /** Plants what has come within reach, for up to `budgetMs`. */
  plant(budgetMs: number): void;
  /** Has the tufts `camera` sees drawn, `reach` (0..1) of the way out. Before every render,
   * once three has placed it. */
  look(camera: THREE.Camera, reach: number): void;
  setEnabled(enabled: boolean): void;
  /** Patches in reach not planted yet. */
  pending(): number;
  dispose(): void;
}

export function createGrassLayer(lampPools: LampLightUniforms): GrassLayer {
  // Not before the first time it is on: a megabyte and a half, for a tier that has none.
  let patches: GrassPatches | null = null;
  const uniforms: GrassUniforms = {
    uSurfaceNoise: { value: getSurfaceNoise() },
    uGrassReach: { value: 1 },
    uGrassFull: { value: GRASS_FULL },
    uGrassSize: { value: 1 },
    uGrassLook: { value: new THREE.Vector4(1, 1, 1, 1) },
    uGrassBody: { value: new THREE.Vector2(Infinity, Infinity) },
    uGrassMiddle: { value: new THREE.Vector2(Infinity, Infinity) },
    uWind: { value: new THREE.Vector4(1, 0, 0, 0) },
    uWindDrift: { value: new THREE.Vector2() },
  };
  const mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), createGrassTuftMaterial(uniforms, lampPools));
  mesh.name = 'world:grass';
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.raycast = () => {};
  mesh.visible = false;
  let ground: GrassGround | null = null;
  let enabled = false;
  let walking = true;
  /** When they last got on or off, seconds: the grass goes and comes over GETTING_OFF. */
  let since = -Infinity;
  const eye = new THREE.Vector3(0, -Infinity, 0);
  let density = 1;
  let area = 1;
  let origin: GrassOrigin = 'player';
  let clock = 0;
  let windSpeed = 1;
  const blow = () => {
    const { direction, strength, flutter, drift } = windAt(clock * windSpeed);
    uniforms.uWind.value.set(direction.x, direction.z, strength, flutter);
    uniforms.uWindDrift.value.set(drift.x, drift.z);
  };
  blow();
  /** Where the grass is round, for a camera at `eye`. */
  const middle = () => (origin === 'camera' ? uniforms.uGrassMiddle.value.set(eye.x, eye.z) : uniforms.uGrassMiddle.value.copy(uniforms.uGrassBody.value));
  const grow = () => {
    patches?.setSize(uniforms.uGrassSize.value);
    patches?.setArea(area);
    patches?.setGrowth(density, uniforms.uGrassLook.value.x);
  };

  return {
    mesh,
    setGround(next) {
      ground = next;
      if (enabled) patches?.setGround(next);
    },
    refresh() {
      if (enabled && ground) patches?.setGround(ground);
    },
    setFocus(x, z) {
      uniforms.uGrassBody.value.set(x, z);
    },
    setOnFoot(onFoot) {
      if (onFoot === walking) return;
      walking = onFoot;
      since = performance.now() / 1000;
    },
    setLook(look) {
      density = look.grassDensity;
      area = look.grassArea;
      origin = look.grassOrigin;
      windSpeed = look.grassWindSpeed;
      blow();
      uniforms.uGrassSize.value = look.grassSize;
      uniforms.uGrassLook.value.set(look.grassHeight, look.grassWidth, look.grassWind, look.grassContrast);
      grow();
    },
    setTime(seconds) {
      clock = seconds;
      blow();
    },
    plant(budgetMs) {
      if (!enabled || !patches || !walking) return;
      const body = middle();
      patches.plant(body.x, eye.y, body.y, budgetMs);
    },
    look(camera, reach) {
      if (!enabled || !patches) return;
      eye.setFromMatrixPosition(camera.matrixWorld);
      const body = middle();
      const now = performance.now() / 1000;
      const gone = Math.min(1, (now - since) / GETTING_OFF);
      const gathered = patches.gather(camera, body.x, body.y, reach * (walking ? gone : 1 - gone), now);
      uniforms.uGrassReach.value = patches.reach();
      uniforms.uGrassFull.value = patches.full();
      if (!gathered) return;
      const count = patches.drawn();
      const { geometry } = mesh;
      geometry.instanceCount = count;
      mesh.visible = count > 0;
      if (!count) return;
      for (const name of INSTANCED) {
        const attribute = geometry.getAttribute(name) as THREE.InstancedBufferAttribute;
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    },
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      if (next && !patches) {
        patches = createGrassPatches();
        grow();
        mesh.geometry.dispose();
        mesh.geometry = createGrassTuftGeometry(patches);
      }
      if (!next) mesh.visible = false;
      patches?.setGround(next ? ground : null);
    },
    pending: () => (enabled && patches ? patches.pending() : 0),
    dispose() {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
    },
  };
}
