import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { currentSurfaceBake, surfaceBakeSource } from '../../build-meta';

const FILE = 'surfaces.0123456789.json';
let root: string;
const write = (path: string, text: string) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
const list = (surfaces?: { file: string; source: string }) => write('vendor/worldcache/areas/manifest.json', JSON.stringify({ entries: [], surfaces }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'terminalvelocity-bake-'));
  write('src/world/roads/roadSurface.ts', 'one');
  write('src/game/config.ts', '');
  write('pnpm-lock.yaml', '');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('currentSurfaceBake', () => {
  it('is the listed bake while the code that made it stands', () => {
    write(`vendor/worldcache/areas/${FILE}`, '{}');
    list({ file: FILE, source: surfaceBakeSource(root) });
    expect(currentSurfaceBake(root)).toBe(FILE);
    write('src/world/roads/roadSurface.ts', 'two');
    expect(currentSurfaceBake(root)).toBeNull();
  });

  it('is none when nothing is listed, or what is listed is gone', () => {
    expect(currentSurfaceBake(root)).toBeNull();
    list();
    expect(currentSurfaceBake(root)).toBeNull();
    list({ file: FILE, source: surfaceBakeSource(root) });
    expect(currentSurfaceBake(root)).toBeNull();
  });
});
