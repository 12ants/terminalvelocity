// Types for environment.mjs, so the tests that import it type-check.

export function satisfiesRange(version: string, range: string): boolean;

export function parsePackageManager(field: string | undefined): { name: string; version: string } | null;

export function playwrightBrowserRoots(
  env: Record<string, string | undefined>,
  home: string,
  platform: string,
): string[];

export function findHeadlessShells(roots: readonly string[], platform: string): { revision: number; path: string }[];

export function wranglerConfigPaths(
  env: Record<string, string | undefined>,
  home: string,
  platform: string,
): string[];
