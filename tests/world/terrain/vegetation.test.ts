import { describe, expect, it } from 'vitest';

import { generateTrees, mappedTrees, pointInRing, scatterTrees, undergrowthAt } from '@/world/terrain/vegetation';
import type { WorldArea, WorldBuilding, WorldObject, WorldRoad } from '@/world/types';

function square(id: string, kind: string, half: number): WorldArea {
  return rectangle(id, kind, -half, -half, half, half);
}

function rectangle(id: string, kind: string, minX: number, minZ: number, maxX: number, maxZ: number): WorldArea {
  return {
    id,
    kind,
    rings: [[
      { x: minX, z: minZ },
      { x: maxX, z: minZ },
      { x: maxX, z: maxZ },
      { x: minX, z: maxZ },
    ]],
  };
}

const sortedPositions = (trees: { x: number; z: number }[]) =>
  trees.map(({ x, z }) => `${x.toFixed(3)},${z.toFixed(3)}`).sort();

describe('vegetation', () => {
  it('tells inside from outside a ring', () => {
    const ring = square('a', 'wood', 10).rings[0];
    expect(pointInRing({ x: 0, z: 0 }, ring)).toBe(true);
    expect(pointInRing({ x: 20, z: 0 }, ring)).toBe(false);
    expect(pointInRing({ x: 0, z: -40 }, ring)).toBe(false);
  });

  it('keeps every tree inside the polygon that planted it', () => {
    const area = square('wood-1', 'wood', 50);
    const trees = generateTrees([area]);
    expect(trees.length).toBeGreaterThan(0);
    expect(trees.every((tree) => pointInRing(tree, area.rings[0]))).toBe(true);
  });

  it('plants a wood far more densely than a park', () => {
    const wood = generateTrees([square('wood-1', 'wood', 50)]).length;
    const park = generateTrees([square('park-1', 'park', 50)]).length;
    expect(wood).toBeGreaterThan(park * 3);
  });

  it('leaves ground that has no trees on it alone', () => {
    // Nothing grows out of a car park, a rail yard or a lake shore's sand.
    for (const kind of ['industrial', 'railway', 'retail', 'quarry']) {
      expect(generateTrees([square(`${kind}-1`, kind, 60)])).toHaveLength(0);
    }
  });

  it('places the same trees in the same spots every time', () => {
    // The world is rebuilt constantly — every stream, every visibility change. A forest
    // that reshuffled on each rebuild would visibly crawl as you drove past it.
    const area = square('wood-1', 'wood', 40);
    expect(generateTrees([area])).toEqual(generateTrees([area]));
  });

  it('skews a Swedish forest coniferous and a park broadleaf', () => {
    const conifers = (kind: string) => {
      const trees = generateTrees([square(`${kind}-1`, kind, 60)]);
      return trees.filter((tree) => tree.kind === 'needleleaf').length / trees.length;
    };
    expect(conifers('forest')).toBeGreaterThan(0.6);
    expect(conifers('park')).toBeLessThan(0.4);
  });

  it('honours the instance limit', () => {
    expect(generateTrees([square('wood-1', 'wood', 300)], 25)).toHaveLength(25);
  });

  it('stays cheap on a polygon kilometres across', () => {
    // A protected area's bounding box at forest spacing is millions of cells, each a
    // point-in-polygon test, and this runs inside one slice of an incremental build.
    const started = performance.now();
    generateTrees([square('reserve-1', 'forest', 8_000)]);
    expect(performance.now() - started).toBeLessThan(150);
  });

  it('stands trees on the ground height it is given', () => {
    const trees = generateTrees([square('wood-1', 'wood', 30)], 4_000, () => 2.5);
    expect(trees.every((tree) => tree.y === 2.5)).toBe(true);
  });

  it('reads leaf type, height and girth off individually mapped trees', () => {
    const objects: WorldObject[] = [
      { id: 'tree-1', kind: 'tree', point: { x: 1, z: 2 }, properties: { leaf_type: 'needleleaved', height: '14' } },
      { id: 'tree-2', kind: 'tree', point: { x: 3, z: 4 }, properties: { leaf_type: 'broadleaved', circumference: '3.14' } },
      { id: 'bench-1', kind: 'bench', point: { x: 5, z: 6 }, properties: {} },
    ];
    const trees = mappedTrees(objects);

    expect(trees).toHaveLength(2);
    expect(trees[0].kind).toBe('needleleaf');
    expect(trees[0].height).toBe(14);
    expect(trees[1].kind).toBe('broadleaf');
    // Girth 3.14m is a 1m trunk diameter, so a crown of roughly 4m radius.
    expect(trees[1].radius).toBeCloseTo(4, 1);
  });

  it('falls back to the species name when leaf_type is missing', () => {
    const trees = mappedTrees([
      { id: 'tree-1', kind: 'tree', point: { x: 0, z: 0 }, properties: { genus: 'Pinus' } },
      { id: 'tree-2', kind: 'tree', point: { x: 1, z: 0 }, properties: { genus: 'Quercus' } },
    ]);
    expect(trees[0].kind).toBe('needleleaf');
    expect(trees[1].kind).toBe('broadleaf');
  });

  it('keeps trunks off the paved road running through a wood', () => {
    // Landuse is drawn over the roads that cross it, so a wood polygon covers its own
    // forest track, and every tree on it was a collider in the carriageway.
    const road: WorldRoad = { id: 'road', kind: 'tertiary', width: 10, points: [{ x: -80, z: 0 }, { x: 80, z: 0 }] };
    const trees = generateTrees([square('wood-1', 'wood', 60)], 4_000, () => 0, { roads: [road] });
    expect(trees.length).toBeGreaterThan(30);
    expect(trees.every((tree) => Math.abs(tree.z) >= road.width / 2 + 1.5)).toBe(true);
  });

  it('plants nothing inside a building footprint or against its walls', () => {
    const building: WorldBuilding = {
      id: 'b', height: 9, properties: {},
      rings: rectangle('b', 'building', -15, -15, 15, 15).rings,
    };
    const trees = generateTrees([square('wood-1', 'wood', 60)], 4_000, () => 0, { buildings: [building] });
    expect(trees.length).toBeGreaterThan(30);
    expect(trees.some((tree) => Math.abs(tree.x) < 16 && Math.abs(tree.z) < 16)).toBe(false);
  });

  it('plants nothing in a lake drawn over the wood, or in a hole mapped as one', () => {
    const lake = rectangle('lake', 'water', -60, -60, -10, 60);
    const wood = square('wood-1', 'wood', 60);
    wood.rings.push([{ x: 20, z: 20 }, { x: 50, z: 20 }, { x: 50, z: 50 }, { x: 20, z: 50 }]);
    const trees = generateTrees([wood], 4_000, () => 0, { water: [lake] });
    expect(trees.length).toBeGreaterThan(20);
    expect(trees.some((tree) => tree.x < -10)).toBe(false);
    expect(trees.some((tree) => tree.x > 20 && tree.x < 50 && tree.z > 20 && tree.z < 50)).toBe(false);
  });

  it('does not double the stand where copies of one forest overlap', () => {
    // The same wood arrives once per tile whose buffer reaches it, and again from the
    // landcover layer, each copy with its own id.
    const one = generateTrees([square('wood-1', 'wood', 60)]);
    const three = generateTrees([
      square('wood-1', 'wood', 60),
      square('maplibre:landcover:14/1/2:7:0', 'wood', 60),
      rectangle('wood-tile-copy', 'wood', -60, -60, 20, 60),
    ]);
    expect(sortedPositions(three)).toEqual(sortedPositions(one));
  });

  it('plants the same trees whichever tile a polygon was clipped by', () => {
    const whole = generateTrees([square('wood-1', 'wood', 60)]);
    const halves = generateTrees([
      rectangle('west', 'wood', -60, -60, 0, 60),
      rectangle('east', 'wood', 0, -60, 60, 60),
    ]);
    expect(sortedPositions(halves)).toEqual(sortedPositions(whole));
  });

  it('lets the denser kind own the ground where two kinds overlap', () => {
    const wood = generateTrees([square('wood-1', 'wood', 40)]);
    const both = generateTrees([square('park-1', 'park', 40), square('wood-1', 'wood', 40)]);
    expect(both).toEqual(wood);
  });

  it('never puts two trees on one spot', () => {
    const trees = generateTrees([square('wood-1', 'wood', 50)]);
    for (let a = 0; a < trees.length; a += 1) {
      for (let b = a + 1; b < trees.length; b += 1) {
        expect(Math.hypot(trees[a].x - trees[b].x, trees[a].z - trees[b].z)).toBeGreaterThan(2);
      }
    }
  });

  it('plants around a focus inside a forest whose every vertex is out of range', () => {
    const trees = generateTrees([square('reserve', 'forest', 3_000)], 4_000, () => 0, {
      focus: { x: 0, z: 0, radius: 200 },
    });
    expect(trees.length).toBeGreaterThan(300);
    expect(trees.every((tree) => Math.hypot(tree.x, tree.z) <= 200)).toBe(true);
  });

  it('spends a limited budget on the trees nearest the focus', () => {
    const focus = { x: 0, z: 0, radius: 300 };
    const all = generateTrees([square('wood-1', 'wood', 300)], 100_000, () => 0, { focus });
    const kept = generateTrees([square('wood-1', 'wood', 300)], 200, () => 0, { focus });
    expect(kept).toHaveLength(200);
    const farthestKept = Math.max(...kept.map((tree) => Math.hypot(tree.x, tree.z)));
    const nearerDropped = all.filter((tree) => Math.hypot(tree.x, tree.z) < farthestKept);
    expect(nearerDropped.length).toBeLessThanOrEqual(200);
  });

  it('trims an over-limit scatter across every polygon rather than the last ones', () => {
    const trees = generateTrees([
      rectangle('a', 'wood', -200, -50, -100, 50),
      rectangle('b', 'wood', 100, -50, 200, 50),
    ], 60);
    expect(trees).toHaveLength(60);
    expect(trees.filter((tree) => tree.x < 0).length).toBeGreaterThan(15);
    expect(trees.filter((tree) => tree.x > 0).length).toBeGreaterThan(15);
  });

  it('scales a polygon by its tree density, up to double', () => {
    const count = (treeDensity?: number) =>
      generateTrees([{ ...square('wood-1', 'wood', 80), treeDensity }]).length;
    const normal = count();
    expect(count(0)).toBe(0);
    expect(count(0.5)).toBeLessThan(normal * 0.65);
    expect(count(2)).toBeGreaterThan(normal * 1.7);
    expect(count(5)).toBe(count(2));
  });

  it('yields while it works, so a build slice stays short', () => {
    const scatter = scatterTrees([square('wood-1', 'wood', 400)]);
    let yields = 0;
    let step = scatter.next();
    while (!step.done) {
      yields += 1;
      step = scatter.next();
    }
    expect(yields).toBeGreaterThan(20);
    expect(step.value.length).toBeGreaterThan(1_000);
  });

  it('grows a wood in stands of pine, spruce and birch, of uneven heights, the same every time', () => {
    const wood: WorldArea = { id: 'w', kind: 'forest', rings: [[{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 400 }, { x: 0, z: 400 }]] };
    const trees = generateTrees([wood]);
    expect(generateTrees([wood])).toEqual(trees);
    const count = (form: string) => trees.filter((tree) => tree.form === form).length;
    for (const form of ['spruce', 'pine', 'broadleaf', 'birch']) expect(count(form)).toBeGreaterThan(trees.length * 0.03);
    // Undergrowth stands under the kind's own least height.
    expect(trees.filter((tree) => tree.height < 9).length).toBeGreaterThan(trees.length * 0.05);
    // A pine's nearest conifer is a pine more often than an even mixture would have it.
    const conifers = trees.filter((tree) => tree.kind === 'needleleaf');
    const share = count('pine') / conifers.length;
    const pines = conifers.filter((tree) => tree.form === 'pine');
    const beside = pines.filter((pine) => {
      let nearest = conifers[0];
      let best = Infinity;
      for (const other of conifers) {
        const distance = Math.hypot(other.x - pine.x, other.z - pine.z);
        if (other !== pine && distance < best) [nearest, best] = [other, distance];
      }
      return nearest.form === 'pine';
    }).length / pines.length;
    expect(beside).toBeGreaterThan(share + 0.08);
  });

  it('closes a wood\'s canopy over a good part of its ground, and leaves a park open', () => {
    const cover = (kind: string) => generateTrees([square(kind, kind, 100)], 10_000)
      .reduce((sum, tree) => sum + Math.PI * tree.radius ** 2, 0) / 200 ** 2;
    expect(cover('wood')).toBeGreaterThan(0.2);
    expect(cover('park')).toBeLessThan(0.05);
  });

  it('grows bushes at the feet of a wood\'s trees alone, on its slope and off what is not clear', () => {
    const wood = generateTrees([square('wood', 'wood', 100)]).map((tree) => ({ ...tree, y: tree.x * 0.1, slopeX: 0.1, slopeZ: 0 }));
    const bushes = wood.flatMap((tree) => undergrowthAt(tree, (x) => x > 0));
    expect(bushes.length).toBeGreaterThan(wood.length / 2);
    for (const bush of bushes) {
      expect(bush.x).toBeGreaterThan(0);
      expect(bush.y).toBeCloseTo(bush.x * 0.1, 5);
    }
    expect(wood.flatMap((tree) => undergrowthAt(tree, (x) => x > 0))).toEqual(bushes);
    const park = generateTrees([square('park', 'park', 100)]);
    expect(park.flatMap((tree) => undergrowthAt(tree, () => true))).toEqual([]);
  });
});
