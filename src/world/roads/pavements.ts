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

/** Paving out from the kerb. A street's pavement is 2-3m; drawn wider, since the block
 * behind it is usually a lawn up to the house fronts rather than a garden wall. */
export const PAVEMENT_WIDTH = 4.4;
/** A main road's pavement: the same 2.4m along a primary through Södermalm as along a
 * cul-de-sac read as a suburb's pavement on a city avenue. */
export const MAJOR_PAVEMENT_WIDTH = 6.2;
/** A living street's or a service road's: a footway's width, beside little traffic. */
export const NARROW_PAVEMENT_WIDTH = 2;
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
varying vec3 vPave;
varying float vPaveTactile;
varying vec2 vPaveWorld;
`;
const PAVING_FRAGMENT_PARS = /* glsl */ `
varying vec3 vPave;
varying float vPaveTactile;
varying vec2 vPaveWorld;
uniform vec3 uPavingColor;
uniform vec3 uTactileColor;
uniform vec3 uKerbColor;
uniform vec3 uEdgeColor;
float pavingHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}
// Smooth value noise, for weathering that varies from street to street rather than slab
// to slab.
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
  // The slabs' frame: metres along the kerb and behind it, so their rows run with the
  // kerb round its bends; square to the world, slabs ran diagonally down every street that
  // does not. A triangle with a corner out of any kerb's reach (marked -1, sidewalks.ts)
  // has no along-the-kerb coordinate to interpolate and is laid square to the world.
  // A triangle whose corners were placed along different kerbs (a square between two
  // streets) interpolates a coordinate that runs metres per metre across it: laid square to
  // the world too, where along a kerb or round its corner it runs one for one at most.
  // Outside the branch below: derivatives are undefined in non-uniform control flow.
  float alongRate = length(vec2(dFdx(vPave.x), dFdy(vPave.x)));
  float worldRate = max(length(dFdx(vPaveWorld)), length(dFdy(vPaveWorld)));
  vec2 slabFrame = vPave.z > -0.001 && alongRate < 1.5 * worldRate + 1e-4 ? vec2(vPave.x, behind) : vPaveWorld;
  if (vPave.z < 0.5) {
    vec2 slab = floor(slabFrame / ${SLAB.toFixed(2)});
    float tone = 0.95 + pavingHash(slab) * 0.08;
    float joint = max(pavingJoint(slabFrame.x, ${SLAB.toFixed(2)}, 0.006), pavingJoint(slabFrame.y, ${SLAB.toFixed(2)}, 0.006));
    pavingTint = uPavingColor * tone * (1.0 - 0.2 * joint);
    // Weathering in patches tens of metres across: one street's slabs newer than the next
    // block's, where every pavement in the city had been the one same grey.
    float weather = pavingNoise(vPaveWorld / ${WEATHER_PATCH.toFixed(1)});
    pavingTint *= 0.94 + weather * 0.12;
    // Grit washed against the kerb stone, as on the road side of it.
    pavingTint *= 1.0 - 0.07 * (1.0 - smoothstep(0.0, ${KERB_GRIME.toFixed(2)}, behind));
    // Subtle organic moss/earth tint along the far back edge where slabs meet grass verges.
    float backVerge = smoothstep(2.4, 4.2, behind) * (0.4 + 0.6 * weather);
    pavingTint = mix(pavingTint, pavingTint * vec3(0.86, 0.91, 0.80), backVerge * 0.35);
    // Tactile warning paving where a path meets the street: a light band of studs right
    // behind the kerb stone, the studs fading to the band's flat tone with distance.
    float tactile = smoothstep(0.9, 0.98, vPaveTactile) * step(0.0, behind) * step(behind, ${TACTILE_DEPTH.toFixed(2)});
    if (tactile > 0.0) {
      vec2 cell = fract(vec2(slabFrame.x, behind) / ${TACTILE_PITCH.toFixed(2)}) - 0.5;
      float blur = max(fwidth(slabFrame.x), fwidth(behind)) / ${TACTILE_PITCH.toFixed(2)};
      float stud = (1.0 - smoothstep(0.22, 0.22 + blur, length(cell))) * (1.0 - smoothstep(0.15, 0.4, blur));
      pavingTint = mix(pavingTint, uTactileColor * (1.0 - 0.18 * stud), tactile);
    }
  } else if (vPave.z < 1.5) {
    float stone = floor(vPave.x / ${KERB_STONE_LENGTH.toFixed(2)});
    float tone = 0.93 + pavingHash(vec2(stone, 17.0)) * 0.14;
    float joint = pavingJoint(vPave.x, ${KERB_STONE_LENGTH.toFixed(2)}, 0.005);
    pavingTint = uKerbColor * tone * (1.0 - 0.25 * joint);
  } else {
    pavingTint = uEdgeColor;
  }
  diffuseColor.rgb *= pavingTint;
}
`;

/** The paving's colours, sRGB: weathered concrete slabs, a lighter granite kerb, and the
 * concrete edging along the back. Understated on purpose: from the street the kerb's line
 * and the paving's grain should read, not a pattern. The edging was earth-dark at first,
 * and down a bank it drew a black seam along every pavement. */
const PAVING_COLOR = 0x76746e;
const KERB_COLOR = 0x8f8d88;
const EDGE_COLOR = 0x6b6862;
/** Tactile paving: a shade paler than the slabs, as Stockholm's studded warning slabs are;
 * paler still, it read as a white bar painted along the kerb. */
const TACTILE_COLOR = 0x9a978f;

/**
 * Lays the paving's slabs, the kerb stones and their joints onto a MeshStandardMaterial or
 * a MeshLambertMaterial (white, so the tint is the colour), after whatever it already does before compiling.
 * Procedural rather than a texture: the joints follow `aPave`, metres along the kerb and
 * out from it, so they bend round a curve with the pavement, and they fade with the
 * pixel's footprint instead of aliasing.
 */
export function withPavingPattern<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(material: T): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const uniforms = {
    uPavingColor: { value: new THREE.Color(PAVING_COLOR) },
    uKerbColor: { value: new THREE.Color(KERB_COLOR) },
    uEdgeColor: { value: new THREE.Color(EDGE_COLOR) },
    uTactileColor: { value: new THREE.Color(TACTILE_COLOR) },
  };
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PAVING_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPave = aPave;\nvPaveTactile = aPaveTactile;\nvPaveWorld = (modelMatrix * vec4(transformed, 1.0)).xz;');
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
