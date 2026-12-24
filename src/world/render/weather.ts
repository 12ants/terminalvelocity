/**
 * The weather, and what sets one day apart from the next.
 *
 * Both are pure functions of a session's seed and the game's own clock (days since the page
 * opened, and the hour), like everything else that moves here: dragging the time slider shows
 * the weather of that hour, a paused day holds its weather still, and a dropped frame changes
 * nothing. What is random is the seed.
 *
 * Weather costs next to nothing to draw. It moves uniforms the frame already reads (the
 * lights, the sky's two colours, the haze, where the clouds' noise becomes cloud); only rain
 * adds anything, one draw call (rain.ts).
 */
import * as THREE from 'three';

import { currentRegion, type Region } from '@/world/region';
import type { SkyState } from './timeOfDay';

export type WeatherKind = 'clear' | 'fair' | 'cloudy' | 'mist' | 'overcast' | 'rain' | 'clearing';
/** The setting: left to change on its own, or held. */
export type WeatherChoice = 'changing' | WeatherKind;
export const WEATHER_CHOICES: readonly WeatherChoice[] = ['changing', 'clear', 'fair', 'cloudy', 'mist', 'overcast', 'rain', 'clearing'];

export interface Weather {
  /** 0 a bare sky .. 1 closed over. */
  cover: number;
  /** 0 the draw distance's own haze .. 1 mist. */
  haze: number;
  /** 0 full sun .. 1 none of it, and a grey sky. */
  gloom: number;
  /** 0 dry .. 1 pouring. */
  rain: number;
  /** 0 dry ground .. 1 soaked. Follows the rain, and outlasts it. */
  wet: number;
}

/** `fair` is the sky as it was before there was weather, to the byte. */
export const WEATHERS: Readonly<Record<WeatherKind, Readonly<Weather>>> = {
  clear: { cover: 0.12, haze: 0, gloom: 0, rain: 0, wet: 0 },
  fair: { cover: 0.35, haze: 0, gloom: 0, rain: 0, wet: 0 },
  cloudy: { cover: 0.6, haze: 0.05, gloom: 0.3, rain: 0, wet: 0 },
  // Damp: a mist settles.
  mist: { cover: 0.45, haze: 1, gloom: 0.4, rain: 0, wet: 0.3 },
  overcast: { cover: 1, haze: 0.2, gloom: 0.8, rain: 0, wet: 0 },
  rain: { cover: 1, haze: 0.45, gloom: 0.95, rain: 1, wet: 1 },
  // The sun out over soaked streets. Never drawn by lot: it is what comes of rain that gives
  // way to fair weather, and a setting of its own to keep it.
  clearing: { cover: 0.5, haze: 0.1, gloom: 0.1, rain: 0, wet: 0.9 },
};

/** How often each comes. Good weather leads: the light is what the world looks best in. */
const SHARES: ReadonlyArray<readonly [WeatherKind, number]> = [
  ['clear', 0.2], ['fair', 0.32], ['cloudy', 0.19], ['mist', 0.08], ['overcast', 0.09], ['rain', 0.12],
];
/** How much of the wet kinds' share a region keeps. */
const WETNESS: Readonly<Partial<Record<Region, number>>> = { desert: 0.1, mediterranean: 0.5 };

/** Game hours one weather lasts, the change into the next included: three or four minutes of
 * play, so a drive across town sees it turn. */
export const WEATHER_SPELL_HOURS = 5;
/** Share of a spell over which it turns into the next. */
const TURNING_SHARE = 0.45;
/** Game hours the ground takes to dry: about the two minutes a player has to enjoy it. */
const DRYING_HOURS = 3.5;
/** How far apart the rain before now is looked at, in hours. */
const DRYING_STEP = 0.25;
/** Gusts within a spell: how far the cover wanders, and over how many hours. */
const WANDER = 0.09;
const WANDER_HOURS = 0.9;

/** A stable 0..1 for the `index`th draw of a `stream` under a seed. */
function roll(seed: number, stream: number, index: number): number {
  let hash = Math.imul((seed ^ 0x9e3779b9) + index, 0x85ebca6b) ^ Math.imul(stream + 0x7f4a7c15, 0xc2b2ae35);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = Math.imul(hash ^ (hash >>> 13), 0x297a2d39);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4_294_967_296;
}
const KIND_STREAM = 1;
const WANDER_STREAM = 2;
const DAY_STREAM = 3;

function kindOfSpell(seed: number, spell: number, region: Region): WeatherKind {
  const wetness = WETNESS[region] ?? 1;
  const shares = SHARES.map(([kind, share]) => [kind, kind === 'clear' || kind === 'fair' ? share : share * wetness] as const);
  let remaining = roll(seed, KIND_STREAM, spell) * shares.reduce((sum, [, share]) => sum + share, 0);
  for (const [kind, share] of shares) {
    remaining -= share;
    if (remaining < 0) return kind;
  }
  return 'fair';
}

const smooth = (t: number) => t * t * (3 - 2 * t);

function wander(seed: number, hours: number): number {
  const at = hours / WANDER_HOURS;
  const step = Math.floor(at);
  return THREE.MathUtils.lerp(roll(seed, WANDER_STREAM, step), roll(seed, WANDER_STREAM, step + 1), smooth(at - step)) * 2 - 1;
}

/** The weather at `hours` of the `day`th day. */
export function weatherAt(
  choice: WeatherChoice, seed: number, day: number, hours: number, region: Region = currentRegion(),
): Weather {
  if (choice !== 'changing') return { ...WEATHERS[choice] };
  const clock = day * 24 + hours;
  const now = spellAt(seed, clock, region);
  // How wet the ground is follows from the rain there has been, not from a store of it, so
  // that dragging the clock back dries it again.
  let wet = now.wet;
  // The ground dries within a spell, so only this one and those beside it can have wet it.
  const spell = Math.floor(clock / WEATHER_SPELL_HOURS);
  if (![spell - 1, spell, spell + 1].some((index) => kindOfSpell(seed, index, region) === 'rain')) return now;
  for (let since = 0; since < DRYING_HOURS; since += DRYING_STEP) {
    const rain = since === 0 ? now.rain : spellAt(seed, clock - since, region).rain;
    wet = Math.max(wet, Math.min(1, rain * 1.6) * smooth(1 - since / DRYING_HOURS));
  }
  return { ...now, wet };
}

/** The changing weather's own share of it at `clock` hours, but for what rain has left. */
function spellAt(seed: number, clock: number, region: Region): Weather {
  const spell = Math.floor(clock / WEATHER_SPELL_HOURS);
  const into = clock / WEATHER_SPELL_HOURS - spell;
  const from = WEATHERS[kindOfSpell(seed, spell, region)];
  const to = WEATHERS[kindOfSpell(seed, spell + 1, region)];
  const t = smooth(THREE.MathUtils.clamp((into - (1 - TURNING_SHARE)) / TURNING_SHARE, 0, 1));
  const mix = (key: keyof Weather) => THREE.MathUtils.lerp(from[key], to[key], t);
  const wandered = wander(seed, clock);
  const cover = THREE.MathUtils.clamp(mix('cover') + wandered * WANDER, 0, 1);
  return {
    cover,
    haze: mix('haze'),
    // Only the damp of a mist: the rain's share is weatherAt's.
    wet: Math.min(WEATHERS.mist.wet, mix('haze') > 0.5 ? (mix('haze') - 0.5) * 2 * WEATHERS.mist.wet : 0),
    gloom: THREE.MathUtils.clamp(mix('gloom') * (1 + wandered * 0.15), 0, 1),
    // Only once the sky has closed: mixed straight, the first drops fell out of blue sky.
    rain: THREE.MathUtils.smoothstep(mix('rain'), 0.7, 1) * (0.8 + 0.2 * wandered),
  };
}

/** What sets one day apart from the next. */
export interface DayCharacter {
  /** How fast the clock runs by night, in the golden hours and by day, against the usual. */
  pace: { night: number; golden: number; day: number };
  /** The low sun's haze: -1 rose .. 0 the usual peach .. 1 gold. */
  sunset: number;
  /** How strongly the low sun colours the sky, against the usual. */
  vividness: number;
}

export const PLAIN_DAY: Readonly<DayCharacter> = { pace: { night: 1, golden: 1, day: 1 }, sunset: 0, vividness: 1 };

/** Paces run from a third slower to a third faster, so a day takes some 14 to 24 minutes. */
const PACE_SPREAD = 1.33;

export function dayCharacter(seed: number, day: number): DayCharacter {
  const at = (index: number) => roll(seed, DAY_STREAM + index, day);
  const pace = (index: number) => PACE_SPREAD ** (at(index) * 2 - 1);
  return {
    pace: { night: pace(0), golden: pace(1), day: pace(2) },
    sunset: at(3) * 2 - 1,
    vividness: 0.7 + at(4) * 0.7,
  };
}

const ROSE = new THREE.Color(0xd98794);
const GOLD = new THREE.Color(0xe3a868);
/**
 * What each weather turns the sky and its light toward, at one unit of its own brightness:
 * by day, and round the low sun and through the night. Each is picked against the lamps'
 * amber, which is the one warm thing left in bad weather: rain is the blue-green opposite
 * it, deepening to indigo; a dry closed sky goes pewter, then mauve; mist takes the light's
 * own colour, pearl and then peach.
 */
const MOODS = {
  dull: { day: new THREE.Color(0.95, 1, 1.08), low: new THREE.Color(1.16, 0.93, 1.3) },
  rain: { day: new THREE.Color(0.72, 1.04, 1.2), low: new THREE.Color(0.8, 0.94, 1.6) },
  mist: { day: new THREE.Color(1.06, 1, 0.92), low: new THREE.Color(1.42, 0.93, 0.68) },
} as const;
/** Sun heights (the direction's own up) between which a mood goes from its low to its day. */
const LOW_SUN = [0.08, 0.42] as const;
const luminance = (color: THREE.Color) => 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;

const _tint = new THREE.Color();
const _low = new THREE.Color();
/** `color` toward `mood` at its own brightness, times `level`. */
function moved(color: THREE.Color, mood: THREE.Color, share: number, level: number): void {
  color.lerp(_tint.copy(mood).multiplyScalar(luminance(color) * level / luminance(mood)), share);
}

/** Away from its own grey: 0 leaves it, 1 doubles what sets it apart. */
function deepened(color: THREE.Color, by: number): void {
  const grey = luminance(color);
  color.setRGB(
    Math.max(0, color.r + (color.r - grey) * by),
    Math.max(0, color.g + (color.g - grey) * by),
    Math.max(0, color.b + (color.b - grey) * by),
  );
}

/** How far the sun has come out over wet ground, 0..1: the light after rain. */
export function clearing(weather: Weather): number {
  return THREE.MathUtils.smoothstep(weather.wet, 0.3, 0.9) * (1 - weather.rain) * (1 - THREE.MathUtils.smoothstep(weather.gloom, 0.1, 0.7));
}

/** How strong a rainbow stands opposite the sun, 0..1. None once the sun is down. */
export function rainbow(weather: Weather, sky: Pick<SkyState, 'sunDirection'>): number {
  return clearing(weather) * THREE.MathUtils.smoothstep(sky.sunDirection.y, 0.02, 0.12);
}

/**
 * The hour's sky under this weather, on this day.
 *
 * `starVisibility` is left alone. It is the night factor the lamps, windows and pools run on,
 * not just the stars, which the clouds already hide; and the ambient keeps all its
 * strength, since at night it is what makes an unlit street playable at all.
 */
export function weatheredSky(sky: SkyState, weather: Weather, day: Readonly<DayCharacter> = PLAIN_DAY): SkyState {
  const { gloom } = weather;
  const lowSun = THREE.MathUtils.smoothstep(sky.sunGlow, 0.55, 1);
  const low = 1 - THREE.MathUtils.smoothstep(sky.sunDirection.y, LOW_SUN[0], LOW_SUN[1]);
  const daylight = 1 - sky.starVisibility;
  const mist = THREE.MathUtils.smoothstep(weather.haze, 0.5, 1);
  const washed = clearing(weather);
  // A bare sky, and one rain has washed: the blue overhead deepens, and the light with it.
  const crisp = Math.max(1 - THREE.MathUtils.smoothstep(weather.cover, 0.12, 0.35), washed) * daylight;

  const backgroundColor = sky.backgroundColor.clone();
  // By brightness: only where the haze is lit at all, or a tint would glow on after dusk.
  const tinted = _tint.copy(day.sunset < 0 ? ROSE : GOLD);
  tinted.multiplyScalar(luminance(backgroundColor) / luminance(tinted));
  backgroundColor.lerp(tinted, Math.abs(day.sunset) * lowSun * 0.7);
  const zenithColor = sky.zenithColor.clone();
  const ambientSkyColor = sky.ambientSkyColor.clone();
  const ambientGroundColor = sky.ambientGroundColor.clone();
  const keyColor = sky.key.color.clone();
  const sunColor = sky.sunColor.clone();

  const mood = MOODS.dull.day.clone().lerp(MOODS.rain.day, weather.rain)
    .lerp(_low.copy(MOODS.dull.low).lerp(MOODS.rain.low, weather.rain), low);
  moved(backgroundColor, mood, gloom * 0.85, 0.8);
  // Lifted toward the horizon's: a closed sky is much the same all over.
  zenithColor.lerp(_tint.copy(backgroundColor).multiplyScalar(0.7), gloom * 0.85);
  moved(ambientSkyColor, mood, gloom * 0.8, 1);
  moved(ambientGroundColor, mood, gloom * 0.6, 1);

  if (mist > 0) {
    // Light hangs in it: brighter than the sky behind, and at night the town's own glow.
    const pearl = MOODS.mist.day.clone().lerp(MOODS.mist.low, low);
    moved(backgroundColor, pearl, mist * 0.75, 1 + 0.12 * daylight + 0.9 * sky.starVisibility);
    zenithColor.lerp(_tint.copy(backgroundColor).multiplyScalar(0.8), mist * 0.6);
    moved(ambientSkyColor, pearl, mist * 0.5, 1);
  }
  if (crisp > 0) {
    deepened(zenithColor, 0.3 * crisp);
    zenithColor.multiplyScalar(1 - 0.12 * crisp);
    deepened(backgroundColor, 0.18 * crisp);
    deepened(ambientSkyColor, 0.25 * crisp);
    moved(keyColor, GOLD, 0.3 * washed * daylight, 1.1);
  }
  // A curve, so a closed sky casts no shadow while a broken one still does.
  const sunlight = (1 - gloom) ** 1.6 * (1 + 0.08 * crisp + 0.14 * washed * daylight);
  return {
    ...sky,
    backgroundColor,
    zenithColor,
    ambientSkyColor,
    ambientGroundColor,
    // By day what the clouds take from the sun they spread over the whole sky.
    ambientIntensity: sky.ambientIntensity * (1 + 0.22 * gloom * daylight),
    sunIntensity: sky.sunIntensity * sunlight,
    key: { ...sky.key, color: keyColor, intensity: sky.key.intensity * sunlight },
    // Its disc and glow in the sky, which the clouds alone would let shine through.
    sunColor: sunColor.multiplyScalar(sunlight),
    sunGlow: sky.sunGlow * THREE.MathUtils.lerp(1, day.vividness, lowSun) * (1 + 0.8 * mist + 0.35 * washed),
  };
}

/** How many times thicker mist makes the haze. */
const MIST_THICKENING = 1.3;
/** Past this the street ahead goes with the skyline. */
const THICKEST_FOG = 0.012;

/** The haze's density under this weather, over the draw distance's own. */
export function weatheredFog(density: number, weather: Weather): number {
  return Math.max(density, Math.min(THICKEST_FOG, density * (1 + MIST_THICKENING * weather.haze)));
}
