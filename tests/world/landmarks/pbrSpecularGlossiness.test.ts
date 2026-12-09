import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createPbrSpecularGlossinessPlugin } from '@/world/landmarks/pbrSpecularGlossiness';
import { loadLandmarkTile, resetLandmarkSource } from '@/world/landmarks/landmarkSource';

const ORIGIN = { lng: 18.0686, lat: 59.3293 };
const TILE = { z: 14, x: 9016, y: 4798 };

/**
 * Builds a minimal valid GLB buffer containing a single triangle mesh with the given
 * glTF material definition (and optional binary buffer data for positions).
 */
function buildTriangleGlb(material: Record<string, unknown>, extensionsUsed?: string[]): ArrayBuffer {
  const positions = new Float32Array([
    0, 0, 0,
    100, 0, 0,
    0, 100, 10,
  ]);
  const binByteLength = positions.byteLength; // 36 bytes, already 4-byte aligned
  const jsonObj: Record<string, unknown> = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'landmark-1', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [material],
    buffers: [{ byteLength: binByteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binByteLength, target: 34962 }],
    accessors: [{
      bufferView: 0,
      componentType: 5126,
      count: 3,
      type: 'VEC3',
      min: [0, 0, 0],
      max: [100, 100, 10],
    }],
  };
  if (extensionsUsed && extensionsUsed.length > 0) {
    jsonObj.extensionsUsed = extensionsUsed;
  }

  const encoder = new TextEncoder();
  const rawJson = encoder.encode(JSON.stringify(jsonObj));
  const jsonPaddedLen = Math.ceil(rawJson.byteLength / 4) * 4;
  const totalLen = 12 + 8 + jsonPaddedLen + 8 + binByteLength;

  const glb = new ArrayBuffer(totalLen);
  const view = new DataView(glb);
  const bytes = new Uint8Array(glb);

  // GLB header
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);

  // JSON chunk
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  bytes.set(rawJson, 20);
  bytes.fill(0x20, 20 + rawJson.byteLength, 20 + jsonPaddedLen);

  // BIN chunk
  const binHeaderOffset = 20 + jsonPaddedLen;
  view.setUint32(binHeaderOffset, binByteLength, true);
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true); // 'BIN\0'
  bytes.set(new Uint8Array(positions.buffer), binHeaderOffset + 8);

  return glb;
}

describe('world/landmarks/pbrSpecularGlossiness', () => {
  beforeEach(() => {
    resetLandmarkSource();
  });

  it('imports KHR_materials_pbrSpecularGlossiness diffuse, specular, and glossiness factors', async () => {
    const loader = new GLTFLoader();
    loader.register(createPbrSpecularGlossinessPlugin);

    const glb = buildTriangleGlb(
      {
        name: 'copper-roof',
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 1,
          roughnessFactor: 1,
        },
        extensions: {
          KHR_materials_pbrSpecularGlossiness: {
            diffuseFactor: [0.2, 0.5, 0.4, 0.8],
            specularFactor: [0.6, 0.7, 0.8],
            glossinessFactor: 0.75,
          },
        },
      },
      ['KHR_materials_pbrSpecularGlossiness'],
    );

    const gltf = await loader.parseAsync(glb, '');
    const mesh = gltf.scene.getObjectByName('landmark-1') as THREE.Mesh;
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    const mat = mesh.material as THREE.MeshPhysicalMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(mat.metalness).toBe(0);
    expect(mat.roughness).toBeCloseTo(0.25, 5);
    expect(mat.color.r).toBeCloseTo(0.2, 5);
    expect(mat.color.g).toBeCloseTo(0.5, 5);
    expect(mat.color.b).toBeCloseTo(0.4, 5);
    expect(mat.opacity).toBeCloseTo(0.8, 5);
    expect(mat.specularIntensity).toBe(1);
    expect(mat.specularColor.r).toBeCloseTo(0.6, 5);
    expect(mat.specularColor.g).toBeCloseTo(0.7, 5);
    expect(mat.specularColor.b).toBeCloseTo(0.8, 5);
  });

  it('leaves standard pbrMetallicRoughness materials untouched', async () => {
    const loader = new GLTFLoader();
    loader.register(createPbrSpecularGlossinessPlugin);

    const glb = buildTriangleGlb({
      name: 'plain-concrete',
      pbrMetallicRoughness: {
        baseColorFactor: [0.4, 0.4, 0.4, 1],
        metallicFactor: 0.1,
        roughnessFactor: 0.9,
      },
    });

    const gltf = await loader.parseAsync(glb, '');
    const mesh = gltf.scene.getObjectByName('landmark-1') as THREE.Mesh;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(mat).not.toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(mat.metalness).toBeCloseTo(0.1, 5);
    expect(mat.roughness).toBeCloseTo(0.9, 5);
  });

  it('applies KHR_materials_pbrSpecularGlossiness when loading a Mapbox landmark tile', async () => {
    const glb = buildTriangleGlb(
      {
        extensions: {
          KHR_materials_pbrSpecularGlossiness: {
            diffuseFactor: [0.1, 0.3, 0.6, 1.0],
            specularFactor: [0.9, 0.9, 0.9],
            glossinessFactor: 0.6,
          },
        },
      },
      ['KHR_materials_pbrSpecularGlossiness'],
    );

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(glb, {
        status: 200,
        headers: { 'content-type': 'model/gltf-binary' },
      }),
    );

    const records = await loadLandmarkTile(TILE, ORIGIN, undefined, fetchMock);
    expect(records).toHaveLength(1);
    const mesh = records[0].group.children[0] as THREE.Mesh;
    const mat = mesh.material as THREE.MeshPhysicalMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(mat.metalness).toBe(0);
    expect(mat.roughness).toBeCloseTo(0.4, 5);
    expect(mat.color.r).toBeCloseTo(0.1, 5);
    expect(mat.color.g).toBeCloseTo(0.3, 5);
    expect(mat.color.b).toBeCloseTo(0.6, 5);
  });

  it('converts black-diffuse metallic KHR_materials_pbrSpecularGlossiness without turning black', async () => {
    const loader = new GLTFLoader();
    loader.register(createPbrSpecularGlossinessPlugin);

    const glb = buildTriangleGlb(
      {
        name: 'dark-metal-roof',
        extensions: {
          KHR_materials_pbrSpecularGlossiness: {
            diffuseFactor: [0, 0, 0, 1],
            specularFactor: [0.85, 0.7, 0.5],
            glossinessFactor: 0.7,
          },
        },
      },
      ['KHR_materials_pbrSpecularGlossiness'],
    );

    const gltf = await loader.parseAsync(glb, '');
    const mesh = gltf.scene.getObjectByName('landmark-1') as THREE.Mesh;
    const mat = mesh.material as THREE.MeshPhysicalMaterial;
    expect(mat).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(mat.metalness).toBeGreaterThan(0);
    expect(mat.metalness).toBeLessThanOrEqual(0.7);
    expect(mat.roughness).toBeCloseTo(0.3, 5);
    expect(mat.color.r).toBeGreaterThan(0.5);
    expect(mat.color.g).toBeGreaterThan(0.4);
    expect(mat.color.b).toBeGreaterThan(0.3);
  });

  it('ignores fallback pbrMetallicRoughness textures when KHR_materials_pbrSpecularGlossiness is present', async () => {
    const loader = new GLTFLoader();
    loader.register(createPbrSpecularGlossinessPlugin);

    // 1x1 PNG encoded as base64 data URI so GLTFLoader's texture loader resolves asynchronously.
    const pngDataUri =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    const positions = new Float32Array([0, 0, 0, 100, 0, 0, 0, 100, 10]);
    const jsonObj = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'landmark-1', mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      images: [{ uri: pngDataUri }],
      textures: [{ source: 0 }],
      materials: [
        {
          pbrMetallicRoughness: {
            baseColorFactor: [0, 0, 0, 1],
            baseColorTexture: { index: 0 },
            metallicRoughnessTexture: { index: 0 },
          },
          extensions: {
            KHR_materials_pbrSpecularGlossiness: {
              diffuseFactor: [0.6, 0.5, 0.4, 1],
              specularFactor: [0.1, 0.1, 0.1],
              glossinessFactor: 0.4,
            },
          },
        },
      ],
      extensionsUsed: ['KHR_materials_pbrSpecularGlossiness'],
      buffers: [{ byteLength: positions.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 }],
      accessors: [{
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [100, 100, 10],
      }],
    };

    const encoder = new TextEncoder();
    const rawJson = encoder.encode(JSON.stringify(jsonObj));
    const jsonPaddedLen = Math.ceil(rawJson.byteLength / 4) * 4;
    const totalLen = 12 + 8 + jsonPaddedLen + 8 + positions.byteLength;
    const glb = new ArrayBuffer(totalLen);
    const view = new DataView(glb);
    const bytes = new Uint8Array(glb);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, totalLen, true);
    view.setUint32(12, jsonPaddedLen, true);
    view.setUint32(16, 0x4e4f534a, true);
    bytes.set(rawJson, 20);
    bytes.fill(0x20, 20 + rawJson.byteLength, 20 + jsonPaddedLen);
    const binOffset = 20 + jsonPaddedLen;
    view.setUint32(binOffset, positions.byteLength, true);
    view.setUint32(binOffset + 4, 0x004e4942, true);
    bytes.set(new Uint8Array(positions.buffer), binOffset + 8);

    const gltf = await loader.parseAsync(glb, '');
    const mesh = gltf.scene.getObjectByName('landmark-1') as THREE.Mesh;
    const mat = mesh.material as THREE.MeshPhysicalMaterial;
    expect(mat.map).toBeNull();
    expect(mat.metalnessMap).toBeNull();
    expect(mat.roughnessMap).toBeNull();
    expect(mat.color.r).toBeCloseTo(0.6, 5);
  });
});
