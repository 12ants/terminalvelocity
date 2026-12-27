import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { addBuildingShadow, beginBuildingShadows, finishBuildingShadows, type ShadowBuilding } from '@/world/buildings/buildingShadows';

const square = (size: number, reversed = false) => {
  const ring = [{ x: -size, z: -size }, { x: size, z: -size }, { x: size, z: size }, { x: -size, z: size }];
  return reversed ? ring.reverse() : ring;
};
const house = (over: Partial<ShadowBuilding> = {}): ShadowBuilding => ({
  ring: square(10), yards: [], baseY: 0, footing: 0, height: 12, minHeight: 0, capLift: 0, pitched: null, ...over,
});

/** Whether light on its way to (x, y, z) leaves the house by a face the map is drawn from. */
function shaded(building: ShadowBuilding, x: number, y: number, z: number, toSun: THREE.Vector3): boolean {
  const build = beginBuildingShadows();
  addBuildingShadow(build, building);
  // As three draws a front-sided caster into the map: its backs, seen from the sun.
  const mesh = new THREE.Mesh(finishBuildingShadows(build)!, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
  return new THREE.Raycaster(new THREE.Vector3(x, y, z), toSun.clone().normalize()).intersectObject(mesh).length > 0;
}

const SUN = new THREE.Vector3(1, 1, 0);

describe('addBuildingShadow', () => {
  it('shades the ground behind a house whichever way its outline winds, and not in front', () => {
    for (const reversed of [false, true]) {
      const building = house({ ring: square(10, reversed) });
      expect(shaded(building, -15, 0, 0, SUN)).toBe(true);
      expect(shaded(building, -23, 0, 0, SUN)).toBe(false);
      expect(shaded(building, 15, 0, 0, SUN)).toBe(false);
    }
  });

  it('never shades the wall the sun is on', () => {
    expect(shaded(house(), 10.02, 5, 0, SUN)).toBe(false);
  });

  it('lets the sun into a yard as far as the wall round it allows', () => {
    const building = house({ ring: square(20), yards: [square(10)], height: 8 });
    expect(shaded(building, 5, 0, 0, SUN)).toBe(true);
    expect(shaded(building, -5, 0, 0, SUN)).toBe(false);
  });

  it('lets the sun under a part that starts in the air, and shades by its underside', () => {
    const bridge = house({ ring: square(3), minHeight: 10, height: 13 });
    expect(shaded(bridge, 0, 0, 0, new THREE.Vector3(0.01, 1, 0))).toBe(true);
    expect(shaded(bridge, -5, 0, 0, SUN)).toBe(false);
    expect(shaded(bridge, -11, 0, 0, SUN)).toBe(true);
  });

  it('casts from under the eaves of a pitched roof', () => {
    // One slope of a roof, from a metre out past the wall up to the ridge.
    const positions = new Float32Array([-11, 11, -11, 0, 18, 11, 0, 18, -11, -11, 11, -11, -11, 11, 11, 0, 18, 11]);
    const pitched = { positions, bodyFloats: positions.length, soffits: true };
    expect(shaded(house({ pitched }), -10.5, 5, 0, new THREE.Vector3(0, 1, 0))).toBe(true);
    expect(shaded(house(), -10.5, 5, 0, new THREE.Vector3(0, 1, 0))).toBe(false);
  });

  it('stands on the lowest ground under the house', () => {
    const build = beginBuildingShadows();
    addBuildingShadow(build, house({ baseY: 5, footing: 2 }));
    const heights = build.positions.filter((_, index) => index % 3 === 1);
    expect(Math.min(...heights)).toBeLessThan(2);
    expect(Math.max(...heights)).toBe(17);
  });

  it('shades from well over the ground right up to the foot of a shaded wall, on a slope too', () => {
    // What lies nearer than this is lost to the shadow map's bias and soft edge.
    const clear = (building: ShadowBuilding, x: number, y: number) => {
      const build = beginBuildingShadows();
      addBuildingShadow(build, building);
      const mesh = new THREE.Mesh(finishBuildingShadows(build)!, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
      const hits = new THREE.Raycaster(new THREE.Vector3(x, y, 0), SUN.clone().normalize()).intersectObject(mesh);
      // The map keeps the back nearest the sun.
      return hits.length ? hits[hits.length - 1].distance : 0;
    };
    const slope = { groundAt: (x: number) => -x / 5, footing: -2 };
    for (const x of [-9.9, -10.05, -10.2]) {
      expect(clear(house(), x, 0)).toBeGreaterThan(0.5);
      expect(clear(house(slope), x, -x / 5)).toBeGreaterThan(0.5);
    }
  });

  it('keeps its floor back from a sunlit wall, and out of a yard', () => {
    const floor = (building: ShadowBuilding) => {
      const build = beginBuildingShadows();
      addBuildingShadow(build, building);
      const mesh = new THREE.Mesh(finishBuildingShadows(build)!, new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
      return (x: number) => new THREE.Raycaster(new THREE.Vector3(x, 0, 0), new THREE.Vector3(0, 1, 0)).intersectObject(mesh).length > 0;
    };
    const closed = (size: number) => [...square(size), square(size)[0]];
    for (const yards of [[square(10)], [closed(10)]]) {
      const under = floor(house({ ring: closed(20), yards }));
      expect(under(15)).toBe(true);
      expect(under(19.9)).toBe(false);
      expect(under(10.1)).toBe(false);
      expect(under(5)).toBe(false);
    }
  });

  it('is nothing for a cell with nothing standing in it', () => {
    const build = beginBuildingShadows();
    addBuildingShadow(build, house({ ring: [] }));
    expect(finishBuildingShadows(build)).toBeNull();
  });
});
