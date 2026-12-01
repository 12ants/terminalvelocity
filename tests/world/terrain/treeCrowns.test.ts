import { describe, expect, it } from 'vitest';
import { buildCrownIndex, castCrowns } from '@/world/terrain/treeCrowns';
import type { TreePlacement } from '@/world/terrain/vegetation';

const tree = (overrides: Partial<TreePlacement>): TreePlacement => ({
  x: 0, z: 0, y: 0, kind: 'broadleaf', height: 10, radius: 3, yaw: 0, tint: 0.5, ...overrides,
});

const unit = (x: number, y: number, z: number) => {
  const length = Math.hypot(x, y, z);
  return { x: x / length, y: y / length, z: z / length };
};

describe('castCrowns', () => {
  // A broadleaf of height 10 and radius 3: crown centred at 7m, core 7 +/- 1.39m, 2.45m wide.
  const broadleaf = buildCrownIndex([tree({ x: 20, z: 0 })]);

  it('stops at the crown a level sightline runs through', () => {
    const hit = castCrowns(broadleaf, { x: 0, y: 7, z: 0 }, unit(1, 0, 0), 60);
    expect(hit).not.toBeNull();
    expect(hit!).toBeCloseTo(20 - 3 * Math.sqrt(2 / 3), 3);
  });

  it('sees under the canopy and over it', () => {
    // Trunk height: the trunk is the physics layer's business, not a screen.
    expect(castCrowns(broadleaf, { x: 0, y: 2, z: 0 }, unit(1, 0, 0), 60)).toBeNull();
    expect(castCrowns(broadleaf, { x: 0, y: 9.5, z: 0 }, unit(1, 0, 0), 60)).toBeNull();
  });

  it('does not count a crown the ray only grazes', () => {
    // 2.6m off the trunk's line: inside the drawn 3m crown, outside its solid core.
    expect(castCrowns(broadleaf, { x: 0, y: 7, z: 2.6 }, unit(1, 0, 0), 60)).toBeNull();
  });

  it('stops short of a crown beyond the subject', () => {
    expect(castCrowns(broadleaf, { x: 0, y: 7, z: 0 }, unit(1, 0, 0), 15)).toBeNull();
  });

  it('answers with the nearer of two crowns, whichever cell order they are filed in', () => {
    const index = buildCrownIndex([tree({ x: 70, z: 0 }), tree({ x: 35, z: 0 })]);
    expect(castCrowns(index, { x: 0, y: 7, z: 0 }, unit(1, 0, 0), 100)!).toBeCloseTo(35 - 3 * Math.sqrt(2 / 3), 3);
    // From the other side, the other one.
    expect(castCrowns(index, { x: 100, y: 7, z: 0 }, unit(-1, 0, 0), 100)!).toBeCloseTo(30 - 3 * Math.sqrt(2 / 3), 3);
  });

  it('follows a climbing diagonal sightline into a crown', () => {
    // From a crane 30m out and 20m up, down to a subject 12m past the tree: the sightline
    // crosses the tree's line 10m up, inside the core's 7.9m..11.7m.
    const index = buildCrownIndex([tree({ x: 16, z: 16, height: 14, radius: 4 })]);
    const from = { x: 30, y: 20, z: 30 };
    const to = { x: 4, y: 1.5, z: 4 };
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    const direction = unit(to.x - from.x, to.y - from.y, to.z - from.z);
    const hit = castCrowns(index, from, direction, length);
    expect(hit).not.toBeNull();
    expect(hit!).toBeLessThan(length);
    // Moved toward the subject, where the sightline has dropped to 6m, the same tree is
    // under it rather than in it.
    const nearSubject = buildCrownIndex([tree({ x: 10, z: 10, height: 14, radius: 4 })]);
    expect(castCrowns(nearSubject, from, direction, length)).toBeNull();
  });

  it('tests a conifer by the bulk of its cone, not its tip', () => {
    // Height 15, radius 3: the cone runs 2.7m..15m; its core 2.7m..8.85m, 1.5m wide.
    const index = buildCrownIndex([tree({ kind: 'needleleaf', x: 20, height: 15 })]);
    expect(castCrowns(index, { x: 0, y: 5, z: 0 }, unit(1, 0, 0), 60)).not.toBeNull();
    expect(castCrowns(index, { x: 0, y: 13, z: 0 }, unit(1, 0, 0), 60)).toBeNull();
  });

  it('answers zero from under a canopy, however clear the sightline below the crown', () => {
    // 1.4m up and 3.5m from the trunk: under the 3m crown's edge, inside the margin.
    expect(castCrowns(broadleaf, { x: 16.5, y: 1.4, z: 0 }, unit(-1, 0.05, 0), 30)).toBe(0);
    // Past the margin, or above the treetop, it is out from under it.
    expect(castCrowns(broadleaf, { x: 15, y: 1.4, z: 0 }, unit(-1, 0.05, 0), 30)).toBeNull();
    expect(castCrowns(broadleaf, { x: 20, y: 10.5, z: 0 }, unit(-1, 0, 0), 30)).toBeNull();
  });

  it('stops at a tree just in front of the lens, though the sightline runs under its crown', () => {
    // A pass-by's plant 1.4m up, 5m short of a tree whose crown starts at 4.6m: the trunk
    // and the crown's underside are most of the frame.
    const near = buildCrownIndex([tree({ x: 9 })]);
    expect(castCrowns(near, { x: 0, y: 1.4, z: 0 }, unit(1, 0.02, 0), 40)!).toBeCloseTo(5, 1);
  });

  it('lets a sightline pass under a tree standing over the subject', () => {
    // The subject 45m away, parked under an avenue tree: in view from the side.
    const avenue = buildCrownIndex([tree({ x: 44 })]);
    expect(castCrowns(avenue, { x: 0, y: 1.4, z: 0 }, unit(1, 0.02, 0), 45)).toBeNull();
  });

  it('answers zero from inside a crown, and nothing for an empty index or a zero-length ray', () => {
    expect(castCrowns(broadleaf, { x: 20, y: 7, z: 0 }, unit(1, 0, 0), 10)).toBe(0);
    expect(castCrowns(buildCrownIndex([]), { x: 0, y: 7, z: 0 }, unit(1, 0, 0), 60)).toBeNull();
    expect(castCrowns(broadleaf, { x: 0, y: 7, z: 0 }, unit(1, 0, 0), 0)).toBeNull();
  });

  it('finds nothing for a sightline wholly outside the index, on either side of it', () => {
    // The grid's flat keys wrap one column past its edge onto the row below; a query out
    // there must come back empty rather than reading some other row's crowns.
    const row = buildCrownIndex([tree({ x: 0, z: 0 }), tree({ x: 160, z: 32 })]);
    expect(castCrowns(row, { x: -60, y: 7, z: 16 }, unit(1, 0, 0), 40)).toBeNull();
    expect(castCrowns(row, { x: 400, y: 7, z: 0 }, unit(1, 0, 0), 60)).toBeNull();
  });
});
