import { describe, expect, it } from 'vitest';
import { publicAssetUrl } from '@/world/providers/publicUrl';

describe('publicAssetUrl', () => {
  it('resolves against root by default', () => {
    expect(publicAssetUrl('worldcache/tiles/manifest.json')).toBe('/worldcache/tiles/manifest.json');
    expect(publicAssetUrl('/worldcache/tiles/manifest.json')).toBe('/worldcache/tiles/manifest.json');
  });

  it('prefixes assets cleanly under a subpath base', () => {
    expect(publicAssetUrl('worldcache/areas/manifest.json', '/terminalvelocity/')).toBe('/terminalvelocity/worldcache/areas/manifest.json');
    expect(publicAssetUrl('/worldcache/areas/manifest.json', '/terminalvelocity')).toBe('/terminalvelocity/worldcache/areas/manifest.json');
  });
});
