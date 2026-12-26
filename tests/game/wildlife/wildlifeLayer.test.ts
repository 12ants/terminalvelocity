import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createAnimalPose, poseGroundAnimal, poseGull } from '@/game/wildlife/animalPose';
import { buildAnimalShapes } from '@/game/wildlife/animalShapes';
import { createWildlife, WILDLIFE_MOST, writeAnimal, type WildlifeFrame } from '@/game/wildlife/wildlifeLayer';
import type { WildData } from '@/game/wildlife/wildlifeSites';

const square = (minX: number, minZ: number, maxX: number, maxZ: number) => [[
  { x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ },
]];
/** Water to the west, then grass, then wood, in strips. */
const DATA: WildData = {
  roads: [], buildings: [],
  water: [{ id: 'w', kind: 'lake', rings: square(-2000, -2000, -30, 2000) }],
  parks: [
    { id: 'g', kind: 'grass', rings: square(-30, -2000, 120, 2000) },
    { id: 'f', kind: 'wood', rings: square(120, -2000, 2000, 2000) },
  ],
};
const frame = (over: Partial<WildlifeFrame> = {}): WildlifeFrame => ({
  data: DATA, x: 0, z: 0, danger: null, shot: null, night: 0, camera: new THREE.Vector3(0, 3, 0),
  groundAt: () => 1, waterAt: (x) => (x < -30 ? 0 : null), slide: ({ x, z }) => ({ x, z }), ...over,
});
const count = (states: Array<{ kind: string }>, kind: string) => states.filter((each) => each.kind === kind).length;

describe('the animal shapes', () => {
  const shapes = buildAnimalShapes();
  const bounds = (kind: 'gull' | 'deer' | 'fox', pose: (out: ReturnType<typeof createAnimalPose>) => void) => {
    const shape = shapes[kind];
    const out = createAnimalPose(shape);
    pose(out);
    const positions = new Float32Array(shape.positions.length);
    writeAnimal(shape, out, new THREE.Matrix4().makeTranslation(0, out.lift, 0), positions, new Float32Array(positions.length), 0);
    return new THREE.Box3().setFromArray(positions);
  };

  it('are few enough corners for a phone to have written every frame', () => {
    const corners = (['gull', 'deer', 'fox'] as const).reduce((sum, kind) => sum + WILDLIFE_MOST[kind] * shapes[kind].positions.length / 3, 0);
    expect(corners).toBeLessThan(4500);
  });

  it('face outward', () => {
    for (const shape of Object.values(shapes)) {
      const { from, to } = shape.parts[0];
      const middle = new THREE.Vector3(...shape.parts[0].pivot);
      let out = 0;
      for (let k = from; k < to; k += 1) {
        const at = new THREE.Vector3().fromArray(shape.positions, k * 3).sub(middle);
        out += Math.sign(at.dot(new THREE.Vector3().fromArray(shape.normals, k * 3)));
      }
      expect(out / (to - from)).toBeGreaterThan(0.9);
    }
  });

  it('stand on the ground and put their noses to it', () => {
    for (const kind of ['deer', 'fox'] as const) {
      const still = { speed: 0, stride: 0, look: 0, clock: 0, buck: false };
      const up = bounds(kind, (out) => poseGroundAnimal(shapes[kind], kind, { ...still, graze: 0 }, out));
      const down = bounds(kind, (out) => poseGroundAnimal(shapes[kind], kind, { ...still, graze: 1 }, out));
      expect(up.min.y).toBeCloseTo(0, 1);
      expect(down.max.y).toBeLessThan(up.max.y - 0.05);
      expect(down.min.y).toBeGreaterThan(-0.05);
    }
  });

  it('spread their wings to fly and fold them to sit', () => {
    const air = { ashore: true, bank: 0, climb: 0, effort: 0, beat: 0, clock: 0 };
    const flying = bounds('gull', (out) => poseGull(shapes.gull, { ...air, flying: true }, out));
    const sitting = bounds('gull', (out) => poseGull(shapes.gull, { ...air, flying: false }, out));
    expect(flying.max.x - flying.min.x).toBeGreaterThan(1.3);
    expect(sitting.max.x - sitting.min.x).toBeLessThan(0.25);
  });
});

/** Out and about, once the map round the player has been gone through. */
const settled = () => {
  const wildlife = createWildlife();
  for (let k = 0; k < 40; k += 1) wildlife.update(0, 0, frame());
  return wildlife;
};

describe('the animals round the player', () => {
  it('come out by day without foxes, and with them at night', () => {
    const wildlife = settled();
    expect(count(wildlife.states(), 'deer')).toBeGreaterThan(0);
    expect(count(wildlife.states(), 'gull')).toBeGreaterThan(0);
    expect(count(wildlife.states(), 'fox')).toBe(0);
    for (let k = 0; k < 60; k += 1) wildlife.update(0.03, k * 0.03, frame({ night: 1 }));
    expect(count(wildlife.states(), 'fox')).toBeGreaterThan(0);
    for (const kind of ['gull', 'deer', 'fox'] as const) expect(count(wildlife.states(), kind)).toBeLessThanOrEqual(WILDLIFE_MOST[kind]);
    wildlife.dispose();
  });

  it('are drawn as one mesh, each triangle with a name for the inspector', () => {
    const wildlife = settled();
    const mesh = wildlife.group.children[0] as THREE.Mesh;
    const records = mesh.userData.terminalVelocityInspection as Array<{ title: string }>;
    expect(mesh.geometry.drawRange.count).toBe(records.length * 3);
    expect(new Set(records.map(({ title }) => title))).toEqual(new Set(['Herring gull', 'Roe deer']));
    expect([...(mesh.geometry.getAttribute('position').array as Float32Array)].every(Number.isFinite)).toBe(true);
    wildlife.dispose();
  });

  it('leave with the player, and none comes up beside them', () => {
    const wildlife = settled();
    let known = new Set<string>();
    const key = ({ kind, x, z }: { kind: string; x: number; z: number }) => `${kind}${Math.round(x)},${Math.round(z)}`;
    for (let z = 0; z < 900; z += 1) {
      wildlife.update(0, 0, frame({ z, camera: new THREE.Vector3(0, 3, z) }));
      const states = wildlife.states();
      if (known.size) for (const each of states) if (!known.has(key(each))) expect(Math.hypot(each.x, each.z - z)).toBeGreaterThan(70);
      for (const each of states) expect(Math.hypot(each.x, each.z - z)).toBeLessThan(425);
      known = new Set(states.map(key));
    }
    wildlife.dispose();
  });

  it('all run or fly from a shot', () => {
    const wildlife = settled();
    const near = wildlife.states().filter(({ x, z }) => Math.hypot(x, z) < 80).length;
    for (let k = 0; k < 15; k += 1) wildlife.update(0.03, 0, frame({ shot: { x: 0, z: 0 } }));
    const moved = wildlife.states().filter(({ mood }) => mood === 'flee' || mood === 'flying').length;
    expect(near).toBeGreaterThan(0);
    expect(moved).toBeGreaterThanOrEqual(near);
    wildlife.dispose();
  });
});
