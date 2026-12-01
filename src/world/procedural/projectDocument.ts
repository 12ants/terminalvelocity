/**
 * Opening, validating and editing procedural project and preset documents, kept out of
 * the editor component so every rule about what a valid document is lives in one pure,
 * testable place.
 *
 * A document is a file someone picked from disk. The editor used to accept anything with
 * the right top-level keys, and the first rule without a `match` threw inside the
 * preview's render and took the whole Author Studio down with it.
 */
import { applyQualityPreset, DEFAULT_RENDER_OPTIONS, normalizeRenderOptions, type RenderOptions } from '@/world/render/renderOptions';
import type { WorldData } from '@/world/types';
import {
  EFFECT_RANGES,
  PROCEDURAL_CATEGORIES,
  type NumericEffect,
  type ProceduralArea,
  type ProceduralPreset,
  type ProceduralRule,
  type ProceduralRuleEffects,
  type ProceduralRuleMatch,
  type ProceduralWorldProject,
  type ProceduralWorldSource,
} from './types';

interface ProceduralDocumentError {
  /** JSONPath-like address of the offending field, e.g. `$.rules[2].effects.density`. */
  path: string;
  message: string;
}

type ParseProceduralDocumentResult =
  | { ok: true; kind: 'project'; project: ProceduralWorldProject }
  | { ok: true; kind: 'preset'; preset: ProceduralPreset }
  | { ok: false; errors: ProceduralDocumentError[] };

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const COLOR = /^#[0-9a-f]{6}$/i;
const NUMERIC_EFFECTS = Object.keys(EFFECT_RANGES) as NumericEffect[];
const KNOWN_EFFECTS = new Set<string>(['visible', 'wallColor', 'roofColor', ...NUMERIC_EFFECTS]);
const OVERLAY_LAYERS = ['roads', 'buildings', 'water', 'parks', 'labels', 'objects'] as const;

class Collector {
  readonly errors: ProceduralDocumentError[] = [];
  add(path: string, message: string): void {
    this.errors.push({ path, message });
  }
}

function readOptionalString(fields: Fields, key: string, path: string, errors: Collector): string | undefined {
  const value = fields[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    errors.add(`${path}.${key}`, 'must be a non-empty string when present');
    return undefined;
  }
  return value;
}

function readMatch(value: unknown, path: string, errors: Collector): ProceduralRuleMatch {
  if (!isObject(value)) {
    errors.add(path, 'must be an object');
    return { category: 'all' };
  }
  const category = value.category;
  if (category !== 'all' && !PROCEDURAL_CATEGORIES.includes(category as never)) {
    errors.add(`${path}.category`, `must be one of all, ${PROCEDURAL_CATEGORIES.join(', ')}`);
  }
  const match: ProceduralRuleMatch = { category: category as ProceduralRuleMatch['category'] };
  for (const key of ['kind', 'areaId', 'featureId'] as const) {
    const text = readOptionalString(value, key, path, errors);
    if (text !== undefined) match[key] = text;
  }
  if (value.property !== undefined) {
    const property = value.property;
    if (!isObject(property) || typeof property.key !== 'string' || !property.key.trim() || typeof property.value !== 'string') {
      errors.add(`${path}.property`, 'must be { key: non-empty string, value: string }');
    } else {
      match.property = { key: property.key, value: property.value };
    }
  }
  return match;
}

function readEffects(value: unknown, path: string, errors: Collector): ProceduralRuleEffects {
  if (!isObject(value)) {
    errors.add(path, 'must be an object');
    return {};
  }
  const effects: ProceduralRuleEffects = {};
  for (const key of Object.keys(value)) {
    if (!KNOWN_EFFECTS.has(key)) errors.add(`${path}.${key}`, 'is not a known effect');
  }
  if (value.visible !== undefined) {
    if (typeof value.visible !== 'boolean') errors.add(`${path}.visible`, 'must be a boolean');
    else effects.visible = value.visible;
  }
  for (const key of NUMERIC_EFFECTS) {
    const amount = value[key];
    if (amount === undefined) continue;
    const range = EFFECT_RANGES[key];
    if (!isFiniteNumber(amount) || amount < range.min || amount > range.max) {
      errors.add(`${path}.${key}`, `must be a number from ${range.min} to ${range.max}`);
    } else {
      effects[key] = amount;
    }
  }
  for (const key of ['wallColor', 'roofColor'] as const) {
    const color = value[key];
    if (color === undefined) continue;
    if (typeof color !== 'string' || !COLOR.test(color)) errors.add(`${path}.${key}`, 'must be a #rrggbb colour');
    else effects[key] = color;
  }
  return effects;
}

function readRules(value: unknown, path: string, errors: Collector): ProceduralRule[] {
  if (!Array.isArray(value)) {
    errors.add(path, 'must be an array');
    return [];
  }
  const seen = new Set<string>();
  return value.map((candidate, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(candidate)) {
      errors.add(at, 'must be an object');
      return { id: `invalid-${index}`, name: '', enabled: false, match: { category: 'all' }, effects: {} };
    }
    const id = typeof candidate.id === 'string' ? candidate.id : '';
    if (!id.trim()) errors.add(`${at}.id`, 'must be a non-empty string');
    else if (seen.has(id)) errors.add(`${at}.id`, `duplicates rule id "${id}"`);
    seen.add(id);
    if (typeof candidate.name !== 'string') errors.add(`${at}.name`, 'must be a string');
    if (typeof candidate.enabled !== 'boolean') errors.add(`${at}.enabled`, 'must be a boolean');
    return {
      id,
      name: String(candidate.name ?? ''),
      enabled: candidate.enabled === true,
      match: readMatch(candidate.match, `${at}.match`, errors),
      effects: readEffects(candidate.effects, `${at}.effects`, errors),
    };
  });
}

function readAreas(value: unknown, path: string, errors: Collector): ProceduralArea[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.add(path, 'must be an array');
    return [];
  }
  const seen = new Set<string>();
  return value.flatMap((candidate, index) => {
    const at = `${path}[${index}]`;
    if (!isObject(candidate) || typeof candidate.id !== 'string' || !candidate.id.trim()) {
      errors.add(`${at}.id`, 'must be a non-empty string');
      return [];
    }
    if (seen.has(candidate.id)) errors.add(`${at}.id`, `duplicates area id "${candidate.id}"`);
    seen.add(candidate.id);
    const points = Array.isArray(candidate.points) ? candidate.points : [];
    const valid = points.every((point) => isObject(point) && isFiniteNumber(point.x) && isFiniteNumber(point.z));
    if (points.length < 3 || !valid) {
      errors.add(`${at}.points`, 'must be at least three { x, z } points in local metres');
      return [];
    }
    return [{
      id: candidate.id,
      name: String(candidate.name ?? candidate.id),
      points: points.map((point) => ({ x: (point as Fields).x as number, z: (point as Fields).z as number })),
    }];
  });
}

function readSource(value: unknown, errors: Collector): ProceduralWorldSource {
  if (!isObject(value) || (value.kind !== 'sample' && value.kind !== 'live')) {
    errors.add('$.source.kind', 'must be "sample" or "live"');
    return { kind: 'sample' };
  }
  const source: ProceduralWorldSource = { kind: value.kind };
  if (value.center !== undefined) {
    const center = value.center;
    if (!isObject(center) || !isFiniteNumber(center.lng) || !isFiniteNumber(center.lat)
      || Math.abs(center.lat) > 90 || Math.abs(center.lng) > 180) {
      errors.add('$.source.center', 'must be { lng, lat } in degrees');
    } else {
      source.center = { lng: center.lng, lat: center.lat };
    }
  }
  if (value.radius !== undefined) {
    if (!isFiniteNumber(value.radius) || value.radius <= 0 || value.radius > 5_000) {
      errors.add('$.source.radius', 'must be a number of metres from 1 to 5000');
    } else {
      source.radius = value.radius;
    }
  }
  return source;
}

const isPoint = (value: unknown): boolean => isObject(value) && isFiniteNumber(value.x) && isFiniteNumber(value.z);
const isLine = (value: unknown, minimum: number): boolean =>
  Array.isArray(value) && value.length >= minimum && value.every(isPoint);
const isRings = (value: unknown): boolean =>
  Array.isArray(value) && value.length > 0 && isLine(value[0], 3) && value.every((ring) => isLine(ring, 0));

/** Just enough shape per layer that the renderer cannot trip over an overlay record —
 * these go straight into the world build, which assumes normalized provider output. */
const OVERLAY_SHAPES: Record<(typeof OVERLAY_LAYERS)[number], (item: Fields) => boolean> = {
  roads: (item) => typeof item.kind === 'string' && isFiniteNumber(item.width) && item.width > 0 && isLine(item.points, 2),
  buildings: (item) => isFiniteNumber(item.height) && item.height > 0 && isRings(item.rings) && isObject(item.properties),
  water: (item) => typeof item.kind === 'string' && isRings(item.rings),
  parks: (item) => typeof item.kind === 'string' && isRings(item.rings),
  labels: (item) => typeof item.text === 'string' && isPoint(item.point),
  objects: (item) => typeof item.kind === 'string' && isPoint(item.point) && isObject(item.properties),
};

function readOverlay(value: unknown, errors: Collector): WorldData {
  const overlay: WorldData = { source: 'maplibre', roads: [], buildings: [], water: [], parks: [], labels: [], objects: [] };
  if (value === undefined) return overlay;
  if (!isObject(value)) {
    errors.add('$.overlay', 'must be an object');
    return overlay;
  }
  for (const layer of OVERLAY_LAYERS) {
    const items = value[layer];
    if (items === undefined) continue;
    if (!Array.isArray(items)) {
      errors.add(`$.overlay.${layer}`, 'must be an array');
      continue;
    }
    const invalid = items.findIndex((item) => !isObject(item) || typeof item.id !== 'string' || !OVERLAY_SHAPES[layer](item));
    if (invalid >= 0) {
      errors.add(`$.overlay.${layer}[${invalid}]`, `is not a valid ${layer} feature`);
      continue;
    }
    (overlay[layer] as unknown[]) = items;
  }
  return overlay;
}

function readPreviewHour(fields: Fields, errors: Collector): number | undefined {
  const hour = fields.previewHour;
  if (hour === undefined) return undefined;
  if (!isFiniteNumber(hour) || hour < 0 || hour > 24) {
    errors.add('$.previewHour', 'must be an hour from 0 to 24');
    return undefined;
  }
  return hour;
}

/** Accepts a parsed value or the raw file text; tells a project from a preset by shape. */
export function parseProceduralDocument(input: unknown): ParseProceduralDocumentResult {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input) as unknown;
    } catch (error) {
      return { ok: false, errors: [{ path: '$', message: error instanceof Error ? error.message : 'Invalid JSON' }] };
    }
  }
  const errors = new Collector();
  if (!isObject(value)) return { ok: false, errors: [{ path: '$', message: 'must be a JSON object' }] };
  if (value.version !== 1) errors.add('$.version', 'must be 1');
  if (typeof value.id !== 'string' || !value.id.trim()) errors.add('$.id', 'must be a non-empty string');
  if (typeof value.name !== 'string') errors.add('$.name', 'must be a string');
  const rules = readRules(value.rules, '$.rules', errors);
  const previewHour = readPreviewHour(value, errors);
  if (value.renderOptions !== undefined && !isObject(value.renderOptions)) {
    errors.add('$.renderOptions', 'must be an object');
  }
  const renderOptions = isObject(value.renderOptions) ? value.renderOptions as Partial<RenderOptions> : {};

  const isProject = 'seed' in value || 'source' in value || 'overlay' in value;
  if (!isProject) {
    if (errors.errors.length) return { ok: false, errors: errors.errors };
    return {
      ok: true,
      kind: 'preset',
      preset: {
        version: 1, id: value.id as string, name: value.name as string, rules, renderOptions,
        ...(previewHour === undefined ? {} : { previewHour }),
      },
    };
  }

  if (!isFiniteNumber(value.seed) || !Number.isInteger(value.seed)) errors.add('$.seed', 'must be an integer');
  const source = readSource(value.source, errors);
  const areas = readAreas(value.areas, '$.areas', errors);
  const overlay = readOverlay(value.overlay, errors);
  const areaIds = new Set(areas.map(({ id }) => id));
  rules.forEach((rule, index) => {
    if (rule.match.areaId && !areaIds.has(rule.match.areaId)) {
      errors.add(`$.rules[${index}].match.areaId`, `names area "${rule.match.areaId}", which this project does not define`);
    }
  });
  if (errors.errors.length) return { ok: false, errors: errors.errors };
  return {
    ok: true,
    kind: 'project',
    project: {
      version: 1,
      id: value.id as string,
      name: value.name as string,
      seed: value.seed as number,
      source,
      renderOptions: normalizeRenderOptions(renderOptions),
      rules,
      areas,
      overlay,
      ...(previewHour === undefined ? {} : { previewHour }),
    },
  };
}

/** One line per error, for a status bar with room for a sentence. */
export function describeDocumentErrors(errors: readonly ProceduralDocumentError[]): string {
  const shown = errors.slice(0, 3).map(({ path, message }) => `${path} ${message}`).join('; ');
  return errors.length > 3 ? `${shown}; and ${errors.length - 3} more` : shown;
}

/**
 * A preset replaces the rules and the render options outright, over the defaults rather
 * than over whatever the last preset left behind. Merging over the current options made
 * the result depend on the order presets were clicked in: "Balanced city" after
 * "Vegetation study" still had street furniture switched off.
 */
export function applyPreset(project: ProceduralWorldProject, preset: ProceduralPreset): ProceduralWorldProject {
  return {
    ...project,
    rules: preset.rules.map((rule) => structuredClone(rule)),
    // The tier it names as that tier draws (its QualityPreset), then whatever it says itself.
    renderOptions: normalizeRenderOptions({
      ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, preset.renderOptions.quality ?? DEFAULT_RENDER_OPTIONS.quality),
      ...preset.renderOptions,
    }),
    previewHour: preset.previewHour,
  };
}

/** What "Save preset" writes: the rules and look, not the source or the overlay. */
export function presetFromProject(project: ProceduralWorldProject): ProceduralPreset {
  return {
    version: 1,
    id: `${project.id}-preset`,
    name: `${project.name} preset`,
    rules: project.rules.map((rule) => structuredClone(rule)),
    renderOptions: { ...project.renderOptions },
    ...(project.previewHour === undefined ? {} : { previewHour: project.previewHour }),
  };
}

/**
 * The next free `rule-N` id. Numbering from the list length handed a removed rule's
 * successor the id of a rule still in the list, and from then on selecting or editing
 * one of the two changed both.
 */
export function nextRuleId(rules: readonly ProceduralRule[]): string {
  const taken = new Set(rules.map(({ id }) => id));
  let next = 1;
  for (const { id } of rules) {
    const numbered = /^rule-(\d+)$/.exec(id);
    if (numbered) next = Math.max(next, Number(numbered[1]) + 1);
  }
  while (taken.has(`rule-${next}`)) next += 1;
  return `rule-${next}`;
}

/** Moves one rule a step up or down the list. Order is precedence within a specificity
 * level, so it has to be editable. */
export function moveRule(rules: readonly ProceduralRule[], id: string, direction: -1 | 1): ProceduralRule[] {
  const index = rules.findIndex((rule) => rule.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= rules.length) return [...rules];
  const moved = [...rules];
  [moved[index], moved[target]] = [moved[target], moved[index]];
  return moved;
}
