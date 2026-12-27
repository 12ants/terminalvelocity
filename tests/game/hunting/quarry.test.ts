import { describe, expect, it } from 'vitest';
import { carcassInReach, fallenShare, QUARRY, takeMeat, type Carcass, type QuarryKind } from '@/game/hunting/quarry';
import { addAll, countOf, emptyInventory, type Inventory } from '@/game/inventory/inventory';
import { WEAPONS } from '@/game/combat/weapons';

const carcass = (kind: QuarryKind, x: number, meat = QUARRY[kind].meat, y = 0): Carcass => ({
  kind, x, y, z: 0, meat, cut(pieces) { this.meat -= pieces; },
});
const at = { x: 0, y: 0, z: 0 };

describe('what can be hunted', () => {
  it('takes more to bring down the bigger it is, and has more meat on it', () => {
    const { gull, fox, deer, horse } = QUARRY;
    expect(gull.hp).toBeLessThan(WEAPONS.pistol.damage);
    expect(fox.hp).toBeLessThanOrEqual(WEAPONS.pistol.damage);
    expect(deer.hp).toBeGreaterThan(fox.hp);
    expect(horse.hp).toBeGreaterThan(deer.hp);
    expect([gull.meat, fox.meat, deer.meat, horse.meat]).toEqual([1, 1, 3, 5]);
  });

  it('falls all the way over and no further', () => {
    expect(fallenShare(0)).toBe(0);
    expect(fallenShare(0.3)).toBeGreaterThan(0);
    expect(fallenShare(60)).toBe(1);
  });
});

describe('meat', () => {
  it('is cut from the nearest carcass in reach that has any, on this level', () => {
    const near = carcass('deer', 1.2);
    expect(carcassInReach([carcass('fox', 1.5), near], at)).toBe(near);
    expect(carcassInReach([carcass('deer', 3)], at)).toBeNull();
    expect(carcassInReach([carcass('deer', 1, 0)], at)).toBeNull();
    expect(carcassInReach([carcass('deer', 1, 3, 4)], at)).toBeNull();
  });

  it('goes in the pockets as far as there is room, and the rest stays', () => {
    let inventory: Inventory = emptyInventory().map((_, slot) => (slot === 0 ? { item: 'meat', count: 3 } : { item: 'phone', count: 1 }));
    const take = (stacks: Parameters<typeof addAll>[1]) => {
      const next = addAll(inventory, stacks);
      if (next) inventory = next;
      return next !== null;
    };
    const horse = carcass('horse', 1);
    expect(takeMeat(horse, take)).toBe(2);
    expect(countOf(inventory, 'meat')).toBe(5);
    expect(horse.meat).toBe(3);
    expect(takeMeat(horse, take)).toBe(0);
    inventory = emptyInventory();
    expect(takeMeat(horse, take)).toBe(3);
    expect(carcassInReach([horse], at)).toBeNull();
  });
});
