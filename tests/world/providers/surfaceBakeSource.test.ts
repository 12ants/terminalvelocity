import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadSurfaceBake } from '@/world/providers/surfaceBakeSource';

const NAMES = { title: 'surfaces.0123456789.json', intro: 'surfaces.9876543210.json' };
const FILE = { tiles: [], doorPaving: { ways: [], plans: [{ key: 'k', ways: [] }] }, landuse: null };

describe('loadSurfaceBake', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks for nothing when the bundle was built without one, as here', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    expect(await loadSurfaceBake('title')).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });

  it('opens the file the bundle names for where the game starts', async () => {
    const fetched = vi.fn(async () => new Response(JSON.stringify(FILE)));
    vi.stubGlobal('fetch', fetched);
    expect((await loadSurfaceBake('title', NAMES))?.doorPaving('k')).toEqual([]);
    expect(fetched).toHaveBeenLastCalledWith('/worldcache/areas/surfaces.0123456789.json', expect.anything());
    await loadSurfaceBake('intro', NAMES);
    expect(fetched).toHaveBeenLastCalledWith('/worldcache/areas/surfaces.9876543210.json', expect.anything());
  });

  it.each([
    ['one a later deploy replaced', async () => new Response('', { status: 404 })],
    ['a page in its place', async () => new Response('<!doctype html>')],
    ['no network', async () => { throw new TypeError('offline'); }],
  ])('is null for %s', async (_, answer) => {
    vi.stubGlobal('fetch', vi.fn(answer));
    expect(await loadSurfaceBake('title', NAMES)).toBeNull();
  });
});
