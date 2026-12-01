import type { LngLat, WorldData } from '@/world/types';
import type { RenderOptions } from '@/world/render/renderOptions';

export type ProceduralCategory = 'buildings' | 'roads' | 'parks' | 'water' | 'trees' | 'objects';

export const PROCEDURAL_CATEGORIES: readonly ProceduralCategory[] = ['buildings', 'roads', 'parks', 'water', 'trees', 'objects'];

export interface ProceduralRuleMatch {
  category: ProceduralCategory | 'all';
  kind?: string;
  property?: { key: string; value: string };
  areaId?: string;
  featureId?: string;
}

export interface ProceduralRuleEffects {
  visible?: boolean;
  /** Stable inclusion chance. Composes multiplicatively across matching rules. */
  probability?: number;
  variation?: number;
  heightScale?: number;
  widthScale?: number;
  /** Tree density multiplier: thins mapped trees below 1, and scales the trees scattered
   * over a park/forest polygon up to 2. Composes multiplicatively across matching rules. */
  density?: number;
  wallColor?: string;
  roofColor?: string;
}

/**
 * The one statement of each numeric effect's valid range, shared by the document
 * validator (out of range is an error), the resolver (clamps anything that slipped past),
 * and the editor's inputs.
 */
export const EFFECT_RANGES = {
  probability: { min: 0, max: 1, step: 0.05, fallback: 1 },
  variation: { min: 0, max: 0.5, step: 0.01, fallback: 0 },
  heightScale: { min: 0.2, max: 3, step: 0.1, fallback: 1 },
  widthScale: { min: 0.2, max: 3, step: 0.1, fallback: 1 },
  density: { min: 0, max: 2, step: 0.05, fallback: 1 },
} as const;

export type NumericEffect = keyof typeof EFFECT_RANGES;

export interface ProceduralRule {
  id: string;
  name: string;
  enabled: boolean;
  match: ProceduralRuleMatch;
  effects: ProceduralRuleEffects;
}

export interface ProceduralArea {
  id: string;
  name: string;
  points: Array<{ x: number; z: number }>;
}

export interface ProceduralWorldSource {
  kind: 'sample' | 'live';
  center?: LngLat;
  radius?: number;
}

export interface ProceduralWorldProject {
  version: 1;
  id: string;
  name: string;
  seed: number;
  source: ProceduralWorldSource;
  renderOptions: RenderOptions;
  rules: ProceduralRule[];
  areas: ProceduralArea[];
  overlay: WorldData;
  /** Hour (0..24) the preview is lit for. Optional so documents saved before it existed
   * still open. */
  previewHour?: number;
}

export interface ProceduralPreset {
  version: 1;
  id: string;
  name: string;
  rules: ProceduralRule[];
  renderOptions: Partial<RenderOptions>;
  previewHour?: number;
}
