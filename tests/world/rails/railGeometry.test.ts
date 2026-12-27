import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BED_HEIGHT, buildRailGeometry, createRailMaterial, railHeadLift, SLEEPER_SPACING, type RailGeometryContext } from '@/world/rails/railGeometry';
import { railAsRoad, railCorridorWidth, railGauge } from '@/world/rails/railStyle';
import { buildRoadElevationProfiles } from '@/world/roads/roadElevationProfile';
import { LAMP_HALO_RENDER_ORDER } from '@/world/props/lampHalos';
import { EMBEDDED_RAIL_RENDER_ORDER, roadMeshRenderOrder } from '@/world/roads/roadStyle';
import { ElevationSampler } from '@/world/terrain/elevation';
import type { WorldRailway } from '@/world/types';

const line = (kind = 'rail', patch: Partial<WorldRailway> = {}): WorldRailway => ({
  id: `line-${kind}`, kind, points: [{ x: 0, z: 0 }, { x: 0, z: 100 }], ...patch,
});

const flat = (patch: Partial<RailGeometryContext> = {}): RailGeometryContext => ({
  profileOf: () => undefined,
  groundAt: () => 0,
  onCarriageway: () => false,
  skip: () => false,
  detail: { x: 0, z: 50, radius: 1000 },
  ...patch,
});

const box = (geometry: THREE.BufferGeometry) => {
  geometry.computeBoundingBox();
  return geometry.boundingBox!;
};

/** Each triangle's centroid. */
const centroids = (geometry: THREE.BufferGeometry) => {
  const position = geometry.getAttribute('position');
  const result: THREE.Vector3[] = [];
  for (let at = 0; at < position.count; at += 3) {
    result.push(new THREE.Vector3(
      (position.getX(at) + position.getX(at + 1) + position.getX(at + 2)) / 3,
      (position.getY(at) + position.getY(at + 1) + position.getY(at + 2)) / 3,
      (position.getZ(at) + position.getZ(at + 1) + position.getZ(at + 2)) / 3,
    ));
  }
  return result;
};

/** Ground on a grid of 3 m, up and down along z by up to half a metre from row to row. */
const bumpy = () => {
  const [columns, rows] = [10, 45];
  const heights = Float32Array.from({ length: columns * rows }, (_, at) => Math.sin(Math.floor(at / columns) * 2.1) / 4);
  return new ElevationSampler({ minX: -15, minZ: -15, cellSize: 3, columns, rows, heights }, 1);
};

describe('buildRailGeometry', () => {
  it('lays a ballast bed as wide as the corridor on the ground', () => {
    const built = buildRailGeometry([line()], flat());
    const bed = box(built.bed!);
    expect(bed.max.x).toBeCloseTo(railCorridorWidth('rail') / 2, 3);
    expect(bed.min.x).toBeCloseTo(-railCorridorWidth('rail') / 2, 3);
    expect(bed.max.y).toBeCloseTo(BED_HEIGHT, 3);
    expect(bed.min.y).toBeCloseTo(0, 3);
  });

  it('runs two rails the gauge apart, on the sleepers', () => {
    const built = buildRailGeometry([line()], flat());
    const position = built.rails!.getAttribute('position');
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      expect(Math.abs(Math.abs(position.getX(vertex)) - railGauge('rail') / 2)).toBeLessThan(0.06);
      expect(position.getY(vertex)).toBeGreaterThan(BED_HEIGHT);
    }
  });

  it('spaces sleepers along the line within the detail reach only', () => {
    const all = buildRailGeometry([line()], flat()).sleepers;
    expect(Math.abs(all.length - 100 / SLEEPER_SPACING)).toBeLessThanOrEqual(1);
    const near = buildRailGeometry([line()], flat({ detail: { x: 0, z: 0, radius: 20 } })).sleepers;
    expect(near.length).toBeLessThan(40);
    for (const sleeper of near) expect(sleeper.z).toBeLessThanOrEqual(20);
  });

  it('draws only a flat strip of bed past the detail reach', () => {
    // Every line in range drawn as full track was more triangles than every road in range.
    const built = buildRailGeometry([line()], flat({ detail: { x: 0, z: 0, radius: 20 } }));
    expect(box(built.rails!).max.z).toBeLessThanOrEqual(24);
    expect(box(built.bed!).max.z).toBeCloseTo(100, 3);
    const far = centroids(built.bed!).filter((centre) => centre.z > 30);
    expect(far.length).toBeGreaterThan(0);
    // One flat quad per stretch out there, not a top and two slopes.
    const near = centroids(built.bed!).filter((centre) => centre.z < 16);
    expect(far.length / 80).toBeLessThan(near.length / 16);
  });

  it('draws the bed and decks alone, or the rails and sleepers alone, when asked', () => {
    const bedOnly = buildRailGeometry([line()], flat({ draw: 'bed' }));
    expect(bedOnly.bed).not.toBeNull();
    expect(bedOnly.rails).toBeNull();
    expect(bedOnly.sleepers).toHaveLength(0);
    const detailOnly = buildRailGeometry([line(), line('tram', { id: 'tram', points: [{ x: 50, z: 0 }, { x: 50, z: 100 }] })], flat({ draw: 'detail' }));
    expect(detailOnly.bed).toBeNull();
    expect(detailOnly.decks).toBeNull();
    expect(detailOnly.rails).not.toBeNull();
    expect(detailOnly.embedded).not.toBeNull();
    expect(detailOnly.sleepers.length).toBeGreaterThan(100);
  });

  it('tells how far over the line\'s base the rail head stands, as the track is built', () => {
    // What a train's wheels stand on: the top of the rails drawn, on a bed or in the street.
    expect(railHeadLift('rail')).toBeCloseTo(box(buildRailGeometry([line()], flat()).rails!).max.y, 6);
    expect(railHeadLift('tram')).toBeCloseTo(box(buildRailGeometry([line('tram')], flat()).embedded!).max.y, 6);
  });

  it('sets a tram\'s rails into the street, with no bed or sleepers', () => {
    const built = buildRailGeometry([line('tram')], flat());
    expect(built.bed).toBeNull();
    expect(built.sleepers).toHaveLength(0);
    expect(built.embedded).not.toBeNull();
    expect(box(built.embedded!).max.y).toBeLessThan(0.1);
  });

  it('lays set rails on the street\'s own top and on every rise of the ground, a deck\'s left as they are', () => {
    // Rises between two stations, which a rail laid straight went under.
    const sampler = bumpy();
    const streetTop = (_x: number, z: number) => (z > 60 ? { height: 6, onGround: false } : { height: sampler.heightAt(0, z) + 0.042, onGround: true });
    const { embedded } = buildRailGeometry([line('tram')], flat({ groundAt: (x, z) => sampler.heightAt(x, z), streetTop, lattice: { sampler } }));
    const mesh = new THREE.Mesh(embedded!);
    mesh.material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const over = (z: number) => {
      const hit = new THREE.Raycaster(new THREE.Vector3(railGauge('tram') / 2, 20, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh)[0];
      return hit.point.y - streetTop(0, z).height;
    };
    for (let z = 1.3; z < 50; z += 2.7) expect(over(z)).toBeCloseTo(0.012, 3);
    expect(over(80)).toBeCloseTo(0.012, 3);
  });

  it('draws set rails with the streets, so that the render order lays them over the asphalt', () => {
    const material = createRailMaterial('embedded');
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    for (const key of ['path', 'highway', 'paint'] as const) {
      for (const elevated of [false, true]) expect(EMBEDDED_RAIL_RENDER_ORDER).toBeGreaterThan(roadMeshRenderOrder(key, elevated));
    }
    expect(EMBEDDED_RAIL_RENDER_ORDER).toBeGreaterThan(roadMeshRenderOrder('minor', false, false, true));
    expect(EMBEDDED_RAIL_RENDER_ORDER).toBeLessThan(LAMP_HALO_RENDER_ORDER - 0.75);
  });

  it('stops the bed and sleepers at a level crossing and sets the rails into the road', () => {
    const built = buildRailGeometry([line()], flat({ onCarriageway: (_x, z) => z > 40 && z < 50 }));
    for (const centre of centroids(built.bed!)) expect(centre.z > 41 && centre.z < 49).toBe(false);
    for (const sleeper of built.sleepers) expect(sleeper.z > 40 && sleeper.z < 50).toBe(false);
    expect(built.embedded).not.toBeNull();
    const embedded = box(built.embedded!);
    expect(embedded.min.z).toBeGreaterThanOrEqual(38);
    expect(embedded.max.z).toBeLessThanOrEqual(52);
  });

  it('stands a line lifted over a street on a deck', () => {
    const rail = line('rail', { structure: 'bridge', points: [{ x: 0, z: -100 }, { x: 0, z: 0 }, { x: 0, z: 100 }] });
    const street = { id: 'street', kind: 'primary', width: 8, points: [{ x: -50, z: 0 }, { x: 50, z: 0 }] };
    const profiles = buildRoadElevationProfiles([railAsRoad(rail), street], []);
    const built = buildRailGeometry([rail], flat({ profileOf: (r) => profiles.get(r.id) }));
    expect(built.decks).not.toBeNull();
    expect(built.deckSpans.length).toBeGreaterThan(0);
    const span = built.deckSpans[0];
    // Over the street, high enough to clear it.
    const overStreet = span.points.findIndex((point) => Math.abs(point.z) < 2.5);
    expect(overStreet).toBeGreaterThanOrEqual(0);
    expect(span.elevations[overStreet]).toBeGreaterThan(4.5);
    const underStreetSpan = centroids(built.decks!).filter((centre) => Math.abs(centre.z) < 2);
    expect(underStreetSpan.length).toBeGreaterThan(0);
    for (const centre of underStreetSpan) expect(centre.y).toBeGreaterThan(3.5);
  });

  it('draws nothing of a line where it is skipped, as inside a tunnel', () => {
    const built = buildRailGeometry([line()], flat({ skip: (_rail, _x, z) => z > 50 }));
    expect(box(built.bed!).max.z).toBeLessThanOrEqual(52);
    expect(box(built.rails!).max.z).toBeLessThanOrEqual(52);
  });

  it('emits tram embedded rails in the bed pass across full reach and extends steel rails to railReach', () => {
    const tramSurface = buildRailGeometry([line('tram', { points: [{ x: 0, z: 0 }, { x: 0, z: 900 }] })], flat({
      draw: 'bed',
      detail: { x: 0, z: 0, radius: 100 },
    }));
    expect(tramSurface.bed).toBeNull();
    expect(tramSurface.embedded).not.toBeNull();
    expect(box(tramSurface.embedded!).max.z).toBeCloseTo(900, 0);

    const railDetail = buildRailGeometry([line('rail', { points: [{ x: 0, z: 0 }, { x: 0, z: 500 }] })], flat({
      draw: 'detail',
      detail: { x: 0, z: 0, radius: 100 },
      railReach: 300,
    }));
    expect(box(railDetail.rails!).max.z).toBeGreaterThan(290);
    expect(Math.max(...railDetail.sleepers.map((s) => s.z))).toBeLessThanOrEqual(100);
  });
});
