import { describe, expect, it } from 'vitest';
import { createDefaultProceduralProject } from '@/world/procedural/defaultProject';
import { PROCEDURAL_PRESETS } from '@/world/procedural/presets';
import {
  applyPreset,
  describeDocumentErrors,
  moveRule,
  nextRuleId,
  parseProceduralDocument,
  presetFromProject,
} from '@/world/procedural/projectDocument';
import type { ProceduralRule } from '@/world/procedural/types';
import { applyQualityPreset, DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';

const rule = (id: string): ProceduralRule => ({ id, name: id, enabled: true, match: { category: 'buildings' }, effects: {} });
const preset = (id: string) => PROCEDURAL_PRESETS.find((candidate) => candidate.id === id)!;

describe('procedural project documents', () => {
  it('round-trips a saved project', () => {
    const project = { ...applyPreset(createDefaultProceduralProject(), preset('dense')), previewHour: 20 };
    const parsed = parseProceduralDocument(JSON.stringify(project));
    expect(parsed).toEqual({ ok: true, kind: 'project', project });
  });

  it('tells a saved preset from a project', () => {
    const parsed = parseProceduralDocument(JSON.stringify(presetFromProject(createDefaultProceduralProject())));
    expect(parsed.ok && parsed.kind).toBe('preset');
  });

  it('reports a rule the resolver would have crashed on, by path', () => {
    const project = createDefaultProceduralProject() as unknown as Record<string, unknown>;
    project.rules = [{ id: 'broken', name: 'Broken', enabled: true, effects: {} }];
    const parsed = parseProceduralDocument(project);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors.map(({ path }) => path)).toContain('$.rules[0].match');
  });

  it('rejects out-of-range effects, unknown effects, duplicate ids and dangling areas', () => {
    const project = createDefaultProceduralProject();
    project.rules = [
      { ...rule('a'), effects: { density: 7 } },
      { ...rule('a'), effects: { sparkle: true } as never },
      { ...rule('b'), match: { category: 'buildings', areaId: 'nowhere' } },
    ];
    const parsed = parseProceduralDocument(project);
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    const paths = parsed.errors.map(({ path }) => path);
    expect(paths).toEqual(expect.arrayContaining([
      '$.rules[0].effects.density',
      '$.rules[1].id',
      '$.rules[1].effects.sparkle',
      '$.rules[2].match.areaId',
    ]));
    expect(describeDocumentErrors(parsed.errors)).toMatch(/and 1 more$/);
  });

  it('rejects overlay features the renderer could not build', () => {
    const project = createDefaultProceduralProject() as unknown as { overlay: Record<string, unknown> };
    project.overlay.buildings = [{ id: 'floating', height: 9, properties: {} }];
    const parsed = parseProceduralDocument(project);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors[0].path).toBe('$.overlay.buildings[0]');
  });

  it('reports a file that is not JSON at all', () => {
    const parsed = parseProceduralDocument('{ not json');
    expect(parsed.ok).toBe(false);
  });

  it('fills render options a partial document leaves out', () => {
    const project = { ...createDefaultProceduralProject(), renderOptions: { quality: 'high' } };
    const parsed = parseProceduralDocument(project);
    expect(parsed.ok && parsed.kind === 'project' && parsed.project.renderOptions)
      .toEqual(applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'high'));
  });
});

describe('procedural editing helpers', () => {
  it('applies a preset the same way whatever was applied before it', () => {
    const fresh = applyPreset(createDefaultProceduralProject(), preset('balanced'));
    const afterOthers = applyPreset(
      applyPreset(applyPreset(createDefaultProceduralProject(), preset('vegetation')), preset('night')),
      preset('balanced'),
    );
    expect(afterOthers).toEqual(fresh);
    expect(afterOthers.renderOptions.streetFurniture).toBe(true);
  });

  it('lights the night study for the night', () => {
    expect(applyPreset(createDefaultProceduralProject(), preset('night')).previewHour).toBeGreaterThanOrEqual(21);
  });

  it('never hands out an id a rule still has', () => {
    expect(nextRuleId([])).toBe('rule-1');
    // rule-1 removed from [rule-1, rule-2]: numbering by length would mint rule-2 again.
    expect(nextRuleId([rule('rule-2')])).toBe('rule-3');
    expect(nextRuleId([rule('sparse-trees')])).toBe('rule-1');
  });

  it('moves a rule one step and stops at either end', () => {
    const rules = [rule('a'), rule('b'), rule('c')];
    expect(moveRule(rules, 'c', -1).map(({ id }) => id)).toEqual(['a', 'c', 'b']);
    expect(moveRule(rules, 'a', -1).map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(moveRule(rules, 'c', 1).map(({ id }) => id)).toEqual(['a', 'b', 'c']);
  });
});
