import { describe, expect, it } from 'vitest';
import { START_LOCATION, START_LOCATION_NAME } from '@/game/config';
import { RESUME_STORAGE_KEY } from '@/game/saveGame';
import {
  AT_HOME, ORIGIN_NAME, ORIGIN_REACH_METERS, WORLD_ORIGIN, isFarFrom, nameOrigin, originFor, readBootOrigin,
} from '@/game/worldOrigin';
import { greatCircleMeters } from '@/world/geo';

const GAMLA_STAN = { lng: 18.0717, lat: 59.3257 };
const PARIS = { lng: 2.3522, lat: 48.8566 };

function storageWith(resume: unknown): Pick<Storage, 'getItem'> {
  return { getItem: (key) => (key === RESUME_STORAGE_KEY ? JSON.stringify(resume) : null) };
}

describe('which origin a place is played from', () => {
  it('plays anywhere in Stockholm from the home origin, so the city is the frame it always was', () => {
    expect(originFor(GAMLA_STAN)).toBe(START_LOCATION);
  });

  it('plays from home when there is no place to go to', () => {
    expect(originFor(null)).toBe(START_LOCATION);
  });

  it('plays a place far from home from that place itself', () => {
    expect(originFor(PARIS)).toEqual(PARIS);
  });

  it('keeps home for a place just inside the reach, and leaves it just outside', () => {
    // Due north of home, where a degree of latitude is a fixed distance.
    const metersPerDegree = greatCircleMeters({ lng: 0, lat: 0 }, { lng: 0, lat: 1 });
    const inside = { lng: START_LOCATION.lng, lat: START_LOCATION.lat + (ORIGIN_REACH_METERS - 100) / metersPerDegree };
    const outside = { lng: START_LOCATION.lng, lat: START_LOCATION.lat + (ORIGIN_REACH_METERS + 100) / metersPerDegree };
    expect(originFor(inside)).toBe(START_LOCATION);
    expect(originFor(outside)).toEqual(outside);
  });
});

describe('whether a place is too far to reach without a new origin', () => {
  it('reaches across Stockholm from home', () => {
    expect(isFarFrom(START_LOCATION, GAMLA_STAN)).toBe(false);
  });

  it('cannot reach Paris from home', () => {
    expect(isFarFrom(START_LOCATION, PARIS)).toBe(true);
  });

  it('reaches around Paris from an origin there', () => {
    expect(isFarFrom(PARIS, { lng: 2.45, lat: 48.9 })).toBe(false);
  });

  it('cannot reach home from Paris', () => {
    expect(isFarFrom(PARIS, GAMLA_STAN)).toBe(true);
  });
});

describe('the origin a page boots with', () => {
  it('is home with nothing to resume', () => {
    expect(readBootOrigin({ getItem: () => null })).toBe(START_LOCATION);
  });

  it('is home with no storage at all', () => {
    expect(readBootOrigin(null)).toBe(START_LOCATION);
  });

  it('is home when storage throws', () => {
    expect(readBootOrigin({ getItem: () => { throw new Error('denied'); } })).toBe(START_LOCATION);
  });

  it('is home for a resume in Stockholm', () => {
    expect(readBootOrigin(storageWith({ place: GAMLA_STAN, timeOfDay: 12 }))).toBe(START_LOCATION);
  });

  it('is the place of a resume far from home', () => {
    expect(readBootOrigin(storageWith({ place: PARIS, timeOfDay: 12 }))).toEqual(PARIS);
  });

  it('is home for a resume that is not a whole one', () => {
    expect(readBootOrigin(storageWith({ place: PARIS }))).toBe(START_LOCATION);
  });

  it('is home in the tests, which boot with nothing to resume', () => {
    expect(WORLD_ORIGIN).toBe(START_LOCATION);
    expect(AT_HOME).toBe(true);
  });
});

describe('what the origin is called where no street is', () => {
  it('is the home place\'s name at home', () => {
    expect(nameOrigin(START_LOCATION)).toBe(START_LOCATION_NAME);
    expect(ORIGIN_NAME).toBe(START_LOCATION_NAME);
  });

  it('is where it is on the globe anywhere else', () => {
    expect(nameOrigin(PARIS)).toBe('48.857°N 2.352°E');
    expect(nameOrigin({ lng: -43.1729, lat: -22.9068 })).toBe('22.907°S 43.173°W');
  });
});
