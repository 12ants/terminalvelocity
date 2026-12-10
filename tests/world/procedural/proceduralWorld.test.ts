import { describe, expect, it } from 'vitest';
import { createDefaultProceduralProject } from '@/world/procedural/defaultProject';
import { PROCEDURAL_SAMPLE_WORLD } from '@/world/procedural/sampleWorld';
import { resolveProceduralWorld } from '@/world/procedural/resolveProceduralWorld';
import { applyPreset } from '@/world/procedural/projectDocument';
import { PROCEDURAL_PRESETS } from '@/world/procedural/presets';
import { EFFECT_RANGES, type ProceduralRule } from '@/world/procedural/types';
import { generateTrees, MAX_TREE_DENSITY_SCALE } from '@/world/terrain/vegetation';

describe('procedural world resolution', () => {
  it('is deterministic and applies category effects', () => {
    const project = createDefaultProceduralProject();
    project.rules = [{ id: 'buildings', name: 'Buildings', enabled: true, match: { category: 'buildings' }, effects: { heightScale: 2, variation: 0.1, wallColor: '#111111' } }];
    const first = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project);
    const second = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project);
    expect(first).toEqual(second);
    expect(first.buildings[0].height).not.toBe(PROCEDURAL_SAMPLE_WORLD.buildings[0].height);
    expect(first.buildings[0].appearance?.wallColor).toBe('#111111');
  });

  it('lets later feature rules override global category rules', () => {
    const project = createDefaultProceduralProject();
    project.rules = [
      { id: 'hide', name: 'Hide', enabled: true, match: { category: 'buildings' }, effects: { visible: false } },
      { id: 'show-house', name: 'Show house', enabled: true, match: { category: 'buildings', featureId: 'house' }, effects: { visible: true } },
    ];
    expect(resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).buildings.map(({ id }) => id)).toEqual(['house']);
  });

  it('scales roads and filters trees by stable density', () => {
    const project = createDefaultProceduralProject();
    project.rules = [
      { id: 'roads', name: 'Roads', enabled: true, match: { category: 'roads' }, effects: { widthScale: 1.5 } },
      { id: 'trees', name: 'Trees', enabled: true, match: { category: 'trees' }, effects: { density: 0 } },
    ];
    const result = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project);
    expect(result.roads[0].width).toBe(13.5);
    expect(result.objects.some(({ kind }) => kind === 'tree')).toBe(false);
  });
});

describe('procedural rule precedence and composition', () => {
  const rule = (id: string, match: ProceduralRule['match'], effects: ProceduralRule['effects']): ProceduralRule =>
    ({ id, name: id, enabled: true, match, effects });

  it('applies a feature override even when a broader rule comes after it', () => {
    const project = createDefaultProceduralProject();
    project.rules = [
      rule('show-house', { category: 'buildings', featureId: 'house' }, { visible: true }),
      rule('hide', { category: 'buildings' }, { visible: false }),
    ];
    expect(resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).buildings.map(({ id }) => id)).toEqual(['house']);
  });

  it('composes distribution multipliers instead of letting the last one win', () => {
    const many = { ...PROCEDURAL_SAMPLE_WORLD, objects: Array.from({ length: 400 }, (_, index) => ({ id: `tree-${index}`, kind: 'tree', point: { x: index, z: 0 }, properties: {} })) };
    const project = createDefaultProceduralProject();
    project.rules = [rule('a', { category: 'trees' }, { density: 0.5 }), rule('b', { category: 'trees', kind: 'tree' }, { density: 0.5 })];
    const kept = resolveProceduralWorld(many, project).objects.length;
    expect(kept).toBeGreaterThan(60);
    expect(kept).toBeLessThan(140);
  });

  it('thins neighbouring ids independently', () => {
    // FNV-1a without a finaliser rolled ids differing only in their last character a few
    // parts in a thousand apart, so a run of sequential ids went in or out together.
    const many = { ...PROCEDURAL_SAMPLE_WORLD, objects: Array.from({ length: 10 }, (_, index) => ({ id: `bench-${index}`, kind: 'bench', point: { x: index, z: 0 }, properties: {} })) };
    const kept = new Set<number>();
    for (let seed = 1; seed <= 40; seed += 1) {
      const project = { ...createDefaultProceduralProject(), seed, rules: [rule('half', { category: 'objects' }, { probability: 0.5 })] };
      kept.add(resolveProceduralWorld(many, project).objects.length);
    }
    expect([...kept].some((count) => count > 0 && count < 10)).toBe(true);
    expect(kept.has(0) && kept.has(10)).toBe(false);
  });

  it('clamps an out-of-range effect rather than flattening the city', () => {
    const project = createDefaultProceduralProject();
    project.rules = [rule('zero', { category: 'buildings' }, { heightScale: 0, variation: Number.NaN })];
    const tower = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).buildings.find(({ id }) => id === 'tower');
    expect(tower?.height).toBeCloseTo(32 * EFFECT_RANGES.heightScale.min);
  });

  it('matches a building by its building kind', () => {
    const project = createDefaultProceduralProject();
    project.rules = [rule('houses', { category: 'buildings', kind: 'House' }, { heightScale: 2 })];
    const result = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project);
    expect(result.buildings.find(({ id }) => id === 'house')?.height).toBe(18);
    expect(result.buildings.find(({ id }) => id === 'shop')?.height).toBe(14);
  });

  it('keeps a scaled building\'s storey count in step with its height', () => {
    const project = createDefaultProceduralProject();
    project.rules = [rule('tall', { category: 'buildings' }, { heightScale: 2 })];
    expect(resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).buildings[0].appearance?.levels).toBe(4);
  });

  it('tests an area mask against the footprint, not its first corner', () => {
    const project = createDefaultProceduralProject();
    // Covers the house's footprint except a sliver along its first vertex's edge.
    project.areas = [{ id: 'block', name: 'Block', points: [{ x: -44, z: 14 }, { x: -19, z: 14 }, { x: -19, z: 39 }, { x: -44, z: 39 }] }];
    project.rules = [rule('masked', { category: 'buildings', areaId: 'block' }, { visible: false })];
    expect(resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).buildings.map(({ id }) => id)).not.toContain('house');
  });

  it('carries tree rules onto the polygons the forest is scattered over', () => {
    const project = createDefaultProceduralProject();
    project.rules = [rule('sparse', { category: 'trees' }, { density: 0.35 }), rule('wood', { category: 'parks', kind: 'wood' }, { density: 2 })];
    const parks = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).parks;
    expect(parks.find(({ id }) => id === 'park')?.treeDensity).toBeCloseTo(0.35);
    expect(parks.find(({ id }) => id === 'wood')?.treeDensity).toBeCloseTo(0.7);
  });

  it('counts an all-layers density rule once on a park', () => {
    const project = createDefaultProceduralProject();
    project.rules = [rule('all', { category: 'all' }, { density: 0.5 })];
    expect(resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).parks[0].treeDensity).toBeCloseTo(0.5);
  });

  it('strips a hidden tree layer off every polygon without hiding the polygons', () => {
    const project = createDefaultProceduralProject();
    project.rules = [rule('no-trees', { category: 'trees' }, { visible: false })];
    const parks = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).parks;
    expect(parks).toHaveLength(PROCEDURAL_SAMPLE_WORLD.parks.length);
    expect(parks.every((park) => park.treeDensity === 0)).toBe(true);
  });

  it('caps tree density at what the scatter grid can plant', () => {
    expect(EFFECT_RANGES.density.max).toBe(MAX_TREE_DENSITY_SCALE);
  });

  it('returns the source features untouched when no rule applies', () => {
    const resolved = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, createDefaultProceduralProject());
    expect(resolved).toEqual(PROCEDURAL_SAMPLE_WORLD);
    expect(resolved.buildings[0]).toBe(PROCEDURAL_SAMPLE_WORLD.buildings[0]);
  });

  it('replaces a source feature with an overlay record of the same id', () => {
    const project = createDefaultProceduralProject();
    project.overlay.buildings = [{ ...PROCEDURAL_SAMPLE_WORLD.buildings[0], height: 40 }];
    const houses = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).buildings.filter(({ id }) => id === 'house');
    expect(houses).toHaveLength(1);
    expect(houses[0].height).toBe(40);
  });
});

describe('procedural scatter through the resolver', () => {
  it('plants one stand for the sample wood and its landcover copy, off the road, pond and clearing', () => {
    const resolved = resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, createDefaultProceduralProject());
    const woods = resolved.parks.filter(({ kind }) => kind === 'wood');
    const options = { roads: resolved.roads, buildings: resolved.buildings, water: resolved.water };
    const both = generateTrees(woods, 4_000, () => 0, options);
    expect(both).toEqual(generateTrees([woods[0]], 4_000, () => 0, options));
    expect(both.length).toBeGreaterThan(10);
    expect(both.some((tree) => Math.abs(tree.z + 34) < 4)).toBe(false);
    expect(both.some((tree) => tree.x > -30 && tree.x < -12 && tree.z > -90 && tree.z < -72)).toBe(false);
    expect(both.some((tree) => tree.x > -50 && tree.x < -38 && tree.z > -66 && tree.z < -50)).toBe(false);
  });

  it('lets a vegetation preset change the scattered forest', () => {
    const count = (presetId: string) => {
      const project = applyPreset(createDefaultProceduralProject(), PROCEDURAL_PRESETS.find(({ id }) => id === presetId)!);
      return generateTrees(resolveProceduralWorld(PROCEDURAL_SAMPLE_WORLD, project).parks).length;
    };
    expect(count('sparse')).toBeLessThan(count('balanced') * 0.65);
    expect(count('dense')).toBeGreaterThan(count('balanced') * 1.3);
  });
});
