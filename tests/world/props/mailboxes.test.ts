import { describe, expect, it } from 'vitest';
import { MAILBOX_SPACING, generateMailboxes, mappedMailboxes } from '@/world/props/mailboxes';
import { PavementOccupancy } from '@/world/props/pavementOccupancy';
import { normalizeMapLibreFeatures } from '@/world/providers/maplibreProvider';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

const straight = (kind: string, length = 3000, width = 8, id = `road:${kind}`): WorldRoad => ({
  id, kind, width,
  points: [{ x: 0, z: 0 }, { x: length, z: 0 }],
});

describe('generateMailboxes', () => {
  it('stands no box beside a stretch of road lifted off the ground', () => {
    const road: WorldRoad = { id: 'ramp', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 0, z: 1800 }] };
    expect(generateMailboxes([road]).some((box) => box.z > 500 && box.z < 1200)).toBe(true);
    const lifted = generateMailboxes([road], undefined, [], [], (_road, along) => along > 500 && along < 1200);
    expect(lifted.length).toBeGreaterThan(0);
    expect(lifted.some((box) => box.z > 500 && box.z < 1200)).toBe(false);
  });

  it('places boxes at a fixed spacing, offset a third of a spacing from the road start', () => {
    const boxes = generateMailboxes([straight('residential')]);
    expect(boxes.length).toBeGreaterThan(1);
    for (const [index, box] of boxes.entries()) {
      expect(box.x).toBeCloseTo(MAILBOX_SPACING / 3 + index * MAILBOX_SPACING);
    }
  });

  it('keeps every box on one kerb of a given road, clear of the paved width', () => {
    const boxes = generateMailboxes([straight('residential')]);
    const side = Math.sign(boxes[0].z);
    for (const box of boxes) {
      expect(Math.sign(box.z)).toBe(side);
      expect(Math.abs(box.z)).toBeGreaterThan(4);
    }
  });

  it('turns the slot away from the carriageway', () => {
    const boxes = generateMailboxes([straight('residential')]);
    for (const box of boxes) {
      // Local +Z rotated by yaw is where the slot looks: away from the centerline.
      expect(Math.sign(Math.cos(box.yaw))).toBe(Math.sign(box.z));
      // And square to the kerb rather than along it.
      expect(Math.sin(box.yaw)).toBeCloseTo(0);
    }
  });

  it('picks a kerb from the road id, so a rebuild never moves a box across the street', () => {
    const first = generateMailboxes([straight('residential', 3000, 8, 'alpha')]);
    expect(generateMailboxes([straight('residential', 3000, 8, 'alpha')])).toEqual(first);
    const sides = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) =>
      Math.sign(generateMailboxes([straight('residential', 3000, 8, id)])[0].z));
    expect(new Set(sides).size).toBe(2);
  });

  it('skips road kinds nobody walks a postal round along', () => {
    for (const kind of ['footway', 'cycleway', 'motorway', 'trunk', 'primary', 'secondary']) {
      expect(generateMailboxes([straight(kind)])).toHaveLength(0);
    }
  });

  it('skips roads too short to be part of a round', () => {
    expect(generateMailboxes([straight('residential', 120)])).toHaveLength(0);
  });

  it('rejects a placement that lands on another road', () => {
    const street = straight('residential');
    const first = generateMailboxes([street])[0];
    const crossing: WorldRoad = {
      id: 'crossing', kind: 'tertiary', width: 30,
      points: [{ x: first.x, z: -60 }, { x: first.x, z: 60 }],
    };
    const boxes = generateMailboxes([street, crossing]);
    expect(boxes.some((box) => box.x === first.x && box.z === first.z)).toBe(false);
  });

  it('rejects a placement whose spot reaches into a building footprint', () => {
    const street = straight('residential');
    const first = generateMailboxes([street])[0];
    const reaching: WorldBuilding = {
      id: 'blocker', height: 6, properties: {},
      rings: [[
        { x: first.x - 3, z: first.z - 3 }, { x: first.x + 3, z: first.z - 3 },
        { x: first.x + 3, z: first.z + 3 }, { x: first.x - 3, z: first.z + 3 },
      ]],
    };
    const boxes = generateMailboxes([street], undefined, [reaching]);
    expect(boxes.some((box) => box.x === first.x && box.z === first.z)).toBe(false);
    expect(generateMailboxes([street]).some((box) => box.x === first.x && box.z === first.z)).toBe(true);
  });

  it('carries spacing across a multi-segment road', () => {
    const road: WorldRoad = {
      id: 'bend', kind: 'unclassified', width: 8,
      points: [{ x: 0, z: 0 }, { x: 800, z: 0 }, { x: 800, z: 800 }],
    };
    const boxes = generateMailboxes([road]);
    expect(boxes).toHaveLength(Math.floor((1600 - MAILBOX_SPACING / 3) / MAILBOX_SPACING) + 1);
  });

  it('keeps boxes apart from each other and out of whatever already stands there', () => {
    const street = straight('residential');
    const plain = generateMailboxes([street]);
    // A shelter where the first box would go: pushed to the next spacing, not planted in it.
    const sheltered = new PavementOccupancy();
    sheltered.occupy(plain[0].x, plain[0].z, 0.85, 'shelter');
    const avoided = generateMailboxes([street], sheltered);
    expect(avoided.some((box) => box.x === plain[0].x)).toBe(false);
    expect(avoided.length).toBe(plain.length - 1);
    // Beside the shelter rather than in it is fine: a post box by a bus stop is a real
    // street, and only something the box would stand inside stops it.
    const beside = new PavementOccupancy();
    beside.occupy(plain[0].x + 4, plain[0].z, 0.85, 'shelter');
    expect(generateMailboxes([street], beside)).toEqual(plain);
    // A surveyed box keeps a generated one its whole separation away, not just out of it.
    const surveyed = new PavementOccupancy();
    surveyed.occupy(plain[0].x + 25, plain[0].z, 0.35, 'post_box');
    expect(generateMailboxes([street], surveyed).some((box) => box.x === plain[0].x)).toBe(false);

    // Two roads crossing at a shallow angle would otherwise each drop a box at the
    // junction, a couple of meters apart.
    const parallel: WorldRoad = {
      id: 'parallel', kind: 'residential', width: 8,
      points: [{ x: 0, z: 12 }, { x: 3000, z: 12 }],
    };
    const crowded = generateMailboxes([street, parallel]);
    expect(crowded.length).toBeGreaterThan(1);
    for (let i = 0; i < crowded.length; i += 1) {
      for (let j = i + 1; j < crowded.length; j += 1) {
        expect(Math.hypot(crowded[i].x - crowded[j].x, crowded[i].z - crowded[j].z)).toBeGreaterThan(30);
      }
    }
  });

  it('ignores degenerate roads', () => {
    expect(generateMailboxes([{ id: 'a', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }] }])).toHaveLength(0);
    expect(generateMailboxes([{ id: 'b', kind: 'residential', width: 8, points: [] }])).toHaveLength(0);
  });

  it('serves OpenMapTiles\' `minor` streets exactly like the OSM residential ones they are', () => {
    // The live provider takes kinds from OMT classes, which fold residential,
    // unclassified and living_street into `minor` — the class nearly every street in
    // the real world arrives as.
    const residential = generateMailboxes([straight('residential', 3000, 8, 'same-id')]);
    expect(residential.length).toBeGreaterThan(1);
    expect(generateMailboxes([straight('minor', 3000, 8, 'same-id')])).toEqual(residential);
    // And the provider's own fallback for a way with no class at all.
    expect(generateMailboxes([straight('street', 3000, 8, 'same-id')])).toEqual(residential);
  });

  it('finds streets for boxes in real OpenMapTiles data', () => {
    // A 600m `minor` way as the transportation layer delivers it, through the same
    // normalizer the game uses: the generator used to see a kind it did not know.
    const origin = { lng: 18.16, lat: 59.31 };
    const world = normalizeMapLibreFeatures([{
      layer: 'transportation',
      id: 7,
      tile: '14/9337/4711',
      properties: { class: 'minor' },
      geometry: { type: 'LineString', coordinates: [[18.16, 59.31], [18.1705, 59.31]] },
    }], origin);
    expect(world.roads).toHaveLength(1);
    expect(world.roads[0].kind).toBe('minor');
    expect(generateMailboxes(world.roads).length).toBeGreaterThan(0);
  });

  it('puts no box beside a bridge or a tunnel', () => {
    for (const structure of ['bridge', 'tunnel'] as const) {
      expect(generateMailboxes([{ ...straight('residential'), structure, layer: structure === 'bridge' ? 1 : -1 }]))
        .toHaveLength(0);
    }
  });

  it('plants no box in water beside the street', () => {
    const street = straight('residential', 3000, 8, 'shore');
    const plain = generateMailboxes([street]);
    const side = Math.sign(plain[0].z);
    // The water starts a metre past the kerb, on the side this street's boxes stand.
    const near = side * 5;
    const lake: WorldArea = {
      id: 'lake', kind: 'water',
      rings: [[{ x: -100, z: near }, { x: 3100, z: near }, { x: 3100, z: side * 300 }, { x: -100, z: side * 300 }]],
    };
    const wet = generateMailboxes([street], undefined, [], [lake]);
    expect(plain.length).toBeGreaterThan(0);
    expect(wet).toHaveLength(0);
  });
});

describe('mappedMailboxes', () => {
  it('keeps the surveyed position and turns the slot away from the nearest road', () => {
    const road = straight('residential', 1000);
    const [north, south] = mappedMailboxes([{ x: 200, z: 9 }, { x: 400, z: -9 }], [road]);
    expect(north).toMatchObject({ x: 200, z: 9 });
    expect(Math.cos(north.yaw)).toBeGreaterThan(0.99);
    expect(Math.cos(south.yaw)).toBeLessThan(-0.99);
  });

  it('takes its facing from the closest road, not the first one', () => {
    const far = straight('residential', 1000, 8, 'far');
    const near: WorldRoad = {
      id: 'near', kind: 'residential', width: 8,
      points: [{ x: 0, z: 200 }, { x: 1000, z: 200 }],
    };
    const [box] = mappedMailboxes([{ x: 500, z: 190 }], [far, near]);
    // Nearer to `near` (10m) than to `far` (190m), so the slot looks toward -Z.
    expect(Math.cos(box.yaw)).toBeLessThan(-0.99);
  });

  it('falls back to yaw 0 rather than dropping a box with no road near it', () => {
    expect(mappedMailboxes([{ x: 5, z: 5 }], [])).toEqual([{ x: 5, z: 5, yaw: 0 }]);
    const onCenterline = mappedMailboxes([{ x: 100, z: 0 }], [straight('residential', 1000)]);
    expect(onCenterline[0].yaw).toBe(0);
  });

  it('ignores degenerate roads when choosing a facing', () => {
    const boxes = mappedMailboxes([{ x: 5, z: 5 }], [
      { id: 'a', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }] },
      { id: 'b', kind: 'residential', width: 8, points: [{ x: 1, z: 1 }, { x: 1, z: 1 }] },
    ]);
    expect(boxes).toEqual([{ x: 5, z: 5, yaw: 0 }]);
  });
});
