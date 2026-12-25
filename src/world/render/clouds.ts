/**
 * Fair-weather clouds for the sky dome (sky.ts): one flat layer of cumulus over the city,
 * read from a noise tile and lit by the hour's key light and sky.
 *
 * Drawn in the dome's own shader rather than as geometry: the dome is already shaded for
 * every pixel of the frame, so a layer costs at most three texture fetches where there is
 * sky and none where there is ground, no draw call, and no sorting against the fog. A texture
 * and not noise worked out per pixel, for the reason getSurfaceNoise gives.
 *
 * The layer hangs in the world, not on the camera, so driving across town moves under it,
 * and drifts as a pure function of the animation clock.
 */
import * as THREE from 'three';

import type { SkyState } from './timeOfDay';

/** Metres up the layer hangs: the base of a summer cumulus. */
export const CLOUD_HEIGHT = 1_300;
/** Metres a tile of the noise covers. It repeats, but a second repeat starts so near the
 * horizon that the haze has it. */
export const CLOUD_TILE = 6_500;
/** The finer laying that frays the edges, in repeats to the first's one. Not a whole
 * number, so the two never line up; it drifts at its own pace, so shapes change slowly
 * instead of sliding by like a painted sheet. */
export const DETAIL_SCALE = 5.3;
/** Added to the sine of the view's height, so the plane does not run to infinity at the
 * horizon and the far clouds flatten as a curved layer's do. */
export const CURVATURE = 0.09;
/** Where the noise becomes cloud, and how much further to its solid middle. The noise has a
 * mean of 0.5, and at this edge about a third of the sky is covered. */
export const FAIR_COVER_EDGE = 0.53;
export const COVER_SOFTNESS = 0.17;
export const DETAIL_WEIGHT = 0.22;
/** The edge by how closed the sky is (Weather.cover): bare, as fair weather has it, broken, and
 * so low that every bit of the noise is cloud. */
const EDGE_BY_COVER = [[0, 0.8], [0.35, FAIR_COVER_EDGE], [0.6, 0.45], [1, 0.02]] as const;

/** Where the noise becomes cloud under a `cover` of 0..1. */
export function cloudEdge(cover: number): number {
  for (let index = 1; index < EDGE_BY_COVER.length; index += 1) {
    const [from, edge] = EDGE_BY_COVER[index - 1];
    const [to, next] = EDGE_BY_COVER[index];
    if (cover <= to) return THREE.MathUtils.lerp(edge, next, Math.max(0, (cover - from) / (to - from)));
  }
  return EDGE_BY_COVER[EDGE_BY_COVER.length - 1][1];
}

/** Metres a second, east and south (geo.ts): from the south-west, as the wind (wind.ts). */
const DRIFT = { x: 9, z: -6 } as const;
/** The finer laying's pace against the first's. */
const DETAIL_DRIFT = 1.35;

const NOISE_SIZE = 256;
const OCTAVES = [
  { cells: 5, weight: 0.5 }, { cells: 11, weight: 0.26 }, { cells: 23, weight: 0.14 }, { cells: 47, weight: 0.1 },
] as const;
/** The standard deviation the noise is stretched to about 0.5. */
const NOISE_SPREAD = 0.15;

/** The noise tile's bytes: wrapping value noise, the same on every load. Pure, so its
 * seams and its spread can be checked without a renderer. */
export function cloudNoise(size = NOISE_SIZE): Uint8Array<ArrayBuffer> {
  const sum = new Float32Array(size * size);
  let state = 0x3c6ef372;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4_294_967_296;
  };
  for (const { cells, weight } of OCTAVES) {
    const lattice = Float32Array.from({ length: cells * cells }, random);
    for (let y = 0; y < size; y += 1) {
      const v = (y / size) * cells;
      const y0 = Math.floor(v);
      const ty = THREE.MathUtils.smoothstep(v - y0, 0, 1);
      const rowA = y0 * cells;
      const rowB = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x += 1) {
        const u = (x / size) * cells;
        const x0 = Math.floor(u);
        const x1 = (x0 + 1) % cells;
        const tx = THREE.MathUtils.smoothstep(u - x0, 0, 1);
        const a = lattice[rowA + x0] + (lattice[rowA + x1] - lattice[rowA + x0]) * tx;
        const b = lattice[rowB + x0] + (lattice[rowB + x1] - lattice[rowB + x0]) * tx;
        sum[y * size + x] += (a + (b - a) * ty) * weight;
      }
    }
  }
  let mean = 0;
  for (const value of sum) mean += value / sum.length;
  let variance = 0;
  for (const value of sum) variance += (value - mean) ** 2 / sum.length;
  const scale = NOISE_SPREAD / Math.sqrt(variance);
  const bytes = new Uint8Array(size * size);
  for (let i = 0; i < sum.length; i += 1) {
    bytes[i] = Math.round(THREE.MathUtils.clamp(0.5 + (sum[i] - mean) * scale, 0, 1) * 255);
  }
  return bytes;
}

let cloudTexture: THREE.DataTexture | null = null;

/** The noise tile, one for the page: the dome draws the clouds from it and the water mirrors
 * them (worldMaterials.ts). Never disposed, as the wave map is not. */
export function getCloudTexture(): THREE.DataTexture {
  if (cloudTexture) return cloudTexture;
  const texture = new THREE.DataTexture(cloudNoise(), NOISE_SIZE, NOISE_SIZE, THREE.RedFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapNearestFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  cloudTexture = texture;
  return texture;
}

const wrap = (value: number) => value - Math.floor(value);

/** Where the two layings have drifted to at `seconds`, in tiles: (x, z) of the first, then
 * of the finer. Each wrapped to its own tile, or an hour's drift would cost the shader's
 * float the precision it reads the noise with. */
export function cloudDrift(seconds: number, out: THREE.Vector4): THREE.Vector4 {
  const x = (DRIFT.x * seconds) / CLOUD_TILE;
  const z = (DRIFT.z * seconds) / CLOUD_TILE;
  const fine = DETAIL_SCALE * DETAIL_DRIFT;
  return out.set(wrap(x), wrap(z), wrap(x * fine), wrap(z * fine));
}

export interface CloudLight {
  /** What a cloud shows on the side the light is on, and on the side it is not. */
  lit: THREE.Color;
  shade: THREE.Color;
  /** Unit direction toward the light: the sun, or the moon at night. */
  direction: THREE.Vector3;
}

/** Shares of the key light and of the sky round the clouds that they send on to the eye, set
 * so a noon cloud is just short of white and its underside a pale grey against the zenith.
 *
 * The sky is the dome's own two colours, not the scene's ambient: that is lifted at night to
 * keep the streets readable and crosses from orange to blue through a green at dusk, which
 * stood out as green clouds on a violet sky. */
const KEY_SHARE = 0.3;
const HORIZON_LIT_SHARE = 0.9;
const HORIZON_SHADE_SHARE = 0.55;
const ZENITH_SHADE_SHARE = 0.4;
/** How much more of a low sun the lit side shows. It comes in under the layer then, and
 * without it the clouds stood darker than the glow behind them. */
const LOW_SUN_BOOST = 1.1;
/** The moon's light on them, against the sun's share. */
const NIGHT_KEY = 0.35;

/** The hour's light on the clouds. */
export function cloudLight(
  sky: Pick<SkyState, 'key' | 'backgroundColor' | 'zenithColor' | 'starVisibility' | 'sunGlow'>,
): CloudLight {
  const lowSun = 1 + LOW_SUN_BOOST * THREE.MathUtils.smoothstep(sky.sunGlow, 0.4, 0.9);
  const key = sky.key.intensity * KEY_SHARE * lowSun * THREE.MathUtils.lerp(1, NIGHT_KEY, sky.starVisibility);
  return {
    lit: sky.backgroundColor.clone().multiplyScalar(HORIZON_LIT_SHARE)
      .add(sky.key.color.clone().multiplyScalar(key)),
    shade: sky.backgroundColor.clone().multiplyScalar(HORIZON_SHADE_SHARE)
      .add(sky.zenithColor.clone().multiplyScalar(ZENITH_SHADE_SHARE)),
    direction: sky.key.offset.clone().normalize(),
  };
}

const glsl = (value: number) => value.toFixed(5);

/**
 * `cloudsOver(dir, sky, horizon)`: the sky's colour with the layer over it. Whatever is
 * behind (sun, moon, stars) is hidden by as much as the cloud is dense. Gone by the horizon
 * line, where the dome has to be the plain fog colour or the horizon shows as a seam.
 *
 * The mip level is worked out from the view's height rather than taken from derivatives,
 * which are undefined inside the branch that spares the ground's pixels the fetches.
 */
export const CLOUD_GLSL = `
  uniform sampler2D uCloudMap;
  uniform vec4 uCloudDrift;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShade;
  uniform vec3 uCloudLightDirection;
  uniform float uCloudEdge;

  vec3 cloudsOver(vec3 dir, vec3 sky, vec3 horizon) {
    float fade = smoothstep(0.025, 0.16, dir.y);
    if (fade <= 0.0) return sky;
    float rise = dir.y + ${glsl(CURVATURE)};
    vec2 at = (cameraPosition.xz + dir.xz * (${glsl(CLOUD_HEIGHT)} / rise)) * ${glsl(1 / CLOUD_TILE)};
    float level = max(0.0, log2(0.12 / (rise * rise)));
    float base = textureLod(uCloudMap, at - uCloudDrift.xy, level).r;
    // Clear whatever the finer noise says: most of the sky, spared the other two fetches.
    if (base < (uCloudEdge - ${glsl(DETAIL_WEIGHT * 0.95)}) * ${glsl(1 / (1 - DETAIL_WEIGHT))}) return sky;
    float detail = textureLod(uCloudMap, at * ${glsl(DETAIL_SCALE)} - uCloudDrift.zw, level + 2.4).r;
    float density = base * ${glsl(1 - DETAIL_WEIGHT)} + detail * ${glsl(DETAIL_WEIGHT)};
    float cover = smoothstep(uCloudEdge, uCloudEdge + ${glsl(COVER_SOFTNESS)}, density);
    if (cover <= 0.0) return sky;

    // The side toward the light is where the layer thins toward it: one more look at the
    // broad noise a little that way. The thick middle is seen from under, in its own shade.
    vec2 toLight = uCloudLightDirection.xz * 0.022;
    float thinner = base - textureLod(uCloudMap, at - uCloudDrift.xy + toLight, level).r;
    float lit = clamp(0.62 + thinner * 3.2 - (density - max(uCloudEdge, 0.3)) * 1.5, 0.0, 1.0);
    vec3 cloud = mix(uCloudShade, uCloudLit, lit);
    // Thin cloud before the sun or the moon glows with the light coming through it.
    float through = max(dot(dir, uCloudLightDirection), 0.0);
    cloud += uCloudLit * pow(through, 10.0) * (1.0 - cover) * 0.8;
    // Miles of air in front of the far ones.
    cloud = mix(horizon, cloud, smoothstep(0.0, 0.42, dir.y));
    return mix(sky, cloud, cover * fade * 0.94);
  }
`;
