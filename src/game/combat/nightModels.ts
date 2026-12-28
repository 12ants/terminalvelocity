/**
 * The night's enemies, drawn as the wild animals are (wildlife/wildlifeLayer.ts): turned
 * here, every corner, into one mesh, since on a phone what costs is the number of draws. A
 * second mesh is what is not lit: the soft shade under each, and their eyes.
 *
 * They cast no real shadow: a moving caster has the whole shadow map drawn again.
 */
import * as THREE from 'three';
import { createAnimalPose } from '@/game/wildlife/animalPose';
import { writeAnimal } from '@/game/wildlife/wildlifeLayer';
import { ENEMY, ENEMY_SPECS, type Enemy } from './enemies';
import { isBatchedEnemyKind, NIGHT_MOST, type BatchedEnemyKind } from './haunts';
import { isDayKind } from './dayMinds';
import { buildDayShapes, poseDay } from './dayShapes';
import { HAZMAT_ROOM, loadHazmatShape, poseHazmat } from './hazmatShape';
import { buildNightShapes, EYE_CORNERS, poseNight, type NightShape } from './nightShapes';

/** The live cap and room for those still falling. */
const MOST = ENEMY.maxAlive * 2;
/** Likewise of the hazmat men, who have the most corners by far. */
const MOST_HAZMAT = NIGHT_MOST.hazmat * 2;
const SHADE_SIDES = 8;
const SHADE_STRENGTH = 0.45;
const SHADE_LIFT = 0.05;
/** Half length and half width of the shade, metres. */
const SHADE_SIZE: Readonly<Record<BatchedEnemyKind, readonly [number, number]>> = {
  zombie: [0.42, 0.4],
  stalker: [0.5, 0.42],
  wolf: [0.72, 0.28],
  hazmat: [0.44, 0.42],
  office_rat: [0.42, 0.4],
  power_walker: [0.44, 0.4],
  man_baby: [1.55, 1.45],
};
const HIT_FLASH_SECONDS = 0.12;
/** Seconds a blow is seen for, its middle the fullest. */
const STRIKE_SECONDS = 0.4;
/** Corners a slot has in the unlit mesh. */
const SLOT = SHADE_SIDES + 1 + EYE_CORNERS;

const _root = new THREE.Matrix4();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _scale = new THREE.Vector3();

export interface NightModels {
  group: THREE.Group;
  /** Draws those of the batched kinds among `enemies`, as they are at `now`. */
  draw(enemies: readonly Enemy[], now: number): void;
  dispose(): void;
}

export function createNightModels(): NightModels {
  const built = buildNightShapes();
  const builtDay = buildDayShapes();
  // A hazmat man is one of the dead until his model is here, or for good if it never comes:
  // better than one who cannot be seen.
  const kinds: Record<BatchedEnemyKind, NightShape[]> = { ...built, ...builtDay, hazmat: built.zombie };
  const shapes = [...Object.values(built).flat(), ...Object.values(builtDay).flat()];
  const poses = new Map(shapes.map((shape) => [shape, createAnimalPose(shape.body)]));
  const corners = MOST * Math.max(...shapes.map(({ body }) => body.positions.length / 3)) + MOST_HAZMAT * HAZMAT_ROOM.corners;
  const entries = MOST * Math.max(...shapes.map(({ body }) => body.index.length)) + MOST_HAZMAT * HAZMAT_ROOM.entries;
  const dynamic = (size: number, count: number) => new THREE.BufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage);

  const geometry = new THREE.BufferGeometry();
  const position = dynamic(3, corners);
  const normal = dynamic(3, corners);
  const color = dynamic(3, corners);
  const index = new THREE.BufferAttribute(new Uint16Array(entries), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', color);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  // A little self-lit, as the bearmen are: an unlit wood at night would hide them entirely.
  // Both sides, since hazmat.glb winds a good many of its faces inwards: culled, he has holes in him.
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.9, metalness: 0, emissive: 0x0b0d10, side: THREE.DoubleSide, flatShading: true,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'combat:night';

  const unlitGeometry = new THREE.BufferGeometry();
  const unlitPosition = dynamic(3, MOST * SLOT);
  const unlitColor = dynamic(4, MOST * SLOT);
  unlitGeometry.setAttribute('position', unlitPosition);
  unlitGeometry.setAttribute('color', unlitColor);
  const eyeIndex = shapes[0].eyes.index;
  const unlitIndex: number[] = [];
  for (let k = 0; k < MOST; k += 1) {
    const base = k * SLOT;
    for (let s = 0; s < SHADE_SIDES; s += 1) unlitIndex.push(base, base + 1 + s, base + 1 + ((s + 1) % SHADE_SIDES));
    for (const corner of eyeIndex) unlitIndex.push(base + SHADE_SIDES + 1 + corner);
  }
  const slotEntries = unlitIndex.length / MOST;
  unlitGeometry.setIndex(unlitIndex);
  unlitGeometry.setDrawRange(0, 0);
  const unlitMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false });
  const unlit = new THREE.Mesh(unlitGeometry, unlitMaterial);
  unlit.name = 'combat:night-unlit';
  // The eyes' corners are flat colour; writeAnimal wants somewhere to put their normals.
  const noNormals = new Float32Array(MOST * SLOT * 3);

  const group = new THREE.Group();
  group.name = 'combat:night-enemies';
  group.add(mesh, unlit);
  for (const each of [mesh, unlit]) {
    // Spread round the player on every side, there is seldom a view with none of them.
    each.frustumCulled = false;
    each.visible = false;
    each.raycast = () => {};
  }

  const send = (attribute: THREE.BufferAttribute, count: number) => {
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, count * attribute.itemSize);
    attribute.needsUpdate = true;
  };

  /** Who was drawn last, and which of them white: colours and corners change only with it. */
  let drawn = '';
  let hazmatAsked = false;
  const askForHazmat = () => {
    hazmatAsked = true;
    loadHazmatShape().then((shape) => {
      poses.set(shape, createAnimalPose(shape.body));
      kinds.hazmat = [shape];
      drawn = '';
    }, (error: unknown) => console.warn('The hazmat model did not load', error));
  };

  return {
    group,
    draw(enemies, now) {
      let signature = '';
      let slots = 0;
      let at = 0;
      let entry = 0;
      for (const enemy of enemies) {
        const { kind } = enemy;
        if (!isBatchedEnemyKind(kind) || slots >= MOST) continue;
        // Kept near one of them: ten kilometres from the origin a float is a millimetre wide.
        if (slots === 0) group.position.set(Math.round(enemy.x), Math.round(enemy.y), Math.round(enemy.z));
        if (kind === 'hazmat' && !hazmatAsked) askForHazmat();
        signature += `${enemy.id}${now - enemy.hitAt < HIT_FLASH_SECONDS ? '!' : ','}`;
        slots += 1;
      }
      const recolour = signature !== drawn;
      drawn = signature;
      mesh.visible = unlit.visible = slots > 0;
      if (slots === 0) return;

      const { x: ox, y: oy, z: oz } = group.position;
      let slot = 0;
      for (const enemy of enemies) {
        const { kind } = enemy;
        if (!isBatchedEnemyKind(kind) || slot >= MOST) continue;
        const spec = ENEMY_SPECS[kind];
        const variants = kinds[kind];
        const shape = variants[enemy.id % variants.length];
        const pose = poses.get(shape)!;
        const dying = enemy.diedAt === null ? 0 : Math.min(1, (now - enemy.diedAt) / ENEMY.dyingSeconds);
        const sinceBlow = now - (enemy.nextAttackAt - spec.attackInterval);
        const strike = enemy.nextAttackAt > enemy.spawnedAt && sinceBlow >= 0 && sinceBlow < STRIKE_SECONDS
          ? Math.sin((sinceBlow / STRIKE_SECONDS) * Math.PI) : 0;
        const speed = enemy.diedAt !== null || enemy.moveState === 'idle' ? 0 : enemy.moveState === 'sprint' ? spec.sprintSpeed : spec.speed;
        const moment = { speed, walked: enemy.walked, clock: enemy.diedAt ?? now, id: enemy.id, strike, coming: enemy.mood === 'rush' };
        if (kind === 'hazmat') poseHazmat(shape.body, moment, pose);
        else if (isDayKind(kind)) poseDay(kind, shape.body, { ...moment, mood: enemy.mood }, pose);
        else poseNight(kind, shape.body, moment, pose);
        // On its back, or a wolf on its side, and then gone.
        const fall = dying * dying * Math.PI * 0.48;
        const shrink = dying > 0.6 ? Math.max(0.01, 1 - (dying - 0.6) / 0.4) : 1;
        const wolf = kind === 'wolf';
        _root.makeRotationFromEuler(_euler.set(pose.pitch - (wolf ? 0 : fall), enemy.heading, pose.roll + (wolf ? fall : 0)));
        _root.scale(_scale.setScalar(shrink));
        _root.setPosition(enemy.x - ox, enemy.y - oy + pose.lift * shrink, enemy.z - oz);
        writeAnimal(shape.body, pose, _root, position.array as Float32Array, normal.array as Float32Array, at);

        const base = slot * SLOT;
        const [long, wide] = SHADE_SIZE[kind];
        const sin = Math.sin(enemy.heading);
        const cos = Math.cos(enemy.heading);
        const y = enemy.y - oy + SHADE_LIFT;
        unlitPosition.setXYZ(base, enemy.x - ox, y, enemy.z - oz);
        unlitColor.setXYZW(base, 0, 0, 0, SHADE_STRENGTH * (1 - dying));
        for (let s = 0; s < SHADE_SIDES; s += 1) {
          const angle = (s / SHADE_SIDES) * Math.PI * 2;
          const ahead = Math.cos(angle) * long;
          const aside = Math.sin(angle) * wide;
          unlitPosition.setXYZ(base + 1 + s, enemy.x - ox + sin * ahead + cos * aside, y, enemy.z - oz + cos * ahead - sin * aside);
          unlitColor.setXYZW(base + 1 + s, 0, 0, 0, 0);
        }
        const eyesAt = base + SHADE_SIDES + 1;
        writeAnimal(shape.eyes, pose, _root, unlitPosition.array as Float32Array, noNormals, eyesAt);
        const { colors } = shape.eyes;
        for (let c = 0; c < EYE_CORNERS; c += 1) {
          unlitColor.setXYZW(eyesAt + c, colors[c * 3], colors[c * 3 + 1], colors[c * 3 + 2], 1 - dying);
        }

        const count = shape.body.positions.length / 3;
        if (recolour) {
          if (now - enemy.hitAt < HIT_FLASH_SECONDS) (color.array as Float32Array).fill(1, at * 3, (at + count) * 3);
          else (color.array as Float32Array).set(shape.body.colors, at * 3);
          for (let k = 0; k < shape.body.index.length; k += 1) index.array[entry + k] = shape.body.index[k] + at;
        }
        at += count;
        entry += shape.body.index.length;
        slot += 1;
      }
      send(position, at);
      send(normal, at);
      send(unlitPosition, slot * SLOT);
      send(unlitColor, slot * SLOT);
      unlitGeometry.setDrawRange(0, slot * slotEntries);
      if (!recolour) return;
      send(color, at);
      send(index, entry);
      geometry.setDrawRange(0, entry);
    },
    dispose() {
      group.removeFromParent();
      geometry.dispose();
      material.dispose();
      unlitGeometry.dispose();
      unlitMaterial.dispose();
    },
  };
}
