import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  createParkFenceInstances, FENCE_HEIGHT, isFenced, planParkFence, standingFences, type FenceSection,
} from '@/world/props/parkFences';
import { parkFenceProps } from '@/world/props/registerWorldProps';
import { pavementWidthFor } from '@/world/roads/pavements';
import type { LocalPoint, WorldArea, WorldRoad } from '@/world/types';

const rect = (minX: number, minZ: number, maxX: number, maxZ: number): LocalPoint[] => [
  { x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ }, { x: minX, z: minZ },
];
const park = (id: string, ring: LocalPoint[]): WorldArea => ({ id, kind: 'grass', cover: 'park', rings: [ring] });
const way = (kind: string, points: LocalPoint[], width = 2): WorldRoad => ({ id: `${kind}:${points[0].x},${points[0].z}`, kind, width, points });
const middles = (runs: FenceSection[][]) => runs.flat().map(({ a, b }) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }));
const site = {
  anchor: { x: 50, z: 30 }, radius: 500, drawnRoads: [] as WorldRoad[], isClear: () => true, groundAt: () => 0,
};

describe('planParkFence', () => {
  const green = park('green', rect(0, 0, 100, 60));

  it('goes round the whole park just inside its edge, whichever way the ring is wound', () => {
    for (const ring of [green.rings[0], [...green.rings[0]].reverse()]) {
      const at = middles(planParkFence(park('green', ring), [], []));
      for (const { x, z } of at) {
        expect(Math.min(x, 100 - x, z, 60 - z)).toBeCloseTo(0.5, 1);
      }
      for (const side of [at.filter((p) => p.x < 1), at.filter((p) => p.x > 99), at.filter((p) => p.z < 1), at.filter((p) => p.z > 59)]) {
        expect(side.length).toBeGreaterThan(15);
      }
    }
  });

  it('fences parks alone, and none that is a scrap or a strip between two streets', () => {
    expect(isFenced({ ...green, cover: 'meadow' })).toBe(false);
    expect(isFenced({ ...green, kind: 'park', cover: undefined })).toBe(false);
    expect(isFenced(park('scrap', rect(0, 0, 15, 15)))).toBe(false);
    expect(planParkFence(park('strip', rect(0, 0, 200, 7)), [], [])).toEqual([]);
  });

  it('opens where a path goes in, and not for one that runs along the edge', () => {
    const across = way('path', [{ x: 50, z: -20 }, { x: 50, z: 30 }]);
    const along = way('path', [{ x: -10, z: 0.5 }, { x: 110, z: 0.5 }]);
    const near = (runs: FenceSection[][]) => middles(runs).filter(({ x, z }) => z < 1 && Math.abs(x - 50) < 1.8);
    expect(near(planParkFence(green, [], []))).not.toEqual([]);
    expect(near(planParkFence(green, [], [across]))).toEqual([]);
    expect(near(planParkFence(green, [], [along]))).not.toEqual([]);
  });

  it('has an opening every fifty metres or so with no path at all', () => {
    for (const run of planParkFence(park('large', rect(0, 0, 400, 300)), [], [])) {
      expect(run.reduce((sum, { a, b }) => sum + Math.hypot(b.x - a.x, b.z - a.z), 0)).toBeLessThan(52);
    }
  });

  it('stands behind the pavement of a street the park is drawn to the middle of', () => {
    const street = way('residential', [{ x: -50, z: 0 }, { x: 150, z: 0 }], 8);
    // Half the street, its pavement, the gap and the inset.
    expect(Math.min(...middles(planParkFence(green, [], [street])).map(({ z }) => z))).toBeCloseTo(4 + pavementWidthFor(street) + 0.8, 1);
  });

  it('leaves the edge two parks share open, as a tile seam through one is', () => {
    const next = park('next', rect(100, 0, 200, 60));
    const at = middles(planParkFence(green, [green, next], []));
    expect(at.filter(({ x }) => x > 99)).toEqual([]);
    expect(at.filter(({ x }) => x < 1)).not.toEqual([]);
  });
});

describe('playgrounds', () => {
  const playground = (ring: LocalPoint[]): WorldArea => ({ id: 'play', kind: 'playground', rings: [ring] });

  it('have a fence with a way in, however small', () => {
    const runs = planParkFence(playground(rect(0, 0, 12, 10)), [], []);
    expect(runs.flat().length).toBeGreaterThan(12);
    // Twelve by ten is forty-four metres round, less one section for the way in.
    const round = runs.flat().reduce((sum, { a, b }) => sum + Math.hypot(b.x - a.x, b.z - a.z), 0);
    expect(round).toBeGreaterThan(39);
    expect(round).toBeLessThan(42);
  });

  it('are fenced off from the park they lie in, and leave one fence where they share its edge', () => {
    const green = park('green', rect(0, 0, 100, 60));
    const inside = playground(rect(40, 20, 60, 40));
    expect(planParkFence(inside, [green, inside], [])).toEqual(planParkFence(inside, [], []));
    const atEdge = playground(rect(40, 0, 60, 20));
    const along = (runs: FenceSection[][]) => middles(runs).filter(({ x, z }) => z < 1 && x > 42 && x < 58);
    expect(along(planParkFence(green, [green, atEdge], []))).toEqual([]);
    expect(along(planParkFence(atEdge, [green, atEdge], []))).not.toEqual([]);
  });
});

describe('standingFences', () => {
  const runs = planParkFence(park('green', rect(0, 0, 100, 60)), [], []);

  it('leaves out what is past reach or not clear, whole sections at a time', () => {
    const all = standingFences(runs, site);
    expect(all).toHaveLength(runs.flat().length);
    expect(standingFences(runs, { ...site, isClear: (x) => x > 50 }).every(({ x }) => x > 50)).toBe(true);
    expect(standingFences(runs, { ...site, anchor: { x: 0, z: 0 }, radius: 20 }).every(({ x, z }) => Math.hypot(x, z) <= 20)).toBe(true);
    const paved = way('service', [{ x: 0, z: 0 }, { x: 100, z: 0 }], 6);
    expect(standingFences(runs, { ...site, drawnRoads: [paved] }).every(({ z }) => z > 3)).toBe(true);
  });

  it('follows a slope with the ends of its sections on the ground, and stands on no cliff', () => {
    const groundAt = (x: number, z: number) => x * 0.2 + z * 0.1;
    const fences = standingFences(runs, { ...site, groundAt });
    const { children: [mesh] } = createParkFenceInstances(fences, new THREE.MeshBasicMaterial());
    const matrix = new THREE.Matrix4();
    fences.forEach((_fence, index) => {
      (mesh as THREE.InstancedMesh).getMatrixAt(index, matrix);
      for (const end of [-0.5, 0.5]) {
        const foot = new THREE.Vector3(0, 0, end).applyMatrix4(matrix);
        expect(foot.y).toBeCloseTo(groundAt(foot.x, foot.z), 3);
        expect(new THREE.Vector3(0, FENCE_HEIGHT, end).applyMatrix4(matrix).y - foot.y).toBeCloseTo(FENCE_HEIGHT, 3);
      }
    });
    expect(standingFences(runs, { ...site, groundAt: (x) => x * 2 }).every(({ rise }) => Math.abs(rise) < 0.1)).toBe(true);
  });

  it('is a prop a section, each with its own instance', () => {
    const fences = standingFences(runs, site);
    const props = parkFenceProps(createParkFenceInstances(fences, new THREE.MeshBasicMaterial()), fences, 50, 30);
    expect(props).toHaveLength(fences.length);
    expect(new Set(props.map(({ id }) => id)).size).toBe(fences.length);
    expect(props.every(({ kind }) => kind === 'park-fence')).toBe(true);
  });
});
