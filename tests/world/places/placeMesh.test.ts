import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { doorstepTreadAt } from '@/world/buildings/doorstep';
import { placeLayout } from '@/world/places/placeLayout';
import { buildPlaceModel, placeExteriorSteps, placeGround } from '@/world/places/placeMesh';
import { rectToWorld } from '@/world/places/placeRect';
import type { WorldPlace } from '@/world/types';

const shop = { center: { x: 10, z: 5 }, angle: 0.4, halfWidth: 6, halfDepth: 4 };
const station: WorldPlace = {
  id: 'place:fuel:10:5', kind: 'fuel', use: 'fuel', shop, height: 4.5, buildingId: 'b',
  canopy: { center: rectToWorld(shop, 0, 4 + 3 + 4.5), angle: 0.4, halfWidth: 8, halfDepth: 4.5 },
};

/** A ground rising 1m every 10m to the east. */
const slope = (x: number) => x / 10;

describe('placeGround', () => {
  it('stands the floor over the highest ground under the shop, and reaches down to the lowest', () => {
    const ground = placeGround(station, (x) => slope(x));
    const xs = [-1, 1].flatMap((sx) => [-1, 1].map((sz) => rectToWorld(shop, sx * 6, sz * 4).x));
    expect(ground.floorY).toBeGreaterThan(Math.max(...xs.map(slope)));
    expect(ground.lowY).toBeCloseTo(Math.min(...xs.map(slope)), 6);
    expect(ground.canopyY).toBeGreaterThan(0);
  });
});

describe('buildPlaceModel', () => {
  const layout = placeLayout(station);
  const ground = placeGround(station, (x) => slope(x));
  const exterior = placeExteriorSteps(station, layout, ground);
  const model = buildPlaceModel(station, layout, ground);

  it('sets the place in its own frame and draws every box once', () => {
    expect(model.group.position.x).toBe(10);
    expect(model.group.rotation.y).toBeCloseTo(-0.4, 6);
    let vertices = 0;
    model.group.traverse((object) => {
      if (object instanceof THREE.Mesh && /^place:(shell|roof|inside|glass|forecourt)$/.test(object.name)) {
        vertices += (object.geometry as THREE.BufferGeometry).getAttribute('position').count;
      }
    });
    expect(exterior.boxes.length).toBeGreaterThan(0);
    expect(vertices).toBe((layout.boxes.length + exterior.boxes.length) * 36);
  });

  it('emits exterior steps and a walkable DoorstepSurface on slopes, and none on flat ground', () => {
    const flatGround = placeGround(station, () => 0);
    expect(placeExteriorSteps(station, layout, flatGround)).toEqual({ boxes: [], surface: null });

    expect(exterior.surface).not.toBeNull();
    const atDoor = rectToWorld(station.shop, layout.door.x, station.shop.halfDepth + 0.3);
    expect(doorstepTreadAt(exterior.surface!, atDoor.x, atDoor.z)).toBeCloseTo(ground.floorY, 5);
  });

  it('reaches the walls down to the lowest ground, and the pillars up to the canopy', () => {
    const shell = model.group.children.find((child) => child.name === 'place:shell') as THREE.Mesh;
    shell.geometry.computeBoundingBox();
    expect(shell.geometry.boundingBox!.min.y).toBeLessThan(ground.lowY);
    const forecourt = model.group.children.find((child) => child.name === 'place:forecourt') as THREE.Mesh;
    forecourt.geometry.computeBoundingBox();
    expect(forecourt.geometry.boundingBox!.max.y).toBeCloseTo(ground.canopyY + layout.canopy!.clearance + layout.canopy!.thickness, 1);
  });

  it('draws each leaf in two, and leaves out the panes and then the doors from afar', () => {
    const meshes = (distance: number) => {
      model.setDetail(distance);
      let drawn = 0;
      for (const { object } of model.leaves) object.traverseVisible((child) => { if (child instanceof THREE.Mesh) drawn += 1; });
      return drawn / model.leaves.length;
    };
    expect([200, 100, 20].map(meshes)).toEqual([0, 1, 2]);
    expect(model.inside.visible).toBe(true);
  });

  it('slides two leaves, or one where the other was smashed out', () => {
    expect(model.leaves.length).toBe(layout.door.state === 'smashed' ? 1 : 2);
  });

  it('lights a tube and its pool, and puts them out again', () => {
    model.setTube(0, 1);
    model.commitTubes();
    const meshes: THREE.InstancedMesh[] = [];
    model.group.traverse((object) => { if (object instanceof THREE.InstancedMesh) meshes.push(object); });
    expect(meshes.length).toBeGreaterThanOrEqual(2);
    model.setCutaway(true);
    model.setCutaway(false);
    model.dispose();
  });
});

