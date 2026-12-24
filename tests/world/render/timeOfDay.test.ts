import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  advanceTimeOfDay,
  DAY_CLOCK_PACE,
  HOME_SUN_PATH,
  sunPathFor,
  keyLight,
  moonDirection,
  sceneLighting,
  sunElevation,
  sunOffset,
  skyState,
  SUN_DISTANCE,
  GOLDEN_CLOCK_PACE,
  NIGHT_CLOCK_PACE,
  TIME_CYCLE_HOURS_PER_SECOND,
  timeOfDayPace,
} from '@/world/render/timeOfDay';

describe('time of day', () => {
  it('places the sun at the horizon at sunrise/sunset and overhead at noon', () => {
    expect(sunElevation(6)).toBeCloseTo(0, 5);
    expect(sunElevation(18)).toBeCloseTo(0, 5);
    expect(sunElevation(12)).toBeCloseTo(1, 5);
  });

  it('lingers near the horizon through longer dawn and dusk transitions', () => {
    expect(sunElevation(7)).toBeGreaterThan(0);
    expect(sunElevation(7)).toBeLessThan(0.1);
    expect(sunElevation(17)).toBeGreaterThan(0);
    expect(sunElevation(17)).toBeLessThan(0.1);
  });

  it('places the sun straight down at midnight', () => {
    expect(sunElevation(0)).toBeCloseTo(-1, 5);
    expect(sunElevation(24)).toBeCloseTo(-1, 5);
  });

  it('wraps hours outside 0-24 the same as their in-range equivalent', () => {
    expect(sunElevation(30)).toBeCloseTo(sunElevation(6), 5);
    expect(sunElevation(-6)).toBeCloseTo(sunElevation(18), 5);
  });

  it('raises the sun offset above the car at noon and drops it below at midnight', () => {
    expect(sunOffset(12).y).toBeGreaterThan(0);
    expect(sunOffset(0).y).toBeLessThan(0);
  });

  it('rises in the east, peaks in the south and sets in the west', () => {
    // geo.ts: +x is east, +z is south.
    const sunrise = sunOffset(6);
    expect(sunrise.x).toBeGreaterThan(0);
    expect(Math.abs(sunrise.y)).toBeLessThan(1e-6);
    expect(Math.abs(sunrise.z)).toBeLessThan(1e-6);

    const sunset = sunOffset(18);
    expect(sunset.x).toBeLessThan(0);
    expect(Math.abs(sunset.y)).toBeLessThan(1e-6);

    const noon = sunOffset(12);
    expect(noon.z).toBeGreaterThan(0);
    expect(Math.abs(noon.x)).toBeLessThan(1e-6);
    expect(THREE.MathUtils.radToDeg(Math.asin(noon.y / noon.length()))).toBeCloseTo(48, 4);
  });

  it('never climbs high enough to light every wall at grazing incidence', () => {
    // A sun through the zenith leaves all four walls of every building at ndl = 0 and
    // collapses each shadow into its own footprint.
    for (let index = 0; index < 96; index += 1) {
      const offset = sunOffset((index / 96) * 24);
      const altitude = THREE.MathUtils.radToDeg(Math.asin(offset.y / offset.length()));
      expect(altitude).toBeLessThanOrEqual(48 + 1e-6);
    }
  });

  it('crosses the horizon on the same hour the palette does', () => {
    for (let index = 0; index < 96; index += 1) {
      const hours = (index / 96) * 24;
      const elevation = sunElevation(hours);
      if (Math.abs(elevation) < 1e-9) continue;
      expect(Math.sign(sunOffset(hours).y)).toBe(Math.sign(elevation));
    }
  });

  it('puts the moon high in the south at midnight', () => {
    const moon = moonDirection(0);
    expect(moon.y).toBeGreaterThan(0.7);
    expect(moon.z).toBeGreaterThan(0);
  });

  it('is brightest and most neutral at noon, dim and cool at midnight', () => {
    const noon = skyState(12);
    const midnight = skyState(0);
    expect(noon.sunIntensity).toBeGreaterThan(midnight.sunIntensity);
    expect(noon.ambientIntensity).toBeGreaterThan(midnight.ambientIntensity);
    expect(midnight.ambientIntensity).toBeGreaterThanOrEqual(0.9);
    expect(midnight.ambientSkyColor.r).toBeGreaterThan(0.35);
    expect(midnight.ambientGroundColor.r).toBeGreaterThan(0.15);
    expect(midnight.backgroundColor.getHex()).toBe(0x060d22);
  });

  it('lights a wall in shade by day with at least a quarter of what its sunlit side gets', () => {
    const luminance = (color: { r: number; g: number; b: number }) => 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    for (const hours of [10, 12, 14]) {
      const sky = skyState(hours);
      const shade = ((luminance(sky.ambientSkyColor) + luminance(sky.ambientGroundColor)) / 2) * sky.ambientIntensity;
      // The sun low enough at 48 degrees to give a wall facing it two thirds.
      const sun = luminance(sky.sunColor) * sky.sunIntensity * Math.cos((48 * Math.PI) / 180);
      expect(shade / (shade + sun)).toBeGreaterThan(0.25);
      expect(luminance(sky.ambientGroundColor)).toBeLessThan(luminance(sky.ambientSkyColor) * 0.6);
    }
  });

  it('fills the shade at sunset with a cooler light than the sun\'s, and no darker than at night', () => {
    const sunset = skyState(18);
    expect(sunset.ambientSkyColor.b / sunset.ambientSkyColor.r).toBeGreaterThan(1);
    expect(sunset.sunColor.b / sunset.sunColor.r).toBeLessThan(0.2);
    expect(sunset.ambientIntensity).toBeGreaterThanOrEqual(skyState(0).ambientIntensity);
  });

  it('parts the low sun from the sky over it, and leaves the haze no redder than a peach', () => {
    const warmth = (color: { r: number; b: number }) => color.r / color.b;
    for (const hours of [6, 7, 17, 18]) {
      const sky = skyState(hours);
      expect(warmth(sky.sunColor)).toBeGreaterThan(3);
      expect(warmth(sky.zenithColor)).toBeLessThan(0.5);
      expect(warmth(sky.ambientSkyColor)).toBeLessThan(0.8);
      // The haze is all round the horizon; as orange as the sun it left the frame no blue.
      expect(warmth(sky.backgroundColor)).toBeLessThan(4);
    }
  });

  it('keeps a blue hour after the sunset, gone by full night', () => {
    const blueHour = skyState(19.75).backgroundColor;
    expect(blueHour.b).toBeGreaterThan(blueHour.r * 2);
    expect(blueHour.b).toBeGreaterThan(skyState(22).backgroundColor.b * 3);
  });

  it('sun intensity rises and falls smoothly with the sun elevation across the day', () => {
    const samples = Array.from({ length: 96 }, (_, index) => skyState((index / 96) * 24).sunIntensity);
    for (const value of samples) expect(value).toBeGreaterThanOrEqual(0);
    // Noon (index 48) should be the brightest sample, midnight (index 0) the dimmest.
    const maxIndex = samples.indexOf(Math.max(...samples));
    const minIndex = samples.indexOf(Math.min(...samples));
    expect(Math.abs(maxIndex - 48)).toBeLessThanOrEqual(2);
    expect(minIndex === 0 || minIndex === samples.length - 1).toBe(true);
  });

  it('hides stars/moon in full daylight and shows them at night', () => {
    expect(skyState(12).starVisibility).toBe(0);
    expect(skyState(0).starVisibility).toBe(1);
  });

  it('ramps star/moon visibility smoothly across dusk instead of snapping on', () => {
    const dusk = skyState(18.5).starVisibility;
    const lateDusk = skyState(19).starVisibility;
    const night = skyState(22).starVisibility;
    expect(dusk).toBeGreaterThan(0);
    expect(dusk).toBeLessThan(1);
    expect(lateDusk).toBeGreaterThan(dusk);
    expect(night).toBe(1);
  });

  it('scatters the most light around the sun at golden hour and none at night', () => {
    const goldenHour = skyState(18.2).sunGlow;
    const noon = skyState(12).sunGlow;
    expect(goldenHour).toBeGreaterThan(noon);
    expect(noon).toBeGreaterThan(0);
    expect(skyState(0).sunGlow).toBe(0);
  });

  it('points the sky at the sun the light comes from', () => {
    for (const hours of [7, 12, 17.5]) {
      const sky = skyState(hours);
      expect(sky.sunDirection.length()).toBeCloseTo(1, 6);
      expect(sky.sunDirection.dot(sunOffset(hours).normalize())).toBeCloseTo(1, 6);
    }
  });

  it('gives the sky a distinct zenith color from its horizon color', () => {
    const noon = skyState(12);
    expect(noon.zenithColor.getHex()).not.toBe(noon.backgroundColor.getHex());
  });

  it('puts the moon roughly opposite the sun', () => {
    const sun = sunOffset(12).normalize();
    const moon = moonDirection(12);
    expect(moon.dot(sun)).toBeCloseTo(-1, 5);
    expect(moon.length()).toBeCloseTo(1, 5);
  });

  it('hands the custom shaders the same lighting the real lights get', () => {
    // The custom-shader path and the DirectionalLight/HemisphereLight path have to agree
    // or the city is lit by a different sun than the ground it stands on.
    for (const hours of [3, 6, 9, 14, 18.5, 22]) {
      const sky = skyState(hours);
      const lighting = sceneLighting(hours);
      expect(lighting.sunColor.getHex()).toBe(sky.key.color.getHex());
      expect(lighting.sunIntensity).toBe(sky.key.intensity);
      expect(lighting.sunDirection.dot(sky.key.offset.clone().normalize())).toBeCloseTo(1, 6);
      expect(lighting.skyColor.getHex()).toBe(sky.ambientSkyColor.getHex());
      expect(lighting.groundColor.getHex()).toBe(sky.ambientGroundColor.getHex());
      expect(lighting.ambientIntensity).toBe(sky.ambientIntensity);
      expect(lighting.nightFactor).toBe(sky.starVisibility);
      // What water reflects at a grazing angle is the band the fog fades the shore into.
      expect(lighting.horizonColor.getHex()).toBe(sky.backgroundColor.getHex());
      expect(lighting.zenithColor.getHex()).toBe(sky.zenithColor.getHex());
    }
  });

  it('gives the shaders the key light as a unit direction, not the position offset', () => {
    for (const hours of [6, 12, 18, 22]) {
      const lighting = sceneLighting(hours);
      expect(lighting.sunDirection.length()).toBeCloseTo(1, 6);
      expect(lighting.sunDirection.dot(keyLight(hours).offset.normalize())).toBeCloseTo(1, 6);
    }
  });

  it('keys the scene on the sun by day and on the moon by night', () => {
    // The sun at 22:00 is two hundred metres under the street; a light parked there
    // shines up at the city and lights nothing anyone can see.
    const night = keyLight(22);
    expect(night.offset.y).toBeGreaterThan(0);
    const moon = moonDirection(22).multiplyScalar(SUN_DISTANCE);
    expect(night.offset.distanceTo(moon)).toBeLessThan(1e-6);
    expect(night.intensity).toBeGreaterThan(0);
    // Moonlight is cool, the sun's last light is warm.
    expect(night.color.b).toBeGreaterThan(night.color.r);

    const noon = keyLight(12);
    expect(noon.offset.distanceTo(sunOffset(12))).toBeLessThan(1e-6);
    expect(noon.intensity).toBe(skyState(12).sunIntensity);
    expect(noon.shadowIntensity).toBe(1);
    expect(night.shadowIntensity).toBeLessThan(1);
  });

  it('never lights the city from deep under the ground', () => {
    const fiveDegreesDown = Math.sin(THREE.MathUtils.degToRad(-5));
    for (let index = 0; index < 960; index += 1) {
      const key = keyLight((index / 960) * 24);
      if (key.intensity > 0.05) expect(key.offset.y / SUN_DISTANCE).toBeGreaterThan(fiveDegreesDown);
    }
  });

  it('hands the key over from the sun to the moon while it lights nothing', () => {
    // The light jumps across the sky when it swaps, so the swap must land where both
    // ramps are dark or every shadow in the city flips on one frame.
    for (const [from, to] of [[17.5, 20], [4, 6.5]]) {
      let previous = keyLight(from);
      let swaps = 0;
      for (let hours = from; hours <= to; hours += 0.005) {
        const key = keyLight(hours);
        if (Math.sign(key.offset.y) !== Math.sign(previous.offset.y)
          && key.offset.distanceTo(previous.offset) > SUN_DISTANCE) {
          swaps += 1;
          expect(key.intensity).toBeLessThan(1e-3);
          expect(previous.intensity).toBeLessThan(1e-3);
        }
        previous = key;
      }
      expect(swaps).toBe(1);
    }
  });

  it('fades the street-lamp fill in with the night and leaves daylight untouched', () => {
    // Street lamps are emissive geometry, not real lights, so without this stand-in the
    // physically correct answer for asphalt at midnight is black — true, and unplayable.
    expect(sceneLighting(12).nightFill.getHex()).toBe(0x000000);
    expect(sceneLighting(14).nightFill.getHex()).toBe(0x000000);

    const midnight = sceneLighting(0).nightFill;
    const dusk = sceneLighting(19).nightFill;
    expect(midnight.r).toBeGreaterThan(0);
    expect(midnight.r).toBeGreaterThan(dusk.r);
    // Warm, like the lamp bulbs it stands in for — not a neutral grey lift.
    expect(midnight.r).toBeGreaterThan(midnight.b);
  });

  it('keeps the sun distance fixed so a shadow camera can bound its depth range', () => {
    for (const hours of [0, 5, 11, 17, 23]) {
      expect(sunOffset(hours).length()).toBeCloseTo(SUN_DISTANCE, 4);
    }
  });
});

describe('the sun path by latitude', () => {
  const noonAltitude = (latitude: number) => THREE.MathUtils.radToDeg(Math.asin(sunOffset(12, sunPathFor(latitude)).normalize().y));

  it('is home\'s own at home', () => {
    expect(sunPathFor(59.31).noonAxis.x).toBeCloseTo(HOME_SUN_PATH.noonAxis.x, 6);
    expect(sunPathFor(59.31).noonAxis.y).toBeCloseTo(HOME_SUN_PATH.noonAxis.y, 6);
    expect(sunPathFor(59.31).noonAxis.z).toBeCloseTo(HOME_SUN_PATH.noonAxis.z, 6);
    expect(skyState(12).sunDirection.toArray()).toEqual(skyState(12, HOME_SUN_PATH).sunDirection.toArray());
  });

  it('climbs higher nearer the equator, within bounds', () => {
    expect(noonAltitude(48.87)).toBeGreaterThan(noonAltitude(59.31));
    expect(noonAltitude(40.76)).toBeGreaterThan(noonAltitude(48.87));
    expect(noonAltitude(22.28)).toBeLessThanOrEqual(64 + 1e-6);
    expect(noonAltitude(0)).toBeLessThanOrEqual(64 + 1e-6);
    expect(noonAltitude(78.22)).toBeGreaterThanOrEqual(24 - 1e-6);
  });

  it('peaks due south north of the equator and due north south of it', () => {
    const north = sunOffset(12, sunPathFor(40.76));
    const south = sunOffset(12, sunPathFor(-33.87));
    // +z is south in the local frame.
    expect(north.z).toBeGreaterThan(0);
    expect(south.z).toBeLessThan(0);
    // It still rises in the east and sets in the west either way.
    expect(sunOffset(6.5, sunPathFor(-33.87)).x).toBeGreaterThan(0);
    expect(sunOffset(17.5, sunPathFor(-33.87)).x).toBeLessThan(0);
    // And the moon stands opposite it.
    expect(moonDirection(0, sunPathFor(-33.87)).z).toBeLessThan(0);
  });

  it('changes the light\'s direction and nothing else', () => {
    const away = sunPathFor(-22.97);
    for (const hours of [3, 7, 12, 19]) {
      const home = skyState(hours);
      const there = skyState(hours, away);
      expect(there.backgroundColor.getHex()).toBe(home.backgroundColor.getHex());
      expect(there.key.intensity).toBe(home.key.intensity);
      expect(sceneLighting(hours, away).sunIntensity).toBe(sceneLighting(hours).sunIntensity);
      expect(sunOffset(hours, away).length()).toBeCloseTo(SUN_DISTANCE, 4);
    }
  });
});

describe('advanceTimeOfDay', () => {
  /** Real seconds the clock, stepped as App steps it, spends in each part of one day. */
  function realSecondsPerPhase() {
    const phase = (hours: number) => {
      const elevation = sunElevation(hours);
      return elevation < -0.15 ? 'night' : elevation < 0.35 ? 'twilight' : 'day';
    };
    const spent = { night: 0, twilight: 0, day: 0 };
    let hours = 12;
    let total = 0;
    let crossedMidnight = false;
    while (total < 2_000) {
      spent[phase(hours)] += 0.2;
      const next = advanceTimeOfDay(hours, 0.2);
      total += 0.2;
      if (next < hours) crossedMidnight = true;
      hours = next;
      if (crossedMidnight && hours >= 12) break;
    }
    return { ...spent, total };
  }

  it('runs slowest in the golden hours, and at the same pace by night and by day', () => {
    expect(timeOfDayPace(0)).toBeCloseTo(NIGHT_CLOCK_PACE, 6);
    expect(timeOfDayPace(12)).toBeCloseTo(DAY_CLOCK_PACE, 6);
    // Low over the horizon, on it, and just under it.
    for (const hours of [5.5, 6, 6.5, 17.5, 18, 18.5]) expect(timeOfDayPace(hours)).toBeCloseTo(GOLDEN_CLOCK_PACE, 6);
    expect(advanceTimeOfDay(0, 10)).toBeCloseTo(10 * TIME_CYCLE_HOURS_PER_SECOND * NIGHT_CLOCK_PACE, 6);
    expect(advanceTimeOfDay(12, 10)).toBeCloseTo(12 + 10 * TIME_CYCLE_HOURS_PER_SECOND * DAY_CLOCK_PACE, 6);
  });

  it('changes pace along a ramp rather than at a step', () => {
    let last = timeOfDayPace(5);
    for (let hours = 5; hours <= 11; hours += 0.05) {
      const pace = timeOfDayPace(hours);
      expect(Math.abs(pace - last)).toBeLessThan(0.05);
      last = pace;
    }
  });

  it('takes about eighteen minutes over a day, half of it golden hours', () => {
    const { night, twilight, day, total } = realSecondsPerPhase();
    expect(total).toBeGreaterThan(17 * 60);
    expect(total).toBeLessThan(19 * 60);
    expect(twilight / total).toBeGreaterThan(0.45);
    expect(night).toBeGreaterThan(4 * 60);
    expect(day).toBeGreaterThan(3 * 60);
  });

  it('lands one long step where many short ones would, across a dawn', () => {
    let stepped = 3;
    for (let i = 0; i < 600; i += 1) stepped = advanceTimeOfDay(stepped, 0.2);
    // Within a few clock minutes: both are Euler steps, at 0.25s and 0.2s.
    expect(advanceTimeOfDay(3, 120)).toBeCloseTo(stepped, 2);
  });

  it('wraps across midnight', () => {
    // Past midnight comes back round to the small hours rather than running to 25.
    expect(advanceTimeOfDay(23.9, 10)).toBeCloseTo(23.9 + 10 * TIME_CYCLE_HOURS_PER_SECOND * NIGHT_CLOCK_PACE - 24, 6);
    expect(advanceTimeOfDay(23.9, 10)).toBeLessThan(1);
  });

  it('holds still for a zero step', () => {
    expect(advanceTimeOfDay(9.25, 0)).toBeCloseTo(9.25, 6);
  });
});
