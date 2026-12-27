import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { INSPECTION_USER_DATA_KEY } from '@/world/inspection';
import { createLandmarkLayer, landmarkInspection, landmarkTilesWithin } from '@/world/landmarks/landmarkLayer';
import { buildTerrainIndex, type TerrainIndex } from '@/world/terrain/terrain';
import { buildWaterIndex, waterHeightAtXZ } from '@/world/terrain/waterIndex';
import type { WorldArea } from '@/world/types';
import { resetLandmarkSource } from '@/world/landmarks/landmarkSource';

const ORIGIN = { lng: 18.0686, lat: 59.3293 };

/** One triangle, as a landmark tile's file: enough for a record. */
function landmarkGlb(): ArrayBuffer {
  const positions = new Float32Array([100, 100, 0, 200, 100, 0, 100, 200, 12]);
  const json = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'hall' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [100, 100, 0], max: [200, 200, 12] }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }], buffers: [{ byteLength: 36 }],
  });
  const text = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4));
  const out = new ArrayBuffer(12 + 8 + text.length + 8 + 36);
  const view = new DataView(out);
  [0x46546c67, 2, out.byteLength, text.length, 0x4e4f534a].forEach((word, index) => view.setUint32(index * 4, word, true));
  new Uint8Array(out, 20, text.length).set(text);
  view.setUint32(20 + text.length, 36, true);
  view.setUint32(24 + text.length, 0x004e4942, true);
  new Uint8Array(out, 28 + text.length).set(new Uint8Array(positions.buffer));
  return out;
}

const tileAnswer = () => new Response(landmarkGlb(), { headers: { 'content-type': 'model/gltf-binary' } });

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

  it('asks for nothing while held, then for the last area wanted', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => tileAnswer());
    const layer = createLandmarkLayer(new THREE.Scene(), { fetchImpl: fetchMock });
    layer.setHeld(true);
    layer.setArea(ORIGIN, 1_300, ORIGIN);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();

    layer.setHeld(false);
    const wanted = landmarkTilesWithin(ORIGIN, 1_300).length;
    await vi.waitFor(() => expect(layer.activeLandmarks()).toHaveLength(wanted));
    expect(fetchMock).toHaveBeenCalledTimes(wanted);
    layer.dispose();
  });

  it('puts an area\'s landmarks in together, with one change', async () => {
    const onChange = vi.fn();
    const answers: Array<() => void> = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => new Promise((resolve) => {
      answers.push(() => resolve(tileAnswer()));
    }));
    const layer = createLandmarkLayer(new THREE.Scene(), { onChange, fetchImpl: fetchMock });
    layer.setArea(ORIGIN, 1_300, ORIGIN);
    const wanted = landmarkTilesWithin(ORIGIN, 1_300).length;
    let answered = 0;
    while (answered < wanted) {
      await vi.waitFor(() => expect(answers.length).toBeGreaterThan(answered));
      expect(layer.activeLandmarks()).toEqual([]);
      answers[answered]();
      answered += 1;
    }
    await vi.waitFor(() => expect(layer.activeLandmarks()).toHaveLength(wanted));
    expect(onChange).toHaveBeenCalledTimes(1);
    layer.dispose();
  });

  it('takes out the landmarks of an area left behind while held', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => tileAnswer());
    const layer = createLandmarkLayer(new THREE.Scene(), { fetchImpl: fetchMock });
    layer.setArea(ORIGIN, 100, ORIGIN);
    await vi.waitFor(() => expect(layer.activeLandmarks().length).toBeGreaterThan(0));
    const asked = fetchMock.mock.calls.length;
    layer.setHeld(true);
    layer.setArea({ lng: 18.3, lat: 59.31 }, 100, ORIGIN);
    expect(layer.activeLandmarks()).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).toHaveBeenCalledTimes(asked);
    layer.dispose();
  });

  it('wants only the tiles that reach into the area', () => {
    const tiles = landmarkTilesWithin(ORIGIN, 1_300);
    expect(tiles.length).toBeGreaterThan(4);
    expect(tiles.length).toBeLessThan(13);
    expect(landmarkTilesWithin(ORIGIN, 1).length).toBeLessThanOrEqual(2);
  });

  it('gives each model a record the inspector can read, listed or not', async () => {
    const layer = createLandmarkLayer(new THREE.Scene(), { fetchImpl: vi.fn<typeof fetch>().mockImplementation(async () => tileAnswer()) });
    layer.setArea(ORIGIN, 10, ORIGIN);
    await vi.waitFor(() => expect(layer.activeLandmarks()).not.toHaveLength(0));
    const [landmark] = layer.activeLandmarks();
    expect(landmark.group.userData[INSPECTION_USER_DATA_KEY]).toMatchObject({ category: 'landmark', title: 'Landmark', rings: landmark.footprints });
    layer.dispose();

    const hall = [{ x: -20, z: -20 }, { x: 20, z: -20 }, { x: 20, z: 20 }, { x: -20, z: 20 }];
    expect(landmarkInspection({ id: 'a', footprints: [hall], maxY: 99.8 }, { lng: 18.0549, lat: 59.3275 })).toMatchObject({
      title: 'Stockholms stadshus', properties: { kind: 'City hall', built: '1923', architect: 'Ragnar Östberg', height: 100 },
    });
  });

  it('floats a landmark that lies in the water', async () => {
    const layer = createLandmarkLayer(new THREE.Scene(), { fetchImpl: vi.fn<typeof fetch>().mockImplementation(async () => tileAnswer()) });
    const ground = { ...buildTerrainIndex([]), elevation: { heightAt: () => 6 } } as unknown as TerrainIndex;
    const around = (reach: number) => [{ x: -reach, z: -reach }, { x: reach, z: -reach }, { x: reach, z: reach }, { x: -reach, z: reach }];
    const sea = buildWaterIndex([{ id: 'sea', kind: 'ocean', rings: [around(5_000)], properties: {} } as WorldArea], buildTerrainIndex([]));
    layer.setTerrain(ground, sea);
    layer.setArea(ORIGIN, 10, ORIGIN);
    await vi.waitFor(() => expect(layer.activeLandmarks()).not.toHaveLength(0));
    const [ship] = layer.activeLandmarks();
    expect(ship.group.position.y).toBeCloseTo(waterHeightAtXZ(ship.anchor.x, ship.anchor.z, sea)!, 5);
    layer.setTerrain(ground);
    expect(ship.group.position.y).toBe(6);
    layer.dispose();
  });
});
