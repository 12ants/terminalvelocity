/**
 * Pure time-of-day → lighting model. A single 0-24h value drives both the sun's
 * position (via its offset from the car) and the skybox (background/fog/ambient),
 * so the two always agree — the sun visibly sets exactly as the sky reddens and dims.
 */
import * as THREE from 'three';
import type { SceneLighting } from './shaderLighting';

/** Midnight: every session opens on the city at its darkest, lamps and windows doing all
 * the work, and the cycle (on by default) brings the dawn to it. */
export const DEFAULT_TIME_OF_DAY = 0;

/**
 * How fast the clock runs when it is cycling on its own, before timeOfDayPace: at this
 * rate throughout, a full day every four minutes. Nothing runs at it: see the paces below.
 */
export const TIME_CYCLE_HOURS_PER_SECOND = 24 / 240;

/**
 * The clock's pace by night, in the golden hours and in full day, as multiples of
 * TIME_CYCLE_HOURS_PER_SECOND. A whole day takes about eighteen minutes, and half of it is
 * the long light while the sun is low or has just set: four to five minutes at each end,
 * against five of night and four of day. Until 2026-12-24 a day took under seven, and each
 * sunset a minute and a half.
 */
export const NIGHT_CLOCK_PACE = 0.3;
export const GOLDEN_CLOCK_PACE = 0.16;
export const DAY_CLOCK_PACE = 0.3;
/** The sun's orbital phases (sunElevation) across which the pace changes: into the golden
 * hours from the night, done before the last of the dusk is gone (SKY_STOPS' -0.15 stop), and
 * out of them into the day, begun once the light has lost most of its red. Ramps, not
 * switches, so the clock never visibly lurches. */
const GOLDEN_FROM_NIGHT = [-0.45, -0.2] as const;
const GOLDEN_TO_DAY = [0.2, 0.5] as const;

/** One day's own pace against the usual, by part of the day (weather.ts, dayCharacter). */
export interface PaceScale { night: number; golden: number; day: number }
const EVEN_PACE: Readonly<PaceScale> = { night: 1, golden: 1, day: 1 };

/** How fast the clock runs at `hours`, as a multiple of TIME_CYCLE_HOURS_PER_SECOND. */
export function timeOfDayPace(hours: number, scale: Readonly<PaceScale> = EVEN_PACE): number {
  const elevation = sunElevation(hours);
  const golden = THREE.MathUtils.lerp(
    NIGHT_CLOCK_PACE * scale.night, GOLDEN_CLOCK_PACE * scale.golden, THREE.MathUtils.smoothstep(elevation, ...GOLDEN_FROM_NIGHT));
  return THREE.MathUtils.lerp(golden, DAY_CLOCK_PACE * scale.day, THREE.MathUtils.smoothstep(elevation, ...GOLDEN_TO_DAY));
}

/** Longest stretch advanceTimeOfDay integrates at one pace, seconds. The App steps the
 * clock 0.5s at a time, so this only ever splits a long step (a test, a resumed tab). */
const PACE_SUBSTEP_SECONDS = 0.5;

/**
 * Advances the clock by `seconds` of real time at timeOfDayPace, wrapping across
 * midnight. Integrated in short substeps, so one long step lands where many short ones
 * would rather than carrying the pace it started at across a dawn.
 */
export function advanceTimeOfDay(hours: number, seconds: number, scale?: Readonly<PaceScale>): number {
  let advanced = hours;
  let remaining = Math.max(0, seconds);
  while (remaining > 0) {
    const step = Math.min(PACE_SUBSTEP_SECONDS, remaining);
    advanced += step * TIME_CYCLE_HOURS_PER_SECOND * timeOfDayPace(advanced, scale);
    remaining -= step;
  }
  return ((advanced % 24) + 24) % 24;
}

/**
 * The scene's one directional light: the sun by day, the moon by night.
 *
 * Driving the DirectionalLight from the sun alone parked it under the ground all night,
 * shining up at the city at a tenth of its noon strength — the default hour was 22:00, so
 * the first thing anyone saw was a scene with no key light at all, while the moon the
 * sky dome draws lit nothing. One light that hands over at the moment both are dark
 * keeps a single shadow map and a single direction for every custom shader to read.
 */
interface KeyLight {
  /** Offset from the car to the light, at SUN_DISTANCE (not an absolute position). */
  offset: THREE.Vector3;
  color: THREE.Color;
  intensity: number;
  /** LightShadow.intensity for this light: how far its shadows darken what it lights. */
  shadowIntensity: number;
  /** The moon's, not the sun's. They trade places at an intensity of nothing. */
  moon: boolean;
}

export interface SkyState {
  /** The palette's sun, whatever the hour — what the sun would shine with if it were
   * up. The light the scene actually gets is `key`. */
  sunColor: THREE.Color;
  sunIntensity: number;
  key: KeyLight;
  /** Sky color at the horizon — also used as the fog color, so distant ground fades
   * into the same band the dome shows at eye level. */
  backgroundColor: THREE.Color;
  /** Sky color straight up — the top of the sky dome's gradient. */
  zenithColor: THREE.Color;
  ambientSkyColor: THREE.Color;
  ambientGroundColor: THREE.Color;
  ambientIntensity: number;
  /** 0 (full daylight, stars/moon invisible) .. 1 (full night) — drives the sky
   * dome's star field and moon opacity so both fade in together at dusk. */
  starVisibility: number;
  /** Direction from the car to the moon, opposite the sun — a deliberately simplified
   * "moon rises as the sun sets" model rather than a real lunar orbit/phase. */
  moonDirection: THREE.Vector3;
  /** Unit direction from the car to the sun, above or below the horizon. */
  sunDirection: THREE.Vector3;
  /**
   * How strongly the sky dome scatters light around the sun: 0 at night, strongest at
   * golden hour, a third of that at noon. A low sun lights a long column of air, which
   * is what turns the sky on the sun's side warm while the opposite side stays cool; a
   * high one leaves only a halo.
   */
  sunGlow: number;
}

interface SkyStop {
  /** Orbital phase this stop applies at (see sunElevation): -1 at midnight, 0 at
   * sunrise/sunset, 1 at noon. */
  elevation: number;
  sunColor: number;
  sunIntensity: number;
  background: number;
  zenith: number;
  ambientSky: number;
  ambientGround: number;
  ambientIntensity: number;
}

/**
 * Hand-placed gradient stops rather than a physical sky model — cheap, and the only
 * requirement here is that it reads as a believable day/night cycle.
 *
 * The ambient intensities used to be roughly twice these. That was compensating for the
 * sun reaching almost nothing: roads and building facades render through custom shaders
 * that Three's directional light never touched, so ambient was the only light most of
 * the visible city received, and it had to be cranked to keep the place from going
 * black. Now that those shaders are on the same sun as everything else (shaderLighting),
 * that compensation is pure overexposure — it washed the terrain to near-white and
 * flattened every surface it lit. Sun intensity comes down more gently, since it is now
 * doing real work on far more of the frame than it was.
 *
 * `ambientGround` is the light that comes back up off the ground, not the ground's colour:
 * under a sun of 2.6 at 48 degrees and the sky, pale paving sends up about two fifths of
 * what the sky sends down. At the tenth it used to be, a wall facing away from the sun
 * showed a fifth of its lit side's light and a red one was black at midday. Only walls and
 * undersides take it; the ground itself faces up, and looks as it did.
 *
 * At sunset only the sun is orange. What fills the shade comes from the whole sky, most of it
 * mauve and blue by then; as orange as the sun, it left one red-brown over everything and
 * the ground, which the low sun barely grazes, almost black.
 *
 * Each hour is a pair of opposites, which is what makes either half read as colour at all:
 * the light is warm and what fills its shadows is the hue across the wheel from it. Noon is
 * cream against sky blue, the golden hour gold against periwinkle, sunset orange against
 * blue and violet, and by the blue hour (-0.15) the lamps' amber is the only warm thing left in an indigo
 * street. Until 2026-12-24 the whole horizon was the sun's orange at sunset, and with no
 * blue anywhere in the frame it read as brown. The haze is a peach now, which leaves the
 * orange to the sun's own side of the sky (SkyState.sunGlow). The stop at 0.15 is there
 * because a straight mix of that peach and the day's blue passes through grey, and the one at
 * -0.5 so that the blue hour's sky is gone by full night, when a wall has to stand against it.
 *
 * Night ambient lifts unlit props and terrain while LAMP_FILL keeps streets readable.
 */
const SKY_STOPS: SkyStop[] = [
  { elevation: -1, sunColor: 0x2b3a67, sunIntensity: 0.1, background: 0x060d22, zenith: 0x020616, ambientSky: 0xa1b2d2, ambientGround: 0x708096, ambientIntensity: 0.9 },
  { elevation: -0.5, sunColor: 0x2f3d69, sunIntensity: 0.2, background: 0x0a162f, zenith: 0x050e28, ambientSky: 0xa1b2d2, ambientGround: 0x708096, ambientIntensity: 0.9 },
  { elevation: -0.15, sunColor: 0x46508a, sunIntensity: 0.3, background: 0x2f4a72, zenith: 0x10264c, ambientSky: 0xa8b8e0, ambientGround: 0x7a83a0, ambientIntensity: 0.95 },
  { elevation: 0, sunColor: 0xff9058, sunIntensity: 1.6, background: 0xde9a78, zenith: 0x2d6196, ambientSky: 0xb2aedb, ambientGround: 0x77686f, ambientIntensity: 1.35 },
  { elevation: 0.15, sunColor: 0xffbd78, sunIntensity: 2, background: 0xcdb8a8, zenith: 0x3f6fa9, ambientSky: 0xbfcbec, ambientGround: 0x8b8078, ambientIntensity: 1.25 },
  { elevation: 0.35, sunColor: 0xffdca0, sunIntensity: 2.3, background: 0xa8c1ce, zenith: 0x3f7bb8, ambientSky: 0xc8e0f5, ambientGround: 0xa0937d, ambientIntensity: 1 },
  { elevation: 1, sunColor: 0xffeecb, sunIntensity: 2.6, background: 0x9abac9, zenith: 0x2c78ba, ambientSky: 0xd0e8ff, ambientGround: 0xb3a68a, ambientIntensity: 1.1 },
];

/** How far below the horizon the sun needs to sink before the sky is fully "night" —
 * stars/moon ramp in smoothly across this band (roughly sunset to ~2h after) rather
 * than snapping on right at sunset. */
const NIGHT_ELEVATION_BAND: [number, number] = [0.05, -0.5];

/** How far the sun sits from the car. Constant for every hour — only its direction
 * changes — so it also fixes the depth range a shadow camera has to cover. */
export const SUN_DISTANCE = 320;

/**
 * How high the noon sun climbs. Stockholm's real sun peaks near 54° at midsummer and 31°
 * at the equinoxes. The path used to run straight through the zenith instead, and a sun
 * overhead meets every wall at exactly grazing incidence: all four facades of every
 * building lost their direct light at once and every shadow collapsed into its own
 * footprint, which is why midday read as the flattest light of the day. 48° keeps a noon
 * shadow at about nine-tenths of the building's height, falling north.
 */
const SUN_MAX_ALTITUDE = THREE.MathUtils.degToRad(48);
/** The latitude SUN_MAX_ALTITUDE was tuned at: the start, in Nacka. */
const SUN_TUNED_LATITUDE = 59.31;
/** How high the noon sun may climb anywhere: the tropics' real noon sun is overhead, which
 * is the flat light SUN_MAX_ALTITUDE's note describes. At 64 degrees a noon shadow is still
 * about half the building's height. */
const SUN_HIGHEST_NOON = THREE.MathUtils.degToRad(64);
/** And how low: the Arctic's real noon sun all but grazes the roofs at the equinox, and a
 * day that is all dawn hides the city the cycle is there to show. */
const SUN_LOWEST_NOON = THREE.MathUtils.degToRad(24);
/** The sun's orbit, spanned by two unit axes in local metres (geo.ts: +x is east, +z is
 * south). Rising due east, it peaks due south and sets due west; midnight puts it under
 * the northern horizon, which is what puts the opposite moon high in the south. The axes
 * are perpendicular, so the offset's length stays SUN_DISTANCE at every hour, and its
 * height crosses zero exactly when the palette phase does: the sun still sets on the
 * same frame the sky turns red. */
const SUN_RISE_AXIS = new THREE.Vector3(1, 0, 0);

/**
 * Where the noon sun stands, for a place on the globe: the axis `sunOffset` swings the sun
 * up to from the eastern horizon. Only its direction changes with the hour, never the clock
 * the palette runs on, so dawn and dusk come at the same hours everywhere.
 */
export interface SunPath {
  noonAxis: THREE.Vector3;
}

/**
 * The sun's path over a place at `latitude`, degrees. As high at noon as at home, raised by
 * every degree nearer the equator the place is (the real noon sun climbs one degree with
 * each), and held between SUN_LOWEST_NOON and SUN_HIGHEST_NOON. South of the equator it
 * peaks due north: with the sun always in the south, Sydney's and Rio's streets were lit
 * and shadowed as though the city stood in the northern hemisphere.
 */
export function sunPathFor(latitude: number): SunPath {
  const altitude = THREE.MathUtils.clamp(
    SUN_MAX_ALTITUDE + THREE.MathUtils.degToRad(SUN_TUNED_LATITUDE - Math.abs(latitude)),
    SUN_LOWEST_NOON,
    SUN_HIGHEST_NOON,
  );
  const south = latitude >= 0 ? 1 : -1;
  return { noonAxis: new THREE.Vector3(0, Math.sin(altitude), south * Math.cos(altitude)) };
}

/** Home's path, as the sun has always run: due south at SUN_MAX_ALTITUDE. */
export const HOME_SUN_PATH: SunPath = {
  noonAxis: new THREE.Vector3(0, Math.sin(SUN_MAX_ALTITUDE), Math.cos(SUN_MAX_ALTITUDE)),
};

function normalizeHours(hours: number): number {
  return ((hours % 24) + 24) % 24;
}

/**
 * How much the sun's angular speed varies across the day, on top of the plain
 * constant-speed sinusoid. Slows the sun down near the horizon (elevation 0 — sunrise
 * and sunset, where SKY_STOPS' dawn/dusk gradient lives) and speeds it up near the top
 * and bottom of its arc (noon and midnight, the steady day/night stops), so the warm
 * transition light lingers longer per clock-hour and the steady day/night phases pass
 * quicker. Must stay below 1 — at 1 the sun would momentarily stop (and above it,
 * reverse) right at the horizon instead of merely slowing down.
 */
const HORIZON_LINGER = 0.7;

function sunTheta(hours: number): number {
  const theta0 = (Math.PI / 12) * (normalizeHours(hours) - 6);
  return theta0 - (HORIZON_LINGER / 2) * Math.sin(2 * theta0);
}

/**
 * The sun's orbital phase: -1 at midnight, 0 at sunrise and sunset, 1 at noon.
 *
 * This is what the sky palette (SKY_STOPS), the night factor and every lighting ramp are
 * keyed on, and it is deliberately not the sun's geometric altitude, which tops out at
 * SUN_MAX_ALTITUDE. Keying the palette on the altitude would retime every dawn and dusk
 * whenever the orbit's tilt is tuned.
 */
export function sunElevation(hours: number): number {
  return Math.sin(sunTheta(hours));
}

/** Offset from the car to the sun for this time of day (not an absolute position). */
export function sunOffset(hours: number, path: SunPath = HOME_SUN_PATH): THREE.Vector3 {
  const theta = sunTheta(hours);
  return new THREE.Vector3()
    .addScaledVector(SUN_RISE_AXIS, Math.cos(theta))
    .addScaledVector(path.noonAxis, Math.sin(theta))
    .multiplyScalar(SUN_DISTANCE);
}

function lerpColor(a: number, b: number, t: number): THREE.Color {
  return new THREE.Color(a).lerp(new THREE.Color(b), t);
}

/** 0 in full daylight, ramping to 1 as the sun sinks through NIGHT_ELEVATION_BAND below
 * the horizon — drives how visible the sky dome's stars/moon are. */
function nightFactor(elevation: number): number {
  const [start, end] = NIGHT_ELEVATION_BAND;
  return THREE.MathUtils.clamp((start - elevation) / (start - end), 0, 1);
}

/** Direction from the car to the moon: a deliberately simplified model where the moon
 * sits exactly opposite the sun on the same orbit, so it rises in the east as the sun
 * sets in the west and peaks in the south at midnight, rather than following a real
 * lunar orbit. */
export function moonDirection(hours: number, path: SunPath = HOME_SUN_PATH): THREE.Vector3 {
  return sunOffset(hours, path).multiplyScalar(-1).normalize();
}

/**
 * The orbital phase at which the key light hands over from the sun to the moon: about
 * 19:00, with the sun some three degrees down. Both ramps below are exactly zero here, so
 * the light flips from one side of the sky to the other on a frame where it lights
 * nothing.
 */
const KEY_SWAP_ELEVATION = -0.08;
/** Where the sun's ramp reaches the palette's own intensity, just above the horizon. */
const SUN_KEY_FULL_ELEVATION = 0.02;
/** Where the moon's ramp reaches MOON_INTENSITY, around half past eight in the evening. */
const MOON_KEY_FULL_ELEVATION = -0.3;
/**
 * Moonlight. Cool and weak next to the sun, and still worth having: the night hemisphere
 * and the lamp fill are flat, so without it no wall at night is lit differently from any
 * other. It reads most on terrain, trees and vehicles, which take only the hemisphere;
 * facades and roads add the far stronger lamp fill on top.
 */
const MOON_COLOR = 0x9fb3e6;
const MOON_INTENSITY = 0.35;
/** Moon shadows are soft-edged and faint in life; a full-strength shadow under a light
 * this weak reads as a black cut-out on the lamp-lit ground. */
const MOON_SHADOW_INTENSITY = 0.6;

function keyLightAt(hours: number, elevation: number, sunColor: THREE.Color, sunIntensity: number, path: SunPath): KeyLight {
  if (elevation >= KEY_SWAP_ELEVATION) {
    return {
      offset: sunOffset(hours, path),
      color: sunColor.clone(),
      intensity: sunIntensity * THREE.MathUtils.smoothstep(elevation, KEY_SWAP_ELEVATION, SUN_KEY_FULL_ELEVATION),
      shadowIntensity: 1,
      moon: false,
    };
  }
  return {
    offset: sunOffset(hours, path).negate(),
    color: new THREE.Color(MOON_COLOR),
    // smoothstep(x, min, max) is 0 below min, so the moon's ramp runs on the negated
    // phase: written on the phase itself it would be zero for every hour it should light.
    intensity: MOON_INTENSITY
      * THREE.MathUtils.smoothstep(-elevation, -KEY_SWAP_ELEVATION, -MOON_KEY_FULL_ELEVATION),
    shadowIntensity: MOON_SHADOW_INTENSITY,
    moon: true,
  };
}

/** The sky's glow around a high sun, as a fraction of its golden-hour strength. */
const NOON_SUN_GLOW = 0.35;

/** The directional light for this hour — see KeyLight. */
export function keyLight(hours: number, path: SunPath = HOME_SUN_PATH): KeyLight {
  return skyState(hours, path).key;
}

export function skyState(hours: number, path: SunPath = HOME_SUN_PATH): SkyState {
  const elevation = sunElevation(hours);
  let lower = SKY_STOPS[0];
  let upper = SKY_STOPS[SKY_STOPS.length - 1];
  for (let index = 0; index < SKY_STOPS.length - 1; index += 1) {
    if (elevation >= SKY_STOPS[index].elevation && elevation <= SKY_STOPS[index + 1].elevation) {
      lower = SKY_STOPS[index];
      upper = SKY_STOPS[index + 1];
      break;
    }
  }
  const span = upper.elevation - lower.elevation;
  const t = span > 0 ? (elevation - lower.elevation) / span : 0;
  const starVisibility = nightFactor(elevation);
  const sunColor = lerpColor(lower.sunColor, upper.sunColor, t);
  const sunIntensity = THREE.MathUtils.lerp(lower.sunIntensity, upper.sunIntensity, t);
  return {
    sunColor,
    sunIntensity,
    key: keyLightAt(hours, elevation, sunColor, sunIntensity, path),
    backgroundColor: lerpColor(lower.background, upper.background, t),
    zenithColor: lerpColor(lower.zenith, upper.zenith, t),
    ambientSkyColor: lerpColor(lower.ambientSky, upper.ambientSky, t),
    ambientGroundColor: lerpColor(lower.ambientGround, upper.ambientGround, t),
    ambientIntensity: THREE.MathUtils.lerp(lower.ambientIntensity, upper.ambientIntensity, t),
    starVisibility,
    moonDirection: moonDirection(hours, path),
    sunDirection: sunOffset(hours, path).normalize(),
    sunGlow: (1 - starVisibility)
      * THREE.MathUtils.lerp(1, NOON_SUN_GLOW, THREE.MathUtils.smoothstep(elevation, 0.1, 0.6)),
  };
}

/**
 * The same lighting skyState() hands the scene's DirectionalLight/HemisphereLight,
 * reshaped for the custom shaders (see shaderLighting.ts) so both are driven by one
 * number. Deriving it here rather than letting each shader read the sky state directly
 * keeps `sunDirection` — the one value the real lights express as a *position offset*
 * and the shaders need as a normalized direction — converted in exactly one place.
 */
/** Warm sodium tone of the street-lamp bulbs the fill stands in for (matches the bulb
 * material in streetLightMeshes.ts), and how hard it drives at full night. Tuned so asphalt —
 * the darkest large surface in the world, and the one you most need to see — stays
 * clearly readable without the streets reading as daylit.
 *
 * This is the level a street gets where no lamp map speaks for it. Where one does, the
 * shaders keep only LAMP_FILL_FLOOR of it and the lamps' own pools carry the rest
 * (lampLightMap.ts) — lowered there rather than here, so a street past the lamps' reach,
 * or on a tier without the map, is exactly as readable as it always was. */
const LAMP_FILL_COLOR = 0xffd9a0;
const LAMP_FILL_STRENGTH = 2.3;

export function sceneLighting(hours: number, path: SunPath = HOME_SUN_PATH): SceneLighting {
  return lightingFrom(skyState(hours, path));
}

/** The same, for a sky already worked out: one under some weather (weather.ts). */
export function lightingFrom(sky: SkyState, cloudCover?: number): SceneLighting {
  return {
    sunDirection: sky.key.offset.clone().normalize(),
    sunColor: sky.key.color,
    sunIntensity: sky.key.intensity,
    skyColor: sky.ambientSkyColor,
    groundColor: sky.ambientGroundColor,
    ambientIntensity: sky.ambientIntensity,
    nightFactor: sky.starVisibility,
    nightFill: new THREE.Color(LAMP_FILL_COLOR).multiplyScalar(LAMP_FILL_STRENGTH * sky.starVisibility),
    horizonColor: sky.backgroundColor,
    zenithColor: sky.zenithColor,
    cloudCover,
  };
}
