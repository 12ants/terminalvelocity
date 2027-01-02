import { describe, expect, it } from 'vitest';
import { guessHeights } from '@/world/buildings/guessedHeights';
import type { WorldBuilding } from '@/world/types';

const building = (id: string, x: number, z: number, width: number, depth: number, height = 5): WorldBuilding => ({
  id, height, properties: { render_height: height },
  rings: [[{ x, z }, { x: x + width, z }, { x: x + width, z: z + depth }, { x, z: z + depth }]],
});
/** A city of 20 m blocks with 8 m streets, or of houses 60 m apart. */
const town = (pace: number, size: number) => Array.from({ length: 400 }, (_, i) =>
  building(`b${i}`, (i % 20) * pace, Math.floor(i / 20) * pace, size, size));
const mean = (buildings: readonly WorldBuilding[]) => buildings.reduce((sum, { height }) => sum + height, 0) / buildings.length;

describe('guessHeights', () => {
  it('leaves Sweden as the map has it', () => {
    const buildings = town(28, 20);
    expect(guessHeights(buildings, 'nordic')).toBe(buildings);
  });

  it('builds a dense centre up and keeps houses in gardens low', () => {
    const centre = mean(guessHeights(town(28, 20), 'desert'));
    const edge = mean(guessHeights(town(60, 11), 'desert'));
    expect(centre).toBeGreaterThan(14);
    expect(edge).toBeLessThan(10);
  });

  it('touches nothing the map has measured, no kiosk and no place', () => {
    const measured = building('measured', 800, 0, 20, 20, 12);
    const kiosk = building('kiosk', 850, 0, 5, 5);
    const shop = { ...building('shop', 900, 0, 20, 20), place: 'shop' };
    const out = guessHeights([...town(28, 20), measured, kiosk, shop], 'desert');
    for (const kept of [measured, kiosk, shop]) expect(out).toContain(kept);
  });

  it('gives a building the same height whatever else was loaded, a few blocks off', () => {
    const buildings = town(28, 20);
    const at = (from: readonly WorldBuilding[]) => guessHeights([...from], 'eastAsia').find(({ id }) => id === 'b210')?.height;
    expect(at(buildings)).toBe(at([...buildings, building('far', 5_000, 5_000, 30, 30)]));
  });

  it('gives two laps of one building cut by a tile edge one height', () => {
    const cut = [building('west', 1_000, 0, 30, 20), building('east', 1_024, 0, 30, 20)];
    const out = guessHeights([...town(28, 20), ...cut], 'desert');
    expect(out.find(({ id }) => id === 'west')?.height).toBe(out.find(({ id }) => id === 'east')?.height);
  });

  it('keeps a tower rising out of a podium nobody measured', () => {
    const podium = building('podium', 200, 200, 40, 40);
    const tower = building('tower', 210, 210, 15, 15, 18);
    const out = guessHeights([...town(28, 20).filter(({ rings: [[{ x, z }]] }) => x < 160 || z < 160), podium, tower], 'desert');
    expect(out.find(({ id }) => id === 'podium')?.height).toBeLessThanOrEqual(9);
  });
});
