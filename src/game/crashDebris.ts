/**
 * The puff a crash throws up: a handful of small bits flying back off whatever was hit,
 * coming down and shrinking away inside a second. Subtle on purpose: it says "that
 * connected" without filling the street with confetti.
 *
 * Every bit is ballistic and a pure function of when it was born and the clock it is drawn
 * at (debrisPose), never stepped, so a dropped frame or a paused game changes nothing
 * about where it is. They stop at the height of the ground the prop stood on instead of
 * colliding with anything: they are gone too soon for a bounce to be seen.
 *
 * One pooled InstancedMesh holds them all, oldest overwritten first, so a pile-up through
 * a row of lamps costs the same one draw as a single post.
 */
import * as THREE from 'three';
import { setInstanceCount } from '@/world/render/instanceCount';

import type { PropKind } from '@/world/props/propProfiles';

/** Bits alive at once, at most. */
export const DEBRIS_POOL = 96;
/** Seconds between two puffs off the same prop: the physics reports a hit every step it
 * lasts, and a car pressed against a tree would otherwise spray it for as long. */
export const DEBRIS_COOLDOWN = 0.4;
/** Bits a puff throws: the fewest for a glancing hit, the most for one at FULL_SPEED that
 * tears the prop loose. */
const MIN_BITS = 4;
const MAX_BITS = 10;
/** A hit that holds throws half the extra bits one that breaks does. */
const HELD_SHARE = 0.5;
/** Closing speed, m/s, at which a puff is as big and as fast as it gets. */
const FULL_SPEED = 15;
/** Below this share of full speed a puff still flies far enough to be seen. */
const MIN_THROW = 0.4;
const LIFE_MIN = 0.6;
const LIFE_MAX = 0.9;
const SIZE_MIN = 0.06;
const SIZE_MAX = 0.14;
/** Share of a bit's life after which it shrinks to nothing, rather than winking out. */
const SHRINK_FROM = 0.6;
const GRAVITY = 9.81;
/** Above the ground the prop stood on that a puff starts at the lowest: a contact found
 * at a kerb's foot would otherwise throw half its bits straight onto the floor. */
const MIN_LIFT = 0.25;

/** What each kind is made of, as the colours its bits are picked from. */
const DEBRIS_COLOURS: Partial<Record<PropKind, readonly number[]>> = {
  // Painted steel, and the odd bit of glass from the lantern.
  'street-light': [0x3a3d40, 0x2c2f31, 0xe8eef0],
  'traffic-signal': [0x23272a, 0x2c2f31, 0xffab1f],
  tree: [0x5a4632, 0x4f7a3a, 0x6b8f45],
  mailbox: [0xf2c230, 0x2c2f31],
  'no-sign': [0x555555, 0xf4f1ea, 0x555555],
  // A railing's kind does not say which look it has: concrete and galvanised steel both.
  railing: [0xa7a59f, 0x9aa0a4, 0x8f8c84],
  'park-fence': [0x2f4538, 0x26382e],
  goal: [0xf4f4f2, 0xdce2e6],
  hoop: [0x3b4248, 0xf2f0ea, 0xd94b26],
  bench: [0x6b4a2f, 0x2c2f31],
};
const DEFAULT_COLOURS: readonly number[] = [0x8d8a84, 0x6f6c66];

/** A hit to puff at: where, which way, how hard, and on what. */
export interface DebrisBurst {
  /** The prop it came off, for DEBRIS_COOLDOWN. */
  key: string;
  kind: PropKind | undefined;
  point: THREE.Vector3;
  /** Unit, from the prop toward what hit it: the way the bits fly back. */
  normal: THREE.Vector3;
  speed: number;
  broke: boolean;
  /** The height of the ground the prop stood on, which the bits come to rest at. */
  floorY: number;
}

/** One bit, as born: everything debrisPose needs to put it anywhere in its life. */
export interface DebrisBit {
  bornAt: number;
  life: number;
  from: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Radians per second about each axis. */
  spin: THREE.Vector3;
  size: number;
  floorY: number;
}

export interface CrashDebris {
  group: THREE.Group;
  /** Throws a puff at `now`, and says how many bits it threw: none inside the prop's
   * cooldown. */
  burst(burst: DebrisBurst, now: number): number;
  /** Draws every live bit where it is at `now`. Once a frame. */
  update(now: number): void;
  dispose(): void;
}

/** Where a bit is at `now`, written into `out`, or null outside its life. */
export function debrisPose(bit: DebrisBit, now: number, out: THREE.Vector3): THREE.Vector3 | null {
  const t = now - bit.bornAt;
  if (t < 0 || t > bit.life) return null;
  out.copy(bit.from).addScaledVector(bit.velocity, t);
  out.y = Math.max(out.y - 0.5 * GRAVITY * t * t, bit.floorY + bit.size / 2);
  return out;
}

export function createCrashDebris({ random = Math.random }: { random?: () => number } = {}): CrashDebris {
  const group = new THREE.Group();
  group.name = 'game:crash-debris';
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0.15 });
  const mesh = new THREE.InstancedMesh(geometry, material, DEBRIS_POOL);
  mesh.name = 'game:crash-debris:bits';
  // A handful of bits anywhere in the street: their bounds are the world's.
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  setInstanceCount(mesh, 0);
  mesh.setColorAt(0, new THREE.Color());
  group.add(mesh);

  const bits: Array<(DebrisBit & { colour: THREE.Color }) | null> = new Array(DEBRIS_POOL).fill(null);
  let next = 0;
  const lastPuff = new Map<string, number>();
  const between = (low: number, high: number) => low + (high - low) * random();

  const matrix = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const turn = new THREE.Euler();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const across = new THREE.Vector3();

  return {
    group,
    burst(burst, now) {
      const last = lastPuff.get(burst.key);
      if (last !== undefined && now - last < DEBRIS_COOLDOWN && now >= last) return 0;
      lastPuff.set(burst.key, now);
      // Kept small: a street's worth of props hit once each is all it ever holds.
      if (lastPuff.size > 256) {
        for (const [key, at] of lastPuff) if (now - at > DEBRIS_COOLDOWN) lastPuff.delete(key);
      }
      const hard = Math.min(1, Math.max(0, burst.speed) / FULL_SPEED);
      const count = MIN_BITS + Math.floor((MAX_BITS - MIN_BITS) * hard * (burst.broke ? 1 : HELD_SHARE));
      const throwScale = Math.max(MIN_THROW, hard);
      const colours = DEBRIS_COLOURS[burst.kind ?? 'small-furniture'] ?? DEFAULT_COLOURS;
      // Sideways across the hit, so the bits fan out rather than fly back in a line.
      across.set(-burst.normal.z, 0, burst.normal.x);
      if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
      across.normalize();
      for (let index = 0; index < count; index += 1) {
        const from = burst.point.clone();
        from.y = Math.max(from.y, burst.floorY + MIN_LIFT);
        const velocity = burst.normal.clone().multiplyScalar(between(1.5, 3))
          .addScaledVector(across, between(-1.2, 1.2))
          .multiplyScalar(throwScale);
        velocity.y += between(2, 4) * throwScale;
        bits[next] = {
          bornAt: now,
          life: between(LIFE_MIN, LIFE_MAX),
          from,
          velocity,
          spin: new THREE.Vector3(between(-12, 12), between(-12, 12), between(-12, 12)),
          size: between(SIZE_MIN, SIZE_MAX),
          floorY: burst.floorY,
          colour: new THREE.Color(colours[Math.floor(random() * colours.length) % colours.length]),
        };
        next = (next + 1) % DEBRIS_POOL;
      }
      return count;
    },
    update(now) {
      let drawn = 0;
      for (const bit of bits) {
        if (!bit || !debrisPose(bit, now, at)) continue;
        const t = now - bit.bornAt;
        const age = t / bit.life;
        const shrink = age > SHRINK_FROM ? 1 - (age - SHRINK_FROM) / (1 - SHRINK_FROM) : 1;
        rotation.setFromEuler(turn.set(bit.spin.x * t, bit.spin.y * t, bit.spin.z * t));
        mesh.setMatrixAt(drawn, matrix.compose(at, rotation, scale.setScalar(bit.size * shrink)));
        mesh.setColorAt(drawn, bit.colour);
        drawn += 1;
      }
      setInstanceCount(mesh, drawn);
      if (drawn) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
