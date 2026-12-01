import { describe, expect, it } from 'vitest';
import { insidePlace, placeDoorway, placeLayout, type PlaceLayout, type PlaceSolid } from '@/world/places/placeLayout';
import { rectToWorld } from '@/world/places/placeRect';
import type { PlaceKind, WorldPlace } from '@/world/types';

function place(kind: PlaceKind, halfWidth: number, halfDepth: number, id = `place:${kind}:${halfWidth}:${halfDepth}`, canopy = kind === 'fuel'): WorldPlace {
  const shop = { center: { x: 40, z: -20 }, angle: 0.3, halfWidth, halfDepth };
  return {
    id, kind, use: kind === 'fuel' ? 'fuel' : kind === 'shop' ? 'convenience' : 'fast_food',
    shop, height: 4.5, buildingId: 'b',
    ...(canopy ? { canopy: { center: rectToWorld(shop, 0, halfDepth + 3 + 4.5), angle: 0.3, halfWidth: 8, halfDepth: 4.5 } } : {}),
  };
}

const SIZES: Array<[number, number]> = [[2.4, 2], [3.5, 2.8], [5, 3.5], [7, 5], [12, 8], [18, 11]];
const KINDS: PlaceKind[] = ['fuel', 'shop', 'diner'];

/** Whether (x, z) is within a solid's footprint, grown by `margin`. */
function inSolid(solid: PlaceSolid, x: number, z: number, margin = 0): boolean {
  return Math.abs(x - solid.x) <= solid.w / 2 + margin && Math.abs(z - solid.z) <= solid.d / 2 + margin;
}

function blocking(layout: PlaceLayout): PlaceSolid[] {
  return layout.solids.filter((solid) => (solid.kind === 'wall' || solid.kind === 'fixture') && solid.base === 'floor');
}

describe('placeLayout', () => {
  it('is the same mess every time', () => {
    const one = placeLayout(place('fuel', 7, 5));
    const two = placeLayout(place('fuel', 7, 5));
    expect(two).toEqual(one);
    expect(placeLayout(place('fuel', 7, 5, 'another')).boxes).not.toEqual(one.boxes);
  });

  for (const kind of KINDS) {
    for (const [halfWidth, halfDepth] of SIZES) {
      describe(`a ${kind} ${halfWidth * 2} x ${halfDepth * 2}m`, () => {
        const layout = placeLayout(place(kind, halfWidth, halfDepth));
        const { room, door } = layout;

        it('has a way in through the door that nothing stands in', () => {
          // From a metre outside the door to two metres in, down its middle, or less in a
          // kiosk, whose counter is across the room in front of the door.
          for (let z = halfDepth + 1; z >= halfDepth - Math.min(2, room.halfDepth * 0.7); z -= 0.1) {
            const standing = blocking(layout).filter((solid) => inSolid(solid, door.x, z, 0.25) && solid.y - solid.h / 2 < door.height);
            expect(standing, `at z ${z.toFixed(1)}`).toEqual([]);
          }
        });

        it('keeps its fittings inside the room', () => {
          for (const box of layout.boxes.filter((candidate) => candidate.layer === 'inside')) {
            expect(Math.abs(box.x), `${box.tone} x`).toBeLessThanOrEqual(room.halfWidth + 0.6);
            expect(Math.abs(box.z), `${box.tone} z`).toBeLessThanOrEqual(room.halfDepth + 0.6);
          }
          for (const solid of layout.solids.filter((candidate) => candidate.kind === 'fixture' && candidate.base === 'floor')) {
            expect(Math.abs(solid.x) + solid.w / 2).toBeLessThanOrEqual(room.halfWidth + 0.3);
            expect(Math.abs(solid.z) + solid.d / 2).toBeLessThanOrEqual(room.halfDepth + 0.3);
          }
        });

        it('walls the room in on every side', () => {
          const walls = layout.solids.filter((solid) => solid.kind === 'wall');
          for (const [x, z] of [[0, -halfDepth + 0.1], [-halfWidth + 0.1, 0], [halfWidth - 0.1, 0]]) {
            expect(walls.some((solid) => inSolid(solid, x, z, 0.05))).toBe(true);
          }
          expect(layout.solids.some((solid) => solid.kind === 'floor')).toBe(true);
          expect(layout.solids.some((solid) => solid.kind === 'roof')).toBe(true);
        });

        it('has a door to try, and spots inside to stand at that nothing stands on', () => {
          expect(layout.spots.some((spot) => spot.kind === 'door')).toBe(true);
          for (const spot of layout.spots.filter((candidate) => candidate.base === 'floor' && candidate.kind !== 'door')) {
            expect(Math.abs(spot.x), spot.id).toBeLessThanOrEqual(room.halfWidth);
            expect(Math.abs(spot.z), spot.id).toBeLessThanOrEqual(room.halfDepth);
            expect(blocking(layout).filter((solid) => inSolid(solid, spot.x, spot.z, 0.2)), spot.id).toEqual([]);
          }
          const ids = layout.spots.map((spot) => spot.id);
          expect(new Set(ids).size).toBe(ids.length);
        });

        it('stands its ceiling under its roof, and its door under its ceiling', () => {
          expect(layout.ceiling).toBeLessThan(layout.height);
          expect(door.height).toBeLessThan(layout.ceiling);
          expect(door.width).toBeLessThanOrEqual(room.halfWidth * 2);
        });
      });
    }
  }

  it('puts the pumps under the canopy, on islands, each with a spot to try it from', () => {
    const layout = placeLayout(place('fuel', 7, 5));
    const canopy = layout.canopy!;
    const pumps = layout.spots.filter((spot) => spot.kind === 'pump');
    expect(pumps.length).toBe(4);
    for (const pump of pumps) {
      expect(Math.abs(pump.x)).toBeLessThan(canopy.halfWidth);
      expect(Math.abs(pump.z - canopy.z)).toBeLessThan(canopy.halfDepth);
    }
    // Pillars reach up to the canopy, whatever the ground does.
    expect(layout.solids.filter((solid) => solid.stretch === 'canopy')).toHaveLength(4);
  });

  it('leaves a shop with no canopy without a forecourt', () => {
    const layout = placeLayout(place('shop', 7, 5));
    expect(layout.canopy).toBeNull();
    expect(layout.boxes.some((box) => box.layer === 'forecourt')).toBe(false);
    expect(layout.spots.some((spot) => spot.kind === 'pump')).toBe(false);
  });

  it('opens its door onto the footprint\'s front, where the street is paved up to', () => {
    const subject = place('fuel', 7, 5);
    const doorway = placeDoorway(subject);
    expect(Math.hypot(doorway.outward.x, doorway.outward.z)).toBeCloseTo(1, 6);
    // A step out of the door is outside the room; a step in is inside it.
    expect(insidePlace(subject, doorway.point.x - doorway.outward.x, doorway.point.z - doorway.outward.z)).toBe(true);
    expect(insidePlace(subject, doorway.point.x + doorway.outward.x, doorway.point.z + doorway.outward.z)).toBe(false);
    const layout = placeLayout(subject);
    expect(rectToWorld(subject.shop, layout.door.x, subject.shop.halfDepth).x).toBeCloseTo(doorway.point.x, 6);
  });
});
