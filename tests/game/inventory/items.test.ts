import { describe, expect, it } from 'vitest';
import { AMMO_ITEM, ITEMS, isItemId, WEAPON_ITEM, type ItemId } from '@/game/inventory/items';

describe('the item catalogue', () => {
  it('names every item by its own id', () => {
    for (const [id, def] of Object.entries(ITEMS)) expect(def.id).toBe(id);
  });

  it('stacks consumables to 5, rounds and shells to 200, and the rest singly', () => {
    for (const def of Object.values(ITEMS)) {
      if (def.kind === 'consumable') expect(def.stack, def.id).toBe(5);
      if ((def.kind === 'weapon' && def.id !== 'grenade') || def.kind === 'key') expect(def.stack, def.id).toBe(1);
    }
    expect(ITEMS['pistol-rounds'].stack).toBe(200);
    expect(ITEMS['shotgun-shells'].stack).toBe(200);
  });

  it('restores what the design says each consumable restores', () => {
    const effects: Array<[ItemId, number, number]> = [
      ['energy-drink', 1, 0],
      ['cola', 1, 0],
      ['water', 0.5, 20],
      ['chocolate', 0, 40],
      ['glucose', 0.5, 25],
      ['meat', 0.25, 50],
    ];
    for (const [id, staminaShare, health] of effects) {
      expect(ITEMS[id].kind, id).toBe('consumable');
      expect(ITEMS[id].staminaShare ?? 0, id).toBe(staminaShare);
      expect(ITEMS[id].health ?? 0, id).toBe(health);
    }
  });

  it('knows its own ids and nothing else', () => {
    expect(isItemId('pistol')).toBe(true);
    expect(isItemId('bazooka')).toBe(false);
    expect(isItemId(3)).toBe(false);
  });

  it('pairs each weapon with its item, and each gun with its ammunition', () => {
    for (const [weapon, item] of Object.entries(WEAPON_ITEM)) {
      expect(ITEMS[item].kind).toBe('weapon');
      expect(ITEMS[item].weapon).toBe(weapon);
    }
    for (const [weapon, item] of Object.entries(AMMO_ITEM)) expect(ITEMS[item].ammoFor).toBe(weapon);
    // What needs no feeding, and what is its own ammunition.
    expect(AMMO_ITEM.chainsaw).toBeUndefined();
    expect(AMMO_ITEM.grenade).toBe(WEAPON_ITEM.grenade);
    expect(AMMO_ITEM.pistol).toBe('pistol-rounds');
    expect(AMMO_ITEM.shotgun).toBe('shotgun-shells');
    expect(AMMO_ITEM.crowbar).toBeUndefined();
    expect(ITEMS['pistol-rounds'].ammoFor).toBe('pistol');
    expect(ITEMS.shotgun.weapon).toBe('shotgun');
  });
});
