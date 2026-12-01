import { pointInRing, ringCentroid } from '@/world/geo';
import type { LocalPoint, WorldArea, WorldBuilding, WorldData, WorldObject, WorldRoad } from '@/world/types';
import { MAX_TREE_DENSITY_SCALE } from '@/world/terrain/vegetation';
import {
  EFFECT_RANGES,
  type NumericEffect,
  type ProceduralArea,
  type ProceduralCategory,
  type ProceduralRule,
  type ProceduralWorldProject,
} from './types';

function hash(value: string): number {
  let result = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    result ^= value.charCodeAt(i);
    result = Math.imul(result, 16777619);
  }
  // FNV-1a alone leaves ids that differ only in their last character a few multiplies
  // apart, which is close enough to bias neighbouring features' rolls together.
  result ^= result >>> 15;
  result = Math.imul(result, 0x2c1b3c6d);
  result ^= result >>> 12;
  return (result >>> 0) / 0x1_0000_0000;
}

type Feature = WorldBuilding | WorldRoad | WorldObject | WorldArea;

/** What a rule's `kind` is compared against. A building has no `kind` of its own; the
 * OSM `building=*` value is what an author means by one. */
function kindOf(category: ProceduralCategory, feature: Feature): string {
  if (category === 'buildings') {
    const building = feature as WorldBuilding;
    return String(building.appearance?.buildingKind ?? building.properties.building ?? '').toLowerCase();
  }
  return String((feature as { kind?: string }).kind ?? '').toLowerCase();
}

function polylineMidpoint(points: readonly LocalPoint[]): LocalPoint {
  if (points.length < 2) return points[0] ?? { x: 0, z: 0 };
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  }
  let remaining = total / 2;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length >= remaining && length > 0) {
      const t = remaining / length;
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    }
    remaining -= length;
  }
  return points[points.length - 1];
}

/**
 * The single point an area mask is tested against. It used to be the first vertex of a
 * ring or the first point of a road, so a building whose footprint sat almost entirely
 * inside a mask could fall outside it on one corner, and a road was matched by whichever
 * end the data happened to start at.
 */
function representativePoint(category: ProceduralCategory, feature: Feature): LocalPoint {
  if (category === 'roads') return polylineMidpoint((feature as WorldRoad).points);
  if ('point' in feature) return feature.point;
  return ringCentroid((feature as WorldBuilding | WorldArea).rings[0] ?? []);
}

/** Least to most specific, so a feature override always lands last whatever its position
 * in the list. Within one level, list order decides. */
function specificity(rule: ProceduralRule): number {
  if (rule.match.featureId) return 4;
  if (rule.match.areaId) return 3;
  if (rule.match.kind || rule.match.property) return 2;
  return rule.match.category === 'all' ? 0 : 1;
}

function clampEffect(key: NumericEffect, value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  const range = EFFECT_RANGES[key];
  return Math.min(range.max, Math.max(range.min, value));
}

interface ResolvedEffects {
  visible: boolean;
  probability: number;
  density: number;
  /** `density` from the rules naming this category outright, without the 'all' rules —
   * a park's tree density reads its own rules and the trees rules, and an 'all' rule
   * reaching it through both would otherwise count twice. */
  ownDensity: number;
  variation: number;
  heightScale: number;
  widthScale: number;
  wallColor?: string;
  roofColor?: string;
}

const NEUTRAL: ResolvedEffects = {
  visible: true, probability: 1, density: 1, ownDensity: 1, variation: 0, heightScale: 1, widthScale: 1,
};

/**
 * Folds the matching rules' effects. Scalars (visibility, variation, scales, colours)
 * are overridden by the later, more specific rule; the two distribution multipliers
 * compose, so a sparse-trees rule and a sparser-in-this-area rule both apply.
 */
function combine(rules: readonly ProceduralRule[]): ResolvedEffects {
  const resolved = { ...NEUTRAL };
  for (const { match, effects: effect } of rules) {
    if (typeof effect.visible === 'boolean') resolved.visible = effect.visible;
    const probability = clampEffect('probability', effect.probability);
    if (probability !== undefined) resolved.probability *= probability;
    const density = clampEffect('density', effect.density);
    if (density !== undefined) {
      resolved.density *= density;
      if (match.category !== 'all') resolved.ownDensity *= density;
    }
    resolved.variation = clampEffect('variation', effect.variation) ?? resolved.variation;
    resolved.heightScale = clampEffect('heightScale', effect.heightScale) ?? resolved.heightScale;
    resolved.widthScale = clampEffect('widthScale', effect.widthScale) ?? resolved.widthScale;
    if (effect.wallColor) resolved.wallColor = effect.wallColor;
    if (effect.roofColor) resolved.roofColor = effect.roofColor;
  }
  return resolved;
}

/** One project's rules, filtered and ordered per category once rather than per feature —
 * a live world is thousands of buildings, each asking. */
/** The parts of a project that decide what is generated. Lighting, render options and the
 * project's name do not, and an editor keeps them out of the resolve so changing them
 * never rebuilds the world. */
type ProceduralResolution = Pick<ProceduralWorldProject, 'seed' | 'rules' | 'areas' | 'overlay'>;

function createMatcher(project: ProceduralResolution) {
  const areas = new Map<string, ProceduralArea>(project.areas.map((area) => [area.id, area]));
  const byCategory = new Map<ProceduralCategory, ProceduralRule[]>();
  const rulesFor = (category: ProceduralCategory) => {
    let rules = byCategory.get(category);
    if (!rules) {
      rules = project.rules
        .map((rule, order) => ({ rule, order }))
        .filter(({ rule }) => rule.enabled && (rule.match.category === 'all' || rule.match.category === category))
        .sort((a, b) => specificity(a.rule) - specificity(b.rule) || a.order - b.order)
        .map(({ rule }) => rule);
      byCategory.set(category, rules);
    }
    return rules;
  };

  const matches = (rule: ProceduralRule, category: ProceduralCategory, feature: Feature): boolean => {
    const { match } = rule;
    if (match.featureId && match.featureId !== feature.id) return false;
    if (match.kind && match.kind.trim().toLowerCase() !== kindOf(category, feature)) return false;
    if (match.property) {
      const properties = 'properties' in feature ? feature.properties : {};
      if (String(properties[match.property.key] ?? '') !== match.property.value) return false;
    }
    if (match.areaId) {
      const area = areas.get(match.areaId);
      if (!area || area.points.length < 3 || !pointInRing(representativePoint(category, feature), area.points)) return false;
    }
    return true;
  };

  return (category: ProceduralCategory, feature: Feature): ResolvedEffects => {
    const rules = rulesFor(category);
    if (!rules.length) return NEUTRAL;
    const matched: ProceduralRule[] = [];
    for (const rule of rules) if (matches(rule, category, feature)) matched.push(rule);
    return matched.length ? combine(matched) : NEUTRAL;
  };
}

/** Overlay records replace source features that carry the same id — an explicit local
 * override — rather than drawing a second copy on top. */
function notOverridden<T extends { id: string }>(values: readonly T[], overrides: readonly T[]): readonly T[] {
  if (!overrides.length) return values;
  const replaced = new Set(overrides.map(({ id }) => id));
  return values.filter(({ id }) => !replaced.has(id));
}

export function resolveProceduralWorld(source: WorldData, project: ProceduralResolution): WorldData {
  const effectsFor = createMatcher(project);
  const include = (id: string, probability: number) => hash(`${project.seed}:${id}`) < probability;
  const overlay = project.overlay;

  const buildings = notOverridden(source.buildings, overlay.buildings).flatMap((building) => {
    const effects = effectsFor('buildings', building);
    if (!effects.visible || !include(building.id, effects.probability)) return [];
    if (effects === NEUTRAL) return [building];
    const factor = effects.heightScale
      * (1 + (hash(`${project.seed}:${building.id}:height`) * 2 - 1) * effects.variation);
    const levels = building.appearance?.levels;
    return [{
      ...building,
      height: building.height * factor,
      appearance: {
        ...building.appearance,
        // Kept in step with the height, or the inspector reports a tower's old storey
        // count beside its new height.
        ...(levels ? { levels: Math.max(1, Math.round(levels * factor)) } : {}),
        ...(effects.wallColor ? { wallColor: effects.wallColor } : {}),
        ...(effects.roofColor ? { roofColor: effects.roofColor } : {}),
      },
    }];
  });

  const roads = notOverridden(source.roads, overlay.roads).flatMap((road) => {
    const effects = effectsFor('roads', road);
    if (!effects.visible || !include(road.id, effects.probability)) return [];
    return effects.widthScale === 1 ? [road] : [{ ...road, width: road.width * effects.widthScale }];
  });

  const water = notOverridden(source.water, overlay.water).filter((area) => {
    const effects = effectsFor('water', area);
    return effects.visible && include(area.id, effects.probability);
  });

  // A park's own rules decide whether the polygon is drawn; the tree rules decide what
  // grows on it. Before this, a trees rule only ever reached individually mapped trees —
  // which the live tile source does not carry at all — so every vegetation preset was a
  // no-op on the forests that cover most of the map.
  const parks = notOverridden(source.parks, overlay.parks).flatMap((area) => {
    const effects = effectsFor('parks', area);
    if (!effects.visible || !include(area.id, effects.probability)) return [];
    const trees = effectsFor('trees', area);
    const treeDensity = Math.min(MAX_TREE_DENSITY_SCALE, Math.max(0, (area.treeDensity ?? 1)
      * effects.ownDensity * (trees.visible ? trees.density * trees.probability : 0)));
    return treeDensity === (area.treeDensity ?? 1) ? [area] : [{ ...area, treeDensity }];
  });

  const objects = notOverridden(source.objects, overlay.objects).filter((object) => {
    const effects = effectsFor(object.kind === 'tree' ? 'trees' : 'objects', object);
    return effects.visible && include(object.id, effects.probability * effects.density);
  });

  return {
    ...source,
    buildings: [...buildings, ...overlay.buildings],
    roads: [...roads, ...overlay.roads],
    parks: [...parks, ...overlay.parks],
    water: [...water, ...overlay.water],
    labels: [...notOverridden(source.labels, overlay.labels), ...overlay.labels],
    objects: [...objects, ...overlay.objects],
  };
}
