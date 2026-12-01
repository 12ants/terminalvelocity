// Types for prefetchOptions.mjs, so the tests that import it type-check.

export interface PrefetchOptions {
  areas: 'all' | string[];
  emit: 'tiles' | 'world' | 'both';
  zoom: number;
  radiusTerrain: number;
  radiusBuildings: number;
  precisionCm: number;
  maxTiles: number;
  corridorMaxTiles: number;
  concurrency: number;
  outputDir: string;
  origin: { lng: number; lat: number } | null;
  offline: boolean;
  dryRun: boolean;
}

export function usage(): string;

/** `--help` short-circuits to `{ help: true }` with none of the other fields set. */
export function parseOptions(argv: readonly string[]): PrefetchOptions & { help?: true };
