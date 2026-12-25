import { describe, expect, it } from 'vitest';
import { isLookedFor, LOOK_FOR_TYPES } from '@/game/lookFor';

const typesOf = (kind: string, subclass = kind) => LOOK_FOR_TYPES.filter((type) => isLookedFor(type, { class: kind, subclass }));

describe('isLookedFor', () => {
  it('puts each thing the map mixes up under the one type a player means', () => {
    expect(typesOf('fuel')).toEqual(['gas']);
    expect(typesOf('fuel', 'charging_station')).toEqual([]);
    expect(typesOf('shop', 'convenience')).toEqual(['grocery']);
    expect(typesOf('shop', 'jewelry')).toEqual(['shop']);
    expect(typesOf('art_gallery', 'artwork')).toEqual([]);
    expect(typesOf('museum')).toEqual(['sight']);
    expect(typesOf('waste_basket')).toEqual([]);
  });
});
