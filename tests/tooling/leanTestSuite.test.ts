import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function readProjectFile(path: string): string {
  return readFileSync(resolve(rootDir, path), 'utf8');
}

const scripts = (JSON.parse(readProjectFile('package.json')) as { scripts: Record<string, string> }).scripts;

describe('test gates', () => {
  test('check keeps lint, types and unit tests together', () => {
    expect(scripts.check).toBe('pnpm run lint && pnpm run typecheck && pnpm run test');
  });

  test('type-checks the tests and e2e specs too, which neither Vite nor Vitest does', () => {
    // Both strip types without checking them, so a stale fixture only fails here.
    expect(scripts.typecheck).toBe('tsc --noEmit -p .');
    const tsconfig = JSON.parse(readProjectFile('tsconfig.json').replace(/\/\*[\s\S]*?\*\//g, '')) as {
      include: string[];
    };
    expect(tsconfig.include).toEqual(expect.arrayContaining(['src', 'tests', 'e2e']));
  });

  test('the lean and full gates both start from check', () => {
    expect(scripts['test:lean']).toBe('pnpm run check && playwright test --grep @lean');
    expect(scripts['test:all']).toBe('pnpm run check && pnpm run test:e2e');
  });

  test('marks the main smoke e2e spec as the lean browser slice', () => {
    expect(readProjectFile('e2e/app-smoke.spec.ts')).toContain('@lean');
  });
});
