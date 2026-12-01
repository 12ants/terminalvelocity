import type { FacadeFamily } from './buildingFacade';
import type { WorldBuilding } from '@/world/types';

type DoorStyleKind = 'solid' | 'glazed' | 'double' | 'shopfront' | 'service';

export interface DoorStyle {
  kind: DoorStyleKind;
  frameWidth: number;
  panelCount: 1 | 2 | 4;
  glassRatio: number;
  color: string;
}

/** Kind order of DOOR_PALETTE, and of facadeRenderer's per-instance door kind. */
const DOOR_KINDS: readonly DoorStyleKind[] = ['solid', 'glazed', 'double', 'shopfront', 'service'];

/**
 * Every live building is residential, so `solid` is the set nearly every door in the
 * city is painted from: the doors a Stockholm entrance actually has — varnished oak,
 * dark green, oxblood — and kept light enough to still read as a door at night.
 */
const COLORS: Record<DoorStyleKind, readonly string[]> = {
  solid: ['#8A5A36', '#355E48', '#6E2C27'],
  glazed: ['#7A5232', '#2F4462', '#55504A'],
  double: ['#6B4A33', '#384851', '#66513A'],
  shopfront: ['#2E2924', '#3D312A', '#273941'],
  service: ['#42464B', '#55514B', '#343B40'],
};

/**
 * Every door colour in one flat list, uploaded to each facade material as a constant
 * uniform array. The same for every material, so it is safe on materials that live for
 * the whole world and are never rebuilt, and it costs no vertex attribute: the facade
 * program already binds 15 of the 16 that WebGL2 guarantees.
 */
export const DOOR_PALETTE: readonly string[] = DOOR_KINDS.flatMap(kind => COLORS[kind]);

/** Index of `style.color` in DOOR_PALETTE, or -1 for a colour it does not hold (the
 * shader then keeps the facade palette's own door colour). */
export function doorSwatchIndex(style: Pick<DoorStyle, 'kind' | 'color'>): number {
  const swatch = COLORS[style.kind]?.indexOf(style.color) ?? -1;
  return swatch < 0 ? -1 : DOOR_KINDS.indexOf(style.kind) * COLORS[style.kind].length + swatch;
}

export function resolveDoorStyle(input: {
  building: WorldBuilding;
  family: FacadeFamily;
  entranceTags: Record<string, unknown>;
  seed: number;
}): DoorStyle {
  const kind = resolveKind(input);
  const variant = Math.min(COLORS[kind].length - 1, Math.floor(clampSeed(input.seed) * COLORS[kind].length));
  return {
    kind,
    frameWidth: 0.06 + variant * 0.03,
    panelCount: kind === 'double' ? 2 : kind === 'shopfront' ? 4 : 1,
    glassRatio: kind === 'solid' || kind === 'service' ? 0.12 : kind === 'glazed' ? 0.58 : 0.82,
    color: COLORS[kind][variant],
  };
}

function resolveKind(input: {
  building: WorldBuilding;
  family: FacadeFamily;
  entranceTags: Record<string, unknown>;
}): DoorStyleKind {
  const tags = Object.values(input.entranceTags).map(String).join(' ').toLowerCase();
  if (/\b(service|delivery|industrial)\b/.test(tags) || /\b(private|no)\b/.test(String(input.entranceTags.access ?? '').toLowerCase())) {
    return 'service';
  }
  if (/\bdouble\b/.test(tags)) return 'double';
  if (/\b(shop|store|retail)\b/.test(tags)) return 'shopfront';
  if (/\b(glass|glazed|main)\b/.test(tags)) return 'glazed';

  const use = [
    input.building.appearance?.buildingKind,
    input.building.appearance?.buildingUse,
    input.building.properties.building,
    input.building.properties['building:use'],
  ].filter(Boolean).join(' ').toLowerCase();
  if (input.family === 'industrial' || /industrial|warehouse|service/.test(use)) return 'service';
  if (input.family === 'store') return 'shopfront';
  if (input.family === 'commercial' || input.family === 'office') return 'double';
  return 'solid';
}

function clampSeed(seed: number): number {
  return Number.isFinite(seed) ? Math.min(0.999_999, Math.max(0, seed)) : 0;
}
