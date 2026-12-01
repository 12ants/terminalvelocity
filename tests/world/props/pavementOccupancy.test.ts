import { describe, expect, it } from 'vitest';
import {
  FOOTPRINT_GAP, occupyMappedObjects, PavementOccupancy, treeTrunkRadius,
} from '@/world/props/pavementOccupancy';
import type { TreePlacement } from '@/world/terrain/vegetation';
import type { WorldObject } from '@/world/types';

const tree = (overrides: Partial<TreePlacement> = {}): TreePlacement => ({
  x: 0, z: 0, y: 0, kind: 'broadleaf', height: 10, radius: 3, yaw: 0, tint: 0, ...overrides,
});

const mapped = (kind: string, x: number, z = 0): WorldObject => ({ id: `${kind}:${x}`, kind, point: { x, z }, properties: {} });

describe('PavementOccupancy', () => {
  it('keeps two footprints their radii and the gap apart', () => {
    const occupancy = new PavementOccupancy();
    occupancy.occupy(0, 0, 0.5, 'object');
    const touching = 0.5 + 0.3 + FOOTPRINT_GAP;
    expect(occupancy.isClear(touching + 0.01, 0, 0.3)).toBe(true);
    expect(occupancy.isClear(touching - 0.01, 0, 0.3)).toBe(false);
    // Diagonally too: the cells are only a filter, the distance decides.
    expect(occupancy.isClear(0.7, 0.7, 0.3)).toBe(false);
    expect(occupancy.isClear(1, 1, 0.3)).toBe(true);
  });

  it('keeps footprints and trunks off the road surface, by the gap past its edge', () => {
    // The carriageway, here everything east of x = 0.
    const occupancy = new PavementOccupancy();
    occupancy.paveSurface((x) => x >= 0);
    const layer = occupancy.layer();
    // On it: not clear, from a stage's layer too. Beside it, by its own foot, it is: how
    // far back from a kerb a thing stands is its generator's to say.
    expect(layer.isClear(2, 2, 0.25)).toBe(false);
    expect(layer.isClear(-0.05, 3, 0.25)).toBe(true);
    expect(occupancy.paved(1, 0)).toBe(true);
    expect(occupancy.paved(-1, 0)).toBe(false);
    // A tree by its trunk: its crown may hang over the road, as a street tree's does.
    expect(occupancy.treeStandsClear(tree({ x: 3, z: 3 }))).toBe(false);
    expect(occupancy.treeStandsClear(tree({ x: -0.5, z: 3 }))).toBe(true);
  });

  it('answers for one kind at a time, by distance between centres', () => {
    const occupancy = new PavementOccupancy();
    occupancy.occupy(10, 0, 0.25, 'lamp');
    occupancy.occupy(0, 3, 0.35, 'post_box');
    expect(occupancy.hasKindWithin(0, 0, 'lamp', 10.5)).toBe(true);
    expect(occupancy.hasKindWithin(0, 0, 'lamp', 9.5)).toBe(false);
    expect(occupancy.hasKindWithin(0, 0, 'post_box', 9.5)).toBe(true);
    expect(occupancy.hasKindWithin(0, 0, 'shelter', 100)).toBe(false);
  });

  it('holds a tree by its trunk at the foot, and by its crown above it', () => {
    // A broadleaf 10m tall, 3m crown: ellipsoid from 4.6m up to 9.4m, widest at 7m.
    const occupancy = new PavementOccupancy();
    occupancy.occupyTree(tree());
    const trunk = treeTrunkRadius(tree());
    expect(occupancy.isClear(trunk + 0.3 + FOOTPRINT_GAP - 0.01, 0, 0.3)).toBe(false);
    expect(occupancy.isClear(1.5, 0, 0.3)).toBe(true);
    // A shelter's roof is under that crown; a lamp's head is in it.
    expect(occupancy.isClear(1.5, 0, 0.3, 3.2)).toBe(true);
    expect(occupancy.isClear(1.5, 0, 0.3, 8)).toBe(false);
    expect(occupancy.isClear(3.5, 0, 0.25, 8)).toBe(true);
    // Up to 5.8m the column meets only the crown's underside, half its height below the
    // widest point: 3 * sqrt(0.75), about 2.6m out.
    expect(occupancy.isClear(2.7, 0, 0.25, 5.8)).toBe(false);
    expect(occupancy.isClear(2.9, 0, 0.25, 5.8)).toBe(true);
  });

  it('reaches a spruce\'s skirt down to anything taller than its lowest branches', () => {
    // A cone from 1.8m to 10m, 2.5m across at its base.
    const occupancy = new PavementOccupancy();
    occupancy.occupyTree(tree({ kind: 'needleleaf', radius: 2.5 }));
    // A bench stays under the skirt; a shelter stands in it.
    expect(occupancy.isClear(2, 0, 1, 1.1)).toBe(true);
    expect(occupancy.isClear(2, 0, 0.85, 3.2)).toBe(false);
    expect(occupancy.isClear(3.4, 0, 0.85, 3.2)).toBe(true);
  });

  it('finds a point inside a crown as drawn', () => {
    const occupancy = new PavementOccupancy();
    occupancy.occupyTree(tree());
    occupancy.occupyTree(tree({ kind: 'needleleaf', x: 20, radius: 2.5 }));
    expect(occupancy.inCrown(2, 0, 7)).toBe(true);
    expect(occupancy.inCrown(2, 0, 4)).toBe(false);
    expect(occupancy.inCrown(3.2, 0, 7)).toBe(false);
    // The cone narrows toward its tip: 2.1m across at 3m up, 0.3m at 9m.
    expect(occupancy.inCrown(21, 0, 3)).toBe(true);
    expect(occupancy.inCrown(21, 0, 9)).toBe(false);
  });

  it('commits from a layer only what its stage kept', () => {
    const occupancy = new PavementOccupancy();
    occupancy.occupy(0, 0, 0.5, 'signal');
    const layer = occupancy.layer();
    const kept = { id: 'kept' };
    const dropped = { id: 'dropped' };
    layer.occupy(10, 0, 0.25, 'lamp', { owner: kept });
    layer.occupy(20, 0, 0.25, 'lamp', { owner: dropped });
    // The layer sees its parent and itself; the parent sees nothing of the layer yet.
    expect(layer.isClear(0, 0, 0.1)).toBe(false);
    expect(layer.isClear(20, 0, 0.1)).toBe(false);
    expect(occupancy.isClear(10, 0, 0.1)).toBe(true);
    layer.commit([kept]);
    expect(occupancy.isClear(10, 0, 0.1)).toBe(false);
    expect(occupancy.isClear(20, 0, 0.1)).toBe(true);
    // Shelters are three discs for one placement: all three go together.
    const shelter = { id: 'shelter' };
    const shelters = occupancy.layer();
    for (const x of [40, 41, 42]) shelters.occupy(x, 0, 0.85, 'shelter', { owner: shelter });
    shelters.commit([shelter]);
    for (const x of [40, 41, 42]) expect(occupancy.isClear(x, 0, 0.1)).toBe(false);
  });

  it('holds the mapped objects that stand on the pavement, and only those', () => {
    const occupancy = new PavementOccupancy();
    occupyMappedObjects(occupancy, [
      mapped('bench', 0), mapped('entrance', 20), mapped('shop', 40), mapped('street_lamp', 60),
    ]);
    expect(occupancy.isClear(0, 0, 0.3)).toBe(false);
    expect(occupancy.isClear(20, 0, 0.3)).toBe(true);
    expect(occupancy.isClear(40, 0, 0.3)).toBe(true);
    // A surveyed lamp is drawn as a bare, unlit pole: in the way, but no lamp for a lit
    // one to give way to.
    expect(occupancy.isClear(60.3, 0, 0.1)).toBe(false);
    expect(occupancy.hasKindWithin(65, 0, 'lamp', 10)).toBe(false);
  });

  it('counts a mark among its kind without it taking any pavement, and filters by tag', () => {
    const occupancy = new PavementOccupancy();
    const bridge = { id: 'bridge' };
    const street = { id: 'street' };
    occupancy.mark(0, 0, 'deck-lamp', { tag: bridge });
    occupancy.occupy(30, 0, 0.25, 'lamp', { tag: street });
    expect(occupancy.isClear(0, 0, 0.5)).toBe(true);
    expect(occupancy.hasKindWithin(5, 0, 'deck-lamp', 6)).toBe(true);
    expect(occupancy.hasKindWithin(5, 0, 'deck-lamp', 6, (tag) => tag === street)).toBe(false);
    expect(occupancy.hasKindWithin(25, 0, 'lamp', 6, (tag) => tag === street)).toBe(true);
  });

  it('answers far from the origin as it does near it', () => {
    const occupancy = new PavementOccupancy();
    occupancy.occupy(-3, -3, 0.5, 'object');
    occupancy.occupy(40_003, -50_003, 0.5, 'object');
    expect(occupancy.isClear(-3.5, -3.5, 0.2)).toBe(false);
    expect(occupancy.isClear(40_003.5, -50_003.5, 0.2)).toBe(false);
    expect(occupancy.isClear(-40_003, 50_003, 0.2)).toBe(true);
    expect(new PavementOccupancy().isClear(0, 0, 1, 10)).toBe(true);
  });

  it('tells a scattered tree where it would stand in the furniture, by trunk and by crown', () => {
    const furnished = new PavementOccupancy();
    furnished.occupy(0, 0, 0.9, 'object', { top: 1.1 });
    // A lime 10m tall: crown 3m across from 4.6m up. Its trunk on the bench, or not.
    expect(furnished.treeStandsClear(tree({ x: 1 }))).toBe(false);
    expect(furnished.treeStandsClear(tree({ x: 2 }))).toBe(true);
    // A spruce's skirt comes down to 1.8m: over a bench it is clear, over a shelter not.
    expect(furnished.treeStandsClear(tree({ kind: 'needleleaf', radius: 2.5, x: 3 }))).toBe(true);
    const sheltered = new PavementOccupancy();
    sheltered.occupy(0, 0, 0.85, 'shelter', { top: 3.2 });
    expect(sheltered.treeStandsClear(tree({ kind: 'needleleaf', radius: 2.5, x: 3 }))).toBe(false);
    expect(sheltered.treeStandsClear(tree({ kind: 'needleleaf', radius: 2.5, x: 3.5 }))).toBe(true);
    // An 8m column rises into a lime's crown 2m away, and clears one 3.5m away; a 4.6m one
    // stays under it, which starts at 4.6m.
    const lantern = new PavementOccupancy();
    lantern.occupy(0, 0, 0.25, 'lamp', { top: 4.6 });
    expect(lantern.treeStandsClear(tree({ x: 2 }))).toBe(true);
    const lit = new PavementOccupancy();
    lit.occupy(0, 0, 0.25, 'lamp', { top: 8 });
    expect(lit.treeStandsClear(tree({ x: 2 }))).toBe(false);
    expect(lit.treeStandsClear(tree({ x: 3.5 }))).toBe(true);
    // Neither a deck post (no pavement taken) nor another tree moves one.
    const other = new PavementOccupancy();
    other.mark(0, 0, 'deck-lamp');
    other.occupyTree(tree({ x: 1 }));
    expect(other.treeStandsClear(tree())).toBe(true);
  });
});
