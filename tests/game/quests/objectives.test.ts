import { describe, expect, it } from 'vitest';
import { KAKNASTORNET } from '@/game/lookFor';
import { GPS_FOUND_FLAG } from '@/game/quests/gpsPickup';
import { BOARDED_FLAG, GPS_ERRAND_FLAG, objectivesFor } from '@/game/quests/objectives';
import openingProject from '@/story/projects/terminalvelocity-opening.json';

const summary = (flags: string[]) => objectivesFor(flags).map(({ id, done }) => [id, done]);

describe('objectivesFor', () => {
  it('gives nothing before the story has begun', () => {
    expect(objectivesFor([])).toEqual([]);
  });

  it('follows the story: the driver, then the GPS, then neither', () => {
    expect(summary([BOARDED_FLAG])).toEqual([['driver', false]]);
    expect(summary([BOARDED_FLAG, GPS_ERRAND_FLAG])).toEqual([['driver', true], ['gps', false]]);
    expect(summary([BOARDED_FLAG, GPS_ERRAND_FLAG, GPS_FOUND_FLAG])).toEqual([['driver', true], ['gps', true]]);
  });

  it('drops the driver once the bus is behind the player, and lists a GPS found unasked as done', () => {
    expect(summary([BOARDED_FLAG, 'opening:left-bus'])).toEqual([]);
    expect(summary([GPS_FOUND_FLAG])).toEqual([['gps', true]]);
  });

  it('has a finder for the tower, and only flags the opening project declares', () => {
    expect(objectivesFor([GPS_ERRAND_FLAG]).at(-1)?.place).toBe(KAKNASTORNET);
    expect(openingProject.flags).toEqual(expect.arrayContaining([BOARDED_FLAG, GPS_ERRAND_FLAG, GPS_FOUND_FLAG, 'opening:left-bus']));
  });
});
