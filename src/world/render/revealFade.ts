/**
 * The fade-in of buildings, roads and props as they first appear.
 *
 * Without it a freshly built street, a block of facades or a row of lamps popped into the
 * view in one frame, mid-shot, every time the streamed world caught up with the player.
 *
 * The fade cannot be a uniform per mesh: the world's materials are shared (the facade
 * shaders for the world's lifetime), and three.js uploads a built-in material's uniforms
 * only when the material changes between draws, so a value set per object is not seen by
 * the next object drawn with the same material. Instead the world is cut into cells, and
 * a small wrapping texture keeps, per cell and per kind (a channel each for buildings,
 * roads, props and what is planted), the moment something of that kind first appeared there. A patched
 * material dissolves in by an ordered dither over REVEAL_SECONDS from that moment.
 *
 * Because the moment is per cell and kept, a rebuild of what is already on screen (the
 * world rebuilds every few seconds) finds its cells long revealed and draws whole: only
 * ground the player has not seen this kind of thing on before fades. What is drawn is a
 * pure function of the clock (`setRevealTime`) and the map, never of frame count.
 *
 * The map wraps: a cell REVEAL_MAP_EXTENT metres away shares a texel, and so a cell first
 * seen there may draw whole at once. At this extent that is beyond the sight line, and an
 * early whole draw is only the old pop, never a hole.
 */
import * as THREE from 'three';

/** `planted` is the lamps: they come in one by one after the rest of the street's props
 * (propArrivals.ts), over ground those have already marked as seen. The trees never fade: they
 * are to be there as soon as they can. */
export type RevealKind = 'buildings' | 'roads' | 'props' | 'planted';

/** Seconds a cell takes to dissolve in. Long enough to read as a gentle fade at driving
 * speed or on initial reveal, short enough that a walker never waits on it. */
const REVEAL_SECONDS = 1.2;
/** Metres a cell of the map covers: a street block, so a fade reads as the block arriving. */
export const REVEAL_CELL_SIZE = 32;
/** Cells along a side of the wrapping map. */
export const REVEAL_MAP_CELLS = 128;
const REVEAL_MAP_EXTENT = REVEAL_CELL_SIZE * REVEAL_MAP_CELLS;

const CHANNEL: Record<RevealKind, number> = { buildings: 0, roads: 1, props: 2, planted: 3 };
/** A texel no one has marked: revealed since before the clock began, so drawn whole. */
const NEVER = -1e6;

export interface RevealFade {
  readonly uniforms: {
    uRevealMap: { value: THREE.DataTexture };
    uRevealNow: { value: number };
  };
  /** Advances the fade's clock, seconds. */
  setTime(seconds: number): void;
  /** Starts the fade, from now, of every cell the circle touches that has never had
   * anything of this kind; cells that have keep their moment. */
  markCircle(kind: RevealKind, x: number, z: number, radius: number): void;
  /** Patches a material once so it fades as `kind`; materials already patched are left. */
  patch(material: THREE.Material, kind: RevealKind): void;
  /** Patches every material under `root` by the kind its name says, without marking: for a
   * staged build, so the shader warm-up compiles the program that will draw it. */
  prepare(root: THREE.Object3D): void;
  /** Patches as `prepare` does and marks the cells its meshes cover: for what has just been
   * swapped in. Meshes marked before are skipped, so a world swapped in again costs a walk,
   * not a second mark. */
  reveal(root: THREE.Object3D): void;
  /** Off: everything draws whole, as before the fade. */
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

/** What kind a world object's name makes it, or null for what never fades (the ground,
 * water, the sky, and decals). Includes sidewalks, platform markings and skyline so
 * arriving tiles and layers dissolve in smoothly rather than snapping. */
export function revealKindOf(name: string): RevealKind | null {
  if (!name.startsWith('world:')) return null;
  const head = name.slice(6);
  if (/^(buildings|roofs?|rooftop|plinths|building-plinths|neon-signs|skyline)(:|$)/.test(head)) return 'buildings';
  if (/^(roads|road-surface|pavements|rails|rail-sleepers|tunnels|stairs|bridge-piers|platform-markings)(:|$)/.test(head)) return 'roads';
  if (/^street-lights(:|$)/.test(head)) return 'planted';
  if (/^(street-furniture|objects|bus-stops|mailboxes|traffic-lights|no-signs|parked-cars|pitch-props)(:|$)/.test(head)) return 'props';
  return null;
}

const REVEAL_PARS_GLSL = `
  uniform sampler2D uRevealMap;
  uniform float uRevealNow;
  varying vec2 vRevealXZ;
  float revealBayer4(vec2 fragCoord) {
    ivec2 cell = ivec2(mod(fragCoord, 4.0));
    const float threshold[16] = float[16](
      0.0, 8.0, 2.0, 10.0,
      12.0, 4.0, 14.0, 6.0,
      3.0, 11.0, 1.0, 9.0,
      15.0, 7.0, 13.0, 5.0
    );
    return (threshold[cell.x + cell.y * 4] + 0.5) / 16.0;
  }
`;

function revealFragment(channel: number): string {
  const component = ['r', 'g', 'b', 'a'][channel];
  return `
  {
    vec2 revealUv = fract(vRevealXZ / ${REVEAL_MAP_EXTENT.toFixed(1)});
    float revealAge = uRevealNow - texture(uRevealMap, revealUv).${component};
    if (revealAge < ${REVEAL_SECONDS.toFixed(3)}) {
      float revealShown = clamp(revealAge / ${REVEAL_SECONDS.toFixed(3)}, 0.0, 1.0);
      // Offset from lodFade's and the retro look's phase, so the three dithers do not
      // line up into one coarse pattern.
      if (revealShown <= revealBayer4(gl_FragCoord.xy + vec2(1.0, 3.0))) discard;
    }
  }
`;
}

const REVEAL_VERTEX = `
  #ifdef USE_INSTANCING
    vRevealXZ = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xz;
  #else
    vRevealXZ = (modelMatrix * vec4(position, 1.0)).xz;
  #endif
`;

/** Puts `code` first in a shader's main(), or returns null if it has none to find. */
function intoMain(source: string, code: string): string | null {
  const match = /void\s+main\s*\(\s*(void)?\s*\)\s*\{/.exec(source);
  if (!match) return null;
  const at = match.index + match[0].length;
  return `${source.slice(0, at)}\n${code}\n${source.slice(at)}`;
}

/** Declares `code` before main(), so it reaches custom shaders with no `#include <common>`. */
function beforeMain(source: string, code: string): string {
  const match = /void\s+main\s*\(/.exec(source);
  if (!match) return source;
  return `${source.slice(0, match.index)}${code}\n${source.slice(match.index)}`;
}

export function createRevealFade(): RevealFade {
  const data = new Float32Array(REVEAL_MAP_CELLS * REVEAL_MAP_CELLS * 4).fill(NEVER);
  const texture = new THREE.DataTexture(data, REVEAL_MAP_CELLS, REVEAL_MAP_CELLS, THREE.RGBAFormat, THREE.FloatType);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const uniforms = { uRevealMap: { value: texture }, uRevealNow: { value: 0 } };
  const patched = new WeakSet<THREE.Material>();
  const seen = new WeakSet<THREE.Object3D>();
  let now = 0;
  let enabled = true;
  const sphere = new THREE.Sphere();

  /** Patches a mesh's materials by its kind, and returns the kind (null: never fades). */
  const patchMesh = (object: THREE.Mesh): RevealKind | null => {
    // The lamps' glow comes up by itself (lampHalos.ts).
    if (object.name === 'world:street-lights:halos') return null;
    let kind: RevealKind | null = null;
    for (let at: THREE.Object3D | null = object; at && !kind; at = at.parent) kind = revealKindOf(at.name);
    if (!kind) return null;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      // A raw shader declares everything itself, and a second declaration breaks it.
      if (material instanceof THREE.RawShaderMaterial) continue;
      fade.patch(material, kind);
    }
    return kind;
  };

  const wrap = (cell: number) => ((cell % REVEAL_MAP_CELLS) + REVEAL_MAP_CELLS) % REVEAL_MAP_CELLS;

  const fade: RevealFade = {
    uniforms,
    setTime(seconds) {
      now = seconds;
      uniforms.uRevealNow.value = seconds;
    },
    markCircle(kind, x, z, radius) {
      if (!enabled) return;
      const channel = CHANNEL[kind];
      const reach = Math.min(radius, REVEAL_MAP_EXTENT / 2);
      const minX = Math.floor((x - reach) / REVEAL_CELL_SIZE);
      const maxX = Math.floor((x + reach) / REVEAL_CELL_SIZE);
      const minZ = Math.floor((z - reach) / REVEAL_CELL_SIZE);
      const maxZ = Math.floor((z + reach) / REVEAL_CELL_SIZE);
      let changed = false;
      for (let cz = minZ; cz <= maxZ; cz += 1) {
        // The texture's v runs with z (fract(z / extent)), its rows with v.
        const row = wrap(cz) * REVEAL_MAP_CELLS;
        for (let cx = minX; cx <= maxX; cx += 1) {
          const at = (row + wrap(cx)) * 4 + channel;
          if (data[at] !== NEVER) continue;
          data[at] = now;
          changed = true;
        }
      }
      if (changed) texture.needsUpdate = true;
    },
    patch(material, kind) {
      if (patched.has(material)) return;
      patched.add(material);
      const channel = CHANNEL[kind];
      const before = material.onBeforeCompile.bind(material);
      const key = material.customProgramCacheKey.bind(material);
      material.onBeforeCompile = (shader, renderer) => {
        before(shader, renderer);
        const vertex = intoMain(beforeMain(shader.vertexShader, 'varying vec2 vRevealXZ;'), REVEAL_VERTEX);
        const fragment = intoMain(beforeMain(shader.fragmentShader, REVEAL_PARS_GLSL), revealFragment(channel));
        // A shader with no main to find (a raw one) is drawn as it was: whole at once.
        if (!vertex || !fragment) return;
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = vertex;
        shader.fragmentShader = fragment;
      };
      material.customProgramCacheKey = () => `${key()}|reveal${channel}`;
      material.needsUpdate = true;
    },
    prepare(root) {
      if (!enabled) return;
      root.traverse((object) => {
        if (object instanceof THREE.Mesh) patchMesh(object);
      });
    },
    reveal(root) {
      root.traverse((object) => {
        if (seen.has(object)) return;
        seen.add(object);
        if (!(object instanceof THREE.Mesh) || !enabled) return;
        const kind = patchMesh(object);
        if (!kind) return;
        if (object instanceof THREE.InstancedMesh) {
          if (!object.boundingSphere) object.computeBoundingSphere();
          sphere.copy(object.boundingSphere!);
        } else {
          if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
          sphere.copy(object.geometry.boundingSphere!);
        }
        object.updateWorldMatrix(true, false);
        sphere.applyMatrix4(object.matrixWorld);
        if (Number.isFinite(sphere.radius) && sphere.radius >= 0) fade.markCircle(kind, sphere.center.x, sphere.center.z, sphere.radius);
      });
    },
    setEnabled(next) {
      enabled = next;
    },
    dispose() {
      texture.dispose();
    },
  };
  return fade;
}
