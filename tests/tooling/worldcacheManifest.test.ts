import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const tilesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../vendor/worldcache/tiles');

/** The runtime reads only the tiles this manifest lists from the local copy
 * (vectorTileSource.ts) and sends every other tile to the network, so a committed tile it
 * leaves out is downloaded from openfreemap instead. It once listed 69 of the 90. */
describe('the committed tile manifest', () => {
  it('lists exactly the tiles committed under vendor/worldcache/tiles', () => {
    const manifest = JSON.parse(readFileSync(resolve(tilesDir, 'manifest.json'), 'utf8')) as { zoom: number; tiles: string[] };
    const zoomDir = resolve(tilesDir, String(manifest.zoom));
    const onDisk = readdirSync(zoomDir).flatMap((x) => readdirSync(resolve(zoomDir, x))
      .filter((file) => file.endsWith('.pbf'))
      .map((file) => `${manifest.zoom}/${x}/${file.slice(0, -'.pbf'.length)}`));

    expect([...manifest.tiles].sort()).toEqual(onDisk.sort());
  });
});
