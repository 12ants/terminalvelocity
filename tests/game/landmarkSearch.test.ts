import { describe, expect, it } from 'vitest';
import { findLandmarks, landmarksAround } from '@/game/landmarkSearch';

const HERE = { lng: 18.07, lat: 59.31 };
const names = (query: string) => findLandmarks(query, HERE).map(({ name }) => name);

describe('findLandmarks', () => {
  it('finds one by its start, by another name, and without its accents', () => {
    expect(names('stadsh')[0]).toBe('Stockholms stadshus');
    expect(names('Globen')).toEqual(['Avicii Arena']);
    expect(names('hogalid')).toEqual(['Högalidskyrkan']);
    expect(names('  VASA ')).toContain('Vasamuseet');
  });

  it('finds them by what they are, nearest first', () => {
    const churches = findLandmarks('church', HERE);
    expect(churches.length).toBeGreaterThan(15);
    const plainChurches = churches.filter(({ place }) => !place.also);
    const distances = plainChurches.map(({ distance }) => distance);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
  });

  it('finds nothing for nothing, or for no such name', () => {
    expect(names('   ')).toEqual([]);
    expect(names('eiffel')).toEqual([]);
  });
});

describe('landmarksAround', () => {
  it('lists the city the player is in, and none from another', () => {
    const around = landmarksAround(HERE);
    expect(around.length).toBeGreaterThan(100);
    expect(around[0].distance).toBeLessThan(around[around.length - 1].distance);
    expect(landmarksAround({ lng: 139.7, lat: 35.68 })).toEqual([]);
  });
});
