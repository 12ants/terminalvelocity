import { afterEach, describe, expect, it, vi } from 'vitest';

import { answeredPaths, recordClipAnswers, setClipAnswers, type ClipAnswers } from '@/world/roads/clipAnswers';
import { differenceToPolygons, polygonPaths, toPolygons } from '@/world/roads/polygonOps';

const square = (from: number, to: number) => [{ x: from, z: from }, { x: to, z: from }, { x: to, z: to }, { x: from, z: to }];
const SHEET = polygonPaths(square(0, 10));
const HOLE = polygonPaths(square(2.53, 4.07));
const ask = () => [differenceToPolygons(SHEET, HOLE), toPolygons(SHEET), toPolygons(SHEET, { minX: 1, maxX: 5, minZ: 1, maxZ: 5 })];
const shipped = (answers: ClipAnswers) => JSON.parse(JSON.stringify(answers)) as ClipAnswers;

afterEach(() => setClipAnswers(null));

describe('the clipper\'s answers from the deploy', () => {
  it('are its own, point for point, one for each question', () => {
    const live = ask();
    const answers = shipped(recordClipAnswers(() => { ask(); }));
    expect(Object.keys(answers)).toHaveLength(3);
    expect(live[0][0].holes).toHaveLength(1);
    setClipAnswers(answers);
    // None is worked out again: a second recording finds nothing it did not know.
    expect(recordClipAnswers(() => { expect(ask()).toEqual(live); })).toEqual({});
  });

  it('are not taken for a question that differs by a centimetre or an option', () => {
    setClipAnswers(shipped(recordClipAnswers(() => { ask(); })));
    const asked = recordClipAnswers(() => {
      differenceToPolygons(SHEET, polygonPaths(square(2.54, 4.07)));
      differenceToPolygons(SHEET, HOLE, true);
      differenceToPolygons(HOLE, SHEET);
    });
    expect(Object.keys(asked)).toHaveLength(3);
  });

  it('cost a live question nothing where there are none', () => {
    const question = vi.fn(() => 'q');
    const paths = [[{ X: 1, Y: 2 }]];
    expect(answeredPaths(question, [], () => paths)).toBe(paths);
    expect(question).not.toHaveBeenCalled();
  });
});
