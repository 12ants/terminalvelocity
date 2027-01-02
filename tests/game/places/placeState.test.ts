import { describe, expect, it } from 'vitest';
import { DOOR_AJAR, doorOpenness, initialPlaceState, gasLoot, spotLoot, spotPrompt, tubeLevel, pressSpot } from '@/game/places/placeState';
import { ITEMS } from '@/game/inventory/items';

/** Pockets with room for anything, and pockets with room for nothing. */
const take = () => true;
const full = () => false;
import { placeLayout, type PlaceLayout } from '@/world/places/placeLayout';
import { rectToWorld } from '@/world/places/placeRect';
import type { PlaceKind, WorldPlace } from '@/world/types';

function place(kind: PlaceKind, id: string): WorldPlace {
  const shop = { center: { x: 0, z: 0 }, angle: 0, halfWidth: 7, halfDepth: 5 };
  return {
    id, kind, use: kind === 'fuel' ? 'fuel' : 'convenience', shop, height: 4.5, buildingId: 'b',
    ...(kind === 'fuel' ? { canopy: { center: rectToWorld(shop, 0, 12.5), angle: 0, halfWidth: 8, halfDepth: 4.5 } } : {}),
  };
}

/** A place id whose door the layout left in `state`. */
function withDoor(state: PlaceLayout['door']['state']): { subject: WorldPlace; layout: PlaceLayout } {
  for (let index = 0; index < 200; index += 1) {
    const subject = place('fuel', `place:fuel:door:${index}`);
    const layout = placeLayout(subject);
    if (layout.door.state === state) return { subject, layout };
  }
  throw new Error(`no ${state} door`);
}

describe('the door', () => {
  it('slides open over a moment, and shut again', () => {
    const { subject, layout } = withDoor('closed');
    const state = initialPlaceState(subject.id, layout);
    const door = layout.spots.find((spot) => spot.kind === 'door')!;
    expect(doorOpenness(state, 0)).toBe(0);
    expect(spotPrompt(door, layout, state, 0)).toBe('E · OPEN THE DOOR');
    pressSpot(subject.id, subject.kind, door, layout, state, 10, take);
    expect(doorOpenness(state, 10)).toBe(0);
    expect(doorOpenness(state, 10.45)).toBeGreaterThan(0.2);
    expect(doorOpenness(state, 11)).toBe(1);
    expect(spotPrompt(door, layout, state, 11)).toBe('E · CLOSE THE DOOR');
    pressSpot(subject.id, subject.kind, door, layout, state, 12, take);
    expect(doorOpenness(state, 13)).toBe(0);
  });

  it('stands ajar wide enough to squeeze through, and opens the rest of the way', () => {
    const { subject, layout } = withDoor('ajar');
    const state = initialPlaceState(subject.id, layout);
    expect(doorOpenness(state, 0)).toBe(DOOR_AJAR);
    expect(DOOR_AJAR * layout.door.width).toBeGreaterThan(0.9);
    const door = layout.spots.find((spot) => spot.kind === 'door')!;
    expect(spotPrompt(door, layout, state, 0)).toBe('E · OPEN THE DOOR');
    pressSpot(subject.id, subject.kind, door, layout, state, 5, take);
    expect(doorOpenness(state, 6)).toBe(1);
  });

  it('offers nothing at a door smashed in', () => {
    const { subject, layout } = withDoor('smashed');
    const state = initialPlaceState(subject.id, layout);
    const door = layout.spots.find((spot) => spot.kind === 'door')!;
    expect(doorOpenness(state, 0)).toBe(1);
    expect(spotPrompt(door, layout, state, 0)).toBeNull();
  });
});

describe('the lights', () => {
  const subject = place('shop', 'place:shop:lights');
  const layout = placeLayout(subject);
  const tubes = layout.tubes.map((tube, index) => ({ tube, index })).filter(({ tube }) => !tube.dead);

  it('are dark without power, and a dead tube never lights', () => {
    const state = { ...initialPlaceState(subject.id, layout), power: false };
    for (const { tube, index } of tubes) expect(tubeLevel(subject.id, index, tube, state, 100)).toBe(0);
    const dead = layout.tubes.findIndex((tube) => tube.dead);
    if (dead >= 0) expect(tubeLevel(subject.id, dead, layout.tubes[dead], { ...state, power: true }, 100)).toBe(0);
  });

  it('are a pure function of the clock', () => {
    const state = { ...initialPlaceState(subject.id, layout), power: true, powerSince: 3 };
    for (const t of [3.2, 4, 50, 1234.5]) {
      for (const { tube, index } of tubes) {
        expect(tubeLevel(subject.id, index, tube, state, t)).toBe(tubeLevel(subject.id, index, tube, state, t));
      }
    }
  });

  it('stutter after the power comes on, then mostly burn', () => {
    const state = { ...initialPlaceState(subject.id, layout), power: true, powerSince: 0 };
    const { tube, index } = tubes[0];
    const stutter = new Set<number>();
    for (let t = 0; t < 1.5; t += 0.05) stutter.add(tubeLevel(subject.id, index, tube, state, t));
    expect(stutter.size).toBeGreaterThan(1);
    let lit = 0;
    for (let t = 10; t < 70; t += 0.25) if (tubeLevel(subject.id, index, tube, state, t) > 0.3) lit += 1;
    expect(lit).toBeGreaterThan(100);
  });

  it('come on and go off at the switch, where there is power', () => {
    const state = initialPlaceState(subject.id, layout);
    const lights = layout.spots.find((spot) => spot.kind === 'lights')!;
    const before = state.power;
    const result = pressSpot(subject.id, subject.kind, lights, layout, state, 7, take);
    if (state.mains) {
      expect(state.power).toBe(!before);
      expect(state.powerSince).toBe(7);
    } else {
      expect(state.power).toBe(false);
      expect(result.line).toMatch(/power/);
    }
  });
});

describe('searching', () => {
  it('turns up one thing worth having in a place, once, and then nothing more', () => {
    for (const kind of ['fuel', 'shop', 'diner'] as PlaceKind[]) {
      const subject = place(kind, `place:${kind}:search`);
      const layout = placeLayout(subject);
      const state = initialPlaceState(subject.id, layout);
      const searchable = layout.spots.filter((spot) => spot.kind !== 'door' && spot.kind !== 'lights');
      const finds = [];
      for (const spot of searchable) {
        const result = pressSpot(subject.id, kind, spot, layout, state, 1, take);
        expect(result.line, spot.id).toBeTruthy();
        if (result.took.some((stack) => ITEMS[stack.item].kind === 'consumable')) finds.push(result.took);
      }
      expect(finds, kind).toEqual([[{ item: { fuel: 'energy-drink', shop: 'water', diner: 'cola' }[kind], count: 1 }]]);
      for (const spot of searchable) {
        const again = pressSpot(subject.id, kind, spot, layout, state, 2, take);
        expect(again.took).toEqual([]);
        expect(again.line).toBe('Nothing else here.');
      }
    }
  });

  it('keeps the find in the till of a diner too small for a kitchen', () => {
    const shop = { center: { x: 0, z: 0 }, angle: 0, halfWidth: 3.5, halfDepth: 2.4 };
    const subject: WorldPlace = { id: 'place:diner:small', kind: 'diner', use: 'cafe', shop, height: 4, buildingId: 'b' };
    const layout = placeLayout(subject);
    expect(layout.spots.some((spot) => spot.kind === 'kitchen')).toBe(false);
    const till = layout.spots.find((spot) => spot.kind === 'till')!;
    const state = initialPlaceState(subject.id, layout);
    // First of what it holds: a till may have ammunition under the find.
    expect(pressSpot(subject.id, 'diner', till, layout, state, 0, take).took[0]).toEqual({ item: 'glucose', count: 1 });
  });

  it('has gas at every filling station, once: two cans at one pump, and one at some of the others', () => {
    let others = 0;
    for (let index = 0; index < 60; index += 1) {
      const subject = place('fuel', `place:fuel:pumps:${index}`);
      const layout = placeLayout(subject);
      const state = initialPlaceState(subject.id, layout);
      const pumps = layout.spots.filter((spot) => spot.kind === 'pump');
      const took = pumps.map((pump) => {
        expect(spotPrompt(pump, layout, state, 0)).toBe('E · TRY THE PUMP');
        return pressSpot(subject.id, 'fuel', pump, layout, state, 0, take).took;
      });
      expect(took[0]).toEqual([{ item: 'gas-can', count: 2 }]);
      for (const cans of took.slice(1)) if (cans.length) others += 1;
      for (const pump of pumps) expect(pressSpot(subject.id, 'fuel', pump, layout, state, 1, take).took).toEqual([]);
    }
    expect(others / 180).toBeGreaterThan(0.3);
    expect(others / 180).toBeLessThan(0.6);
  });

  it('has a gas can on a shelf elsewhere only once in a long while', () => {
    let shelves = 0;
    let cans = 0;
    for (let index = 0; index < 400; index += 1) {
      const subject = place('shop', `place:shop:gas:${index}`);
      const layout = placeLayout(subject);
      for (const spot of layout.spots) {
        const gas = gasLoot(subject.id, 'shop', spot, layout);
        if (spot.kind !== 'shelves') expect(gas).toBeNull();
        else { shelves += 1; if (gas) cans += 1; }
      }
    }
    expect(cans).toBeGreaterThan(0);
    expect(cans / shelves).toBeLessThan(0.06);
  });

  it('leaves a find where it is when there is no room for it, to be had later', () => {
    const subject = place('fuel', 'place:fuel:full');
    const layout = placeLayout(subject);
    const state = initialPlaceState(subject.id, layout);
    const fridge = layout.spots.find((spot) => spot.kind === 'fridge')!;
    expect(pressSpot(subject.id, 'fuel', fridge, layout, state, 0, full)).toEqual({ line: 'No room to carry it.', took: [] });
    expect(state.found).toBe(false);
    expect(state.searched.has(fridge.id)).toBe(false);
    expect(pressSpot(subject.id, 'fuel', fridge, layout, state, 1, take).took).toEqual([{ item: 'energy-drink', count: 1 }]);
  });
});

describe('what else a search turns up', () => {
  const spotsOf = (kind: PlaceKind, index: number) => {
    const subject = place(kind, `place:${kind}:loot:${index}`);
    return { subject, layout: placeLayout(subject) };
  };

  it('puts a pistol in a filling station\'s till about a third of the time', () => {
    let pistols = 0;
    for (let index = 0; index < 400; index += 1) {
      const { subject, layout } = spotsOf('fuel', index);
      const till = layout.spots.find((spot) => spot.kind === 'till');
      if (till && spotLoot(subject.id, 'fuel', till)?.stacks.some((stack) => stack.item === 'pistol')) pistols += 1;
    }
    expect(pistols / 400).toBeGreaterThan(0.2);
    expect(pistols / 400).toBeLessThan(0.4);
  });

  it('gives a gun with its first rounds, and ammunition in counts a stack can hold', () => {
    for (let index = 0; index < 200; index += 1) {
      for (const kind of ['fuel', 'shop', 'diner'] as PlaceKind[]) {
        const { subject, layout } = spotsOf(kind, index);
        for (const spot of layout.spots) {
          const loot = spotLoot(subject.id, kind, spot);
          if (!loot) continue;
          expect(loot.line).toBeTruthy();
          const gun = loot.stacks.find((stack) => ITEMS[stack.item].kind === 'weapon');
          if (gun?.item === 'pistol') expect(loot.stacks).toEqual([{ item: 'pistol', count: 1 }, { item: 'pistol-rounds', count: 6 }]);
          if (gun?.item === 'shotgun') expect(loot.stacks).toEqual([{ item: 'shotgun', count: 1 }, { item: 'shotgun-shells', count: 4 }]);
          for (const stack of loot.stacks) {
            if (stack.item === 'pistol-rounds' && !gun) expect(stack.count).toBeGreaterThanOrEqual(6);
            if (stack.item === 'pistol-rounds' && !gun) expect(stack.count).toBeLessThanOrEqual(12);
            if (stack.item === 'shotgun-shells' && !gun) expect(stack.count).toBeGreaterThanOrEqual(4);
            if (stack.item === 'shotgun-shells' && !gun) expect(stack.count).toBeLessThanOrEqual(8);
          }
        }
      }
    }
  });

  it('is the same for the same place and spot every time', () => {
    const { subject, layout } = spotsOf('diner', 7);
    for (const spot of layout.spots) expect(spotLoot(subject.id, 'diner', spot)).toEqual(spotLoot(subject.id, 'diner', spot));
  });

  it('never keeps anything in a fridge or at a pump, nor at the door or the lights', () => {
    for (let index = 0; index < 200; index += 1) {
      const { subject, layout } = spotsOf('fuel', index);
      for (const spot of layout.spots) {
        if (['fridge', 'pump', 'door', 'lights'].includes(spot.kind)) expect(spotLoot(subject.id, 'fuel', spot)).toBeNull();
      }
    }
  });

  it('turns up a shotgun in about a quarter of the diners with a kitchen, searched in full', () => {
    let kitchens = 0;
    let shotguns = 0;
    for (let index = 0; index < 400; index += 1) {
      const { subject, layout } = spotsOf('diner', index);
      if (!layout.spots.some((spot) => spot.kind === 'kitchen')) continue;
      kitchens += 1;
      const state = initialPlaceState(subject.id, layout);
      const found = layout.spots.flatMap((spot) => pressSpot(subject.id, 'diner', spot, layout, state, 0, take).took);
      if (found.some((stack) => stack.item === 'shotgun')) shotguns += 1;
    }
    expect(kitchens).toBeGreaterThan(100);
    expect(shotguns / kitchens).toBeGreaterThan(0.15);
    expect(shotguns / kitchens).toBeLessThan(0.35);
  });

  it('hands over a find and what else its spot holds together, or neither', () => {
    for (let index = 0; index < 400; index += 1) {
      const { subject, layout } = spotsOf('diner', index);
      const kitchen = layout.spots.find((spot) => spot.kind === 'kitchen');
      const loot = kitchen ? spotLoot(subject.id, 'diner', kitchen) : null;
      if (!kitchen || !loot) continue;
      const state = initialPlaceState(subject.id, layout);
      expect(pressSpot(subject.id, 'diner', kitchen, layout, state, 0, full).took).toEqual([]);
      expect(state.found).toBe(false);
      const result = pressSpot(subject.id, 'diner', kitchen, layout, state, 1, take);
      expect(result.took).toEqual([{ item: 'cola', count: 1 }, ...loot.stacks]);
      expect(result.line).toContain(loot.line);
      return;
    }
    throw new Error('no diner kitchen with anything besides its cola');
  });

  it('hands a till\'s pistol over once, and then has nothing else', () => {
    for (let index = 0; index < 400; index += 1) {
      const { subject, layout } = spotsOf('fuel', index);
      const till = layout.spots.find((spot) => spot.kind === 'till');
      const loot = till ? spotLoot(subject.id, 'fuel', till) : null;
      if (!till || !loot?.stacks.some((stack) => stack.item === 'pistol')) continue;
      const state = initialPlaceState(subject.id, layout);
      expect(pressSpot(subject.id, 'fuel', till, layout, state, 0, take)).toEqual({ line: loot.line, took: loot.stacks });
      expect(pressSpot(subject.id, 'fuel', till, layout, state, 1, take)).toEqual({ line: 'Nothing else here.', took: [] });
      return;
    }
    throw new Error('no station with a pistol in its till');
  });
});
