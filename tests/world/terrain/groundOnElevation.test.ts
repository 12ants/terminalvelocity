import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import * as physics from '@/physics/world';
import { createBody } from '@/physics/rigidBody';
import { box, collider } from '@/physics/types';
import { buildingColliderDescriptor } from '@/world/buildings/buildingColliders';
import { buildPlinthGeometry, PLINTH_MIN_DROP } from '@/world/buildings/plinths';
import { constrainInnerSeam, ElevationSampler, type WorldElevation } from '@/world/terrain/elevation';
import { buildElevatedGroundJob } from '@/world/terrain/groundMesh';
import { SURFACE_LAWN_ATTRIBUTE } from '@/world/terrain/surfacePattern';
import { drapeOnLattice } from '@/world/terrain/latticeDrape';
import {
  buildGroundIndex,
  buildTerrainIndex,
  computeTerrainClearance,
  DEFAULT_TERRAIN_SETTINGS,
  elevationAtXZ,
  footprintGround,
  terrainHeightAtXZIndexed,
  terrainReliefAtXZIndexed,
  waterSurfaceHeightAtIndexed,
  WATER_SURFACE_EPSILON,
} from '@/world/terrain/terrain';
import { buildDrapedParkGeometryJob } from '@/world/terrain/terrainGeometry';
import type { WorldArea, WorldBuilding } from '@/world/types';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** A ground rising 1 in 10 eastward with a wave across it, on an 8m grid over ±320m. */
function hill(at: (x: number, z: number) => number = (x, z) => 20 + x * 0.1 + Math.sin(z / 40) * 3): WorldElevation {
  const cellSize = 8;
  const columns = 81;
  const rows = 81;
  const heights = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) heights[row * columns + column] = at(-320 + column * cellSize, -320 + row * cellSize);
  }
  return { minX: -320, minZ: -320, cellSize, columns, rows, heights };
}

const square = (x: number, z: number, size: number) => [
  { x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size },
];

const wood: WorldArea = { id: 'wood-1', kind: 'wood', rings: [square(-60, -40, 120)] };

/** The surveyed ground, which is the HILLS setting's choice rather than the default. */
const REAL = { ...DEFAULT_TERRAIN_SETTINGS, elevation: 1 };

describe('the ground over real elevation', () => {
  const elevation = hill();

  it('answers relief plus elevation, and the relief alone where asked', () => {
    const index = buildGroundIndex(true, { parks: [wood], elevation }, REAL);
    const flat = buildGroundIndex(true, { parks: [wood] });
    const at = { x: 0, z: 20 };
    const relief = terrainReliefAtXZIndexed(at.x, at.z, index);
    expect(relief).toBeCloseTo(terrainHeightAtXZIndexed(at.x, at.z, flat), 6);
    expect(relief).toBeGreaterThan(0.5);
    expect(terrainHeightAtXZIndexed(at.x, at.z, index)).toBeCloseTo(relief + index.elevation!.heightAt(at.x, at.z), 6);
    expect(elevationAtXZ(at.x, at.z, flat)).toBe(0);
  });

  it('leaves the ground flat at elevation 0, and scales it otherwise', () => {
    expect(buildGroundIndex(true, { parks: [], elevation }, { ...DEFAULT_TERRAIN_SETTINGS, elevation: 0 }).elevation).toBeNull();
    const doubled = buildGroundIndex(true, { parks: [], elevation }, { ...DEFAULT_TERRAIN_SETTINGS, elevation: 2 });
    expect(elevationAtXZ(40, 0, doubled)).toBeCloseTo(2 * (20 + 4), 3);
  });

  it('puts a lake at the level surveyed over it, not at the top of its shore', () => {
    const lakeGround = hill((x, z) => (Math.abs(x) < 100 && Math.abs(z) < 100 ? 1 : 25));
    const index = buildTerrainIndex([], undefined, new ElevationSampler(lakeGround, 1));
    const lake = square(-104, -104, 208);
    expect(waterSurfaceHeightAtIndexed(lake, index)).toBeCloseTo(1 + WATER_SURFACE_EPSILON, 4);
  });
});

describe('buildElevatedGroundJob', () => {
  const sampler = new ElevationSampler(hill(), 1);

  it("is the sampler's own surface at its nodes", () => {
    const geometry = run(buildElevatedGroundJob(sampler, {
      anchorX: 0,
      anchorZ: 0,
      toneAt: (_x, _z, out) => { out.setRGB(0.5, 0.5, 0.5); },
    }));
    const position = geometry.getAttribute('position');
    let onNodes = 0;
    for (let index = 0; index < position.count; index += 97) {
      const x = position.getX(index);
      const z = position.getZ(index);
      if (Math.abs(x) < 300 && Math.abs(z) < 300) {
        expect(position.getY(index)).toBeCloseTo(sampler.heightAt(x, z), 4);
        onNodes += 1;
      }
    }
    expect(onNodes).toBeGreaterThan(10);
    // Faces up, on the sampler's own diagonals.
    const normal = geometry.getAttribute('normal');
    expect(normal.getY(0)).toBeGreaterThan(0.9);
  });

  it('lays a share of lawn on every vertex when asked for one, and none when not', () => {
    const options = { anchorX: 0, anchorZ: 0, toneAt: (_x: number, _z: number, out: THREE.Color) => { out.setRGB(0.5, 0.5, 0.5); } };
    const plain = run(buildElevatedGroundJob(sampler, options));
    expect(plain.getAttribute(SURFACE_LAWN_ATTRIBUTE)).toBeUndefined();
    const lawned = run(buildElevatedGroundJob(sampler, { ...options, lawnAt: (x) => (x < 0 ? 1 : 0.5) }));
    const lawn = lawned.getAttribute(SURFACE_LAWN_ATTRIBUTE);
    const position = lawned.getAttribute('position');
    expect(lawn.count).toBe(position.count);
    for (let index = 0; index < position.count; index += 61) {
      expect(lawn.getX(index)).toBe(position.getX(index) < 0 ? 1 : 0.5);
    }
  });
});

describe('landuse draped on real ground', () => {
  const sampler = new ElevationSampler(hill(), 1);

  it('stands every vertex of the mound its own relief over the ground, cut on the lattice', () => {
    const geometry = run(buildDrapedParkGeometryJob(wood, DEFAULT_TERRAIN_SETTINGS, sampler));
    const index = buildTerrainIndex(computeTerrainClearance([wood]), undefined, sampler);
    const position = geometry.getAttribute('position');
    expect(position.count).toBeGreaterThan(100);
    let worst = 0;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const x = position.getX(vertex);
      const z = position.getZ(vertex);
      // The drawn bank is a chord through the solved one, so allow what terrain.ts allows it.
      worst = Math.max(worst, Math.abs(position.getY(vertex) - terrainHeightAtXZIndexed(x, z, index)));
    }
    expect(worst).toBeLessThan(0.12);
  });

  it('keeps only what lies inside the box it is asked for', () => {
    const geometry = run(buildDrapedParkGeometryJob(wood, DEFAULT_TERRAIN_SETTINGS, sampler, { minX: -20, maxX: 20, minZ: -20, maxZ: 20 }));
    const position = geometry.getAttribute('position');
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      expect(Math.abs(position.getX(vertex))).toBeLessThanOrEqual(24 + 1e-6);
      expect(Math.abs(position.getZ(vertex))).toBeLessThanOrEqual(24 + 1e-6);
    }
  });

  it('skips the cells a caller draws some other way', () => {
    const sheet = new THREE.PlaneGeometry(64, 64).rotateX(-Math.PI / 2);
    const whole = drapeOnLattice(sheet, sampler, { absolute: false });
    const holed = drapeOnLattice(sheet, sampler, { absolute: false, skipCell: (column) => column % 2 === 0 });
    expect(holed.getIndex()!.count).toBeLessThan(whole.getIndex()!.count);
  });
});

describe('buildings on a slope', () => {
  const index = buildTerrainIndex([], undefined, new ElevationSampler(hill((x) => 20 + x * 0.1), 1));
  const building: WorldBuilding = { id: 'b', height: 12, rings: [square(-10, -5, 20)], properties: {} };

  it('stands on the ground at its centroid and reaches down to its lowest corner', () => {
    const ground = footprintGround(building.rings[0], { x: 0, z: 0 }, index);
    expect(ground.base).toBeCloseTo(20, 3);
    expect(ground.low).toBeCloseTo(19, 3);
    const descriptor = buildingColliderDescriptor(building, index)!;
    for (const box of descriptor.boxes) {
      expect(box.y - box.halfHeight).toBeCloseTo(19, 3);
      expect(box.y + box.halfHeight).toBeCloseTo(32, 3);
    }
  });

  it('gets a plinth only where the ground drops away under it', () => {
    expect(buildPlinthGeometry([{ ring: building.rings[0], base: 20, low: 20 - PLINTH_MIN_DROP / 2 }])).toBeNull();
    const plinth = buildPlinthGeometry([{ ring: building.rings[0], base: 20, low: 19 }])!;
    const position = plinth.getAttribute('position');
    let low = Infinity;
    for (let vertex = 0; vertex < position.count; vertex += 1) low = Math.min(low, position.getY(vertex));
    expect(low).toBeLessThan(19);
  });

  it('lowers the proud plinth skirt across a lowered downhill doorway opening', () => {
    // Downhill west edge x = -10 from z = -5..15; door spans z = 4..6 with threshold at y = 19.2.
    const plinth = buildPlinthGeometry([{
      ring: building.rings[0],
      base: 20,
      low: 18,
      doors: [{ startX: -10, startZ: 4, endX: -10, endZ: 6, bottom: 19.2 }],
    }])!;
    const position = plinth.getAttribute('position');
    let doorEdgeHigh = -Infinity;
    let flankEdgeHigh = -Infinity;
    for (let i = 0; i < position.count; i += 3) {
      const xs = [position.getX(i), position.getX(i + 1), position.getX(i + 2)];
      const ys = [position.getY(i), position.getY(i + 1), position.getY(i + 2)];
      const zs = [position.getZ(i), position.getZ(i + 1), position.getZ(i + 2)];
      if (xs.every((x) => x < -9.5)) {
        const minZ = Math.min(...zs);
        const maxZ = Math.max(...zs);
        const maxY = Math.max(...ys);
        if (minZ >= 3.8 && maxZ <= 6.2) doorEdgeHigh = Math.max(doorEdgeHigh, maxY);
        if (maxZ <= 4.0 || minZ >= 6.0) flankEdgeHigh = Math.max(flankEdgeHigh, maxY);
      }
    }
    expect(doorEdgeHigh).toBeGreaterThan(18);
    expect(doorEdgeHigh).toBeLessThanOrEqual(19.2 + 1e-4);
    expect(flankEdgeHigh).toBeGreaterThan(20.2);
  });
});

describe('regroundBodies', () => {
  const crate = (y: number) => createBody({
    id: `crate-${y}`,
    mass: 100,
    colliders: [collider(box(0.5, 0.5, 0.5))],
    position: new THREE.Vector3(0, y, 0),
  });

  it('carries a body resting on the old ground onto the new one, and leaves a parked one alone', () => {
    const world = physics.createPhysicsWorld();
    const resting = crate(0.5);
    const parked = crate(-1000);
    world.addBody(resting);
    world.addBody(parked);
    world.setGroundHeight(() => 30);
    world.regroundBodies(() => 0);
    expect(resting.position.y).toBeCloseTo(30.5, 3);
    expect(parked.position.y).toBe(-1000);
  });

  it('sets a resting body down when the ground drops, and lifts only what the new ground buries', () => {
    const world = physics.createPhysicsWorld();
    const resting = crate(30.5);
    const flying = crate(60);
    world.addBody(resting);
    world.addBody(flying);
    world.setGroundHeight(() => 0);
    world.regroundBodies(() => 30);
    expect(resting.position.y).toBeCloseTo(0.5, 3);
    expect(flying.position.y).toBe(60);
  });

  it('leaves alone what is carried: a boat over the ground that runs on under a harbour', () => {
    const world = physics.createPhysicsWorld();
    const boat = crate(0);
    boat.userData.carried = true;
    world.addBody(boat);
    world.setGroundHeight(() => 2.4);
    world.regroundBodies(() => 0);
    expect(boat.position.y).toBe(0);
  });
});

describe('nested elevation ground mesh and draped parks', () => {
  function nestedElevation(): WorldElevation {
    const outer = hill((x, z) => 12 + x * 0.04 + Math.sin(z / 30) * 2);
    const cellSize = 4;
    const columns = 33; // [-64, +64] aligned to outer 8m cells
    const rows = 33;
    const heights = new Float32Array(columns * rows);
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < columns; c += 1) {
        const x = -64 + c * cellSize;
        const z = -64 + r * cellSize;
        heights[r * columns + c] = 12 + x * 0.04 + Math.sin(z / 30) * 2 + Math.cos(x / 7) * Math.sin(z / 7) * 1.4;
      }
    }
    const inner = { minX: -64, minZ: -64, cellSize, columns, rows, heights };
    constrainInnerSeam(outer, inner);
    return { ...outer, inner };
  }

  it('builds a conformal nested ground mesh and a matching draped park', () => {
    const ground = new ElevationSampler(nestedElevation(), 1);
    expect(ground.inner).not.toBeNull();
    // Perimeter of inner is watertight against outer.
    const outerOnly = new ElevationSampler({
      minX: ground.minX,
      minZ: ground.minZ,
      cellSize: ground.cellSize,
      columns: ground.columns,
      rows: ground.rows,
      heights: ground.heights,
    }, 1);
    for (let x = -64; x <= 64; x += 2) {
      expect(ground.heightAt(x, -64)).toBeCloseTo(outerOnly.heightAt(x, -64), 4);
      expect(ground.heightAt(x, 64)).toBeCloseTo(outerOnly.heightAt(x, 64), 4);
    }

    const groundGeo = run(buildElevatedGroundJob(ground, {
      anchorX: 0,
      anchorZ: 0,
      toneAt: (_x, _z, out) => { out.setRGB(0.4, 0.5, 0.4); },
    }));
    const pos = groundGeo.getAttribute('position');
    let checkedInner = 0;
    for (let i = 0; i < pos.count; i += 1) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      if (Math.abs(x) <= 64 && Math.abs(z) <= 64 && (Math.abs(x % 8) === 4 || Math.abs(z % 8) === 4)) {
        expect(pos.getY(i)).toBeCloseTo(ground.heightAt(x, z), 4);
        checkedInner += 1;
      }
    }
    expect(checkedInner).toBeGreaterThan(200);

    // Park spanning across both inner and outer stays tightly parallel to the ground.
    const park: WorldArea = { id: 'span-park', kind: 'wood', rings: [square(-96, -96, 192)] };
    const parkGeo = run(buildDrapedParkGeometryJob(park, DEFAULT_TERRAIN_SETTINGS, ground));
    const terrainIdx = buildTerrainIndex(computeTerrainClearance([park]), undefined, ground);
    const pPos = parkGeo.getAttribute('position');
    let worst = 0;
    for (let i = 0; i < pPos.count; i += 1) {
      worst = Math.max(worst, Math.abs(pPos.getY(i) - terrainHeightAtXZIndexed(pPos.getX(i), pPos.getZ(i), terrainIdx)));
    }
    expect(worst).toBeLessThan(0.12);
  });
});
