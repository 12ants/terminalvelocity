import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import {
  addSkylineBuilding,
  beginSkylineGeometry,
  buildSkylineGeometry,
  createSkylineMaterial,
  finishSkylineGeometry,
  genericSkylineWalls,
  simpleSkylineWalls,
  SKYLINE_CELL_METERS,
  skylineCellDistanceSq,
  skylineCellKey,
  skylineCellOf,
  skylineWallsOf,
  type SkylineBuilding,
} from '@/world/buildings/buildingSkyline';
import { buildFacadeRecord, LIT_WINDOW_BUILDING_SHARE } from '@/world/buildings/facadeRecords';
import { createLodFadeUniforms } from '@/world/render/lodFade';
import type { LocalPoint, WorldBuilding } from '@/world/types';

const square = (x: number, z: number, size: number): LocalPoint[] => [
  { x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size },
];

const building = (ring: LocalPoint[], overrides: Partial<SkylineBuilding> = {}): SkylineBuilding => ({
  ring,
  baseY: 2,
  height: 15,
  wallColor: new THREE.Color(0.5, 0.4, 0.3),
  roofColor: new THREE.Color(0.2, 0.2, 0.2),
  capLift: 0.04,
  pitched: null,
  ...overrides,
});

/** Each triangle's face normal from its winding, with its stored normal and centre. */
function triangles(geometry: THREE.BufferGeometry) {
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const extra = geometry.getAttribute('aSkyExtra');
  const index = geometry.getIndex()!;
  const out: Array<{ wound: THREE.Vector3; stored: THREE.Vector3; centre: THREE.Vector3; roof: boolean }> = [];
  for (let face = 0; face < index.count; face += 3) {
    const [i0, i1, i2] = [index.getX(face), index.getX(face + 1), index.getX(face + 2)];
    const a = new THREE.Vector3().fromBufferAttribute(position, i0);
    const b = new THREE.Vector3().fromBufferAttribute(position, i1);
    const c = new THREE.Vector3().fromBufferAttribute(position, i2);
    out.push({
      wound: new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize(),
      stored: new THREE.Vector3().fromBufferAttribute(normal, i0),
      centre: a.add(b).add(c).divideScalar(3),
      roof: extra.getZ(i0) > 0.5,
    });
  }
  return out;
}

/** A mapped building as the world has it, for a facade record of its own. */
const mapped = (id: string, ring: LocalPoint[], height = 15): WorldBuilding => ({
  id, height, properties: { building: 'apartments' }, rings: [ring],
});

describe('buildingSkyline', () => {
  it('keys every cell distinctly, negative ones included, and floors points into them', () => {
    const keys = new Set<number>();
    for (let cx = -3; cx <= 3; cx += 1) for (let cz = -3; cz <= 3; cz += 1) keys.add(skylineCellKey(cx, cz));
    expect(keys.size).toBe(49);
    expect(skylineCellOf(-0.5, 0.5)).toEqual({ cx: -1, cz: 0 });
    expect(skylineCellOf(SKYLINE_CELL_METERS, -SKYLINE_CELL_METERS)).toEqual({ cx: 1, cz: -1 });
  });

  it('measures a cell from its nearest point: nothing inside, the gap outside', () => {
    expect(skylineCellDistanceSq(0, 0, 10, 10)).toBe(0);
    expect(skylineCellDistanceSq(1, 0, 0, 10)).toBe(SKYLINE_CELL_METERS ** 2);
    expect(Math.sqrt(skylineCellDistanceSq(1, 1, 0, 0))).toBeCloseTo(Math.SQRT2 * SKYLINE_CELL_METERS, 6);
  });

  it('faces every wall out of its footprint and every flat roof up, whichever way the ring winds', () => {
    for (const ring of [square(0, 0, 20), [...square(0, 0, 20)].reverse()]) {
      const geometry = buildSkylineGeometry([building(ring)])!;
      const faces = triangles(geometry);
      expect(faces.filter((face) => !face.roof)).toHaveLength(8);
      for (const face of faces) {
        expect(face.wound.dot(face.stored)).toBeGreaterThan(0.999);
        if (face.roof) {
          expect(face.stored.y).toBe(1);
          expect(face.centre.y).toBeCloseTo(2 + 15 + 0.04, 5);
        } else {
          const outward = new THREE.Vector3(face.centre.x - 10, 0, face.centre.z - 10);
          expect(outward.dot(face.stored)).toBeGreaterThan(0);
        }
      }
    }
  });

  it('stands its walls from just under the ground to the wall top, on the building\'s own base', () => {
    const geometry = buildSkylineGeometry([building(square(0, 0, 20), { baseY: 3 })])!;
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.y).toBeLessThan(3);
    expect(geometry.boundingBox!.min.y).toBeGreaterThan(2);
    expect(geometry.boundingBox!.max.y).toBeCloseTo(3 + 15 + 0.04, 5);
  });

  it('lays the Simple look grid in whole modules, and none on a wall too short for one', () => {
    const walls = genericSkylineWalls(building([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 2 }, { x: 0, z: 2 }]));
    expect(walls).toHaveLength(4);
    // The 10m sides take whole windows, centred; the 2m ends none.
    for (const wall of [walls[0], walls[2]]) {
      expect(wall.columns).toBeGreaterThan(0);
      expect(wall.rows).toBeGreaterThan(0);
      const occupied = (wall.columns - 1) * wall.spacingX + wall.windowWidth;
      expect(wall.startX * 2 + occupied).toBeCloseTo(10, 5);
    }
    for (const wall of [walls[1], walls[3]]) expect(wall.columns * wall.rows).toBe(0);
  });

  it('lays the Matched look walls, grid and lit window exactly where the facade record does', () => {
    // The first of a run of ids whose building has its one lit window.
    const lit = Array.from({ length: 200 }, (_, index) => buildFacadeRecord(mapped(`b${index}`, square(0, 0, 18), 14))!)
      .find((record) => record.walls.some((wall) => wall.litWindow !== undefined))!;
    expect(LIT_WINDOW_BUILDING_SHARE).toBeGreaterThan(0);
    const walls = skylineWallsOf(lit);
    expect(walls).toHaveLength(lit.walls.length);
    lit.walls.forEach((wall, index) => {
      const sky = walls[index];
      expect([sky.startX, sky.startY, sky.columns, sky.rows])
        .toEqual([wall.layout.startX, wall.layout.startY, wall.layout.columns, wall.layout.rows]);
      expect([sky.windowWidth, sky.windowHeight, sky.spacingX, sky.spacingY])
        .toEqual([wall.profile.windowWidth, wall.profile.windowHeight, wall.profile.windowSpacingX, wall.profile.windowSpacingY]);
      expect(sky.litColumn).toBe(wall.litWindow ?? -1);
      expect(Math.hypot(sky.end.x - sky.start.x, sky.end.z - sky.start.z)).toBeCloseTo(wall.width, 6);
      expect(sky.wallColor.equals(new THREE.Color(wall.profile.wallColor))).toBe(true);
      // Outward, as the facade faces.
      expect([sky.outwardX, sky.outwardZ]).toEqual([wall.outwardX, wall.outwardZ]);
    });
    expect(walls.filter((wall) => wall.litColumn >= 0)).toHaveLength(1);
    // A Simple building picks its lit window by the same id, and only that many.
    const simple = genericSkylineWalls(building(square(0, 0, 18), { id: lit.id, height: 14 }));
    expect(simple.filter((wall) => wall.litColumn >= 0).length).toBeLessThanOrEqual(1);
  });

  it('draws a Matched building along its own facade walls, outward, under its own grid', () => {
    const record = buildFacadeRecord(mapped('m', square(0, 0, 20)))!;
    const geometry = buildSkylineGeometry([building(square(0, 0, 20), { walls: skylineWallsOf(record) })])!;
    const faces = triangles(geometry);
    expect(faces.filter((face) => !face.roof)).toHaveLength(record.walls.length * 2);
    for (const face of faces) expect(face.wound.dot(face.stored)).toBeGreaterThan(0.999);
    const grid = geometry.getAttribute('aSkyGrid');
    expect(grid.getZ(0)).toBe(record.walls[0].layout.columns);
    expect(grid.getW(0)).toBe(record.walls[0].layout.rows);
  });

  it('maps each triangle to its building, and leaves the roofs out when asked', () => {
    const faces: number[] = [];
    const geometry = buildSkylineGeometry([building(square(0, 0, 10)), building(square(30, 0, 10), { height: 6 })], { faceBuildings: faces })!;
    expect(faces).toHaveLength(geometry.getIndex()!.count / 3);
    expect(new Set(faces)).toEqual(new Set([0, 1]));
    const wallsOnly = buildSkylineGeometry([building(square(0, 0, 10))], { roofs: false })!;
    expect(triangles(wallsOnly).every((face) => !face.roof)).toBe(true);
    expect(triangles(wallsOnly)).toHaveLength(8);
  });

  it('lifts a pitched roof\'s own triangles onto the building\'s base, colours and all', () => {
    const pitched = {
      positions: new Float32Array([0, 15, 0, 20, 15, 0, 10, 19, 10]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      colors: new Float32Array([0.6, 0.2, 0.1, 0.6, 0.2, 0.1, 0.6, 0.2, 0.1]),
      bodyFloats: 9,
      soffits: true,
    };
    const geometry = buildSkylineGeometry([building(square(0, 0, 20), { baseY: 5, pitched })])!;
    const position = geometry.getAttribute('position');
    const color = geometry.getAttribute('color');
    const last = position.count - 1;
    expect(position.getY(last)).toBeCloseTo(24, 6);
    expect(color.getX(last)).toBeCloseTo(0.6, 6);
  });

  it('draws nothing for nothing, or for footprints with no area or height', () => {
    expect(buildSkylineGeometry([])).toBeNull();
    expect(buildSkylineGeometry([building([{ x: 0, z: 0 }, { x: 1, z: 0 }])])).toBeNull();
    expect(buildSkylineGeometry([building(square(0, 0, 10), { height: 0 })])).toBeNull();
  });

  it('builds the same geometry one building at a time as it does in one call, however the work is split', () => {
    const buildings = [
      building(square(0, 0, 10)),
      building([{ x: 0, z: 0 }, { x: 1, z: 0 }]), // skipped: no area, same as the whole-cell builder skips it
      building(square(30, 0, 12), { height: 6 }),
      building(square(60, 0, 8), { height: 20, minHeight: 4 }),
    ];
    const faces: number[] = [];
    const whole = buildSkylineGeometry(buildings, { faceBuildings: faces })!;

    // One at a time, as a dense cell resumed across several slices would be.
    const build = beginSkylineGeometry();
    buildings.forEach((one, index) => addSkylineBuilding(build, index, one));
    const sliced = finishSkylineGeometry(build)!;

    expect(build.faceBuildings).toEqual(faces);
    expect(Array.from(sliced.getAttribute('position').array)).toEqual(Array.from(whole.getAttribute('position').array));
    expect(Array.from(sliced.getAttribute('aSkyGrid').array)).toEqual(Array.from(whole.getAttribute('aSkyGrid').array));
    expect(Array.from(sliced.getIndex()!.array)).toEqual(Array.from(whole.getIndex()!.array));
  });

  it('is one program on either side of the fade, lit as the facades are, through the hour uniforms', () => {
    const lod = createLodFadeUniforms();
    const [plain, fadeIn, fadeOut] = [0, 1, -1].map((side) => createSkylineMaterial(lod, side as 0 | 1 | -1));
    for (const material of [plain, fadeIn, fadeOut]) {
      expect(material).toBeInstanceOf(THREE.ShaderMaterial);
      expect(material.fragmentShader).toContain('shadeSurfaceWith');
      expect(material.fragmentShader).toContain('lodFade(vWorldXZ)');
      // The scene lighting contract (applySceneLighting), and the fade's uniforms by reference.
      expect(material.uniforms.uNightFactor).toBeDefined();
      expect(material.uniforms.uLampMap).toBeDefined();
      expect(material.uniforms.uLodCenter).toBe(lod.uLodCenter);
      expect(material.uniforms.uLodRadius).toBe(lod.uLodRadius);
    }
    expect([plain, fadeIn, fadeOut].map((material) => material.uniforms.uLodSide.value)).toEqual([0, 1, -1]);
    expect(new Set([plain, fadeIn, fadeOut].map((material) => material.fragmentShader)).size).toBe(1);
    expect(plain.fragmentShader).toContain('roomVarietyHash');
    expect(plain.fragmentShader).toContain('uReceiveShadow');
    expect(plain.fragmentShader).toContain('getShadowMask()');
    expect(plain.uniforms.uReceiveShadow.value).toBe(0);
    expect(plain.uniforms.uSignPalette.value.length).toBeGreaterThan(0);
  });

  it('matches buildFacadeRecord window grid, canonical winding, frame width, and lit color in simpleSkylineWalls', () => {
    const cases: WorldBuilding[] = [
      { id: 'res-cw', height: 15, properties: { building: 'apartments' }, rings: [square(0, 0, 18)] },
      { id: 'res-ccw', height: 15, properties: { building: 'apartments' }, rings: [[...square(0, 0, 18)].reverse()] },
      { id: 'office-1', height: 32, properties: { building: 'office' }, rings: [square(10, 10, 24)] },
      { id: 'comm-1', height: 18, properties: { building: 'commercial' }, rings: [square(-20, 5, 22)] },
      { id: 'ind-1', height: 11, properties: { building: 'industrial' }, rings: [square(40, -10, 30)] },
      { id: 'shop-1', height: 14, properties: { shop: 'bakery' }, rings: [square(-10, -25, 16)] },
    ];
    for (const source of cases) {
      const record = buildFacadeRecord(source)!;
      const simple = simpleSkylineWalls(source)!;
      expect(simple).not.toBeNull();
      expect(simple.walls).toHaveLength(record.walls.length);
      expect(simple.litColor.equals(new THREE.Color(record.walls[0].profile.windowColor))).toBe(true);
      record.walls.forEach((wall, index) => {
        const sky = simple.walls[index];
        expect([sky.startX, sky.startY, sky.columns, sky.rows])
          .toEqual([wall.layout.startX, wall.layout.startY, wall.layout.columns, wall.layout.rows]);
        expect([sky.windowWidth, sky.windowHeight, sky.spacingX, sky.spacingY])
          .toEqual([wall.profile.windowWidth, wall.profile.windowHeight, wall.profile.windowSpacingX, wall.profile.windowSpacingY]);
        expect([sky.outwardX, sky.outwardZ]).toEqual([wall.outwardX, wall.outwardZ]);
        expect(sky.frameWidth).toBeCloseTo(0.055 + Math.floor(wall.seed * 4) * 0.012, 6);
      });
    }
  });

  it('packs door, ground slope, plinth, cornice, and shopfront data within WebGL2\'s 16-attribute cap and closes flat roof slits', () => {
    const slopedShop: WorldBuilding = {
      id: 'sloped-shop',
      height: 15,
      properties: { shop: 'bakery' },
      rings: [square(0, 0, 18)],
    };
    const record = buildFacadeRecord(slopedShop, {
      buildings: [slopedShop],
      water: [],
      baseY: 2,
      groundAt: (x) => 2 + x * 0.12,
    })!;
    const walls = skylineWallsOf(record);
    expect(walls.some((wall) => (wall.doorWidth ?? 0) > 0)).toBe(true);
    expect(walls.some((wall) => (wall.shopCode ?? 0) > 0)).toBe(true);
    expect(walls.some((wall) => Math.abs((wall.groundStart ?? 0) - (wall.groundEnd ?? 0)) > 0.5)).toBe(true);

    const geometry = buildSkylineGeometry([building(square(0, 0, 18), { baseY: 2, capLift: 0.045, walls })])!;
    expect(Object.keys(geometry.attributes).length).toBeLessThanOrEqual(16);
    expect(Object.keys(geometry.attributes).length).toBe(12);
    // Flat-roofed wall tops meet the roof cap with zero vertical slit.
    const pos = geometry.getAttribute('position');
    const extra = geometry.getAttribute('aSkyExtra');
    let maxWallY = -Infinity;
    for (let i = 0; i < pos.count; i += 1) {
      if (extra.getZ(i) < 0.5) maxWallY = Math.max(maxWallY, pos.getY(i));
    }
    expect(maxWallY).toBeCloseTo(2 + 15 + 0.045, 5);
  });

  it('emits reverse-wound soffit backfaces on pitched skyline roofs while keeping wall normals outward', () => {
    const pitched = {
      positions: new Float32Array([0, 15, 0, 10, 15, 10, 20, 15, 0]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      colors: new Float32Array([0.6, 0.2, 0.1, 0.6, 0.2, 0.1, 0.6, 0.2, 0.1]),
      bodyFloats: 9,
      soffits: true,
    };
    const geometry = buildSkylineGeometry([building(square(0, 0, 20), { baseY: 5, pitched })])!;
    const roofFaces = triangles(geometry).filter((face) => face.roof);
    expect(roofFaces).toHaveLength(2);
    expect(roofFaces.some((face) => face.stored.y > 0.99)).toBe(true);
    expect(roofFaces.some((face) => face.stored.y < -0.99)).toBe(true);
    for (const face of roofFaces) expect(face.wound.dot(face.stored)).toBeGreaterThan(0.999);
  });
});
