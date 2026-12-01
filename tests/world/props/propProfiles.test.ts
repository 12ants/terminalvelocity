import { describe, expect, it } from 'vitest';
import {
  benchColliders,
  busStopColliders,
  mailboxColliders,
  noSignColliders,
  propHitColliders,
  propProfile,
  streetLightColliders,
  trafficSignalColliders,
  treeColliders,
} from '@/world/props/propProfiles';
import {
  SHELTER_BENCH_DEPTH,
  SHELTER_BENCH_LENGTH,
  SHELTER_BENCH_Z,
  SHELTER_DEPTH,
  SHELTER_SEAT_HEIGHT,
  SHELTER_WALL_TOP,
  SHELTER_WIDTH,
} from '@/world/roads/busStops';

/** Momentum a 1250kg car carries at `speed`, which is what anchor strengths are read
 * against — see the calibration note in propProfiles.ts. */
function carImpulseAt(speed: number): number {
  return 1250 * speed;
}

describe('propProfile', () => {
  it('scales mass with the object\'s own size', () => {
    const small = propProfile('tree', treeColliders(7));
    const large = propProfile('tree', treeColliders(19));
    expect(large.mass).toBeGreaterThan(small.mass * 4);
  });

  it('gives a mature tree a plausible mass', () => {
    const mass = propProfile('tree', treeColliders(15)).mass;
    expect(mass).toBeGreaterThan(300);
    expect(mass).toBeLessThan(1_500);
  });

  it('never returns a zero or negative mass', () => {
    expect(propProfile('small-furniture', []).mass).toBeGreaterThan(0);
  });
});

describe('propHitColliders', () => {
  it('widens a lamp column to a 60cm square without changing its height', () => {
    const drawn = streetLightColliders(8);
    const hit = propHitColliders('street-light', drawn);
    const shape = hit[0].shape;
    const drawnShape = drawn[0].shape;
    if (shape.kind !== 'box' || drawnShape.kind !== 'box') throw new Error('expected boxes');
    expect(shape.halfExtents.x).toBeCloseTo(0.3);
    expect(shape.halfExtents.z).toBeCloseTo(0.3);
    expect(shape.halfExtents.y).toBeCloseTo(drawnShape.halfExtents.y);
    expect(hit[0].offset.equals(drawn[0].offset)).toBe(true);
  });

  it('leaves the drawn colliders, and so the mass, as they were', () => {
    const drawn = streetLightColliders(8);
    const before = propProfile('street-light', drawn).mass;
    propHitColliders('street-light', drawn);
    expect(propProfile('street-light', drawn).mass).toBe(before);
    const shape = drawn[0].shape;
    expect(shape.kind === 'box' && shape.halfExtents.x).toBeCloseTo(0.09);
  });

  it('keeps a shelter at its own size', () => {
    const drawn = busStopColliders();
    expect(propHitColliders('bus-stop', drawn)).toBe(drawn);
  });
});

describe('anchor strengths', () => {
  it('lets a car at town speed take out a lamp post but not a mature pine', () => {
    const lamp = propProfile('street-light', streetLightColliders());
    const pine = propProfile('tree', treeColliders(17));
    expect(carImpulseAt(9)).toBeGreaterThan(lamp.anchorImpulse);
    expect(carImpulseAt(9)).toBeLessThan(pine.anchorImpulse);
  });

  it('holds a sapling down at walking pace despite it weighing very little', () => {
    const sapling = propProfile('tree', treeColliders(5));
    // The floor is what stops a light object being torn out by a nudge; without it this
    // would come loose at well under a metre per second.
    expect(sapling.anchorImpulse).toBeGreaterThan(carImpulseAt(3));
  });

  it('orders the street furniture the way their fixings do', () => {
    const bench = propProfile('bench', benchColliders());
    const mailbox = propProfile('mailbox', mailboxColliders());
    const signal = propProfile('traffic-signal', trafficSignalColliders());
    const shelter = propProfile('bus-stop', busStopColliders());
    expect(bench.anchorImpulse).toBeLessThan(mailbox.anchorImpulse);
    expect(mailbox.anchorImpulse).toBeLessThan(signal.anchorImpulse);
    expect(signal.anchorImpulse).toBeLessThan(shelter.anchorImpulse);
  });

  it('lets a car at 30 km/h take a lit board down, but not at the speed that fells a lamp', () => {
    const board = propProfile('no-sign', noSignColliders());
    const lamp = propProfile('street-light', streetLightColliders());
    expect(board.mass).toBeGreaterThan(300);
    expect(board.mass).toBeLessThan(600);
    expect(board.anchorImpulse).toBeGreaterThan(lamp.anchorImpulse);
    expect(carImpulseAt(9)).toBeGreaterThan(board.anchorImpulse);
    expect(carImpulseAt(6)).toBeLessThan(board.anchorImpulse);
  });

  it('lets a walking person shift a bench but nothing bolted down', () => {
    const person = 80 * 6.4;
    expect(person).toBeLessThan(propProfile('mailbox', mailboxColliders()).anchorImpulse);
    expect(person).toBeLessThan(propProfile('street-light', streetLightColliders()).anchorImpulse);
  });
});

describe('collision frames', () => {
  it('stands every prop on the ground rather than through it', () => {
    const frames = [
      treeColliders(12),
      streetLightColliders(),
      trafficSignalColliders(),
      mailboxColliders(),
      busStopColliders(),
      benchColliders(),
    ];
    for (const colliders of frames) {
      for (const item of colliders) {
        const half = item.shape.kind === 'box' ? item.shape.halfExtents.y : item.shape.radius;
        expect(item.offset.y - half).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });

  it('puts a traffic signal\'s housing high on its pole, where its mass belongs', () => {
    const [pole, housing] = trafficSignalColliders();
    expect(housing.offset.y).toBeGreaterThan(pole.offset.y);
    expect(housing.shape.kind === 'box' && housing.shape.halfExtents.x)
      .toBeGreaterThan(pole.shape.kind === 'box' ? pole.shape.halfExtents.x : 0);
  });

  describe('bus shelter', () => {
    /** Each collider's axis-aligned extent in the shelter's own frame. */
    const extents = () => busStopColliders().map((item) => {
      if (item.shape.kind !== 'box') throw new Error('shelter colliders are boxes');
      const half = item.shape.halfExtents;
      return {
        minX: item.offset.x - half.x, maxX: item.offset.x + half.x,
        minY: item.offset.y - half.y, maxY: item.offset.y + half.y,
        minZ: item.offset.z - half.z, maxZ: item.offset.z + half.z,
      };
    });
    const overlaps = (
      a: ReturnType<typeof extents>[number],
      b: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number },
    ) => a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY && a.minZ < b.maxZ && a.maxZ > b.minZ;

    it('stands its end walls where the drawn glass ends are', () => {
      const ends = extents().filter((box) => box.maxX - box.minX < 0.5 && box.maxY > 2);
      expect(ends).toHaveLength(2);
      expect(ends.map((box) => (box.minX + box.maxX) / 2).sort((a, b) => a - b))
        .toEqual([-SHELTER_WIDTH / 2, SHELTER_WIDTH / 2]);
      for (const box of ends) {
        expect(box.maxZ - box.minZ).toBeCloseTo(SHELTER_DEPTH);
        expect(box.maxY).toBeCloseTo(SHELTER_WALL_TOP);
      }
    });

    it('closes the back, where the back glass is', () => {
      const back = extents().find((box) => box.maxX - box.minX > SHELTER_WIDTH * 0.9 && box.maxY > 2 && box.maxZ - box.minZ < 0.5);
      expect(back).toBeDefined();
      expect((back!.minZ + back!.maxZ) / 2).toBeCloseTo(-SHELTER_DEPTH / 2);
    });

    it('roofs the whole drawn roof, at the height it springs from', () => {
      const roof = extents().find((box) => box.minY > 2);
      expect(roof).toBeDefined();
      expect(roof!.maxX - roof!.minX).toBeGreaterThanOrEqual(SHELTER_WIDTH);
      expect((roof!.minY + roof!.maxY) / 2).toBeCloseTo(SHELTER_WALL_TOP);
    });

    it('runs no wall through the bench, and gives the bench a seat of its own', () => {
      const bench = {
        minX: -SHELTER_BENCH_LENGTH / 2, maxX: SHELTER_BENCH_LENGTH / 2,
        minY: SHELTER_SEAT_HEIGHT - 0.04, maxY: SHELTER_SEAT_HEIGHT + 0.04,
        minZ: SHELTER_BENCH_Z - SHELTER_BENCH_DEPTH / 2, maxZ: SHELTER_BENCH_Z + SHELTER_BENCH_DEPTH / 2,
      };
      const touching = extents().filter((box) => overlaps(box, bench));
      // Exactly one collider meets the bench: the seat, and it covers it.
      expect(touching).toHaveLength(1);
      const [seat] = touching;
      expect(seat.maxY).toBeCloseTo(bench.maxY);
      expect(seat.minX).toBeCloseTo(bench.minX);
      expect(seat.maxX).toBeCloseTo(bench.maxX);
    });

    it('leaves the open side open', () => {
      const front = { minX: -1.9, maxX: 1.9, minY: 0.6, maxY: 2.2, minZ: SHELTER_DEPTH / 2 - 0.2, maxZ: SHELTER_DEPTH / 2 + 0.2 };
      expect(extents().filter((box) => overlaps(box, front))).toHaveLength(0);
    });
  });

  it('models a tree as a trunk with the canopy\'s mass above it', () => {
    const [trunk, crown] = treeColliders(20);
    expect(crown.offset.y).toBeGreaterThan(trunk.offset.y);
    // The crown collider is the trunk continuing, not the silhouette: modelling the
    // canopy at its drawn width would make a spruce weigh twenty tonnes.
    expect(crown.shape.kind === 'box' && crown.shape.halfExtents.x).toBeLessThan(0.3);
  });
});
