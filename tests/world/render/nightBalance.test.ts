import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { getRoadStyle } from '@/world/roads/roadStyle';
import {
  LAMP_FILL_FLOOR,
  LAMP_POOL_PEAK,
  lampPoolFalloff,
  lampStrike,
  streetLampSources,
} from '@/world/props/lampLightMap';
import { WORLD_EXPOSURE } from '@/world/render/rendererSetup';
import {
  createSceneLightingUniforms,
  setLampPoolNight,
  WALL_FILL_FOOT,
  WALL_FILL_TOP,
  WALL_NIGHT_SKY,
  type SceneLighting,
} from '@/world/render/shaderLighting';
import { generateStreetLights } from '@/world/props/streetLights';
import { sceneLighting } from '@/world/render/timeOfDay';
import type { WorldRoad } from '@/world/types';

/**
 * Three's ACESFilmicToneMapping, as the renderer applies it, so the balance is judged on
 * screen and not in linear light: the curve's toe crushes dark asphalt harder than the
 * light falling on it drops, which is exactly where a gap between two pools goes unreadable.
 */
function acesFilmic(color: THREE.Vector3): THREE.Vector3 {
  const input = new THREE.Matrix3().set(
    0.59719, 0.35458, 0.04823,
    0.07600, 0.90834, 0.01566,
    0.02840, 0.13383, 0.83777,
  );
  const output = new THREE.Matrix3().set(
    1.60475, -0.53108, -0.07367,
    -0.10208, 1.10813, -0.00605,
    -0.00327, -0.07276, 1.07602,
  );
  const fit = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  const v = color.clone().multiplyScalar(WORLD_EXPOSURE / 0.6).applyMatrix3(input);
  v.set(fit(v.x), fit(v.y), fit(v.z));
  return v.applyMatrix3(output).clampScalar(0, 1);
}

const toVector = (color: THREE.Color) => new THREE.Vector3(color.r, color.g, color.b);

/** On-screen luminance, 0..1 in display (sRGB) terms, of an up-facing road fragment lit
 * as shadeSurface lights it: hemisphere ambient, the key light, and the night street light
 * (`street`, in the units of SceneLighting.nightFill). */
function screenLuminance(kind: string, lighting: SceneLighting, street: THREE.Vector3): number {
  const albedo = toVector(new THREE.Color(getRoadStyle(kind).color));
  const light = toVector(lighting.skyColor).multiplyScalar(lighting.ambientIntensity)
    .addScaledVector(toVector(lighting.sunColor), lighting.sunIntensity * Math.max(0, lighting.sunDirection.y))
    .add(street);
  return displayLuminance(light.multiply(albedo).multiplyScalar(1 / Math.PI));
}

/** Display (sRGB) luminance, 0..1, of a linear colour through the world's tone mapping. */
function displayLuminance(color: THREE.Vector3): number {
  const c = acesFilmic(color);
  const encode = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
  return 0.2126 * encode(c.x) + 0.7152 * encode(c.y) + 0.0722 * encode(c.z);
}

/** On-screen luminance of pale plaster in the shade of the key light, lit as the facades and
 * the skyline are (shadeSurfaceWith under wallNightShare), no lamp by. */
function shadedWall(lighting: SceneLighting, fillShare: number): number {
  const sky = lighting.ambientIntensity * THREE.MathUtils.lerp(1, WALL_NIGHT_SKY, lighting.nightFactor);
  const light = toVector(lighting.skyColor).add(toVector(lighting.groundColor)).multiplyScalar(sky / 2)
    .addScaledVector(toVector(lighting.nightFill), fillShare);
  return displayLuminance(light.multiply(toVector(new THREE.Color(0xd8d3c8))).multiplyScalar(1 / Math.PI));
}

/** The night street light the shaders give a point on a lamp-lit street: the floor of the
 * flat fill plus every pool reaching it (nightStreetLight in shaderLighting.ts). */
function lampLitStreet(lighting: SceneLighting, x: number, z: number, sources: ReturnType<typeof streetLampSources>) {
  const light = toVector(lighting.nightFill).multiplyScalar(lighting.nightFactor > 0 ? LAMP_FILL_FLOOR : 1);
  const intensity = LAMP_POOL_PEAK * lampStrike(lighting.nightFactor);
  for (const source of sources) {
    const { oval } = source;
    const aside = oval ? (x - source.x) * oval.z - (z - source.z) * oval.x : 0;
    const along = Math.sqrt(Math.max(0, (x - source.x) ** 2 + (z - source.z) ** 2 - aside ** 2));
    // An oval pool is a round one squeezed across its length.
    const falloff = lampPoolFalloff(Math.hypot(along, oval ? (aside * source.radius) / oval.across : aside), source.radius);
    light.add(new THREE.Vector3(source.r, source.g, source.b).multiplyScalar(falloff * intensity));
  }
  return light;
}

/** Darkest and brightest asphalt along a lane of a long straight lamp-lit street, well
 * away from either end, against the same asphalt under the old flat fill. */
function laneProfile(kind: string, width: number, hours: number) {
  const road: WorldRoad = { id: kind, kind, width, points: [{ x: 0, z: 0 }, { x: 400, z: 0 }] };
  const sources = streetLampSources(generateStreetLights([road]));
  const lighting = sceneLighting(hours);
  let darkest = Infinity;
  let brightest = -Infinity;
  for (const laneZ of [-width / 4, 0, width / 4]) {
    for (let x = 100; x <= 300; x += 0.5) {
      const luminance = screenLuminance(kind, lighting, lampLitStreet(lighting, x, laneZ, sources));
      darkest = Math.min(darkest, luminance);
      brightest = Math.max(brightest, luminance);
    }
  }
  const flatFill = screenLuminance(kind, lighting, toVector(lighting.nightFill));
  return { darkest, brightest, flatFill };
}

describe('night street balance', () => {
  for (const [kind, width] of [['residential', 8], ['primary', 12], ['motorway', 16]] as const) {
    for (const hours of [22, 0]) {
      it(`keeps ${kind} asphalt between pools readable at ${hours}:00, and the pools reading as light`, () => {
        const { darkest, brightest, flatFill } = laneProfile(kind, width, hours);
        // The gap between two lamps is darker than the old flat fill, which is the point,
        // but never so dark that the lane goes: dark major-road asphalt in the toe of the
        // tone curve fell to about 60% of its old on-screen level at a floor of 0.6.
        expect(darkest / flatFill).toBeGreaterThan(0.72);
        // Under a lamp it is unmistakably lit, or the pools are not worth their fetch.
        expect(brightest / darkest).toBeGreaterThan(2);
      });
    }
  }

  it('changes nothing by day: no pools and the flat fill, which is black, wherever a lamp stands', () => {
    const noon = sceneLighting(12);
    expect(noon.nightFactor).toBe(0);
    expect(noon.nightFill.getHex()).toBe(0);
    const uniforms = createSceneLightingUniforms();
    setLampPoolNight(uniforms, noon.nightFactor);
    expect(uniforms.uLampPoolIntensity.value).toBe(0);
    const { darkest, brightest } = laneProfile('residential', 8, 12);
    expect(brightest).toBeCloseTo(darkest, 12);
  });

  it('keeps a pale wall darker at night than in the shade at noon, and darkest above the lamps', () => {
    const noon = shadedWall(sceneLighting(12), WALL_FILL_FOOT);
    for (const hours of [22, 0]) {
      const foot = shadedWall(sceneLighting(hours), WALL_FILL_FOOT);
      const top = shadedWall(sceneLighting(hours), WALL_FILL_TOP);
      expect(foot).toBeLessThan(noon * 0.8);
      expect(top).toBeLessThan(foot);
      // Dim, not gone: the city still stands against the sky behind it.
      expect(top).toBeGreaterThan(displayLuminance(toVector(sceneLighting(hours).horizonColor)) * 1.5);
    }
  });
});
