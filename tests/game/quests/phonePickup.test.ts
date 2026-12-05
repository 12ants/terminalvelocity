/**
 * The phone lying on Sergels torg: where it lies, checked against the shipped tiles the
 * way the opening ride's start is, and the small pure rules for reaching and drawing it.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { START_LOCATION, TELEPORT_LOCATIONS } from '@/game/config';
import {
  PHONE_FOUND_FLAG, PHONE_PICKUP_LOCATION, PHONE_PICKUP_RADIUS, phoneBob, phoneInReach, phoneSpin,
} from '@/game/quests/phonePickup';
import { isSafeSpawnPoint } from '@/game/randomSpawn';
import { lngLatToLocal } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import type { WorldData } from '@/world/types';
import openingProject from '@/story/projects/terminalvelocity-opening.json';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';
const NETWORK_TEMPLATE = 'https://tiles.invalid/{z}/{x}/{y}.pbf';
const PRESET = TELEPORT_LOCATIONS.find((location) => location.label === 'Sergels Torg')!;

describe('the phone on Sergels torg, on the shipped tiles', () => {
  let data: WorldData;

  beforeAll(async () => {
    resetTileSource();
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      if (input === TILE_INDEX_URL) return { ok: true, status: 200, json: async () => ({ tiles: [NETWORK_TEMPLATE] }) };
      const local = /^\/worldcache\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(input);
      if (local) {
        const bytes = readFileSync(resolve(rootDir, 'vendor/worldcache/tiles', local[1], local[2], `${local[3]}.pbf`));
        const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        return { ok: true, status: 200, arrayBuffer: async () => body };
      }
      return { ok: false, status: 404 };
    }));
    data = await createMapLibreProvider().load(
      PHONE_PICKUP_LOCATION, { buildings: 300, terrain: 300 }, new AbortController().signal, START_LOCATION,
    );
  }, 30_000);

  afterAll(() => {
    vi.unstubAllGlobals();
    resetTileSource();
  });

  it('lies on open paving, clear of the fountain and every wall for four metres', () => {
    const phone = lngLatToLocal(START_LOCATION, PHONE_PICKUP_LOCATION);
    for (let step = 0; step < 16; step += 1) {
      const angle = (step / 16) * Math.PI * 2;
      for (const radius of [0, 1, 2, 3, 4]) {
        const point = { x: phone.x + Math.cos(angle) * radius, z: phone.z + Math.sin(angle) * radius };
        expect(isSafeSpawnPoint(point, data), `${radius}m at ${step}/16`).toBe(true);
      }
    }
  });

  it('puts the Sergels Torg teleport on open paving, in sight of the phone', () => {
    const preset = lngLatToLocal(START_LOCATION, PRESET);
    const phone = lngLatToLocal(START_LOCATION, PHONE_PICKUP_LOCATION);
    // It used to land in the pond round the obelisk.
    expect(isSafeSpawnPoint(preset, data)).toBe(true);
    const apart = Math.hypot(preset.x - phone.x, preset.z - phone.z);
    expect(apart).toBeGreaterThan(PHONE_PICKUP_RADIUS);
    expect(apart).toBeLessThan(15);
  });
});

describe('phone pickup rules', () => {
  it('is in reach within its radius and not beyond', () => {
    expect(phoneInReach(0, 0, 0, 0)).toBe(true);
    expect(phoneInReach(PHONE_PICKUP_RADIUS - 0.01, 0, 0, 0)).toBe(true);
    expect(phoneInReach(PHONE_PICKUP_RADIUS + 0.01, 0, 0, 0)).toBe(false);
  });

  it('moves as a pure function of the clock, hovering clear of the ground', () => {
    expect(phoneBob(12.3)).toBe(phoneBob(12.3));
    expect(phoneSpin(12.3)).toBe(phoneSpin(12.3));
    for (let time = 0; time < 10; time += 0.25) expect(phoneBob(time)).toBeGreaterThan(0.4);
  });

  it('records the find as a flag the opening project declares', () => {
    expect(openingProject.flags).toContain(PHONE_FOUND_FLAG);
  });
});
