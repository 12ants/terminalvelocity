import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createNeonSigns, generateNeonSigns, generateNeonSignsJob, type NeonSignPlacement } from '@/world/buildings/neonSigns';
import { pointInRing } from '@/world/geo';
import type { WorldBuilding, WorldObject } from '@/world/types';

/** A square building with its south wall (z = -halfSize) facing the street. */
function block(id: string, x: number, z: number, halfSize = 10, height = 14): WorldBuilding {
  return {
    id,
    height,
    rings: [[
      { x: x - halfSize, z: z - halfSize },
      { x: x + halfSize, z: z - halfSize },
      { x: x + halfSize, z: z + halfSize },
      { x: x - halfSize, z: z + halfSize },
    ]],
    properties: {},
  };
}

const shop = (id: string, x: number, z: number): WorldObject => ({
  id, kind: 'storefront', point: { x, z }, properties: { class: 'shop' },
});

describe('generateNeonSigns', () => {
  it('hangs a sign on the wall nearest the shop, facing away from the building', () => {
    const signs = generateNeonSigns([shop('s1', 0, -14)], [block('b1', 0, 0)], 10);

    expect(signs).toHaveLength(1);
    const [sign] = signs;
    // On the south wall, standing just clear of it.
    expect(sign.z).toBeLessThan(-10);
    expect(sign.z).toBeGreaterThan(-11);
    expect(sign.x).toBeCloseTo(0, 6);
    // Facing out into the street: yaw is the wall's outward normal, which here is -z.
    expect(Math.sin(sign.yaw)).toBeCloseTo(0, 6);
    expect(Math.cos(sign.yaw)).toBeCloseTo(-1, 6);
  });

  it('hangs the sign above the ground-floor shopfront glass but under the roof', () => {
    const [tall] = generateNeonSigns([shop('s1', 0, -14)], [block('b1', 0, 0, 10, 20)], 10);
    // Clear of the storefront's ground-floor window row (firstFloorHeight + windowHeight
    // lands around 5.3m for the `store` facade profile).
    expect(tall.y).toBeGreaterThan(4.8);
    expect(tall.y + tall.height / 2).toBeLessThan(20);

    // On a low building the sign drops rather than punching through the roof.
    const [low] = generateNeonSigns([shop('s2', 0, -14)], [block('b2', 0, 0, 10, 7)], 10);
    expect(low.y + low.height / 2).toBeLessThan(7);
  });

  it('skips a shop with no building in reach, and a building too short to carry a sign', () => {
    expect(generateNeonSigns([shop('far', 0, -400)], [block('b1', 0, 0)], 10)).toHaveLength(0);
    // Too short to clear the ground-floor shopfront window and still leave room under
    // the roof for the sign.
    expect(generateNeonSigns([shop('s1', 0, -14)], [block('hut', 0, 0, 10, 5)], 10)).toHaveLength(0);
    expect(generateNeonSigns([], [block('b1', 0, 0)], 10)).toHaveLength(0);
    expect(generateNeonSigns([shop('s1', 0, -14)], [], 10)).toHaveLength(0);
  });

  it('ignores objects that are not storefronts', () => {
    const bench: WorldObject = { id: 'bench', kind: 'bench', point: { x: 0, z: -14 }, properties: {} };
    expect(generateNeonSigns([bench], [block('b1', 0, 0)], 10)).toHaveLength(0);
  });

  it('gives one building at most one sign', () => {
    const signs = generateNeonSigns(
      [shop('s1', 0, -14), shop('s2', 2, -14), shop('s3', -2, -14)],
      [block('b1', 0, 0)],
      10,
    );
    expect(signs).toHaveLength(1);
  });

  it('is stable across runs and honours its limit', () => {
    const shops = [shop('s1', 0, -14), shop('s2', 100, -14), shop('s3', 200, -14)];
    const buildings = [block('b1', 0, 0), block('b2', 100, 0), block('b3', 200, 0)];

    expect(generateNeonSigns(shops, buildings, 10)).toHaveLength(3);
    expect(generateNeonSigns(shops, buildings, 2)).toHaveLength(2);
    expect(generateNeonSigns(shops, buildings, 0)).toHaveLength(0);
    // Same input, same signs — down to which colour each shop drew.
    expect(generateNeonSigns([...shops].reverse(), buildings, 10))
      .toEqual(generateNeonSigns(shops, buildings, 10));
  });

  it('finds a building it does not share a lookup cell with', () => {
    // A shop node placed just outside a large building whose centroid is far away: the
    // sign has to come from the building's footprint, not from its centre point.
    const wide = block('wide', 0, 0, 60, 16);
    expect(generateNeonSigns([shop('s1', 55, -70)], [wide], 10)).toHaveLength(1);
  });

  /** The wall-line point a sign hangs from, and its outward normal, from the placement. */
  const mount = (sign: NeonSignPlacement) => {
    const nx = Math.sin(sign.yaw);
    const nz = Math.cos(sign.yaw);
    // WALL_STANDOFF: the sign stands this far proud of the wall.
    return { x: sign.x - nx * 0.34, z: sign.z - nz * 0.34, nx, nz };
  };
  /** Both ends of a sign, on the wall line. */
  const ends = (sign: NeonSignPlacement) => {
    const { x, z, nx, nz } = mount(sign);
    // Along the wall is the normal turned a quarter.
    const tx = nz;
    const tz = -nx;
    return [
      { x: x + (tx * sign.width) / 2, z: z + (tz * sign.width) / 2 },
      { x: x - (tx * sign.width) / 2, z: z - (tz * sign.width) / 2 },
    ];
  };

  it('hangs every sign on an L-shaped building facing out, never inside the footprint', () => {
    // The vertex average of an L lies outside it, at (16.7, 16.7), which flipped both
    // walls of the notch inward when it decided which way was out.
    const ring = [
      { x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 10 }, { x: 10, z: 10 }, { x: 10, z: 40 }, { x: 0, z: 40 },
    ];
    for (const rings of [[ring], [[...ring].reverse()]]) {
      const ell: WorldBuilding = { id: 'ell', height: 14, rings, properties: {} };
      for (const [x, z] of [[25, 14], [14, 25], [20, -6], [46, 5], [-6, 20], [5, 46], [16, 16]]) {
        const [sign] = generateNeonSigns([shop(`shop:${x}:${z}`, x, z)], [ell], 10);
        expect(sign, `shop at ${x},${z}`).toBeDefined();
        const { x: wallX, z: wallZ, nx, nz } = mount(sign);
        expect(pointInRing(sign, ring), `sign for ${x},${z}`).toBe(false);
        expect(pointInRing({ x: wallX + nx * 0.5, z: wallZ + nz * 0.5 }, ring)).toBe(false);
        // The building is behind the sign, not in front of it.
        expect(pointInRing({ x: wallX - nx * 0.5, z: wallZ - nz * 0.5 }, ring)).toBe(true);
      }
    }
  });

  it('keeps a sign whole on its wall when the shop stands past the building\'s corner', () => {
    // All within STOREFRONT_REACH of the outline.
    for (const [x, z] of [[14, -14], [-13, -12], [12, 15], [24, 0.5]]) {
      const [sign] = generateNeonSigns([shop('corner', x, z)], [block('b1', 0, 0)], 10);
      expect(sign).toBeDefined();
      for (const end of ends(sign)) {
        // Both ends on the 20m square's own outline, not out in the air past its corner.
        expect(Math.abs(end.x)).toBeLessThanOrEqual(10 + 1e-9);
        expect(Math.abs(end.z)).toBeLessThanOrEqual(10 + 1e-9);
      }
    }
  });

  it('hangs nothing on a wall too short for a sign, using the next wall along instead', () => {
    // A 1.4m chamfer cut across one corner, nearest to the shop: shorter than the
    // smallest sign plus its clearance.
    const chamfered: WorldBuilding = {
      id: 'chamfered', height: 14, properties: {},
      rings: [[{ x: -10, z: -10 }, { x: 9, z: -10 }, { x: 10, z: -9 }, { x: 10, z: 10 }, { x: -10, z: 10 }]],
    };
    const [sign] = generateNeonSigns([shop('s1', 12, -12)], [chamfered], 10);
    expect(sign).toBeDefined();
    // Square to one of the long walls rather than diagonal across the chamfer...
    expect(Math.abs(Math.sin(2 * sign.yaw))).toBeLessThan(1e-9);
    // ...and whole on it.
    for (const end of ends(sign)) {
      expect(end.x).toBeLessThanOrEqual(10 + 1e-9);
      expect(end.z).toBeGreaterThanOrEqual(-10 - 1e-9);
      expect(end.x <= 9 + 1e-9 || end.z >= -9 - 1e-9).toBe(true);
    }
  });

  it('settles a tie between terrace neighbours by building id, whatever order they arrive in', () => {
    // Two houses sharing a party wall, and a shop square to it: each house's nearest sign
    // spot is the same distance away.
    const west: WorldBuilding = {
      id: 'west', height: 14, properties: {},
      rings: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }]],
    };
    const east: WorldBuilding = {
      id: 'east', height: 14, properties: {},
      rings: [[{ x: 10, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 10, z: 10 }]],
    };
    const forward = generateNeonSigns([shop('s1', 10, -5)], [west, east], 10);
    const backward = generateNeonSigns([shop('s1', 10, -5)], [east, west], 10);
    expect(forward).toHaveLength(1);
    expect(backward).toEqual(forward);
    // 'east' sorts first.
    expect(forward[0].x).toBeGreaterThan(10);
  });

  it('keeps the signs nearest the anchor when there are more than the limit', () => {
    const shops = [shop('a-far', 0, -14), shop('b-near', 300, -14)];
    const buildings = [block('b1', 0, 0), block('b2', 300, 0)];
    // Without an anchor the cut is id order...
    expect(generateNeonSigns(shops, buildings, 1)[0].x).toBeCloseTo(0, 6);
    // ...with one it is distance from the player.
    const [nearest] = generateNeonSigns(shops, buildings, 1, { x: 290, z: -40 });
    expect(nearest.x).toBeCloseTo(300, 6);
    expect(generateNeonSigns(shops, buildings, 5, { x: 290, z: -40 })).toEqual(generateNeonSigns(shops, buildings, 5));
  });

  it('hands the frame back between batches of storefronts, placing what the eager call does', () => {
    const shops: WorldObject[] = [];
    const buildings: WorldBuilding[] = [];
    for (let index = 0; index < 80; index += 1) {
      shops.push(shop(`s${index}`, index * 40, -14));
      buildings.push(block(`b${index}`, index * 40, 0));
    }
    const job = generateNeonSignsJob(shops, buildings, 400);
    let yields = 0;
    let step = job.next();
    while (!step.done) {
      yields += 1;
      step = job.next();
    }
    expect(yields).toBeGreaterThan(1);
    expect(step.value).toHaveLength(80);
    expect(step.value).toEqual(generateNeonSigns(shops, buildings, 400));
  });
});

describe('createNeonSigns', () => {
  it('builds an empty, harmless batch when there is nothing to light', () => {
    const batch = createNeonSigns([]);
    expect(batch.group.children).toHaveLength(0);
    expect(() => batch.update(1, 1)).not.toThrow();
  });

  it('draws every sign in one instanced batch and drives it from time and night', () => {
    const signs = generateNeonSigns([shop('s1', 0, -14), shop('s2', 100, -14)], [block('b1', 0, 0), block('b2', 100, 0)], 10);
    const batch = createNeonSigns(signs);

    const faces = batch.group.getObjectByName('world:neon-signs:faces') as THREE.InstancedMesh;
    expect(faces).toBeInstanceOf(THREE.InstancedMesh);
    expect(faces.count).toBe(2);
    // Plate and tube share one quad, so a sign is one draw call and two triangles.
    expect(batch.group.children).toHaveLength(1);
    expect(faces.geometry).toBeInstanceOf(THREE.PlaneGeometry);

    const material = faces.material as THREE.ShaderMaterial;
    batch.update(4.5, 0.8);
    expect(material.uniforms.uTime.value).toBe(4.5);
    expect(material.uniforms.uNight.value).toBe(0.8);
    // fogDensity has to exist on the material or the renderer's per-frame fog refresh
    // throws the moment a scene with fog draws it.
    expect(material.uniforms.fogDensity).toBeDefined();
  });

  it('shades the backing plate down as night comes in', () => {
    const signs = generateNeonSigns([shop('s1', 0, -14)], [block('b1', 0, 0)], 10);
    const batch = createNeonSigns(signs);
    const faces = batch.group.getObjectByName('world:neon-signs:faces') as THREE.InstancedMesh;
    const plateLight = (faces.material as THREE.ShaderMaterial).uniforms.uPlateLight.value as THREE.Color;

    batch.update(0, 0);
    const day = plateLight.r;
    batch.update(0, 1);
    expect(plateLight.r).toBeLessThan(day);
    expect(plateLight.r).toBeGreaterThan(0);
  });

  it('places the instance where the placement says, at the size it asked for', () => {
    const [sign] = generateNeonSigns([shop('s1', 0, -14)], [block('b1', 0, 0)], 10);
    const faces = createNeonSigns([sign]).group.getObjectByName('world:neon-signs:faces') as THREE.InstancedMesh;

    const matrix = new THREE.Matrix4();
    faces.getMatrixAt(0, matrix);
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    matrix.decompose(position, new THREE.Quaternion(), scale);

    expect(position.x).toBeCloseTo(sign.x, 5);
    expect(position.y).toBeCloseTo(sign.y, 5);
    expect(position.z).toBeCloseTo(sign.z, 5);
    // The quad carries the backing plate too, so it is scaled out past the tube frame.
    expect(scale.x).toBeGreaterThan(sign.width);
    expect(scale.x).toBeCloseTo(sign.width * (scale.y / sign.height), 5);
  });
});
