import { describe, expect, it } from 'vitest';
import { FLOAT_CLEARANCE, OUTLINE_PARTS_COVER, settleBuildingParts, settleBuildingPartsJob } from '@/world/buildings/buildingParts';
import type { WorldBuilding } from '@/world/types';

function box(id: string, x0: number, z0: number, x1: number, z1: number, height: number, properties: Record<string, unknown> = {}): WorldBuilding {
  return {
    id,
    height,
    rings: [[{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }]],
    properties: { type: 'residential', class: 'residential', ...properties },
  };
}

const ids = (buildings: readonly WorldBuilding[]) => buildings.map((building) => building.id);

describe('settleBuildingParts', () => {
  it('leaves an outline to the parts that cover it', () => {
    // A church to the top of its spire, mapped as the nave and the tower.
    const outline = box('outline', 0, 0, 40, 20, 60, { hide_3d: true });
    const nave = box('nave', 0, 0, 30, 20, 18);
    const tower = box('tower', 30, 0, 40, 20, 60);
    expect(ids(settleBuildingParts([outline, nave, tower]))).toEqual(['nave', 'tower']);
  });

  it('keeps an outline whose parts cover too little of it to stand for it', () => {
    // Only the tower mapped as a part: without the outline the podium would be a hole.
    const outline = box('outline', 0, 0, 40, 40, 20, { hide_3d: true });
    const tower = box('tower', 10, 10, 20, 20, 120);
    expect(10 * 10 / (40 * 40)).toBeLessThan(OUTLINE_PARTS_COVER);
    expect(ids(settleBuildingParts([outline, tower]))).toEqual(['outline', 'tower']);
  });

  it('retains a walkway floating over the street with minHeight intact, and drops degenerate thin slivers', () => {
    const west = box('west', -30, 0, 0, 20, 40);
    const east = box('east', 12, 0, 42, 20, 40);
    const walkway = box('walkway', 0, 8, 12, 12, 11, { render_min_height: 7 });
    const sliver = box('sliver', 0, 14, 12, 16, 7.5, { render_min_height: 7 });
    const settled = settleBuildingParts([west, east, walkway, sliver]);
    expect(ids(settled)).toEqual(['west', 'east', 'walkway']);
    expect(settled.find((building) => building.id === 'walkway')?.minHeight).toBe(7);
  });

  it('keeps a part floating over another building with its minHeight preserved', () => {
    const podium = box('podium', 0, 0, 30, 30, 15);
    const upper = box('upper', 5, 5, 25, 25, 24, { render_min_height: 15 });
    const settled = settleBuildingParts([podium, upper]);
    expect(ids(settled)).toEqual(['podium', 'upper']);
    expect(settled.find((building) => building.id === 'upper')?.minHeight).toBe(15);
  });

  it('keeps a tower on stilts, and a part raised less than a storey', () => {
    const tower = box('tower', 0, 0, 30, 30, 90, { render_min_height: 10 });
    const raised = box('raised', 50, 0, 60, 10, 8, { render_min_height: FLOAT_CLEARANCE - 1 });
    expect(ids(settleBuildingParts([tower, raised]))).toEqual(['tower', 'raised']);
  });

  it('gives the same in slices as in one go', () => {
    const buildings: WorldBuilding[] = [];
    for (let index = 0; index < 120; index += 1) {
      const x = (index % 12) * 50;
      const z = Math.floor(index / 12) * 50;
      buildings.push(box(`b${index}`, x, z, x + 20, z + 20, index % 3 === 0 ? 10 : 20, index % 3 === 0 ? { render_min_height: 6 } : index % 3 === 1 ? { hide_3d: true } : {}));
      buildings.push(box(`p${index}`, x, z, x + 20, z + 18, 12));
    }
    const job = settleBuildingPartsJob(buildings);
    let step = job.next();
    let yields = 0;
    while (!step.done) {
      yields += 1;
      step = job.next();
    }
    expect(yields).toBeGreaterThan(0);
    expect(ids(step.value)).toEqual(ids(settleBuildingParts(buildings)));
  });
});
