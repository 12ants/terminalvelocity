import { describe, expect, it } from 'vitest';
import { normalizeBuildingAppearance } from '@/world/normalizeAppearance';

describe('building appearance normalization', () => {
  it('normalizes useful OSM appearance tags', () => {
    expect(normalizeBuildingAppearance({
      building: ' Apartments ',
      'building:use': 'Residential',
      'building:colour': '#aabbcc',
      'roof:color': 'Red',
      'roof:shape': 'Flat',
      'building:levels': '4',
      'addr:housenumber': '12A',
    })).toEqual({
      buildingKind: 'apartments',
      buildingUse: 'residential',
      wallColor: '#aabbcc',
      roofShape: 'flat',
      roofColor: 'red',
      levels: 4,
      houseNumber: '12a',
    });
  });

  it('ignores invalid colors and levels', () => {
    expect(normalizeBuildingAppearance({
      'building:colour': 'url(evil)',
      'building:levels': '-2',
    })).toEqual({});
  });

  it('reads OpenMapTiles\' `colour`, the only wall colour the live tiles carry', () => {
    expect(normalizeBuildingAppearance({ colour: 'lightyellow' })).toEqual({ wallColor: 'lightyellow' });
    expect(normalizeBuildingAppearance({ colour: '#DADBDB' })).toEqual({ wallColor: '#dadbdb' });
    // The OSM tag still wins where both are present.
    expect(normalizeBuildingAppearance({ 'building:colour': 'white', colour: 'red' })).toEqual({ wallColor: 'white' });
  });

  it('accepts every CSS colour name and bare short hex, but nothing that only looks like a key', () => {
    for (const name of ['firebrick', 'salmon', 'wheat', 'brick', 'cream']) {
      expect(normalizeBuildingAppearance({ colour: name }).wallColor).toBe(name);
    }
    expect(normalizeBuildingAppearance({ colour: 'abc' }).wallColor).toBe('abc');
    expect(normalizeBuildingAppearance({ colour: 'constructor' })).toEqual({});
    expect(normalizeBuildingAppearance({ colour: 'toString' })).toEqual({});
  });
});
