import { describe, expect, it } from 'vitest';
import { BOAT_MODELS } from '@/game/vehicles/boatCatalog';
import type { BoatSpot } from '@/game/vehicles/boatField';
import { boatFloatsAt, type BoatWorld } from '@/game/vehicles/boatMotion';
import { shipBerth } from '@/game/vehicles/shipField';
import type { WorldShip } from '@/world/types';

/** Open water east of a quay along x = 0. */
const waterAt: BoatWorld['waterAt'] = (x) => (x > 0 ? { surface: 0, depth: Math.min(1.2, x) } : null);
const mapped = (length: number, z = 0): WorldShip => ({ id: `ship-${z}`, x: 6, z, heading: 0, length, beam: length / 6 });
const model = (spot: BoatSpot | null) => BOAT_MODELS[spot!.modelIndex];

describe('shipBerth', () => {
  it('lays a far larger ship where the map has one, by the same quay and afloat', () => {
    for (const length of [30, 45, 70]) {
      const spot = shipBerth(mapped(length), [], waterAt)!;
      expect(model(spot).ship).toBeDefined();
      expect(model(spot).length).toBeGreaterThan(length * 1.3);
      expect(boatFloatsAt(model(spot), spot.x, spot.z, spot.heading, waterAt)).toBe(0);
      expect(spot.x - model(spot).beam / 2).toBeLessThan(4);
      expect(Math.abs(Math.sin(spot.heading))).toBeLessThan(1e-6);
      expect(shipBerth(mapped(length), [], waterAt)).toEqual(spot);
    }
  });

  it('keeps clear of the ships already moored', () => {
    const moored: BoatSpot[] = [];
    for (const z of [0, 50, 100, 150]) {
      const spot = shipBerth(mapped(45, z), moored, waterAt);
      if (spot) moored.push(spot);
    }
    expect(moored.length).toBeGreaterThan(2);
    for (const [index, a] of moored.entries()) {
      for (const b of moored.slice(index + 1)) {
        const apartAlong = Math.abs(a.z - b.z) >= (model(a).length + model(b).length) / 2;
        const apartAcross = Math.abs(a.x - b.x) >= (model(a).beam + model(b).beam) / 2;
        expect(apartAlong || apartAcross).toBe(true);
      }
    }
  });

  it('takes a smaller one in a narrow basin, and none where there is no room', () => {
    const basin = (width: number): BoatWorld['waterAt'] => (x, z) => (x > 0 && x < width && Math.abs(z) < 32 ? { surface: 0, depth: 1.2 } : null);
    expect(model(shipBerth(mapped(70), [], basin(30))).id).toBe('ship_steamer');
    expect(shipBerth(mapped(70), [], basin(6))).toBeNull();
  });
});
