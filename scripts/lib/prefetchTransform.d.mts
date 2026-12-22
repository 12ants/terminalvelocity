// Types for prefetchTransform.mjs, so the tests that import it type-check.
import type { WorldData } from '../../src/world/types';

export function slugify(label: string): string;

export function areaFileName(slug: string, body: string): string;

/** Rounds every LocalPoint in a WorldData to the nearest `precisionCm` centimetres. */
export function roundWorldData<T extends Pick<WorldData, 'roads' | 'buildings' | 'water' | 'parks' | 'labels' | 'objects'>>(
  data: T,
  precisionCm: number,
): T;
export function areaFileName(slug: string, body: string): string;
