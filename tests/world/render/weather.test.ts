import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { cloudEdge, FAIR_COVER_EDGE } from '@/world/render/clouds';
import { createRain, rainFallen } from '@/world/render/rain';
import { advanceTimeOfDay, skyState } from '@/world/render/timeOfDay';
import {
  dayCharacter, PLAIN_DAY, WEATHER_CHOICES, WEATHERS, weatherAt, weatheredFog, weatheredSky, type Weather,
} from '@/world/render/weather';

const HOURS = Array.from({ length: 24 * 60 * 10 }, (_, index) => index / 10);
const at = (seed: number, clock: number) => weatherAt('changing', seed, Math.floor(clock / 24), clock % 24);

describe('changing weather', () => {
  it('is the same for the same seed and clock, and another for another seed', () => {
    expect(at(7, 31.5)).toEqual(at(7, 31.5));
    const covers = (seed: number) => [2, 9, 16, 23, 30].map((clock) => at(seed, clock).cover);
    expect(covers(7)).not.toEqual(covers(8));
  });

  it('turns gradually, midnight included', () => {
    let last = at(3, 0);
    for (const clock of HOURS) {
      const now = at(3, clock);
      for (const key of ['cover', 'haze', 'gloom', 'rain'] as const) {
        expect(now[key]).toBeGreaterThanOrEqual(0);
        expect(now[key]).toBeLessThanOrEqual(1);
        // A tenth of an hour is some ten of the clock's half-second steps.
        expect(Math.abs(now[key] - last[key])).toBeLessThan(key === 'rain' ? 0.3 : 0.2);
      }
      last = now;
    }
  });

  it('rains only out of a closed sky, some of the time, and hardly ever over a desert', () => {
    const wet = (region?: 'desert') => [1, 2, 3, 4].flatMap((seed) => HOURS.map((clock) =>
      weatherAt('changing', seed, Math.floor(clock / 24), clock % 24, region))).filter((weather) => weather.rain > 0);
    const here = wet();
    for (const weather of here) expect(weather.cover).toBeGreaterThan(0.6);
    const share = here.length / (4 * HOURS.length);
    expect(share).toBeGreaterThan(0.04);
    expect(share).toBeLessThan(0.2);
    expect(wet('desert').length).toBeLessThan(here.length / 3);
  });

  it('holds still at a chosen kind', () => {
    for (const choice of WEATHER_CHOICES) {
      if (choice !== 'changing') expect(weatherAt(choice, 5, 2, 13)).toEqual(WEATHERS[choice]);
    }
  });
});

describe('a day of its own', () => {
  it('runs longer or shorter than the next, within bounds', () => {
    const minutes = Array.from({ length: 12 }, (_, day) => {
      const { pace } = dayCharacter(11, day);
      let hours = 0;
      let seconds = 0;
      for (let next = advanceTimeOfDay(hours, 0.5, pace); next > hours; next = advanceTimeOfDay(hours, 0.5, pace)) {
        hours = next;
        seconds += 0.5;
      }
      return seconds / 60;
    });
    expect(Math.max(...minutes) - Math.min(...minutes)).toBeGreaterThan(3);
    expect(Math.min(...minutes)).toBeGreaterThan(13);
    expect(Math.max(...minutes)).toBeLessThan(25);
  });

  it('colours its low sun its own way, and leaves noon and midnight alike', () => {
    const rose = { ...PLAIN_DAY, sunset: -1 };
    const gold = { ...PLAIN_DAY, sunset: 1 };
    const haze = (hours: number, day: typeof rose) => weatheredSky(skyState(hours), WEATHERS.fair, day).backgroundColor;
    expect(haze(17.8, rose).b).toBeGreaterThan(haze(17.8, gold).b * 1.2);
    for (const hours of [0, 12]) expect(haze(hours, rose).getHex()).toBe(haze(hours, gold).getHex());
  });
});

describe('the sky under weather', () => {
  const luminance = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  it('is the plain sky in fair weather', () => {
    for (const hours of [0, 7, 12, 18, 20]) {
      const sky = skyState(hours);
      const fair = weatheredSky(sky, WEATHERS.fair);
      expect(fair.backgroundColor.getHex()).toBe(sky.backgroundColor.getHex());
      expect(fair.zenithColor.getHex()).toBe(sky.zenithColor.getHex());
      expect(fair.key.intensity).toBe(sky.key.intensity);
      expect(fair.sunGlow).toBeCloseTo(sky.sunGlow, 10);
      expect(fair.ambientIntensity).toBe(sky.ambientIntensity);
    }
  });

  it('loses its sun and its blue under rain, and keeps the lamps\' night and the fill', () => {
    const noon = skyState(12);
    const wet = weatheredSky(noon, WEATHERS.rain);
    expect(wet.key.intensity).toBeLessThan(noon.key.intensity * 0.2);
    const blueness = (c: THREE.Color) => c.b / c.r;
    expect(blueness(wet.zenithColor)).toBeLessThan(blueness(noon.zenithColor) / 2);
    for (const hours of [0, 19, 22]) {
      const night = skyState(hours);
      const under = weatheredSky(night, WEATHERS.rain);
      expect(under.starVisibility).toBe(night.starVisibility);
      expect(under.ambientIntensity * luminance(under.ambientSkyColor))
        .toBeGreaterThan(night.ambientIntensity * luminance(night.ambientSkyColor) * 0.85);
    }
  });

  it('never touches the sky it is given', () => {
    const sky = skyState(18);
    const before = [sky.backgroundColor, sky.zenithColor, sky.sunColor, sky.ambientSkyColor].map((c) => c.getHex());
    weatheredSky(sky, WEATHERS.rain, { ...PLAIN_DAY, sunset: 1 });
    expect([sky.backgroundColor, sky.zenithColor, sky.sunColor, sky.ambientSkyColor].map((c) => c.getHex())).toEqual(before);
  });

  it('thickens the haze in mist, and never thins or closes it', () => {
    expect(weatheredFog(0.004, WEATHERS.fair)).toBe(0.004);
    expect(weatheredFog(0.004, WEATHERS.mist)).toBeGreaterThan(0.008);
    expect(weatheredFog(0.0075, WEATHERS.mist)).toBeLessThanOrEqual(0.012);
    expect(weatheredFog(0.02, WEATHERS.mist)).toBe(0.02);
  });

  it('closes the clouds over as the cover grows, through today\'s fair sky', () => {
    expect(cloudEdge(WEATHERS.fair.cover)).toBeCloseTo(FAIR_COVER_EDGE, 10);
    const edges = [0, 0.2, 0.35, 0.5, 0.6, 0.8, 1].map(cloudEdge);
    for (let index = 1; index < edges.length; index += 1) expect(edges[index]).toBeLessThan(edges[index - 1]);
  });
});

describe('rain', () => {
  const linesOf = (rain: ReturnType<typeof createRain>) => rain.object as THREE.LineSegments;
  const falling = (weather: Pick<Weather, 'rain'>, sheltered = false) => {
    const rain = createRain();
    rain.update(weather.rain, new THREE.Color(0x889099), 0);
    rain.setAnimationTime(5, sheltered);
    return rain;
  };

  it('draws nothing when it is dry, and more the harder it rains', () => {
    expect(linesOf(falling({ rain: 0 })).visible).toBe(false);
    expect(linesOf(falling({ rain: 1 })).visible).toBe(true);
    expect(linesOf(falling({ rain: 1 }, true)).visible).toBe(false);
    const drawn = (amount: number) => linesOf(falling({ rain: amount })).geometry.drawRange.count;
    expect(drawn(1)).toBeGreaterThan(drawn(0.4));
  });

  it('falls as a function of the clock, kept small after hours of it', () => {
    const late = rainFallen(40_000.25, new THREE.Vector3());
    expect(rainFallen(40_000.25, new THREE.Vector3(9, 9, 9)).toArray()).toEqual(late.toArray());
    for (const value of late.toArray()) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(26);
    }
  });
});
