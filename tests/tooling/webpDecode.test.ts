import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { loadWorldElevation, resetElevationSource, snapshotElevationArea } from '@/world/providers/elevationSource';
import { installWebpDecoding } from '../../scripts/lib/webpDecode.mjs';

const START = { lng: 18.176857, lat: 59.309383 };

afterEach(() => {
  resetElevationSource();
  vi.unstubAllGlobals();
});

/** The build bakes ground through this decoder, so a decoder that touched the bytes (a
 * colour profile, premultiplied alpha) would ship wrong hills. */
it('decodes a committed terrain tile to the ground the start is known to stand on', async () => {
  vi.stubGlobal('fetch', async (input: string) => {
    const file = await readFile(`vendor${input}`).catch(() => null);
    return file ? new Response(file, { headers: { 'content-type': 'image/webp' } }) : new Response('', { status: 404 });
  });
  const uninstall = installWebpDecoding();
  try {
    const { bounds, options } = snapshotElevationArea(START, START, 100, undefined, { outerCellSize: 16 });
    const ground = await loadWorldElevation(START, bounds, new AbortController().signal, options);
    const { minX, minZ, columns, heights } = ground!;
    // Some 31 m over the sea (e2e/load-path.spec.ts).
    expect(heights[(-minZ / 16) * columns + -minX / 16]).toBeGreaterThan(28);
    expect(heights[(-minZ / 16) * columns + -minX / 16]).toBeLessThan(34);
  } finally {
    uninstall();
  }
});
