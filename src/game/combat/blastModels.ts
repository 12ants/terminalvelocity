/**
 * What an explosion looks like: a flash, a ball of fire that breaks up and darkens, sparks
 * thrown out of it, and smoke that rises and thins; and the smoke a rocket leaves behind.
 *
 * Every bit is a pure function of when its blast was and the clock it is drawn at, as the
 * rest of the fight's effects are. No light, for the reason combatModels.ts gives.
 *
 * All of it is one buffer of squares turned to the camera, in two draw calls, and none at
 * all while nothing is burning: smoke and flame, which cover what is behind them, then flash
 * and sparks, which add to it. One draw with the colours multiplied by their cover beforehand
 * was tried: it came out right through the effects' linear targets and pale grey drawn
 * straight to the screen, where the colours are converted after the multiplying.
 */
import * as THREE from 'three';

const BLASTS = 5;
const PUFFS_OF_SMOKE = 11;
const LICKS_OF_FIRE = 13;
const SPARKS = 12;
const PER_BLAST = PUFFS_OF_SMOKE + LICKS_OF_FIRE + SPARKS + 1;
const TRAILS = 72;
/** Squares there is room for. */
export const BLAST_SQUARES = BLASTS * PER_BLAST + TRAILS;

const FLASH_SECONDS = 0.13;
const FIRE_SECONDS = 0.55;
const SPARK_SECONDS = 0.7;
const SMOKE_SECONDS = 2.6;
const TRAIL_SECONDS = 1.1;
/** The square texture's side, texels. */
const SOFT_SIZE = 32;
const GRAVITY = 9.81;

interface Blast {
  at: THREE.Vector3;
  size: number;
  bornAt: number;
  seed: number;
}

interface Trail {
  at: THREE.Vector3;
  drift: THREE.Vector3;
  size: number;
  bornAt: number;
}

export interface BlastModels {
  mesh: THREE.Mesh;
  addBlast(at: THREE.Vector3, radius: number, now: number): void;
  /** One puff of a rocket's smoke, drifting `drift` metres a second. */
  addTrail(at: THREE.Vector3, drift: THREE.Vector3, size: number, now: number): void;
  /** Writes every live square, facing the camera. The count of them. */
  draw(now: number, camera: THREE.Camera): number;
  dispose(): void;
}

/** 0 to 1, the same for the same blast and bit every time it is asked. */
function chance(seed: number, index: number, salt: number): number {
  const x = Math.sin(seed * 12.9898 + index * 78.233 + salt * 37.719) * 43758.5453;
  return x - Math.floor(x);
}

/** A soft round blob, white, its cover in the alpha. */
function softTexture(): THREE.DataTexture {
  const data = new Uint8Array(SOFT_SIZE * SOFT_SIZE * 4);
  for (let y = 0; y < SOFT_SIZE; y += 1) {
    for (let x = 0; x < SOFT_SIZE; x += 1) {
      const dx = ((x + 0.5) / SOFT_SIZE) * 2 - 1;
      const dy = ((y + 0.5) / SOFT_SIZE) * 2 - 1;
      const inside = Math.max(0, 1 - Math.hypot(dx, dy));
      const cover = inside * inside * (3 - 2 * inside);
      data.set([255, 255, 255, Math.round(cover * 255)], (y * SOFT_SIZE + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, SOFT_SIZE, SOFT_SIZE);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createBlastModels(): BlastModels {
  const positions = new Float32Array(BLAST_SQUARES * 4 * 3);
  const colours = new Float32Array(BLAST_SQUARES * 4 * 4);
  const uvs = new Float32Array(BLAST_SQUARES * 4 * 2);
  const indices = new Uint16Array(BLAST_SQUARES * 6);
  for (let i = 0; i < BLAST_SQUARES; i += 1) {
    uvs.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
    indices.set([0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner), i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  // Four to a colour: three reads the last as cover.
  const colour = new THREE.BufferAttribute(colours, 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', colour);
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const texture = softTexture();
  const squares = (blending: THREE.Blending) => new THREE.MeshBasicMaterial({
    map: texture, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, fog: false, blending,
  });
  const materials = [squares(THREE.NormalBlending), squares(THREE.AdditiveBlending)];
  geometry.addGroup(0, 0, 0);
  geometry.addGroup(0, 0, 1);
  const mesh = new THREE.Mesh(geometry, materials);
  mesh.name = 'combat:blasts';
  mesh.frustumCulled = false;
  mesh.visible = false;

  const blasts: Blast[] = [];
  let nextBlast = 0;
  const trails: Trail[] = [];
  let nextTrail = 0;

  let count = 0;
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const spot = new THREE.Vector3();
  /** One square at `spot`, `half` metres to its side, in light (r, g, b) and `cover`. */
  const square = (half: number, r: number, g: number, b: number, cover: number) => {
    if (count >= BLAST_SQUARES || half <= 0) return;
    const p = count * 12;
    for (let corner = 0; corner < 4; corner += 1) {
      const sx = corner === 1 || corner === 2 ? half : -half;
      const sy = corner >= 2 ? half : -half;
      positions[p + corner * 3] = spot.x + right.x * sx + up.x * sy;
      positions[p + corner * 3 + 1] = spot.y + right.y * sx + up.y * sy;
      positions[p + corner * 3 + 2] = spot.z + right.z * sx + up.z * sy;
      const c = count * 16 + corner * 4;
      colours[c] = r;
      colours[c + 1] = g;
      colours[c + 2] = b;
      colours[c + 3] = cover;
    }
    count += 1;
  };
  /** The way bit `index` of a blast goes: outward, and never down into the ground. */
  const outward = (seed: number, index: number, salt: number) => {
    const angle = chance(seed, index, salt) * Math.PI * 2;
    const rise = chance(seed, index, salt + 1) * 0.95 + 0.05;
    const flat = Math.sqrt(1 - rise * rise);
    spot.set(Math.cos(angle) * flat, rise, Math.sin(angle) * flat);
  };

  /** Lifts a bit clear of the ground its blast was on, which would cut it off in a line. */
  const clear = (floor: number, half: number) => { spot.y = Math.max(spot.y, floor + half * 0.55); };

  const drawSmoke = ({ at, size, seed }: Blast, age: number) => {
    for (let i = 0; i < PUFFS_OF_SMOKE; i += 1) {
      const life = age / (SMOKE_SECONDS * (0.65 + 0.35 * chance(seed, i, 1)));
      if (life >= 1) continue;
      const spread = 1 - (1 - life) ** 3;
      const half = size * (0.28 + 0.42 * spread);
      outward(seed, i, 2);
      spot.multiplyScalar(size * (0.16 + 0.34 * spread)).add(at);
      clear(at.y, half);
      spot.y += size * 0.4 * life;
      const shade = 0.03 + 0.05 * chance(seed, i, 4) + 0.05 * life;
      square(half, shade * 1.1, shade, shade * 0.94, 0.85 * Math.min(1, age / 0.15) * (1 - life) ** 1.3);
    }
  };
  const drawFire = ({ at, size, seed }: Blast, age: number) => {
    for (let i = 0; i < LICKS_OF_FIRE; i += 1) {
      const life = age / (FIRE_SECONDS * (0.55 + 0.45 * chance(seed, i, 5)));
      if (life >= 1) continue;
      const half = size * (0.25 + 0.24 * Math.sqrt(life));
      outward(seed, i, 6);
      spot.multiplyScalar(size * (0.1 + 0.42 * (1 - (1 - life) ** 2)) * (0.5 + chance(seed, i, 8))).add(at);
      clear(at.y, half);
      spot.y += size * 0.12 * life;
      // White-hot through orange to a dull red, each lick a little ahead of or behind the rest.
      const heat = Math.max(0, 1 - life - 0.42 * chance(seed, i, 13));
      square(half, 0.12 + 1.1 * heat ** 0.6, 0.015 + 0.75 * heat ** 1.7, 0.45 * heat ** 4, Math.min(1, (1 - life) * 2.2));
    }
  };
  const drawLight = ({ at, size, seed }: Blast, age: number) => {
    for (let i = 0; i < SPARKS; i += 1) {
      const life = age / (SPARK_SECONDS * (0.5 + 0.5 * chance(seed, i, 9)));
      if (life >= 1) continue;
      outward(seed, i, 10);
      spot.multiplyScalar(size * (1.6 + 1.8 * chance(seed, i, 12)) * (1 - Math.exp(-3 * age)) / 3).add(at);
      spot.y = Math.max(at.y, spot.y - 0.5 * GRAVITY * 0.6 * age * age);
      square(0.12 + 0.1 * (1 - life), 1, 0.62, 0.2, 1 - life);
    }
    if (age < FLASH_SECONDS) {
      const heat = 1 - age / FLASH_SECONDS;
      const half = size * (0.9 + 0.5 * (1 - heat));
      spot.copy(at);
      spot.y += size * 0.25;
      square(half, 1, 0.82, 0.5, heat);
    }
  };
  const each = (now: number, seconds: number, draw: (blast: Blast, age: number) => void) => {
    for (const blast of blasts) {
      const age = now - blast.bornAt;
      if (age >= 0 && age < seconds) draw(blast, age);
    }
  };

  return {
    mesh,
    addBlast(at, radius, now) {
      blasts[nextBlast % BLASTS] = { at: at.clone(), size: radius, bornAt: now, seed: (nextBlast % 997) + 1 };
      nextBlast += 1;
    },
    addTrail(at, drift, size, now) {
      trails[nextTrail % TRAILS] = { at: at.clone(), drift: drift.clone(), size, bornAt: now };
      nextTrail += 1;
    },
    draw(now, camera) {
      count = 0;
      right.set(1, 0, 0).applyQuaternion(camera.quaternion);
      up.set(0, 1, 0).applyQuaternion(camera.quaternion);
      // Smoke first and fire over it: nothing here is sorted, and fire seen through its own
      // smoke is a brown smudge.
      for (const trail of trails) {
        const age = now - trail.bornAt;
        if (age < 0 || age >= TRAIL_SECONDS) continue;
        const life = age / TRAIL_SECONDS;
        spot.copy(trail.at).addScaledVector(trail.drift, (1 - Math.exp(-2.5 * age)) / 2.5);
        spot.y += 0.35 * age;
        const cover = 0.5 * (1 - life) ** 1.5;
        // Burning still as it leaves the motor.
        const hot = Math.max(0, 1 - age / 0.12);
        square(
          trail.size * (0.35 + 1.1 * Math.sqrt(life)),
          0.3 + 0.7 * hot, 0.29 + 0.35 * hot, 0.28 - 0.1 * hot, Math.min(1, cover + hot * 0.4),
        );
      }
      each(now, SMOKE_SECONDS, drawSmoke);
      each(now, FIRE_SECONDS, drawFire);
      const covering = count;
      each(now, SPARK_SECONDS, drawLight);
      mesh.visible = count > 0;
      if (count === 0) return 0;
      geometry.groups[0].count = covering * 6;
      geometry.groups[1].start = covering * 6;
      geometry.groups[1].count = (count - covering) * 6;
      for (const attribute of [position, colour]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, count * 4 * attribute.itemSize);
        attribute.needsUpdate = true;
      }
      return count;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      for (const material of materials) material.dispose();
      texture.dispose();
    },
  };
}
