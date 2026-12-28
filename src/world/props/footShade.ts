/**
 * The soft dark patch round the foot of whatever stands on the ground: lamp posts, benches,
 * bins and parked cars. Not of houses or bus shelters: leonel had it taken off them (2026-12-26
 * and 27). Trees have their own (createRootShadeInstances).
 *
 * Where a thing meets the ground it keeps the sky's light off it, and dirt gathers that no
 * broom and no rain reaches. The sun's shadow map draws neither: on an overcast day, at noon
 * or in another house's shade, a post ended at the pavement as if cut off and set on top.
 * Darkening it on screen (ambient occlusion) costs every pixel several reads of the depth on
 * every frame; but nothing here moves, so it is known when the street layer is built. One
 * mesh and one draw for all of it, that only takes light away, by day and under a lamp alike.
 *
 * What is knocked over takes its patch with it (`lift`): left behind, it was a dark spot with
 * nothing standing on it. The player's own is lightShadows.ts's, which moves.
 */
import * as THREE from 'three';

import { pullGroundSurface } from '@/world/render/depthBias';
import { LAMP_HALO_RENDER_ORDER } from './lampHalos';
import type { WorldProp } from './propRegistry';

/** What a prop's patch is worked out from. */
export type FootedProp = Pick<WorldProp, 'id' | 'kind' | 'position' | 'yaw' | 'colliders'>;

/** One patch: four corners on the ground, wound to face up, and where each lies about what
 * casts it: `at` metres from the middle of a box of half extents `half`. */
export interface FootPatch {
  /** The id of the prop it lies under. */
  under: string;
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
const PROP_REACH = { least: 0.2, perMetre: 0.06, most: 0.4 } as const;
/** An ad board stands on two thin pillars, and a patch as wide as a lamp's round each read as
 * two dark spots rather than as the board's foot. */
const BOARD_REACH = 0.15;
/** leonel found 0.64 and nearly twice the reach too much (2026-12-26): it should be felt rather
 * than seen. */
const PROP_STRENGTH = 0.42;
/** Feet nearer together than this lie in one patch: two would darken the ground twice. */
const JOINED = 0.35;
/** Bridge railings stand on a deck's edge; a park fence's thin posts would each draw a line, and a goal's nets a frame; trees and shelters are leonel's call. */
const WITHOUT: ReadonlySet<string> = new Set(['railing', 'park-fence', 'goal', 'hoop', 'tree', 'bus-stop']);

/** The most a patch rises or falls across its reach. Steeper is a kerb's edge or a cutting's,
 * and one corner over it would tip the rest of the patch into the pavement. */
const STEEPEST = 0.3;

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
      const reach = prop.kind === 'no-sign' ? BOARD_REACH
        : Math.min(PROP_REACH.most, PROP_REACH.least + foot.height * PROP_REACH.perMetre);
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
      patches.push({ under: prop.id, corners, at, half, reach, strength: PROP_STRENGTH });
    }
  }
  return patches;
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
    ...pullGroundSurface({ vertexShader: VERTEX_SHADER, fragmentShader: FRAGMENT_SHADER }),
    uniforms: { uReach: { value: FURTHEST } },
    transparent: true,
    depthWrite: false,
  });
}

/** Has the patches gone by where the smallest props are, `furnitureDistance` metres off:
 * beyond it a patch would lie there with nothing standing on it. */
export function setFootShadeReach(material: THREE.ShaderMaterial, furnitureDistance: number): void {
  material.uniforms.uReach.value = Math.min(FURTHEST, furnitureDistance);
}

export interface FootShade {
  mesh: THREE.Mesh;
  /** Takes away whatever lies under the prop `id`, for when it is knocked over. */
  lift(id: string): void;
}

/** Every patch as one mesh, or null for none. (x, z) is somewhere near them. */
export function createFootShade(patches: readonly FootPatch[], material: THREE.Material, x: number, z: number): FootShade | null {
  if (!patches.length) return null;
  const originX = Math.round(x / TILE) * TILE;
  const originZ = Math.round(z / TILE) * TILE;
  const position = new Float32Array(patches.length * 12);
  const foot = new Float32Array(patches.length * 16);
  const shade = new Float32Array(patches.length * 8);
  const index = new Uint32Array(patches.length * 6);
  const under = new Map<string, number[]>();
  patches.forEach((patch, which) => {
    patch.corners.forEach((corner, side) => {
      const vertex = which * 4 + side;
      position.set([corner.x - originX, corner.y, corner.z - originZ], vertex * 3);
      foot.set([...patch.at[side], ...patch.half], vertex * 4);
      shade.set([patch.reach, patch.strength], vertex * 2);
    });
    const lying = under.get(patch.under);
    if (lying) lying.push(which);
    else under.set(patch.under, [which]);
    const first = which * 4;
    index.set([first, first + 1, first + 2, first, first + 2, first + 3], which * 6);
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aFoot', new THREE.BufferAttribute(foot, 4));
  const shades = new THREE.BufferAttribute(shade, 2);
  geometry.setAttribute('aShade', shades);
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
  return {
    mesh,
    lift(id) {
      for (const which of under.get(id) ?? []) {
        // No strength at any corner, which the shader draws nothing for.
        for (let vertex = which * 4; vertex < which * 4 + 4; vertex += 1) shades.setY(vertex, 0);
        shades.addUpdateRange(which * 8, 8);
        shades.needsUpdate = true;
      }
      under.delete(id);
    },
  };
}
