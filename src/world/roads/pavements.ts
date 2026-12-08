/**
 * Which streets have a pavement and how wide, and the paving it is drawn in.
 *
 * The pavement itself is the sidewalk the road surface plan grows round the carriageway
 * (roadSurface.ts's planTileSidewalk, laid by sidewalks.ts). Only where one belongs, which
 * is what keeps it from turning every road into a trench: along a street rather than a
 * footway or a motorway, on the ground, and where the ground is built up (groundTone.ts'
 * density).
 */
import * as THREE from 'three';

import { withGroundSurfacePull } from '@/world/render/depthBias';
import type { WorldRoad } from '@/world/types';
import { KERB_STONE_WIDTH } from './sidewalks';
import { getRoadFamily, getRoadStyleKey, PAVING_SLAB, PIER_KIND } from './roadStyle';

/** Paving out from the kerb: expanded so street edges meet building lines naturally
 * without leaving awkward thin strips of ground between sidewalk and facade. */
export const PAVEMENT_WIDTH = 5.8;
/** A main road's pavement, generously sized for avenues and commercial frontages. */
export const MAJOR_PAVEMENT_WIDTH = 8.0;
/** A living street's or a service road's pavement. */
export const NARROW_PAVEMENT_WIDTH = 3.2;
/** A service road at most this wide is a driveway or a car park's entrance: it has no
 * pavement of its own. */
export const DRIVEWAY_MAX_WIDTH = 6;
/** The built-up density (groundTone.ts) under which a street has a verge, not a pavement. */
export const PAVEMENT_MIN_DENSITY = 0.12;

/** A road that gets pavements: a street on the ground, not a path, a pier or a motorway. */
export function takesPavement(road: WorldRoad): boolean {
  if (road.structure === 'tunnel' || road.structure === 'bridge') return false;
  if (isDriveway(road)) return false;
  if ((road.layer ?? 0) !== 0) return false;
  if (road.kind === PIER_KIND || road.points.length < 2) return false;
  return getRoadFamily(road.kind) !== 'path' && getRoadStyleKey(road.kind) !== 'highway';
}

/** A narrow service road: a driveway, with no pavement of its own. */
/**
 * Whether a street carried on a deck has a sidewalk along it there (bridgeDecks.ts): the
 * streets `takesPavement` gives one on the ground, bridges and their layer included. Not a
 * tunnel, which has no deck to lay one on.
 */
export function takesDeckSidewalk(road: WorldRoad): boolean {
  if (road.structure === 'tunnel' || isDriveway(road)) return false;
  if (road.kind === PIER_KIND || road.points.length < 2) return false;
  return getRoadFamily(road.kind) !== 'path' && getRoadStyleKey(road.kind) !== 'highway';
}

export function isDriveway(road: WorldRoad): boolean {
  return road.kind === 'service' && road.width <= DRIVEWAY_MAX_WIDTH;
}

/** The pavement's own width beside `road`, by its class. */
export function pavementWidthFor(road: WorldRoad): number {
  if (getRoadFamily(road.kind) === 'major') return MAJOR_PAVEMENT_WIDTH;
  if (road.kind === 'living_street' || road.kind === 'service') return NARROW_PAVEMENT_WIDTH;
  return PAVEMENT_WIDTH;
}

/** Concrete slabs, square, metres: the paved footways' own (roadStyle.ts), so a footway
 * carries the pavement's joints on. */
const SLAB = PAVING_SLAB;
/** Granite kerb stones, metres along. */
const KERB_STONE_LENGTH = 1.2;

/** Metres across one patch of the paving's weathering. */
const WEATHER_PATCH = 23;
/** How far behind the kerb stone the grit against it reaches. */
const KERB_GRIME = 0.35;

/** Tactile warning paving behind a dropped kerb: this deep, in studs this far apart. */
const TACTILE_DEPTH = 0.6;
const TACTILE_PITCH = 0.1;

const PAVING_VERTEX_PARS = /* glsl */ `
attribute vec3 aPave;
attribute float aPaveTactile;
attribute float aPaveBlend;
varying vec3 vPave;
varying float vPaveTactile;
varying float vPaveBlend;
varying vec2 vPaveWorld;
`;
const PAVING_FRAGMENT_PARS = /* glsl */ `
varying vec3 vPave;
varying float vPaveTactile;
varying float vPaveBlend;
varying vec2 vPaveWorld;
uniform vec3 uPavingColor;
uniform vec3 uTactileColor;
uniform vec3 uKerbColor;
uniform vec3 uEdgeColor;
uniform vec3 uVergeColor;
float pavingHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// Smooth value noise, for weathering that varies gently across blocks rather than slab to slab.
float pavingNoise(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 blend = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(pavingHash(cell), pavingHash(cell + vec2(1.0, 0.0)), blend.x),
    mix(pavingHash(cell + vec2(0.0, 1.0)), pavingHash(cell + vec2(1.0, 1.0)), blend.x),
    blend.y
  );
}
// 1 on a joint every 'period' metres of 'coord', 0 off it. Faded out once a pixel spans
// more than a few centimetres of it: the lines alias to a shimmer long before they vanish.
float pavingJoint(float coord, float period, float halfWidth) {
  float distance = abs(fract(coord / period + 0.5) - 0.5) * period;
  float blur = fwidth(coord);
  return (1.0 - smoothstep(halfWidth, halfWidth + blur, distance)) * (1.0 - smoothstep(0.02, 0.09, blur));
}
`;
const PAVING_FRAGMENT = /* glsl */ `
{
  vec3 pavingTint;
  float behind = vPave.y - ${KERB_STONE_WIDTH.toFixed(2)};
  // One coherent world-space XZ frame for all sidewalks, plazas and corners so slabs never
  // warp or flip across intersections or triangles.
  vec2 slabFrame = vPaveWorld;
  if (vPave.z < 0.5) {
    float edgeFade = smoothstep(0.35, 1.0, vPaveBlend);
    vec2 slab = floor(slabFrame / ${SLAB.toFixed(2)});
    float tone = 0.97 + pavingHash(slab) * 0.05;
    float joint = max(pavingJoint(slabFrame.x, ${SLAB.toFixed(2)}, 0.005), pavingJoint(slabFrame.y, ${SLAB.toFixed(2)}, 0.005));
    pavingTint = uPavingColor * mix(tone, 1.0, edgeFade) * (1.0 - 0.10 * joint * (1.0 - edgeFade));
    // Gentle large-scale concrete weathering and subtle kerb grime.
    pavingTint *= 0.96 + pavingNoise(vPaveWorld / ${WEATHER_PATCH.toFixed(1)}) * 0.08;
    pavingTint *= 1.0 - 0.04 * (1.0 - smoothstep(0.0, ${KERB_GRIME.toFixed(2)}, behind)) * (1.0 - edgeFade);
    // Tactile warning paving where a path meets the street: a light band of studs right
    // behind the kerb stone, the studs fading to the band's flat tone with distance.
    float tactile = smoothstep(0.9, 0.98, vPaveTactile) * step(0.0, behind) * step(behind, ${TACTILE_DEPTH.toFixed(2)});
    if (tactile > 0.0) {
      vec2 cell = fract(slabFrame / ${TACTILE_PITCH.toFixed(2)}) - 0.5;
      float blur = max(fwidth(slabFrame.x), fwidth(slabFrame.y)) / ${TACTILE_PITCH.toFixed(2)};
      float stud = (1.0 - smoothstep(0.22, 0.22 + blur, length(cell))) * (1.0 - smoothstep(0.15, 0.4, blur));
      pavingTint = mix(pavingTint, uTactileColor * (1.0 - 0.14 * stud), tactile);
    }
    pavingTint = mix(pavingTint, uVergeColor, edgeFade * 0.45);
  } else if (vPave.z < 1.5) {
    float stone = floor(vPave.x / ${KERB_STONE_LENGTH.toFixed(2)});
    float tone = 0.95 + pavingHash(vec2(stone, 17.0)) * 0.10;
    float joint = pavingJoint(vPave.x, ${KERB_STONE_LENGTH.toFixed(2)}, 0.005);
    pavingTint = uKerbColor * tone * (1.0 - 0.18 * joint);
  } else {
    pavingTint = uEdgeColor;
  }
  diffuseColor.rgb *= pavingTint;
}
`;

/** The paving's colours, sRGB: weathered concrete slabs, a subtly lighter granite kerb,
 * the back edging, and a soft verge-blend tone so sidewalk edges sit naturally in ground. */
const PAVING_COLOR = 0x7a7872;
const KERB_COLOR = 0x8b8983;
const EDGE_COLOR = 0x74746e;
/** Soft verge tone that the outer edge blends toward where paving meets ground. */
const VERGE_BLEND_COLOR = 0x7d8076;
/** Tactile paving: a shade paler than the slabs, as Stockholm's studded warning slabs are;
 * paler still, it read as a white bar painted along the kerb. */
const TACTILE_COLOR = 0x928f88;

/**
 * Lays the paving's slabs, the kerb stones and their joints onto a MeshStandardMaterial or
 * a MeshLambertMaterial (white, so the tint is the colour), after whatever it already does before compiling.
 * Procedural rather than a texture: laid in world XZ so sidewalks, plazas and paved
 * footways share one coherent non-warping texture that fades cleanly with pixel footprint.
 */
export function withPavingPattern<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(material: T): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const uniforms = {
    uPavingColor: { value: new THREE.Color(PAVING_COLOR) },
    uKerbColor: { value: new THREE.Color(KERB_COLOR) },
    uEdgeColor: { value: new THREE.Color(EDGE_COLOR) },
    uVergeColor: { value: new THREE.Color(VERGE_BLEND_COLOR) },
    uTactileColor: { value: new THREE.Color(TACTILE_COLOR) },
  };
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PAVING_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPave = aPave;\nvPaveTactile = aPaveTactile;\nvPaveBlend = aPaveBlend;\nvPaveWorld = (modelMatrix * vec4(transformed, 1.0)).xz;');
    // The road surface's own pull, so the kerb and the road beside it are still ordered
    // by where they are, and the paving is as clear of the ground under it as the road is.
    shader.vertexShader = withGroundSurfacePull(shader.vertexShader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PAVING_FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PAVING_FRAGMENT}`);
  };
  material.customProgramCacheKey = () => `${key()}|paving`;
  return material;
}
