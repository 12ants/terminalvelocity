import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  createNoSigns, generateNoSigns, noSignsStillStanding, NO_SIGN_FOOTPRINT, NO_SIGN_TOP,
} from '@/world/props/noSigns';
import { noSignSpillSources } from '@/world/props/lampLightMap';
import { PavementOccupancy } from '@/world/props/pavementOccupancy';
import { AD_POSTERS } from '@/world/props/adPosters';
import type { WorldBuilding, WorldRoad } from '@/world/types';

const street = (id: string, length = 2000, kind = 'residential'): WorldRoad => ({
  id, kind, width: 9, points: [{ x: -length / 2, z: 0 }, { x: length / 2, z: 0 }],
});

describe('generateNoSigns', () => {
  it('stands boards now and then along a long street, off the road, facing it', () => {
    const road = street('long');
    const signs = generateNoSigns([road]);
    expect(signs.length).toBeGreaterThan(2);
    expect(signs.length).toBeLessThan(20);
    for (const sign of signs) {
      // Off the carriageway, on one kerb or the other.
      expect(Math.abs(sign.z)).toBeGreaterThan(road.width / 2 + 1);
      // Its face turned toward the road: the normal points back across the kerb.
      expect(Math.sign(Math.cos(sign.yaw))).toBe(-Math.sign(sign.z));
    }
    // Never two in a cluster.
    for (let a = 0; a < signs.length; a += 1) {
      for (let b = a + 1; b < signs.length; b += 1) {
        expect(Math.hypot(signs[a].x - signs[b].x, signs[a].z - signs[b].z)).toBeGreaterThan(100);
      }
    }
  });

  it('gives every board one of the posters, glowing that poster\'s own colour', () => {
    const signs = generateNoSigns([street('a', 8000), street('b', 8000), street('c', 8000)]);
    expect(AD_POSTERS).toHaveLength(14);
    for (const sign of signs) {
      expect(Number.isInteger(sign.poster)).toBe(true);
      expect(sign.color).toBe(AD_POSTERS[sign.poster].color);
    }
    // Not one poster everywhere.
    expect(new Set(signs.map((sign) => sign.poster)).size).toBeGreaterThan(2);
  });

  it('puts the same boards in the same places every build', () => {
    const roads = [street('a'), { ...street('b'), points: [{ x: 0, z: -1000 }, { x: 0, z: 1000 }] }];
    expect(generateNoSigns(roads)).toEqual(generateNoSigns(roads));
  });

  it('is random from road to road rather than a steady round', () => {
    const signs = generateNoSigns([street('one', 4000)]);
    const gaps = signs.slice(1).map((sign, index) => sign.x - signs[index].x);
    expect(new Set(gaps.map((gap) => Math.round(gap))).size).toBeGreaterThan(1);
    expect(new Set(signs.map((sign) => Math.sign(sign.z))).size).toBe(2);
  });

  it('keeps off motorways, footpaths, bridges and short stubs', () => {
    expect(generateNoSigns([street('m', 2000, 'motorway')])).toEqual([]);
    expect(generateNoSigns([street('f', 2000, 'footway')])).toEqual([]);
    expect(generateNoSigns([{ ...street('br'), structure: 'bridge' }])).toEqual([]);
    expect(generateNoSigns([street('stub', 60)])).toEqual([]);
  });

  it('gives way to what already stands on the pavement, and to buildings', () => {
    const road = street('crowded');
    const free = generateNoSigns([road]);
    const occupancy = new PavementOccupancy();
    for (const sign of free) occupancy.occupy(sign.x, sign.z, 1, 'lamp', { top: 6 });
    const crowded = generateNoSigns([road], occupancy);
    for (const sign of crowded) {
      for (const taken of free) expect(Math.hypot(sign.x - taken.x, sign.z - taken.z)).toBeGreaterThan(0.5);
    }
    // A building along both kerbs the whole way: nowhere to stand.
    const wall = (z0: number, z1: number): WorldBuilding => ({
      id: `wall-${z0}`, height: 10, properties: {},
      rings: [[{ x: -1100, z: z0 }, { x: 1100, z: z0 }, { x: 1100, z: z1 }, { x: -1100, z: z1 }]],
    });
    expect(generateNoSigns([road], new PavementOccupancy(), [wall(5, 30), wall(-30, -5)])).toEqual([]);
    // And each board it does stand claims its own pavement.
    const after = new PavementOccupancy();
    const placed = generateNoSigns([road], after);
    for (const sign of placed) expect(after.isClear(sign.x, sign.z, NO_SIGN_FOOTPRINT, NO_SIGN_TOP)).toBe(false);
  });
});

describe('noSignsStillStanding', () => {
  const road = street('first');
  // What comes in with more of the map: a street that meets the first, taken before it.
  const roads = [{ ...street('later'), points: [{ x: 60, z: -1000 }, { x: 60, z: 1000 }] }, road];
  const seen = generateNoSigns([road]);

  it('stands the boards already seen where they were, and the new ones clear of them', () => {
    const occupancy = new PavementOccupancy();
    const standing = noSignsStillStanding(seen, roads, occupancy);
    // All but those the new street runs through.
    expect(standing).toEqual(seen.filter((sign) => Math.abs(sign.x - 60) > 7));
    const added = generateNoSigns(roads, occupancy);
    expect(added.length).toBeGreaterThan(0);
    for (const sign of added) {
      for (const old of standing) expect(Math.hypot(sign.x - old.x, sign.z - old.z)).toBeGreaterThanOrEqual(120);
    }
  });

  it('drops one whose spot has a house on it, or no street beside it', () => {
    const [{ x, z }] = seen;
    const house: WorldBuilding = {
      id: 'house', height: 10, properties: {},
      rings: [[{ x: x - 4, z: z - 4 }, { x: x + 4, z: z - 4 }, { x: x + 4, z: z + 4 }, { x: x - 4, z: z + 4 }]],
    };
    expect(noSignsStillStanding(seen, [road], new PavementOccupancy(), [house])).toEqual(seen.slice(1));
    expect(noSignsStillStanding(seen, [], new PavementOccupancy())).toEqual([]);
  });
});

describe('createNoSigns', () => {
  const signs = generateNoSigns([street('drawn')]).map((sign) => ({ ...sign, y: 0.1 }));

  it('draws every board in four instanced batches, two faces a board', () => {
    const batch = createNoSigns(signs);
    const faces = batch.group.getObjectByName('world:no-signs:faces') as THREE.InstancedMesh;
    expect(faces.count).toBe(signs.length * 2);
    for (const name of ['frames', 'glow']) {
      expect((batch.group.getObjectByName(`world:no-signs:${name}`) as THREE.InstancedMesh).count).toBe(signs.length);
    }
    // A pillar at each end of the panel.
    expect((batch.group.getObjectByName('world:no-signs:posts') as THREE.InstancedMesh).count).toBe(signs.length * 2);
  });

  it('lights up at night and draws its glow only then', () => {
    const batch = createNoSigns(signs);
    const glow = batch.group.getObjectByName('world:no-signs:glow') as THREE.InstancedMesh;
    const faces = batch.group.getObjectByName('world:no-signs:faces') as THREE.InstancedMesh;
    batch.update(0);
    expect(glow.visible).toBe(false);
    batch.update(1);
    expect(glow.visible).toBe(true);
    expect((faces.material as THREE.ShaderMaterial).uniforms.uNight.value).toBe(1);
    expect((glow.material as THREE.ShaderMaterial).blending).toBe(THREE.AdditiveBlending);
  });

  it('tells both faces of a board which poster to show, and shows the fallback until the posters load', () => {
    const batch = createNoSigns([
      { x: 0, z: 0, yaw: 0, color: AD_POSTERS[3].color, poster: 3, seed: 0.2 },
      { x: 50, z: 0, yaw: 0, color: AD_POSTERS[6].color, poster: 6, seed: 0.7 },
    ]);
    const faces = batch.group.getObjectByName('world:no-signs:faces') as THREE.InstancedMesh;
    expect(Array.from(faces.geometry.getAttribute('aPoster').array)).toEqual([3, 3, 6, 6]);
    // No DOM image loading under test: the boards keep their lit colour and lettering.
    expect((faces.material as THREE.ShaderMaterial).uniforms.uPosterReady.value).toBe(0);
  });

  it('builds nothing for no boards', () => {
    expect(createNoSigns([]).group.children).toHaveLength(0);
  });

  it('extinguishes both faces and the glow of a single knocked-over board', () => {
    const batch = createNoSigns([
      { x: 0, z: 0, yaw: 0, color: AD_POSTERS[0].color, poster: 0, seed: 0.2 },
      { x: 50, z: 0, yaw: 0, color: AD_POSTERS[1].color, poster: 1, seed: 0.7 },
    ]);
    const faces = batch.group.getObjectByName('world:no-signs:faces') as THREE.InstancedMesh;
    const glow = batch.group.getObjectByName('world:no-signs:glow') as THREE.InstancedMesh;
    // Half way out it shows just that, whatever its own flicker.
    batch.setLevel(0, 0.5);
    expect(Array.from(faces.geometry.getAttribute('aLit').array)).toEqual([0.5, 0.5, 1, 1]);
    expect(faces.geometry.getAttribute('aFlicker').getY(0)).toBe(0);
    expect(glow.geometry.getAttribute('aFlicker').getY(0)).toBe(0);
    batch.setLevel(0, 0);
    expect(Array.from(faces.geometry.getAttribute('aLit').array)).toEqual([0, 0, 1, 1]);
    expect(Array.from(glow.geometry.getAttribute('aLit').array)).toEqual([0, 1]);
  });

  it('attaches matching flicker attributes to both faces and glow, and advances uTime via setTime', () => {
    const batch = createNoSigns([
      { x: 0, z: 0, yaw: 0, color: AD_POSTERS[0].color, poster: 0, seed: 0.2 },
      { x: 50, z: 0, yaw: 0, color: AD_POSTERS[1].color, poster: 1, seed: 0.7 },
    ]);
    const faces = batch.group.getObjectByName('world:no-signs:faces') as THREE.InstancedMesh;
    const glow = batch.group.getObjectByName('world:no-signs:glow') as THREE.InstancedMesh;
    const faceFlicker = faces.geometry.getAttribute('aFlicker');
    const glowFlicker = glow.geometry.getAttribute('aFlicker');
    expect(faceFlicker.count).toBe(4);
    expect(glowFlicker.count).toBe(2);
    // Both faces of board 0 share its glow's exact seed and fault tier.
    expect([faceFlicker.getX(0), faceFlicker.getY(0)]).toEqual([glowFlicker.getX(0), glowFlicker.getY(0)]);
    expect([faceFlicker.getX(1), faceFlicker.getY(1)]).toEqual([glowFlicker.getX(0), glowFlicker.getY(0)]);
    batch.setTime(12.5);
    expect((faces.material as THREE.ShaderMaterial).uniforms.uTime.value).toBe(12.5);
    expect((glow.material as THREE.ShaderMaterial).uniforms.uTime.value).toBe(12.5);
  });

  it('throws each board\'s own colour onto the ground round it', () => {
    const sources = noSignSpillSources(signs);
    expect(sources).toHaveLength(signs.length);
    sources.forEach((source, index) => {
      expect(source.x).toBe(signs[index].x);
      expect(source.y).toBe(0.1);
      const color = new THREE.Color(signs[index].color);
      // The board's hue, scaled: the channels keep their order.
      expect(Math.sign(source.r - source.g)).toBe(Math.sign(color.r - color.g));
    });
  });
});

describe('board pillars', () => {
  const sign = { x: 0, z: 0, yaw: 0, color: 0xff2d95, poster: 0, seed: 0.5 };

  it('stands two pillars a board, one at each end of the panel', () => {
    const batch = createNoSigns([sign]);
    const posts = batch.group.getObjectByName('world:no-signs:posts') as THREE.InstancedMesh;
    expect(posts.count).toBe(2);
    const a = new THREE.Matrix4();
    const b = new THREE.Matrix4();
    posts.getMatrixAt(0, a);
    posts.getMatrixAt(1, b);
    const left = new THREE.Vector3().setFromMatrixPosition(a);
    const right = new THREE.Vector3().setFromMatrixPosition(b);
    expect(left.x).toBeCloseTo(-right.x, 5);
    expect(Math.abs(left.x)).toBeGreaterThan(1.29);
  });
});
