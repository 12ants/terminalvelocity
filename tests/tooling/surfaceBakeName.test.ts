import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { currentSurfaceBake, surfaceBakeSource } from '../../build-meta';

const FILES = { title: 'surfaces.0123456789.json', intro: 'surfaces.9876543210.json' };
let root: string;
const write = (path: string, text: string) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
const list = (surfaces?: { title: string; intro: string; source: string }) => write('vendor/worldcache/areas/manifest.json', JSON.stringify({ entries: [], surfaces }));

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'terminalvelocity-bake-'));
  write('src/world/roads/roadSurface.ts', 'one');
  write('src/game/config.ts', '');
  write('pnpm-lock.yaml', '');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('currentSurfaceBake', () => {
  it('is the listed bake while the code that made it stands', () => {
    for (const file of Object.values(FILES)) write(`vendor/worldcache/areas/${file}`, '{}');
    list({ ...FILES, source: surfaceBakeSource(root) });
    expect(currentSurfaceBake(root)).toEqual(FILES);
    write('src/world/roads/roadSurface.ts', 'two');
    expect(currentSurfaceBake(root)).toBeNull();
  });

  it('is none when nothing is listed, or what is listed is gone', () => {
    expect(currentSurfaceBake(root)).toBeNull();
    list();
    expect(currentSurfaceBake(root)).toBeNull();
    list({ ...FILES, source: surfaceBakeSource(root) });
    expect(currentSurfaceBake(root)).toBeNull();
    write(`vendor/worldcache/areas/${FILES.title}`, '{}');
    expect(currentSurfaceBake(root)).toBeNull();
  });
});
