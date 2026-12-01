import { describe, expect, it } from 'vitest';
import { createPreviewWorld, hasMapData, mergeWithPreview } from '@/world/previewWorld';

describe('preview world', () => {
  it('creates a complete deterministic preview', () => {
    const first = createPreviewWorld('maplibre');
    const second = createPreviewWorld('maplibre');
    expect(first).toEqual(second);
    expect(first.roads.length).toBeGreaterThan(5);
    expect(first.buildings.length).toBeGreaterThan(20);
    expect(first.water.length).toBeGreaterThan(0);
  });

  it('stands in for a provider result too thin to play in, and passes a real one through', () => {
    const empty = { roads: [], buildings: [], water: [], parks: [], labels: [], objects: [] };
    expect(mergeWithPreview('maplibre', empty)).toEqual(createPreviewWorld('maplibre'));
    const roads = Array.from({ length: 9 }, (_, index) => ({
      id: `road:${index}`, kind: 'residential', width: 8, points: [{ x: index, z: 0 }, { x: index, z: 10 }],
    }));
    expect(mergeWithPreview('maplibre', { ...empty, roads }).roads).toBe(roads);
  });

  it('keeps the open sea the sea, and a field a field', () => {
    const empty = { roads: [], buildings: [], water: [], parks: [], labels: [], objects: [] };
    const ring = [{ x: -500, z: -500 }, { x: 500, z: -500 }, { x: 500, z: 500 }, { x: -500, z: 500 }];
    const ocean = mergeWithPreview('maplibre', { ...empty, water: [{ id: 'ocean', kind: 'ocean', rings: [ring] }] });
    expect(ocean.buildings).toHaveLength(0);
    expect(ocean.water.map((area) => area.id)).toEqual(['ocean']);
    const field = mergeWithPreview('maplibre', { ...empty, parks: [{ id: 'field', kind: 'farmland', rings: [ring] }] });
    expect(field.buildings).toHaveLength(0);
    // And the runtime takes neither for a failed load, as it takes a load with nothing.
    expect(hasMapData(ocean)).toBe(true);
    expect(hasMapData(field)).toBe(true);
    expect(hasMapData(empty)).toBe(false);
  });
});
