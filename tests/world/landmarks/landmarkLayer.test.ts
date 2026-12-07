import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createLandmarkLayer } from '@/world/landmarks/landmarkLayer';
import { resetLandmarkSource } from '@/world/landmarks/landmarkSource';

const ORIGIN = { lng: 18.0686, lat: 59.3293 };

describe('world/landmarks/landmarkLayer', () => {
  beforeEach(() => {
    resetLandmarkSource();
  });

  it('mounts cleanly, toggles visibility, and disposes without leaking scene children', () => {
    const scene = new THREE.Scene();
    const onChange = vi.fn();
    const layer = createLandmarkLayer(scene, { onChange });

    expect(scene.children).toContain(layer.root);
    expect(layer.root.visible).toBe(true);
    expect(layer.activeLandmarks()).toEqual([]);
    expect(layer.activeFootprints()).toEqual([]);

    layer.setEnabled(false);
    expect(layer.root.visible).toBe(false);

    layer.setEnabled(true);
    expect(layer.root.visible).toBe(true);

    layer.dispose();
    expect(scene.children).not.toContain(layer.root);
  });

  it('quietly handles unconfigured proxy (503) without throwing or spamming', async () => {
    const scene = new THREE.Scene();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ configured: false }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const layer = createLandmarkLayer(scene, { fetchImpl: fetchMock });
    layer.setArea(ORIGIN, 200, ORIGIN);
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(layer.activeLandmarks()).toEqual([]);
    expect(layer.activeFootprints()).toEqual([]);
    layer.dispose();
  });
});
