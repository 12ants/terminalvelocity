/**
 * Pools of street light, baked once per surfaces build into one small texture.
 *
 * The lamps along every street are not lights: hundreds of real point lights would cost
 * every MeshStandardMaterial fragment in the scene under Three's forward model, so night
 * used to be one flat warm fill (SceneLighting.nightFill) laid over every road and wall
 * alike — a park path 400m from any post glowed exactly as brightly as the kerb under
 * one, and nothing on the ground said where a lamp stood. What makes a street read as lit
 * at night is the rhythm: a pool under each post and a darker gap before the next.
 *
 * The lamps never move between two surfaces builds, so their light can be precomputed:
 * each one is splatted as a soft disc into a top-down grid around the build's anchor,
 * and every lit surface samples that grid by its world position (shaderLighting.ts).
 * One texture fetch per fragment buys every lamp in range, at no per-lamp cost at all.
 *
 * The splat is a pure function of the placements and returns a plain typed array, so it
 * is unit-testable without WebGL; only createLampLightBinding touches Three.
 */
import * as THREE from 'three';

import type { BusStopPlacement } from '@/world/roads/busStops';
import type { LampPlacement, LampStyle } from './streetLights';
import type { NeonSignPlacement } from '@/world/buildings/neonSigns';
import type { NoSignPlacement } from './noSigns';
import { flickerSpecForPosition, flickerSpecForSeed, lightLevel, MEAN_LIGHT, signFlicker, type FlickerSpec } from '@/world/render/lightFlicker';

/**
 * Target size of one texel, in meters. A pool is LAMP_POOL_RADIUS or so across in each
 * direction, so this gives it fifteen texels of falloff, which linear filtering turns
 * into a smooth disc; finer would only spend upload and memory on a gradient that was
 * already smooth.
 */
export const LAMP_MAP_TEXEL = 2;
/** Hard cap on the grid's side. 1024² RGBA is 4MB of upload per surfaces build; past
 * that the texel is allowed to grow instead, so a wider draw distance costs sharpness,
 * never memory. */
export const LAMP_MAP_MAX_SIZE = 1024;
/**
 * The RGB channels store light divided by this, so two lamps' pools can overlap at full
 * strength before the 8-bit channel clips. One would clip the brightest spot on every
 * street where two posts stand close; more spends precision on overlaps that never occur.
 */
export const LAMP_MAP_RANGE = 2;
/**
 * The alpha channel stores the height of the surface the light falls on, as a fraction of
 * this many meters. The map is flat but the world is not quite: a deck lamp's pool must
 * not paint the ground beneath the bridge, and a wall must stop catching a street lamp's
 * light a few storeys up. Sixty-four meters at 8 bits is a quarter-meter step — far finer
 * than the several-meter bands the shader fades over.
 */
export const LAMP_MAP_HEIGHT_RANGE = 64;

/** A round pool's reach, in meters, as the map's margin and texel are sized by. */
export const LAMP_POOL_RADIUS = 15;
/** Each style's own pool, metres: its reach along the road and across it, and how far out its
 * centre sits. A road lamp hangs 8 m up over the lane behind glass made to throw its light up
 * and down the road; a lantern stands at half that and shines all round. All of them round
 * and 15 m, a main road's pools lay on its pavements and left the lanes between them dark. */
export const LAMP_POOL_SHAPE: Readonly<Record<LampStyle, { along: number; across: number; reach: number }>> = {
  arm: { along: 21, across: 13, reach: 4.5 },
  post: { along: 13.5, across: 13.5, reach: 2 },
  deck: { along: 13.5, across: 13.5, reach: 2 },
};
/** The longest any pool reaches from its centre. */
const LAMP_POOL_LONGEST = Math.max(...Object.values(LAMP_POOL_SHAPE).map(({ along }) => along));
/** Sodium tone of the street lamps — the bulb's lit colour (streetLightMeshes.ts) and the flat
 * fill's (timeOfDay.ts), so the pool, the lens and the fill between pools agree. */
const LAMP_POOL_COLOR = 0xffd9a0;

/** A shelter's fluorescent tube throws a small, cool pool over its own footprint. */
const SHELTER_POOL_RADIUS = 5;
const SHELTER_POOL_COLOR = 0xf3fff2;
const SHELTER_POOL_INTENSITY = 0.5;
/** A neon sign spills its own colour onto the pavement under it and the wall around it.
 * Out from the wall along the sign's normal, so the spill lands on the pavement in front
 * of the shop rather than inside the building. */
const NEON_SPILL_RADIUS = 4.5;
const NEON_SPILL_REACH = 1.4;
const NEON_SPILL_INTENSITY = 0.45;
/** A lit "no" board (noSigns.ts) throws its colour round itself on both sides: a wide
 * pool, dimmer than a neon sign's but wider, since its whole face is the light, and centred on
 * the post, as the board shines both ways. */
export const NO_SIGN_SPILL_RADIUS = 7.5;
const NO_SIGN_SPILL_INTENSITY = 0.36;
/** A cutting wall's light: a smaller pool than a street lamp's, as it hangs lower and its
 * neighbour on the far wall is half a spacing on (tunnelGeometry.ts's cuttingLights). */
const CUTTING_POOL_RADIUS = 11;
const CUTTING_POOL_COLOR = 0xffe2b0;
const CUTTING_POOL_INTENSITY = 0.9;

/**
 * Peak light a single pool adds at its centre, in the units of SceneLighting.nightFill
 * (the lamp colour times a strength). The flat fill is 2.3 at full night; inside the
 * lamp-lit area it drops to LAMP_FILL_FLOOR of that, and a pool lifts the asphalt under a
 * post to about three times what the old flat fill gave every street. It has to: the
 * asphalt palette is dark enough that a pool of twice the fill barely separated from the
 * gap after it once tone mapped, while the grazing sky sheen on the road stayed put.
 * Averaged along a street lit every LAMP_SPACING meters, floor plus pools comes to about
 * 1.5 times the old level, so a lamp-lit street is never darker than it was except in the
 * gaps, which keep LAMP_FILL_FLOOR of it.
 */
export const LAMP_POOL_PEAK = 5.5;
/**
 * Fraction of the flat night fill kept where the lamp map speaks for the street. Lower
 * buys more contrast between a pool and the gap after it, but the fill exists to keep
 * asphalt readable from a moving car (docs/logs/2026-09-05-street-furniture-night.md),
 * and the tone curve's toe crushes dark asphalt harder than the light on it drops: at
 * 0.6 a main road's lane between two posts fell to under two thirds of its old on-screen
 * brightness, a near-black band. At this level it keeps about three quarters, and the
 * pool beyond it is still several times brighter (tests/world/nightBalance.test.ts).
 */
export const LAMP_FILL_FLOOR = 0.75;
/**
 * Meters over which the flat fill hands over to the lamp map at the edge of the lamps'
 * reach. Past the last placed lamp there are no pools, so a street there keeps the old
 * flat fill rather than dropping to the floor — beyond the lamp horizon the city is not
 * allowed to get darker than it was.
 */
export const LAMP_COVERAGE_FADE = 60;

/**
 * How far the lamps are switched on, 0..1, for a night factor. Steep on purpose: a street
 * goes from unlit to lit over a few minutes of in-game evening, not across the whole
 * afternoon. One curve for the lens, the halo and the pool, so the three never disagree
 * about whether a lamp is on.
 */
export function lampStrike(nightFactor: number): number {
  return Math.min(1, Math.max(0, nightFactor) * 1.8);
}

/** One soft disc of light: where it lands, how far it reaches, and its colour already
 * scaled by its strength, in linear light. */
export interface LampLightSource {
  /** Stable prop id for breakable lights (street lights, ad signs) so they can be turned off. */
  id?: string;
  x: number;
  z: number;
  /** Height of the surface the light lands on — see LAMP_MAP_HEIGHT_RANGE. */
  y: number;
  radius: number;
  /** Where the pool is longer one way than the other: the way it is longest, a unit vector,
   * and its half-width across that. `radius` is its reach along it. */
  oval?: { x: number; z: number; across: number };
  r: number;
  g: number;
  b: number;
  /** The fixture's own flicker, which its pool follows (LampLightBinding.flicker). Steady without. */
  flicker?: FlickerSpec;
}

function linearColor(hex: number, intensity: number): { r: number; g: number; b: number } {
  // THREE.Color converts sRGB hex to the linear working space, which is what the shaders
  // add light in.
  const color = new THREE.Color(hex);
  return { r: color.r * intensity, g: color.g * intensity, b: color.b * intensity };
}

/** A pool per street lamp, centred out over the lane it faces: long along the road from a road
 * lamp's luminaire, round from a lantern. */
export function streetLampSources(lamps: readonly LampPlacement[]): LampLightSource[] {
  const color = linearColor(LAMP_POOL_COLOR, 1);
  return lamps.map((lamp) => {
    const { along, across, reach } = LAMP_POOL_SHAPE[lamp.style];
    const x = Math.sin(lamp.facing);
    const z = Math.cos(lamp.facing);
    return {
      ...(lamp.id ? { id: lamp.id } : {}),
      x: lamp.x + x * reach,
      z: lamp.z + z * reach,
      y: lamp.y,
      radius: along,
      ...(across === along ? {} : { oval: { x: -z, z: x, across } }),
      ...color,
      flicker: flickerSpecForPosition(lamp.x, lamp.z, 'street_light'),
    };
  });
}

/** A small cool pool under each shelter's tube. */
export function shelterLightSources(stops: readonly BusStopPlacement[]): LampLightSource[] {
  const color = linearColor(SHELTER_POOL_COLOR, SHELTER_POOL_INTENSITY);
  return stops.map((stop) => ({
    x: stop.x, z: stop.z, y: stop.y ?? 0, radius: SHELTER_POOL_RADIUS, ...color,
    flicker: flickerSpecForPosition(stop.x, stop.z, 'bus_shelter'),
  }));
}

/** Coloured spill under each neon sign. A sign carries its own mounting height, not the
 * ground's, so the surface under the spill is asked for separately. */
export function neonSpillSources(
  signs: readonly NeonSignPlacement[],
  groundAt: (x: number, z: number) => number,
): LampLightSource[] {
  return signs.map((sign) => {
    const x = sign.x + Math.sin(sign.yaw) * NEON_SPILL_REACH;
    const z = sign.z + Math.cos(sign.yaw) * NEON_SPILL_REACH;
    return {
      x, z, y: groundAt(x, z), radius: NEON_SPILL_RADIUS, ...linearColor(sign.color, NEON_SPILL_INTENSITY),
      flicker: flickerSpecForSeed(sign.seed, 'neon_sign'),
    };
  });
}

/** A coloured pool round each "no" board, on the ground it stands on. */
export function noSignSpillSources(signs: readonly NoSignPlacement[]): LampLightSource[] {
  return signs.map((sign) => ({
    ...(sign.id ? { id: sign.id } : {}),
    x: sign.x,
    z: sign.z,
    y: sign.y ?? 0,
    radius: NO_SIGN_SPILL_RADIUS,
    ...linearColor(sign.color, NO_SIGN_SPILL_INTENSITY),
    flicker: signFlicker(sign),
  }));
}

/** A pool where each cutting wall light's throw lands on the road. */
export function cuttingLightSources(pools: readonly { x: number; y: number; z: number }[]): LampLightSource[] {
  const color = linearColor(CUTTING_POOL_COLOR, CUTTING_POOL_INTENSITY);
  return pools.map((pool) => ({ x: pool.x, z: pool.z, y: pool.y, radius: CUTTING_POOL_RADIUS, ...color }));
}

/** The square of world the map covers, and how finely. */
interface LampLightRect {
  centerX: number;
  centerZ: number;
  /** Side length in meters. */
  extent: number;
  /** Side length in texels; one texel is extent / size meters. */
  size: number;
}

/**
 * The rect around `center` that holds every pool of every light within `reach` of it.
 * Padded by a pool radius, so a lamp at the very edge of the reach keeps its whole disc,
 * plus two texels, so the outermost ring of texels is always dark: the texture clamps to
 * its edge, and a lit edge texel would smear that light across everything outside the map.
 */
export function lampLightRect(
  center: { x: number; z: number },
  reach: number,
  texelMeters = LAMP_MAP_TEXEL,
): LampLightRect {
  const padded = 2 * (Math.max(0, reach) + LAMP_POOL_LONGEST + 2 * texelMeters);
  const size = Math.min(LAMP_MAP_MAX_SIZE, Math.max(4, Math.ceil(padded / texelMeters)));
  return { centerX: center.x, centerZ: center.z, extent: padded, size };
}

/**
 * How far from the anchor the lamps can be trusted to stand on every street. Where the
 * walk kept every lamp in reach, that is the reach itself; where the instance cap cut it
 * short, it is the farthest lamp that survived, because past it there are streets the cap
 * left dark and the flat fill has to carry on lighting them (LAMP_COVERAGE_FADE).
 */
export function lampCoverageRadius(
  lamps: readonly { x: number; z: number }[],
  center: { x: number; z: number },
  cap: number,
  reach: number,
): number {
  if (!lamps.length) return 0;
  if (lamps.length < cap) return reach;
  let farthestSq = 0;
  for (const lamp of lamps) {
    const dx = lamp.x - center.x;
    const dz = lamp.z - center.z;
    farthestSq = Math.max(farthestSq, dx * dx + dz * dz);
  }
  return Math.min(reach, Math.sqrt(farthestSq));
}

/** The baked map: RGBA8, row-major with rows along +z and columns along +x, so a texel
 * row is the texture's v axis exactly as uploaded (no flip). */
export interface LampLightMap {
  data: Uint8Array;
  rect: LampLightRect;
  /** See lampCoverageRadius. 0 means the map speaks for nothing and the flat fill is
   * left exactly as it was. */
  coverageRadius: number;
  /** Sources baked into `data`, retained so knocking over one lamp, or a traffic light's
   * change, re-splats only its own dirty texel rect without corrupting overlapping pools or
   * alpha heights. */
  sources: LampLightSource[];
  /** 1 while active, 0 once knocked over. */
  active: Uint8Array;
  /** How much of its light each source gives as baked, 0..1. */
  levels: Float32Array;
  /** The texels each source reaches, or null outside the map. */
  bounds: Array<TexelBounds | null>;
}

/** Lights splatted between two yields. A pool is a couple of hundred texels, so a few
 * hundred lamps — the whole high tier — are well under a millisecond either way; the
 * yield is for the snapshot that turns out far denser than that. */
const SOURCES_PER_YIELD = 128;

/** (1 - (d/r)²)²: full at the centre, zero *and flat* at the rim, so a pool has no
 * visible edge and overlapping pools blend instead of showing seams. */
export function lampPoolFalloff(distance: number, radius: number): number {
  if (!(radius > 0)) return 0;
  const q = (distance * distance) / (radius * radius);
  return q >= 1 ? 0 : (1 - q) * (1 - q);
}

interface TexelBounds {
  cx: number;
  cz: number;
  radius: number;
  c0: number;
  c1: number;
  r0: number;
  r1: number;
}

function sourceTexelBounds(source: LampLightSource, rect: LampLightRect): TexelBounds | null {
  if (!Number.isFinite(source.x) || !Number.isFinite(source.z) || !(source.radius > 0)) return null;
  const { size, extent } = rect;
  const texel = extent / size;
  const minX = rect.centerX - extent / 2;
  const minZ = rect.centerZ - extent / 2;
  // Fractional texel coordinates of the source: texel c has its centre at
  // minX + (c + 0.5) * texel, which is where LinearFilter reads it back from.
  const cx = (source.x - minX) / texel - 0.5;
  const cz = (source.z - minZ) / texel - 0.5;
  const radius = source.radius / texel;
  // Clamped to the interior *before* any index is formed. One column past either edge
  // would wrap onto the neighbouring row and light a strip on the far side of the map;
  // the outer ring stays dark for the clamp-to-edge reason given on lampLightRect.
  const c0 = Math.max(1, Math.ceil(cx - radius));
  const c1 = Math.min(size - 2, Math.floor(cx + radius));
  const r0 = Math.max(1, Math.ceil(cz - radius));
  const r1 = Math.min(size - 2, Math.floor(cz + radius));
  if (c0 > c1 || r0 > r1) return null;
  return { cx, cz, radius, c0, c1, r0, r1 };
}

function splatSourceInto(
  source: LampLightSource,
  level: number,
  bounds: TexelBounds,
  data: Uint8Array,
  dominance: Uint8Array,
  mapSize: number,
  domColOffset: number,
  domRowOffset: number,
  domStride: number,
  clipC0: number,
  clipC1: number,
  clipR0: number,
  clipR1: number,
): void {
  const c0 = Math.max(bounds.c0, clipC0);
  const c1 = Math.min(bounds.c1, clipC1);
  const r0 = Math.max(bounds.r0, clipR0);
  const r1 = Math.min(bounds.r1, clipR1);
  if (c0 > c1 || r0 > r1 || level <= 0) return;
  const scale = (255 / LAMP_MAP_RANGE) * level;
  const red = source.r * scale;
  const green = source.g * scale;
  const blue = source.b * scale;
  const strength = Math.max(red, green, blue);
  const height = Math.min(255, Math.max(0, Math.round(((source.y || 0) / LAMP_MAP_HEIGHT_RANGE) * 255)));
  const inverseRadiusSq = 1 / (bounds.radius * bounds.radius);
  // How much sooner it ends across an oval than along it, as an addition to `q`.
  const { oval } = source;
  const acrossSq = oval ? inverseRadiusSq * ((source.radius / oval.across) ** 2 - 1) : 0;
  for (let row = r0; row <= r1; row += 1) {
    const dz = row - bounds.cz;
    const dzSq = dz * dz;
    const domRow = (row - domRowOffset) * domStride;
    for (let column = c0; column <= c1; column += 1) {
      const dx = column - bounds.cx;
      const aside = oval ? dx * oval.z - dz * oval.x : 0;
      const q = (dx * dx + dzSq) * inverseRadiusSq + aside * aside * acrossSq;
      if (q >= 1) continue;
      const falloff = (1 - q) * (1 - q);
      const cell = row * mapSize + column;
      const index = cell * 4;
      data[index] = Math.min(255, data[index] + Math.round(red * falloff));
      data[index + 1] = Math.min(255, data[index + 1] + Math.round(green * falloff));
      data[index + 2] = Math.min(255, data[index + 2] + Math.round(blue * falloff));
      const weight = Math.round(strength * falloff);
      const domCell = domRow + (column - domColOffset);
      if (weight > dominance[domCell]) {
        dominance[domCell] = Math.min(255, weight);
        data[index + 3] = height;
      }
    }
  }
}

/**
 * Splats every source into the rect as a soft disc. Light adds per channel and saturates
 * at LAMP_MAP_RANGE times one pool's peak. The height channel takes the surface of
 * whichever light is strongest at that texel, so where a deck lamp's pool and a street
 * lamp's overlap, each texel answers for the light that actually dominates it.
 */
export function* splatLampLightJob(
  sources: readonly LampLightSource[],
  rect: LampLightRect,
  coverageRadius = 0,
): Generator<void, LampLightMap, void> {
  const { size } = rect;
  const data = new Uint8Array(size * size * 4);
  /** Strongest single contribution seen per texel, in the same units as the colour
   * channels — what decides whose height the alpha channel carries. */
  const dominance = new Uint8Array(size * size);
  const active = new Uint8Array(sources.length).fill(1);
  const levels = Float32Array.from(sources, ({ flicker }) => (flicker ? MEAN_LIGHT[flicker.tier] : 1));
  const allBounds: LampLightMap['bounds'] = [];
  for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
    if (sourceIndex > 0 && sourceIndex % SOURCES_PER_YIELD === 0) yield;
    const source = sources[sourceIndex];
    const bounds = sourceTexelBounds(source, rect);
    allBounds.push(bounds);
    if (!bounds) continue;
    splatSourceInto(source, levels[sourceIndex], bounds, data, dominance, size, 0, 0, size, 1, size - 2, 1, size - 2);
  }
  return { data, rect, coverageRadius: Math.max(0, coverageRadius), sources: sources.slice(), active, levels, bounds: allBounds };
}

/** The whole splat in one call, for anything outside the sliced world build. */
export function splatLampLight(
  sources: readonly LampLightSource[],
  rect: LampLightRect,
  coverageRadius = 0,
): LampLightMap {
  const job = splatLampLightJob(sources, rect, coverageRadius);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** How far from the player pools flicker, metres. Past it each keeps its fixture's average: a
 * pool that far down the street is a sliver, and how many there are to redraw stays bounded. */
export const POOL_FLICKER_REACH = 160;
/** A pool is baked again, in the very frame its fixture changes, for any change over this. */
const POOL_FLICKER_STEP = 0.02;

/**
 * Bakes the texels under single sources again, in place, after a change to one: its rectangle
 * is cleared and laid with every active source that reaches it, so overlapping pools and the
 * heights come out as a fresh splat has them.
 */
function createRelighter(map: LampLightMap): (index: number) => void {
  const { rect, data, sources, active, levels, bounds } = map;
  /** Who reaches into each source's rectangle, found at its first change: none ever moves. */
  const reaching: number[][] = [];
  let dominance = new Uint8Array(0);
  return (index) => {
    const own = bounds[index];
    if (!own) return;
    const { c0, c1, r0, r1 } = own;
    reaching[index] ??= sources.flatMap((_, other) => {
      const at = bounds[other];
      return at && at.c1 >= c0 && at.c0 <= c1 && at.r1 >= r0 && at.r0 <= r1 ? [other] : [];
    });
    const width = c1 - c0 + 1;
    const texels = width * (r1 - r0 + 1);
    if (dominance.length < texels) dominance = new Uint8Array(texels);
    else dominance.fill(0, 0, texels);
    for (let row = r0; row <= r1; row += 1) {
      const start = (row * rect.size + c0) * 4;
      data.fill(0, start, start + width * 4);
    }
    for (const other of reaching[index]) {
      const reach = bounds[other];
      if (!active[other] || !reach) continue;
      splatSourceInto(
        sources[other], levels[other], reach, data, dominance, rect.size,
        c0, r0, width,
        c0, c1, r0, r1,
      );
    }
  };
}

/**
 * What a lit material needs to read a baked map: the texture, and the rect packed the way
 * the shader reads it — (centre x, centre z, 1 / extent, coverage radius).
 */
export interface LampLightBinding {
  texture: THREE.Texture;
  rect: THREE.Vector4;
  /** Removes a knocked-over source's pool in place. False when it lit nothing. */
  extinguish(id: string): boolean;
  /** Gives a source another colour, in place. False when it had it already. */
  recolor(id: string, color: { r: number; g: number; b: number }): boolean;
  /** Has the pools round (x, z) follow their fixtures' flicker at `timeSeconds`, the clock
   * the lenses go by. Leaves `coverageRadius` alone, as putting a lamp out does: where a lamp
   * fails the street gets darker rather than going back to the flat fill. */
  flicker(timeSeconds: number, x: number, z: number): void;
  /** Starts the pools off at `timeSeconds` as `before` had them, or dark, for `fade` to bring
   * in: a street layer's lamps come with all their light at once. */
  fadeFrom(before: LampLightBinding | null, timeSeconds: number): void;
  /** Takes the pools as far from what was there before as they are due to be by then. */
  fade(timeSeconds: number): void;
  /** What the texture holds now, for the next map to start from. */
  shown(): Uint8Array;
  map: LampLightMap;
}

/** Seconds a lamp's light takes to come up, on the ground and round its lens (lampHalos.ts). */
export const LIGHT_FADE_SECONDS = 2;
/** Steps it does so in on the ground: each sends the whole map again, a fifth of a megabyte by
 * default. */
const POOL_FADE_STEPS = 24;

/** What of `shown`, a texture of `from`, lies on the texels of `to`. Zero where it did not
 * reach. */
function resampled(shown: Uint8Array, from: LampLightRect, to: LampLightRect): Uint8Array {
  const out = new Uint8Array(to.size * to.size * 4);
  const perTexel = to.extent / to.size;
  const scale = from.size / from.extent;
  const columnAt = (at: number, centreTo: number, centreFrom: number) =>
    Math.floor(((at + 0.5) * perTexel - to.extent / 2 + centreTo - centreFrom + from.extent / 2) * scale);
  const words = new Uint32Array(out.buffer);
  const source = new Uint32Array(shown.buffer, shown.byteOffset, from.size * from.size);
  for (let row = 0; row < to.size; row += 1) {
    const fromRow = columnAt(row, to.centerZ, from.centerZ);
    if (fromRow < 0 || fromRow >= from.size) continue;
    for (let column = 0; column < to.size; column += 1) {
      const fromColumn = columnAt(column, to.centerX, from.centerX);
      if (fromColumn < 0 || fromColumn >= from.size) continue;
      words[row * to.size + column] = source[fromRow * from.size + fromColumn];
    }
  }
  return out;
}

export function createLampLightBinding(map: LampLightMap): LampLightBinding {
  const { rect } = map;
  const texture = new THREE.DataTexture(map.data, rect.size, rect.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  // Linear data, not a colour image: decoding it from sRGB would bend the falloff.
  texture.colorSpace = THREE.NoColorSpace;
  texture.magFilter = THREE.LinearFilter;
  // No mipmaps: a texel is meters across, so the map is only ever minified at
  // kilometres, and a mip chain would be a second upload for nothing.
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  // Only the rows of texels that changed are sent again: a traffic light changes somewhere
  // in view a few times a second, and the whole map is up to 4 MB. Not before the first
  // upload, which must be of the whole.
  let uploaded = false;
  texture.onUpdate = () => { uploaded = true; };
  const { sources, active, levels, bounds } = map;
  const relightAt = createRelighter(map);
  /** The fade under way: what was there before, and what is shown meanwhile. */
  let fading: { before: Uint8Array; shown: Uint8Array; since: number; step: number } | null = null;
  const relight = (index: number) => {
    const own = bounds[index];
    if (!own) return false;
    relightAt(index);
    // The fade's next step has it, and sends it all.
    if (fading) return true;
    if (uploaded) {
      for (let row = own.r0; row <= own.r1; row += 1) {
        texture.addUpdateRange((row * rect.size + own.c0) * 4, (own.c1 - own.c0 + 1) * 4);
      }
    }
    texture.needsUpdate = true;
    return true;
  };
  const show = (data: Uint8Array) => {
    (texture.image as { data: Uint8Array }).data = data;
    // All of it goes, and no row of it alone before then.
    uploaded = false;
    texture.clearUpdateRanges();
    texture.needsUpdate = true;
  };
  /** Changes every active source called `id`: to `color`, or with none out of the map. */
  const change = (id: string, color: { r: number; g: number; b: number } | null) => {
    let changed = false;
    for (let index = 0; index < sources.length; index += 1) {
      if (!active[index] || sources[index].id !== id) continue;
      if (color) {
        const { r, g, b } = sources[index];
        if (r === color.r && g === color.g && b === color.b) continue;
        sources[index] = { ...sources[index], ...color };
      } else active[index] = 0;
      changed = relight(index) || changed;
    }
    return changed;
  };
  const flickering = sources.flatMap(({ flicker }, index) => (flicker && bounds[index] ? [index] : []));
  return {
    texture,
    rect: new THREE.Vector4(rect.centerX, rect.centerZ, 1 / rect.extent, map.coverageRadius),
    extinguish: (id) => change(id, null),
    recolor: change,
    flicker(timeSeconds, x, z) {
      for (const index of flickering) {
        const { flicker, x: atX, z: atZ } = sources[index];
        if (!flicker || !active[index] || (flicker.tier === 0 && flicker.brokenAt === undefined)) continue;
        const near = (atX - x) ** 2 + (atZ - z) ** 2 < POOL_FLICKER_REACH ** 2;
        const level = near || flicker.brokenAt !== undefined ? lightLevel(flicker, timeSeconds) : MEAN_LIGHT[flicker.tier];
        // Levels are kept in 32 bits, so one that is there already is never quite equal.
        if (Math.abs(level - levels[index]) < (near ? POOL_FLICKER_STEP : 1e-3)) continue;
        levels[index] = level;
        relight(index);
      }
    },
    fadeFrom(before, timeSeconds) {
      const from = before ? resampled(before.shown(), before.map.rect, rect) : new Uint8Array(map.data.length);
      fading = { before: from, shown: new Uint8Array(from), since: timeSeconds, step: 0 };
      // The heights are the new map's wherever it has light: one between two is no surface's.
      for (let at = 3; at < from.length; at += 4) if (map.data[at]) fading.shown[at] = map.data[at];
      show(fading.shown);
    },
    fade(timeSeconds) {
      if (!fading) return;
      const due = Math.floor(((timeSeconds - fading.since) / LIGHT_FADE_SECONDS) * POOL_FADE_STEPS);
      // A clock set back starts nothing over, or the lights would go out for it.
      if (due >= POOL_FADE_STEPS || due < 0) {
        fading = null;
        show(map.data);
        return;
      }
      if (due <= fading.step) return;
      fading.step = due;
      const t = due / POOL_FADE_STEPS;
      const share = Math.round(t * t * (3 - 2 * t) * 256);
      const { before, shown } = fading;
      for (let at = 0; at < shown.length; at += 4) {
        for (let channel = at; channel < at + 3; channel += 1) {
          shown[channel] = before[channel] + (((map.data[channel] - before[channel]) * share) >> 8);
        }
      }
      show(shown);
    },
    shown: () => fading?.shown ?? map.data,
    map,
  };
}
