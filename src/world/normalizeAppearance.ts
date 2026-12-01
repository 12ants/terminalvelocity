import { Color } from 'three';

import type { WorldBuildingAppearance } from './types';

/** Colour words mappers use that CSS does not define. */
const EXTRA_COLOR_NAMES = new Set(['brick', 'cream']);

function stringTag(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const normalized = String(value).trim().toLowerCase();
  return normalized || undefined;
}

/**
 * A colour tag as written (lower-cased), or undefined when it is not a colour. Accepts
 * #rgb/#rrggbb with or without the '#', and every CSS colour name — the tiles carry
 * `firebrick`, `lightyellow`, `salmon` and the like, which a short hand-picked list
 * silently dropped. Own-property check, so `constructor` is not a colour.
 */
function colorTag(value: unknown): string | undefined {
  const normalized = stringTag(value);
  if (!normalized) return undefined;
  if (/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(normalized)) return normalized;
  if (Object.hasOwn(Color.NAMES, normalized) || EXTRA_COLOR_NAMES.has(normalized)) return normalized;
  return undefined;
}

function numberTag(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function normalizeBuildingAppearance(properties: Record<string, unknown>): WorldBuildingAppearance {
  const values: WorldBuildingAppearance = {
    buildingKind: stringTag(properties.building ?? properties.type ?? properties.class),
    buildingUse: stringTag(properties['building:use'] ?? properties.office ?? properties.shop ?? properties.amenity ?? properties.tourism),
    material: stringTag(properties['building:material'] ?? properties.material),
    // `colour` is OpenMapTiles' name for it, and the only one the live tiles carry.
    wallColor: colorTag(properties['building:colour'] ?? properties['building:color'] ?? properties.colour),
    roofShape: stringTag(properties['roof:shape']),
    roofMaterial: stringTag(properties['roof:material']),
    roofColor: colorTag(properties['roof:colour'] ?? properties['roof:color']),
    levels: numberTag(properties['building:levels']),
    houseNumber: stringTag(properties['addr:housenumber']),
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}
