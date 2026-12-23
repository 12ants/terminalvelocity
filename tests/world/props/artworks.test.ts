import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { INSPECTION_USER_DATA_KEY } from '@/world/inspection';
import { artworkColliders, artworkProps, createArtworkGroup, planArtworks } from '@/world/props/artworks';
import { ARTWORK_FORMS, sculptArtwork } from '@/world/props/artworkForms';
import type { WorldBuilding, WorldObject, WorldRoad } from '@/world/types';

const artwork = (id: string, x: number, z: number, name?: string): WorldObject => ({
  id, kind: 'artwork', point: { x, z }, properties: name ? { name } : {},
});
const run = <T>(work: Generator<void, T>): T => {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
};
const row = (count: number) => Array.from({ length: count }, (_value, index) => artwork(`a${index}`, index * 20, 0));

describe('planning artworks', () => {
  it('gives a point the same work whatever tile it came from, and different points different works', () => {
    const [one] = planArtworks([artwork('tile-1:7', 40, 60)]);
    const [again] = planArtworks([artwork('tile-2:9', 40, 60)]);
    expect({ ...again, object: null }).toEqual({ ...one, object: null });
    const plans = planArtworks(row(60));
    expect(new Set(plans.map((plan) => plan.form)).size).toBeGreaterThan(8);
    expect(new Set(plans.map((plan) => plan.height.toFixed(3))).size).toBeGreaterThan(50);
  });

  it('takes the form a name asks for', () => {
    const formOf = (name: string) => planArtworks([artwork('n', 0, 0, name)])[0].form;
    expect(formOf('Månhästar')).toBe('animal');
    expect(formOf('Byst')).toBe('figure');
    expect(formOf('Gyllene porten')).toBe('arch');
    expect(formOf('Skruv')).toBe('twist');
  });

  it('leaves out works indoors, on a carriageway and mapped twice, and keeps to the room there is', () => {
    const building: WorldBuilding = {
      id: 'b', height: 9, properties: {},
      rings: [[{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0, z: 20 }]],
    };
    const road: WorldRoad = { id: 'r', kind: 'residential', width: 8, points: [{ x: -50, z: -30 }, { x: 50, z: -30 }] };
    const path: WorldRoad = { id: 'p', kind: 'footway', width: 3, points: [{ x: -50, z: 60 }, { x: 50, z: 60 }] };
    const plans = planArtworks([
      artwork('indoors', 10, 10), artwork('in-lane', 0, -30), artwork('open', 60, 100), artwork('copy', 60.3, 100.2),
      artwork('by-wall', 10, -1), artwork('on-path', 0, 60),
    ], { buildings: [building], roads: [road, path] });
    expect(plans.map((plan) => plan.object.id)).toEqual(['open', 'by-wall', 'on-path']);
    expect(plans[1].radius).toBeLessThanOrEqual(0.55);
    expect(plans[0].radius).toBeGreaterThan(plans[1].radius);
  });
});

describe('sculpting artworks', () => {
  it.each(ARTWORK_FORMS)('%s: every level stays inside its plan, stands on the ground and adds detail', (form) => {
    for (const seed of ['a', 'b', 'c', 'd']) {
      const plan = { seed, form, radius: 1.3, height: 3.6, plinthHeight: form === 'arch' ? 0 : 0.6 };
      const triangles = (['simple', 'detailed', 'intricate'] as const).map((complexity) => {
        const work = run(sculptArtwork(plan, complexity));
        // Measured first and asked once: an expect a vertex is a second a form.
        let low = Infinity;
        let top = 0;
        let reach = 0;
        for (let index = 0; index < work.position.length; index += 3) {
          reach = Math.max(reach, Math.hypot(work.position[index], work.position[index + 2]));
          top = Math.max(top, work.position[index + 1]);
          low = Math.min(low, work.position[index + 1]);
        }
        expect(reach).toBeLessThanOrEqual(plan.radius + 1e-4);
        expect(top).toBeLessThanOrEqual(plan.height + 1e-4);
        expect(low).toBeLessThanOrEqual(1e-4);
        expect(work.normal.every(Number.isFinite)).toBe(true);
        return work.position.length / 9;
      });
      expect(triangles[0]).toBeLessThan(700);
      expect(triangles[1]).toBeGreaterThan(triangles[0]);
      expect(triangles[2]).toBeGreaterThan(triangles[1] * 1.5);
      expect(triangles[2]).toBeLessThan(11_000);
    }
  });
});

describe('drawing artworks', () => {
  it('merges neighbours into one draw, each face knowing its own work', () => {
    const plans = planArtworks([artwork('one', 5, 5, 'Vision'), artwork('two', 15, 5), artwork('far', 500, 5)]);
    const group = run(createArtworkGroup(plans, 'simple', 'maplibre', (x) => x / 10));
    const meshes = group.children as THREE.Mesh[];
    expect(meshes).toHaveLength(2);
    expect(meshes[0].material).toBe(meshes[1].material);
    const records = meshes[0].userData[INSPECTION_USER_DATA_KEY] as { id: string; title: string }[];
    expect(records).toHaveLength(meshes[0].geometry.getAttribute('position').count / 3);
    expect([...new Set(records.map((record) => record.id))]).toEqual(['one', 'two']);
    expect(records[0].title).toBe('Vision');
    expect(meshes[1].position.y).toBeCloseTo(50);
  });

  it('stands the works near the player in the physics world as masonry, an arch open in the middle', () => {
    const plans = planArtworks([artwork('gate', 5, 5, 'Gyllene porten'), artwork('far', 900, 5)]);
    const props = artworkProps(plans, 0, 0, () => 2);
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({ kind: 'fountain', parts: [] });
    expect(props[0].position.y).toBe(2);
    const feet = artworkColliders(plans[0]);
    expect(feet).toHaveLength(2);
    expect(feet.every((foot) => Math.abs(foot.offset.x) > 0.3)).toBe(true);
  });
});
