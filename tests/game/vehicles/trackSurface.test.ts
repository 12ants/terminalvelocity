import { describe, expect, it } from 'vitest';

import { createTrackSurface, type TrackSurfaceData } from '@/game/vehicles/trackSurface';
import type { LocalPoint, WorldBuilding, WorldRoad } from '@/world/types';

const square = (x: number, z: number, half: number): LocalPoint[] => [
  { x: x - half, z: z - half }, { x: x + half, z: z - half }, { x: x + half, z: z + half }, { x: x - half, z: z + half },
];
const road = (id: string, z: number, extra: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'residential', width: 6, points: [{ x: -200, z }, { x: 200, z }], ...extra,
});
const world = (extra: Partial<TrackSurfaceData> = {}): TrackSurfaceData => ({ roads: [], buildings: [], parks: [], plazas: [], ...extra });
/** Blocks close enough to be a city centre. */
const city: WorldBuilding[] = Array.from({ length: 400 }, (_, index) => ({
  id: `b${index}`, height: 18, rings: [square((index % 20) * 30 - 300, Math.floor(index / 20) * 30 - 300, 12)], properties: {},
}));

const soft = (data: TrackSurfaceData, x: number, z: number, groundY = 0) => createTrackSurface().softnessAt(x, z, groundY, 0, data);

describe('what a tyre rolls on', () => {
  it('is paved on a street and soft beside it', () => {
    const data = world({ roads: [road('street', 0)] });
    expect(soft(data, 10, 2.5)).toBe(0);
    expect(soft(data, 10, 6)).toBe(1);
  });

  it('is soft on a gravel road and a footpath out of town, paved where a street crosses it', () => {
    const data = world({ roads: [road('gravel', 0, { surface: 'gravel' }), road('path', 20, { kind: 'path', width: 2 }),
      road('street', 0, { points: [{ x: 50, z: -50 }, { x: 50, z: 50 }] })] });
    expect(soft(data, 0, 0)).toBe(1);
    expect(soft(data, 0, 20)).toBe(1);
    expect(soft(data, 50, 0)).toBe(0);
  });

  it('is paved between the houses of a city, but not in its park', () => {
    const data = world({ buildings: city, parks: [{ id: 'park', kind: 'grass', rings: [square(0, 0, 14)] }] });
    expect(soft(data, 60, 60)).toBeLessThan(0.1);
    expect(soft(data, 0, 0)).toBe(1);
  });

  it('is paved on a square, and on a deck whatever is under it', () => {
    const data = world({ plazas: [{ id: 'torg', kind: 'square', rings: [square(0, 0, 20)] }] });
    expect(soft(data, 5, 5)).toBe(0);
    expect(soft(data, 40, 0)).toBe(1);
    expect(soft(data, 40, 0, 6)).toBe(0);
  });

  it('follows the asker out of the patch it gathered, and into another snapshot', () => {
    const surface = createTrackSurface();
    const data = world({ roads: [road('far', 150)] });
    expect(surface.softnessAt(0, 0, 0, 0, data)).toBe(1);
    expect(surface.softnessAt(0, 150, 0, 0, data)).toBe(0);
    expect(surface.softnessAt(0, 150, 0, 0, world())).toBe(1);
  });
});
