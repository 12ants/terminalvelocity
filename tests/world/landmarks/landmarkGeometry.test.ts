import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { lngLatToLocal, lngLatToTile } from '@/world/geo';
import type { ChunkKey, LngLat, WorldBuilding } from '@/world/types';
import {
  LANDMARK_TILE_EXTENT,
  LANDMARK_TILE_ZOOM,
  decodeFeatureIdRgba4444,
  decodeFeaturePartIds,
  groupTrianglesByPart,
  LANDMARK_SLOT,
  LANDMARK_WINDOW_ROUGHNESS,
  extractBoundaryRings,
  findSuppressedBuildingIds,
  landmarkColliderBuildings,
  parseLandmarkScene,
  tileExtentToLngLat,
  tileExtentToLocal,
  transformLandmarkGeometry,
} from '@/world/landmarks/landmarkGeometry';

/** A feature word as the meshopt tiles store it (by value): part id and RGBA4444 colour. */
const featureWord = (part: number, rgba4444: number) => (144 + part) * 65536 + rgba4444;

/** A two-triangle quad per part, in tile space, each triangle's vertices its own. */
function partedBuilding(parts: readonly number[]): THREE.Mesh {
  const positions: number[] = [];
  const features: number[] = [];
  parts.forEach((part, i) => {
    const x = i * 20;
    positions.push(x, 0, 0, x + 10, 0, 0, x + 10, 0, 30, x, 0, 0, x + 10, 0, 30, x, 0, 30);
    for (let v = 0; v < 6; v += 1) features.push(featureWord(part, 0x58af));
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('_feature_id_rgba4444', new THREE.BufferAttribute(new Float32Array(features), 1));
  geometry.setIndex(positions.map((_, i) => i).slice(0, positions.length / 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x000000, metalness: 1 }));
  mesh.userData = { id: 'parted' };
  mesh.position.set(4096, 4096, 0);
  return mesh;
}

const STOCKHOLM_ORIGIN: LngLat = { lng: 18.0686, lat: 59.3293 };
const STOCKHOLM_TILE: ChunkKey = lngLatToTile(STOCKHOLM_ORIGIN, LANDMARK_TILE_ZOOM);

describe('world/landmarks/landmarkGeometry', () => {
  it('maps z14 tile extent coordinates accurately to WGS84 and local meters', () => {
    const center = tileExtentToLngLat(STOCKHOLM_TILE, LANDMARK_TILE_EXTENT / 2, LANDMARK_TILE_EXTENT / 2);
    expect(lngLatToTile(center, LANDMARK_TILE_ZOOM)).toEqual(STOCKHOLM_TILE);

    const nw = tileExtentToLocal(STOCKHOLM_TILE, 0, 0, STOCKHOLM_ORIGIN);
    const se = tileExtentToLocal(STOCKHOLM_TILE, LANDMARK_TILE_EXTENT, LANDMARK_TILE_EXTENT, STOCKHOLM_ORIGIN);
    // +x is east, +z is south.
    expect(se.x).toBeGreaterThan(nw.x);
    expect(se.z).toBeGreaterThan(nw.z);
    // A z14 tile at Stockholm's latitude (~59.3 deg) is ~1248 m wide.
    expect(se.x - nw.x).toBeGreaterThan(1150);
    expect(se.x - nw.x).toBeLessThan(1350);
    expect(se.z - nw.z).toBeGreaterThan(1150);
    expect(se.z - nw.z).toBeLessThan(1350);
  });

  it('decodes _FEATURE_ID_RGBA4444 vertex colors by value, as the meshopt tiles store them', () => {
    // The tiles hold the packed word as a FLOAT whose value is the integer: pure red
    // (0xF00F) with part id 3 and white (0xFFFF) with part id 1, both below 2^23 where the
    // float's bits no longer match the word, and a mid grey (0x555F) with part id 145, the
    // range the Stockholm tiles use.
    const attr = new THREE.BufferAttribute(new Float32Array([
      0x0003f00f,
      0x0001ffff,
      145 * 65536 + 0x555f,
    ]), 1);
    const colors = decodeFeatureIdRgba4444(attr);
    expect(colors.length).toBe(9);
    expect(colors[0]).toBeCloseTo(1, 3);
    expect(colors[1]).toBeCloseTo(0, 3);
    expect(colors[2]).toBeCloseTo(0, 3);
    expect(colors[3]).toBeCloseTo(1, 3);
    expect(colors[4]).toBeCloseTo(1, 3);
    expect(colors[5]).toBeCloseTo(1, 3);
    const grey = new THREE.Color().setRGB(0x55 / 255, 0x55 / 255, 0x55 / 255, THREE.SRGBColorSpace);
    expect(colors[6]).toBeCloseTo(grey.r, 3);
    expect(colors[7]).toBeCloseTo(grey.g, 3);
    expect(colors[8]).toBeCloseTo(grey.b, 3);
  });

  it('lets the feature color stand alone over a black metallic placeholder material', () => {
    // Hötorgsskraporna's facade ships base color black with the default metalness of 1;
    // Mapbox ignores both when a mesh has feature colors.
    const scene = new THREE.Group();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0,
      100, 0, 0,
      100, 100, 30,
    ]), 3));
    geom.setAttribute('_feature_id_rgba4444', new THREE.BufferAttribute(new Float32Array([
      145 * 65536 + 0x555f,
      145 * 65536 + 0x555f,
      145 * 65536 + 0x555f,
    ]), 1));
    const placeholder = new THREE.MeshStandardMaterial({ color: 0x000000, metalness: 1, roughness: 0.5 });
    const mesh = new THREE.Mesh(geom, placeholder);
    mesh.userData = { id: 'hotorg' };
    mesh.position.set(4096, 4096, 0);
    scene.add(mesh);

    const [record] = parseLandmarkScene(scene, STOCKHOLM_TILE, STOCKHOLM_ORIGIN);
    const material = (record.group.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(material.vertexColors).toBe(true);
    expect(material.color.getHex()).toBe(0xffffff);
    expect(material.metalness).toBe(0);
    expect(material.roughness).toBe(1);
    // The source material is cloned, not mutated.
    expect(placeholder.color.getHex()).toBe(0x000000);
  });

  it('skips attaching black vertex colors when _feature_id_rgba4444 carries only part IDs', () => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0,
      100, 0, 0,
      0, 100, 25,
    ]), 3));
    const raw = new Uint32Array([0x00010000, 0x00020000, 0x00030000]);
    geom.setAttribute('_feature_id_rgba4444', new THREE.BufferAttribute(new Float32Array(raw.buffer), 1));

    const stats = transformLandmarkGeometry(geom, new THREE.Matrix4(), STOCKHOLM_TILE, STOCKHOLM_ORIGIN);
    expect(stats.decodedVertexColors).toBe(false);
    expect(geom.getAttribute('color')).toBeUndefined();
  });

  it('reads part ids by value from the feature word', () => {
    // Window (4), lamp (5), and an out-of-range id (9) that Mapbox's shader reads as 0.
    const attr = new THREE.BufferAttribute(new Float32Array([
      featureWord(4, 0x58af),
      featureWord(5, 0xffff),
      (144 + 9) * 65536,
    ]), 1);
    expect(Array.from(decodeFeaturePartIds(attr))).toEqual([4, 5, 0]);
  });

  it('groups a mesh\'s triangles by part into one draw group per material slot', () => {
    // A lamp part (5) is drawn as part of the base: the landmarks emit no light.
    const geometry = partedBuilding([1, 4, 1, 5, 4]).geometry;
    const parts = decodeFeaturePartIds(geometry.getAttribute('_feature_id_rgba4444'));
    const slots = groupTrianglesByPart(geometry, parts);
    expect(slots).toEqual([LANDMARK_SLOT.base, LANDMARK_SLOT.window]);
    expect(geometry.groups).toEqual([
      { start: 0, count: 18, materialIndex: 0 },
      { start: 18, count: 12, materialIndex: 1 },
    ]);
    // Every triangle in a group is of that group's part.
    const index = geometry.getIndex()!;
    for (const group of geometry.groups) {
      for (let i = group.start; i < group.start + group.count; i += 3) {
        const part = parts[index.getX(i)];
        const slot = part === 4 ? LANDMARK_SLOT.window : LANDMARK_SLOT.base;
        expect(slots[group.materialIndex!]).toBe(slot);
      }
    }
  });

  it('greys the glass and leaves the walls their colour', () => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 100, 0, 0, 0, 100, 25]), 3));
    // The same blue on a wall (1) and on two windows (4).
    geom.setAttribute('_feature_id_rgba4444', new THREE.BufferAttribute(new Float32Array([1, 4, 4].map((part) => featureWord(part, 0x58af))), 1));
    transformLandmarkGeometry(geom, new THREE.Matrix4(), STOCKHOLM_TILE, STOCKHOLM_ORIGIN);
    const colors = geom.getAttribute('color');
    const blueness = (vertex: number) => colors.getZ(vertex) - colors.getX(vertex);
    expect(blueness(0)).toBeGreaterThan(0.2);
    expect(blueness(1)).toBeCloseTo(blueness(0) / 4, 3);
  });

  it('gives windows a half metal material and leaves the rest, lamps included, alone', () => {
    const scene = new THREE.Group();
    scene.add(partedBuilding([1, 4, 5]));
    const [record] = parseLandmarkScene(scene, STOCKHOLM_TILE, STOCKHOLM_ORIGIN);
    const materials = (record.group.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial[];
    expect(materials).toHaveLength(2);
    const [base, window] = materials;
    expect(base.metalness).toBe(0);
    expect(base.emissive.getHex()).toBe(0);
    expect(window.metalness).toBeGreaterThan(0.3);
    expect(window.metalness).toBeLessThan(0.6);
    expect(window.roughness).toBe(LANDMARK_WINDOW_ROUGHNESS);
    expect(window.vertexColors).toBe(true);
    expect(window.color.getHex()).toBe(0xffffff);
    expect(window.emissive.getHex()).toBe(0);
  });

  it('draws a mesh that is all windows with the window material alone', () => {
    // A one-slot mesh gets no draw groups, and three draws nothing of a material array
    // without them.
    const scene = new THREE.Group();
    scene.add(partedBuilding([4, 4]));
    const [record] = parseLandmarkScene(scene, STOCKHOLM_TILE, STOCKHOLM_ORIGIN);
    const mesh = record.group.children[0] as THREE.Mesh;
    expect(Array.isArray(mesh.material)).toBe(false);
    expect((mesh.material as THREE.MeshStandardMaterial).metalness).toBeGreaterThan(0.3);
  });

  it('transforms Z-up tile geometry into Y-up local meters and fixes mirrored winding', () => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0,
      100, 0, 0,
      0, 100, 25,
    ]), 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([
      0, 0, 1,
      0, 0, 1,
      0, 0, 1,
    ]), 3));
    geom.setIndex([0, 1, 2]);

    // Translation to center of tile, identity rotation/scale -> combined det < 0 due to Y/Z swap.
    const matrix = new THREE.Matrix4().makeTranslation(4096, 4096, 0);
    const stats = transformLandmarkGeometry(geom, matrix, STOCKHOLM_TILE, STOCKHOLM_ORIGIN);

    expect(stats.minY).toBeCloseTo(0, 4);
    expect(stats.maxY).toBeCloseTo(25, 4);
    const expectedOrigin = tileExtentToLocal(STOCKHOLM_TILE, 4096, 4096, STOCKHOLM_ORIGIN);
    const pos = geom.getAttribute('position');
    expect(pos.getX(0)).toBeCloseTo(expectedOrigin.x, 3);
    expect(pos.getY(0)).toBeCloseTo(0, 4);
    expect(pos.getZ(0)).toBeCloseTo(expectedOrigin.z, 3);
    // Vertex 2 moved south (+ty) and up (+tz=25m).
    expect(pos.getY(2)).toBeCloseTo(25, 4);
    expect(pos.getZ(2)).toBeGreaterThan(pos.getZ(0));

    // Normal pointing +Z in tile space must point +Y (up) in world space.
    const norm = geom.getAttribute('normal');
    expect(norm.getX(0)).toBeCloseTo(0, 4);
    expect(norm.getY(0)).toBeCloseTo(1, 4);
    expect(norm.getZ(0)).toBeCloseTo(0, 4);

    // Winding was flipped because det(J) < 0.
    const idx = geom.getIndex()!;
    expect([idx.getX(0), idx.getX(1), idx.getX(2)]).toEqual([0, 2, 1]);
  });

  it('extracts closed outer boundary ring from a triangulated footprint mesh', () => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0,
      10, 0, 0,
      10, 0, 20,
      0, 0, 20,
    ]), 3));
    // Two triangles sharing the diagonal (0 -> 2 and 2 -> 0 cancel out).
    geom.setIndex([0, 1, 2, 0, 2, 3]);
    const rings = extractBoundaryRings(geom);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(4);
  });

  it('parses a landmark scene with sibling footprint node and pairs them by id', () => {
    const scene = new THREE.Group();

    const buildingGeom = new THREE.BufferGeometry();
    buildingGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0,
      200, 0, 0,
      200, 200, 40,
    ]), 3));
    const buildingMesh = new THREE.Mesh(buildingGeom, new THREE.MeshStandardMaterial());
    buildingMesh.userData = { id: 'city-hall' };
    buildingMesh.position.set(4096, 4096, 0);
    scene.add(buildingMesh);

    const fpGeom = new THREE.BufferGeometry();
    fpGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0,
      200, 0, 0,
      200, 200, 0,
      0, 200, 0,
    ]), 3));
    fpGeom.setIndex([0, 1, 2, 0, 2, 3]);
    const fpMesh = new THREE.Mesh(fpGeom, new THREE.MeshBasicMaterial());
    fpMesh.userData = { 'mapbox:footprint:id': 'city-hall' };
    fpMesh.position.set(4096, 4096, 0);
    scene.add(fpMesh);

    const records = parseLandmarkScene(scene, STOCKHOLM_TILE, STOCKHOLM_ORIGIN);
    expect(records).toHaveLength(1);
    expect(records[0].id).toContain('city-hall');
    expect(records[0].maxY).toBeCloseTo(40, 4);
    expect(records[0].footprints).toHaveLength(1);
    expect(records[0].footprints[0]).toHaveLength(4);
    // Footprint mesh must not be in the rendered group.
    expect(records[0].group.children).toHaveLength(1);

    const anchorExpected = lngLatToLocal(STOCKHOLM_ORIGIN, tileExtentToLngLat(STOCKHOLM_TILE, 4096, 4096));
    expect(records[0].anchor.x).toBeCloseTo(anchorExpected.x, 3);
    expect(records[0].anchor.z).toBeCloseTo(anchorExpected.z, 3);
  });

  it('suppresses only OSM buildings that overlap landmark footprints and builds synthetic colliders', () => {
    const landmarkFp = [
      { x: 0, z: 0 },
      { x: 20, z: 0 },
      { x: 20, z: 20 },
      { x: 0, z: 20 },
    ];
    const buildings: WorldBuilding[] = [
      {
        id: 'inside',
        height: 15,
        rings: [[{ x: 5, z: 5 }, { x: 15, z: 5 }, { x: 15, z: 15 }, { x: 5, z: 15 }]],
        properties: {},
      },
      {
        id: 'crossing',
        height: 12,
        rings: [[{ x: 18, z: 10 }, { x: 30, z: 10 }, { x: 30, z: 18 }, { x: 18, z: 18 }]],
        properties: {},
      },
      {
        id: 'far-away',
        height: 18,
        rings: [[{ x: 100, z: 100 }, { x: 110, z: 100 }, { x: 110, z: 110 }, { x: 100, z: 110 }]],
        properties: {},
      },
    ];

    const suppressed = findSuppressedBuildingIds(buildings, [landmarkFp]);
    expect(suppressed.has('inside')).toBe(true);
    expect(suppressed.has('crossing')).toBe(true);
    expect(suppressed.has('far-away')).toBe(false);

    // Without collider blocks (no roof to sample) the footprint stands in at full height.
    const colliders = landmarkColliderBuildings([
      {
        id: '14/9016/4798:city-hall', footprints: [landmarkFp], minY: -2, maxY: 45,
        colliderBlocks: [], group: { position: { y: 0 } },
      },
    ]);
    expect(colliders).toHaveLength(1);
    expect(colliders[0].id).toBe('mapbox-landmark:14/9016/4798:city-hall:0');
    expect(colliders[0].height).toBeCloseTo(47, 4);
    expect(colliders[0].rings[0]).toEqual(landmarkFp);
  });
});
