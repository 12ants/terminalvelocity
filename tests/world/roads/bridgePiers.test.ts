import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createThreeWorld } from '@/world/threeWorld';
import type { WorldData } from '@/world/types';
import {
  CHANNEL_WIDTH, PIER_MIN_CLEARANCE, PIER_SPACING, PIER_SPACING_HIGH, placeBridgePiers, pierColumnRadius, pierSpacingFor, type PierContext,
} from '@/world/roads/bridgePiers';

/** A deck running north along x = 0 from z = 0 to z = `length`, `height` up its whole way. */
const deck = (length: number, height: number) => ({
  points: [{ x: 0, z: 0 }, { x: 0, z: length }],
  elevations: [height, height],
  thickness: [0.4, 0.4],
});

const dryFlat: PierContext = { groundAt: () => 0, isWater: () => false, isClear: () => true };

describe('placeBridgePiers', () => {
  it('spreads piers evenly under a long deck, none at its ends', () => {
    const { points, elevations, thickness } = deck(120, 6);
    const piers = placeBridgePiers(points, elevations, thickness, 8, dryFlat);
    // 120m in five spans of 24m.
    expect(piers.map((pier) => pier.z)).toEqual([24, 48, 72, 96]);
    for (const pier of piers) {
      expect(pier.x).toBeCloseTo(0, 9);
      // The cap meets the deck's underside.
      expect(pier.capY).toBeCloseTo(6 - 0.4, 9);
      expect(pier.columns).toHaveLength(1);
    }
  });

  it('leaves a short span to its abutments, and a deck barely off the ground with none', () => {
    expect(placeBridgePiers(deck(30, 6).points, deck(30, 6).elevations, deck(30, 6).thickness, 8, dryFlat)).toEqual([]);
    const low = deck(120, PIER_MIN_CLEARANCE + 0.4 - 0.1);
    expect(placeBridgePiers(low.points, low.elevations, low.thickness, 8, dryFlat)).toEqual([]);
  });

  it('stands piers only where the deck is clear of the ground, between where it meets it', () => {
    // A ramp up from the ground at z = 0 to 6m at z = 60, then level to z = 160.
    const points = [{ x: 0, z: 0 }, { x: 0, z: 60 }, { x: 0, z: 160 }];
    const piers = placeBridgePiers(points, [0.4, 6, 6], [0.4, 0.4, 0.4], 8, dryFlat);
    expect(piers.length).toBeGreaterThan(3);
    for (const pier of piers) expect(pier.capY - PIER_MIN_CLEARANCE).toBeGreaterThanOrEqual(0);
  });

  it('never stands a column on the carriageway the deck crosses, moving the pier off it instead', () => {
    // A road crossing under at z = 48, 8m wide: the pier due there moves past its kerb.
    const road: PierContext = { ...dryFlat, isClear: (_x, z, radius) => Math.abs(z - 48) >= 4 + radius };
    const { points, elevations, thickness } = deck(120, 6);
    const piers = placeBridgePiers(points, elevations, thickness, 8, road);
    expect(piers).toHaveLength(4);
    for (const pier of piers) expect(Math.abs(pier.z - 48)).toBeGreaterThanOrEqual(4 + pier.columnRadius);
    // Under a road wider than the pier can move, the pier is left out.
    const wide: PierContext = { ...dryFlat, isClear: (_x, z) => Math.abs(z - 48) > 20 };
    expect(placeBridgePiers(points, elevations, thickness, 8, wide).map((pier) => pier.z)).toEqual([24, 72, 96]);
  });

  it('keeps the middle of the water open and lets piers flank it', () => {
    // Water from z = 20 to z = 140: a 120m crossing, its middle 40m the channel.
    const water: PierContext = { ...dryFlat, isWater: (_x, z) => z >= 20 && z <= 140 };
    const { points, elevations, thickness } = deck(160, 6);
    const piers = placeBridgePiers(points, elevations, thickness, 8, water);
    expect(piers.length).toBeGreaterThan(2);
    for (const pier of piers) expect(Math.abs(pier.z - 80)).toBeGreaterThan(CHANNEL_WIDTH / 2);
    // Narrower than the channel, the water is crossed in one span.
    const stream: PierContext = { ...dryFlat, isWater: (_x, z) => z >= 40 && z <= 70 };
    for (const pier of placeBridgePiers(points, elevations, thickness, 8, stream)) {
      expect(pier.z < 40 || pier.z > 70).toBe(true);
    }
  });

  it('stands a wide deck on two or three columns under a cap across it', () => {
    const { points, elevations, thickness } = deck(120, 6);
    const [two] = placeBridgePiers(points, elevations, thickness, 14, dryFlat);
    // Inset 2.1m from each kerb of a 14m deck, either side of a deck running north.
    expect(two.columns.map((column) => column.x)).toEqual([expect.closeTo(4.9, 9), expect.closeTo(-4.9, 9)]);
    expect(two.capHalfWidth).toBeCloseTo(6.7, 9);
    const [three] = placeBridgePiers(points, elevations, thickness, 24, dryFlat);
    expect(three.columns).toHaveLength(3);
    expect(three.columnRadius).toBe(pierColumnRadius(24));
    expect(pierColumnRadius(24)).toBeGreaterThan(pierColumnRadius(8));
  });

  it('stands each column on the ground under it, and keeps a column off ground too close below the deck', () => {
    // A mound under the east half of a wide deck reaching nearly to its underside.
    const mound: PierContext = { ...dryFlat, groundAt: (x) => (x < 0 ? 5.2 : 0) };
    const { points, elevations, thickness } = deck(120, 6);
    expect(placeBridgePiers(points, elevations, thickness, 14, mound)).toEqual([]);
    const bank: PierContext = { ...dryFlat, groundAt: (x) => (x < 0 ? 2 : 0) };
    const [pier] = placeBridgePiers(points, elevations, thickness, 14, bank);
    expect(pier.columns.map((column) => column.footY).sort()).toEqual([0, 2]);
  });

  it('spans further the higher the deck, up to a longest span, on thicker columns', () => {
    const gaps = (height: number) => {
      const { points, elevations, thickness } = deck(600, height);
      const piers = placeBridgePiers(points, elevations, thickness, 8, dryFlat);
      return { gap: piers[1].z - piers[0].z, radius: piers[0].columnRadius };
    };
    expect(gaps(6).gap).toBe(PIER_SPACING);
    expect(gaps(40).gap).toBe(PIER_SPACING_HIGH);
    expect(gaps(40).radius).toBeGreaterThan(gaps(6).radius);
    expect(pierSpacingFor(20)).toBe(40);
  });

  it('lengthens its spans up a ramp', () => {
    const piers = placeBridgePiers([{ x: 0, z: 0 }, { x: 0, z: 600 }], [0.4, 30.4], [0.4, 0.4], 8, dryFlat);
    const spans = piers.slice(1).map((pier, index) => pier.z - piers[index].z);
    expect(spans[0]).toBeLessThan(30);
    expect(spans[spans.length - 1]).toBeGreaterThan(45);
    for (let index = 1; index < spans.length; index += 1) expect(spans[index]).toBeGreaterThanOrEqual(spans[index - 1] - 1);
  });

  it('spaces piers at the spacing it is named for', () => {
    expect(PIER_SPACING).toBe(24);
  });
});

describe('piers in a built world', () => {
  // A 200m primary bridge running north over a street running east at z = 35, which is
  // where one of its piers would otherwise stand.
  const data = (water: WorldData['water'] = []): WorldData => ({
    source: 'maplibre', labels: [], objects: [], buildings: [], parks: [], water,
    roads: [
      { id: 'span', kind: 'primary', width: 8, structure: 'bridge', layer: 1, points: [{ x: 0, z: -100 }, { x: 0, z: 100 }] },
      { id: 'street', kind: 'residential', width: 9, points: [{ x: -80, z: 35 }, { x: 80, z: 35 }] },
    ],
  });
  const columnsOf = (world: ReturnType<typeof createThreeWorld>) => world.getBridgeColliders()
    .filter((collider) => collider.id.startsWith('bridge:span:pier:'));

  it('stands the deck on columns that collide, and keeps every one off the street it crosses', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace(data());
    const columns = columnsOf(world);
    expect(columns.length).toBeGreaterThan(4);
    for (const column of columns) {
      // Clear of the street's kerb (4.5m) by the column's own radius and then some.
      expect(Math.abs(column.position.z - 35)).toBeGreaterThan(4.5 + column.halfExtents.x);
      // Reaching from the ground up toward the deck.
      expect(column.position.y - column.halfExtents.y).toBeLessThan(0.1);
      expect(column.position.y + column.halfExtents.y).toBeGreaterThan(1);
    }
    const drawn = scene.getObjectByName('world:bridge-piers:columns') as THREE.InstancedMesh;
    expect(drawn.count).toBe(columns.length);
    expect(scene.getObjectByName('world:bridge-piers:caps')).toBeDefined();
    world.dispose();
  });

  it('stands a bridge far beyond the building distance on piers too, still off its street', () => {
    // The same bridge and street 560m away: past the building distance (315m under the PS2
    // look), where it used to float and where the lamps' street roads no longer reach, but
    // within what the haze shows at the corner of the widest view.
    const far = (road: WorldData['roads'][number]) => ({ ...road, points: road.points.map((p) => ({ x: p.x + 560, z: p.z })) });
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace({ ...data(), roads: data().roads.map(far) });
    const columns = columnsOf(world);
    expect(columns.length).toBeGreaterThan(4);
    for (const column of columns) expect(Math.abs(column.position.z - 35)).toBeGreaterThan(4.5 + column.halfExtents.x);
    // Drawn in the far batch, which casts no shadow: nothing that far is in the map's reach.
    const batches = scene.getObjectsByProperty('name', 'world:bridge-piers:columns') as THREE.InstancedMesh[];
    expect(batches).toHaveLength(1);
    expect(batches[0].castShadow).toBe(false);
    world.dispose();
  });

  it('keeps the middle of the water it crosses open', () => {
    // A strait from z = 10 to z = 90 under the bridge's north half.
    const strait = { id: 'strait', kind: 'water', rings: [[
      { x: -300, z: 10 }, { x: 300, z: 10 }, { x: 300, z: 90 }, { x: -300, z: 90 },
    ]] };
    const world = createThreeWorld(new THREE.Scene());
    world.replace(data([strait]));
    for (const column of columnsOf(world)) expect(Math.abs(column.position.z - 50)).toBeGreaterThan(CHANNEL_WIDTH / 2);
    world.dispose();
  });
});
