import { describe, expect, it } from 'vitest';
import { chooseLookTags, choosePlaceTags, distanceWords, edgeTagPoint, PLACE_TAG_STEM, stackPlaceTags } from '@/game/placeTags';
import type { WorldLabel } from '@/world/types';

const HERE = { x: 0, z: 0 };
const NONE: ReadonlySet<string> = new Set();
const everywhere = () => true;

const place = (text: string, x: number, detail = 'cafe'): WorldLabel => ({
  id: `${text}:${x}`, text, point: { x, z: 0 }, category: 'POI', detail,
});
const street = (text: string, x: number): WorldLabel => ({
  id: `${text}:${x}`, text, point: { x, z: 0 }, category: 'Road', detail: 'residential',
});
const names = (tags: { name: string }[]) => tags.map((tag) => tag.name);

describe('choosePlaceTags', () => {
  it('names the three nearest places in view, nearest first', () => {
    const labels = [place('D', 80), place('B', 40), place('A', 20), place('C', 60)];
    expect(names(choosePlaceTags(labels, HERE, null, NONE, everywhere))).toEqual(['A', 'B', 'C']);
  });

  it('leaves out what is off screen and what is too far to make out', () => {
    const labels = [place('Behind', -20), place('Ahead', 30), place('Far', 400)];
    expect(names(choosePlaceTags(labels, HERE, null, NONE, (x) => x > 0))).toEqual(['Ahead']);
  });

  it('says what a place is and how far, in steps', () => {
    const say = (label: WorldLabel) => choosePlaceTags([label], HERE, null, NONE, everywhere)[0].note;
    expect(say(place('A', 42))).toBe('café · 40 m');
    expect(say(place('A', 126, 'art_gallery'))).toBe('art gallery · 130 m');
    expect(say(place('A', 1))).toBe('café · 5 m');
    expect(say(place('A', 30, 'place'))).toBe('30 m');
    expect(say(street('A', 30))).toBe('street · 30 m');
  });

  it('prefers a place to a street or a bus stop that is a little nearer', () => {
    const labels = [street('Street', 20), place('Stop', 25, 'bus'), place('Museum', 60, 'museum')];
    expect(names(choosePlaceTags(labels, HERE, null, NONE, everywhere))).toEqual(['Museum', 'Stop', 'Street']);
  });

  it('does not name the street the HUD already names, cut to its length or not', () => {
    const labels = [street('Götgatan', 10), street('Folkungagatan', 20)];
    expect(names(choosePlaceTags(labels, HERE, 'Götgatan', NONE, everywhere))).toEqual(['Folkungagatan']);
    expect(choosePlaceTags(labels.slice(0, 1), HERE, 'Götga', NONE, everywhere)).toEqual([]);
  });

  it('names a place once, at its nearest label in view', () => {
    const labels = [place('A', -10), place('A', 50), place('A', 30)];
    const tags = choosePlaceTags(labels, HERE, null, NONE, (x) => x > 0);
    expect(tags.map((tag) => tag.x)).toEqual([30]);
  });

  it('keeps a tag that is up over a new one at much the same distance', () => {
    const labels = [place('A', 40), place('B', 41), place('C', 42), place('Up', 44)];
    expect(names(choosePlaceTags(labels, HERE, null, new Set(['Up']), everywhere))).toContain('Up');
    expect(names(choosePlaceTags(labels, HERE, null, NONE, everywhere))).not.toContain('Up');
  });

  it('cuts a long name and still knows it by all of it', () => {
    const long = 'Stockholms universitets studentkår';
    const [tag] = choosePlaceTags([place(long, 10)], HERE, null, NONE, everywhere);
    expect(tag.key).toBe(long);
    expect(tag.name.length).toBeLessThanOrEqual(28);
    expect(tag.name.endsWith('…')).toBe(true);
  });
});

describe('stackPlaceTags', () => {
  const box = (x: number, y: number) => ({ x, y, width: 100, height: 40 });

  it('stands a tag a short line above its place', () => {
    expect(stackPlaceTags([box(200, 300)], 400)).toEqual([{ dx: 0, dy: -PLACE_TAG_STEM }]);
  });

  it('raises a tag clear of the ones before it', () => {
    const boxes = [box(200, 300), box(220, 310), box(180, 290)];
    const spans = stackPlaceTags(boxes, 400).map((offset, index) => {
      const bottom = boxes[index].y + offset!.dy;
      return [bottom - 40, bottom];
    }).sort((a, b) => a[0] - b[0]);
    expect(spans[1][0]).toBeGreaterThan(spans[0][1]);
    expect(spans[2][0]).toBeGreaterThan(spans[1][1]);
  });

  it('leaves tags side by side alone', () => {
    const offsets = stackPlaceTags([box(100, 300), box(300, 300)], 400);
    expect(offsets.map((offset) => offset?.dy)).toEqual([-PLACE_TAG_STEM, -PLACE_TAG_STEM]);
  });

  it('keeps a tag whole at the side of the screen while its line stays on the place', () => {
    expect(stackPlaceTags([box(10, 300)], 400)[0]!.dx).toBe(48);
    expect(stackPlaceTags([box(395, 300)], 400)[0]!.dx).toBe(-53);
  });

  it('stands beside what is on the left edge rather than under it', () => {
    const gps = { right: 170, top: 60, bottom: 250 };
    // Its left end 4 px off, from a place at the edge of the screen.
    expect(stackPlaceTags([box(0, 200)], 400, 70, 8, gps)[0]!.dx).toBe(224);
    expect(stackPlaceTags([box(0, 400)], 400, 70, 8, gps)[0]!.dx).toBe(58);
    expect(stackPlaceTags([box(300, 200)], 400, 70, 8, gps)[0]!.dx).toBe(0);
  });

  it('keeps clear of the buttons at the right when told to', () => {
    expect(stackPlaceTags([box(400, 300)], 400, 70, 62)[0]!.dx).toBe(-112);
  });

  it('drops a tag with no room left under the top, and one off screen', () => {
    const offsets = stackPlaceTags([box(200, 100), box(200, 100), null], 400);
    expect(offsets[0]).not.toBeNull();
    expect(offsets.slice(1)).toEqual([null, null]);
  });
});

describe('chooseLookTags', () => {
  const targets = [['far', 900], ['near', 30], ['mid', 200]].map(([id, x]) => ({ id: `${id}`, name: `${id}`, x: Number(x), z: 0 }));

  it('leads to the nearest wherever it is, with others only where they are in view', () => {
    const tags = chooseLookTags({ places: targets, pickedId: null }, HERE, (x) => x > 500);
    expect(tags.map((tag) => [tag.key, tag.pinned])).toEqual([['near', true], ['far', false]]);
  });

  it('leads to the one picked, alone', () => {
    const tags = chooseLookTags({ places: targets, pickedId: 'far' }, HERE, everywhere);
    expect(tags.map((tag) => tag.key)).toEqual(['far']);
    expect(tags[0].note).toBe('900 m');
  });

  it('has nothing to show before anything is found', () => {
    expect(chooseLookTags({ places: [], pickedId: null }, HERE, everywhere)).toEqual([]);
  });
});

describe('distanceWords', () => {
  it('turns to kilometres without ever saying 1000 m', () => {
    expect([994, 995, 1449].map(distanceWords)).toEqual(['990 m', '1.0 km', '1.4 km']);
  });
});

describe('edgeTagPoint', () => {
  const at = (x: number, y: number, w: number) => edgeTagPoint(x, y, w, 400, 800);

  it('holds a place off to a side at that side, at its own height', () => {
    expect(at(-3, 0.5, 1)).toEqual({ x: 0, y: 200, edge: 'left' });
    expect(at(3, 0.5, 1)).toEqual({ x: 400, y: 200, edge: 'right' });
  });

  it('points to the shorter turn for a place behind, never down', () => {
    expect(at(-0.1, -2, -5).edge).toBe('left');
    expect(at(0.1, -2, -5).edge).toBe('right');
    expect(at(0, 0, -5).edge).toBe('right');
  });

  it('keeps clear of the controls at the foot of a phone', () => {
    expect(at(0, -4, 1)).toEqual({ x: 200, y: 440, edge: 'bottom' });
  });
});
