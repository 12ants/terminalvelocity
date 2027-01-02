/**
 * The wild animals round the player: brought in and put away as the player moves
 * (wildlifeSites.ts), minding their own business (wildlifeMind.ts), and drawn.
 *
 * All of them are one mesh. Their corners are turned here and written into it each frame: a
 * couple of thousand, which is less work than a skinned draw apiece, and on a phone what
 * costs is the number of draws. A second mesh is the soft shade under those near by; they
 * cast no real shadow, since a moving caster has the whole shadow map drawn again.
 */
import * as THREE from 'three';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { fallenShare, QUARRY, type Carcass, type Quarry } from '@/game/hunting/quarry';
import { horseChance as chance } from '@/game/vehicles/horseCoats';
import { createAnimalPose, poseFallen, poseGroundAnimal, poseGull, type AnimalPose } from './animalPose';
import { buildAnimalShapes, type AnimalKind, type AnimalShape } from './animalShapes';
import {
  createGroundAnimal, createGull, startleGull, stepGroundAnimal, stepGull, turnBack, type Danger,
  type GroundAnimal, type GroundSurroundings, type Gull,
} from './wildlifeMind';
import { deerInCell, foxInCell, gatherWildsJob, gullsInCell, WILD_CELL, type GullSpot, type WildData, type WildMap, type WildSpot } from './wildlifeSites';

/** How many are out at once. */
export const WILDLIFE_MOST: Readonly<Record<AnimalKind, number>> = { gull: 16, deer: 6, fox: 2 };
/** Past this they are a pixel at most, and not drawn, metres. */
const DRAWN: Readonly<Record<AnimalKind, number>> = { gull: 230, deer: 190, fox: 110 };
const CELLS = 2;
const PUT_AWAY = 420;
/** Nobody sees one appear nearer than this. */
const UNSEEN = 75;
/** How far from its flock's middle a gull may stand, metres. */
const SHORE_REACH = 53;
/** The player has jumped, and not travelled, metres in one frame. */
const JUMP = 120;
/** Nearer than this they go round walls and posts, metres. */
const SOLID = 45;
/** How far a way keeps from water and walls, and how far ahead of its middle an animal's nose is,
 * metres. */
const ROOM = 0.7;
const NOSE = { deer: 0.8, fox: 0.6 } as const;
const SHOT_HEARD = 90;
/** How fast one killed on the run stops, seconds. */
const SLIDE_SECONDS = 0.22;
/** How far to the side of its feet the middle of a dead one lies, metres. */
const FALLEN_ASIDE: Readonly<Record<AnimalKind, number>> = { deer: 0.55, fox: 0.28, gull: 0.1 };
const SHADE_DISTANCE = 60;
const SHADE_SIDES = 8;
const SHADE_STRENGTH = 0.42;
const SHADE_LIFT = 0.05;
/** Half length and half width of the shade, metres. */
const SHADE_SIZE: Readonly<Record<AnimalKind, readonly [number, number]>> = { deer: [0.62, 0.3], fox: [0.44, 0.17], gull: [0.24, 0.12] };
/** Night enough for foxes to come out and gulls to stay down. */
const DARK = 0.5;
const TITLES: Readonly<Record<AnimalKind, string>> = { gull: 'Herring gull', deer: 'Roe deer', fox: 'Red fox' };

interface Point { x: number; z: number }

export interface WildlifeFrame {
  data: WildData;
  x: number;
  z: number;
  /** Whoever the animals mind, where they are and how fast. */
  danger: Danger | null;
  shot: Point | null;
  /** 0 by day to 1 at night. */
  night: number;
  camera: THREE.Vector3;
  groundAt(x: number, z: number, y: number): number;
  /** The water's surface, or null on land. */
  waterAt(x: number, z: number): number | null;
  slide(point: Point, y: number): Point;
}

/** What each has besides its mind: damage taken, seconds since that killed it, and its meat. */
interface Body { hurt: number; dead: number | null; meat: number }
interface Ground extends Body { kind: 'deer' | 'fox'; mind: GroundAnimal; y: number; slope: number; graze: number; look: number; held: number; wait: number }
interface Bird extends Body { kind: 'gull'; mind: Gull; seatY: number; wait: number }
type Animal = Ground | Bird;

/** What a map was gathered for. */
interface MapOf { data: WildData; cellX: number; cellZ: number }

export interface Wildlife {
  group: THREE.Group;
  update(dt: number, clock: number, frame: WildlifeFrame): void;
  /** Where they all are, for the dev bridge. */
  states(): Array<{ kind: AnimalKind; x: number; y: number; z: number; mood: string }>;
  /** The living ones, to be shot at, and the dead ones with meat on them. */
  quarry(): Quarry[];
  carcasses(): Carcass[];
  dispose(): void;
}

const _root = new THREE.Matrix4();
const _turn = new THREE.Matrix4();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _scale = new THREE.Vector3();
const _joints: THREE.Matrix4[] = Array.from({ length: 24 }, () => new THREE.Matrix4());

/** Writes `shape`, posed and stood by `_root`, into `positions` and `normals` from corner
 * `at` on. Out of the way of the layer so a test can pose a shape by itself. */
export function writeAnimal(shape: AnimalShape, pose: AnimalPose, root: THREE.Matrix4, positions: Float32Array, normals: Float32Array, at: number): void {
  shape.parts.forEach((part, k) => {
    const { pitch, yaw, roll, scale } = pose.joints[k];
    const [px, py, pz] = part.pivot;
    const joint = _joints[k];
    _turn.makeRotationFromEuler(_euler.set(pitch, yaw, roll));
    if (scale !== 1) _turn.scale(_scale.setScalar(scale));
    // About the pivot: there, turned, and back.
    const t = _turn.elements;
    t[12] = px - (t[0] * px + t[4] * py + t[8] * pz);
    t[13] = py - (t[1] * px + t[5] * py + t[9] * pz);
    t[14] = pz - (t[2] * px + t[6] * py + t[10] * pz);
    joint.multiplyMatrices(part.parent < 0 ? root : _joints[part.parent], _turn);
    const e = joint.elements;
    for (let c = part.from; c < part.to; c += 1) {
      const x = shape.positions[c * 3];
      const y = shape.positions[c * 3 + 1];
      const z = shape.positions[c * 3 + 2];
      const nx = shape.normals[c * 3];
      const ny = shape.normals[c * 3 + 1];
      const nz = shape.normals[c * 3 + 2];
      const o = (at + c) * 3;
      positions[o] = e[0] * x + e[4] * y + e[8] * z + e[12];
      positions[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      positions[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      normals[o] = e[0] * nx + e[4] * ny + e[8] * nz;
      normals[o + 1] = e[1] * nx + e[5] * ny + e[9] * nz;
      normals[o + 2] = e[2] * nx + e[6] * ny + e[10] * nz;
    }
  });
}

interface Sites { map: WildMap; wanted: { gull: GullSpot[]; deer: WildSpot[]; fox: WildSpot[] } }

/** The map round (x, z) and who lives there, a square a step: all of them at once is several
 * milliseconds on a phone, in the middle of a drive. */
function* findSitesJob(data: WildData, x: number, z: number): Generator<void, Sites, void> {
  const map = yield* gatherWildsJob(data, x, z, WILD_CELL * (CELLS + 1) + 80);
  const wanted: Sites['wanted'] = { gull: [], deer: [], fox: [] };
  const cellX = Math.floor(x / WILD_CELL);
  const cellZ = Math.floor(z / WILD_CELL);
  for (let dz = -CELLS; dz <= CELLS; dz += 1) {
    for (let dx = -CELLS; dx <= CELLS; dx += 1) {
      yield;
      wanted.gull.push(...gullsInCell(map, cellX + dx, cellZ + dz));
      wanted.deer.push(...deerInCell(map, cellX + dx, cellZ + dz));
      wanted.fox.push(...foxInCell(map, cellX + dx, cellZ + dz));
    }
  }
  return { map, wanted };
}

export function createWildlife(): Wildlife {
  const shapes = buildAnimalShapes();
  const poses: Record<AnimalKind, AnimalPose> = {
    gull: createAnimalPose(shapes.gull), deer: createAnimalPose(shapes.deer), fox: createAnimalPose(shapes.fox),
  };
  const kinds: AnimalKind[] = ['gull', 'deer', 'fox'];
  const corners = kinds.reduce((sum, kind) => sum + WILDLIFE_MOST[kind] * (shapes[kind].positions.length / 3), 0);
  const indices = kinds.reduce((sum, kind) => sum + WILDLIFE_MOST[kind] * shapes[kind].index.length, 0);
  const most = kinds.reduce((sum, kind) => sum + WILDLIFE_MOST[kind], 0);

  const geometry = new THREE.BufferGeometry();
  const dynamic = (size: number, count: number) => new THREE.BufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage);
  const position = dynamic(3, corners);
  const normal = dynamic(3, corners);
  const color = dynamic(3, corners);
  const index = new THREE.BufferAttribute(new Uint16Array(indices), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', color);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  const bounds = new THREE.Sphere();
  geometry.boundingSphere = bounds;
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.04, flatShading: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'wildlife';
  // Its bounds are the animals', kept for the inspector's ray; spread round the player on
  // every side as they are, there is never a view with none of it.
  mesh.frustumCulled = false;
  const records: WorldInspectionRecord[] = [];
  mesh.userData[INSPECTION_USER_DATA_KEY] = records;

  const shadeGeometry = new THREE.BufferGeometry();
  const shadePosition = dynamic(3, most * (SHADE_SIDES + 1));
  const shadeColor = dynamic(4, most * (SHADE_SIDES + 1));
  shadeGeometry.setAttribute('position', shadePosition);
  shadeGeometry.setAttribute('color', shadeColor);
  shadeGeometry.setIndex(Array.from({ length: most }, (_, k) => Array.from({ length: SHADE_SIDES }, (__, s) => {
    const base = k * (SHADE_SIDES + 1);
    return [base, base + 1 + s, base + 1 + ((s + 1) % SHADE_SIDES)];
  })).flat(2));
  shadeGeometry.setDrawRange(0, 0);
  const shadeMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false });
  const shade = new THREE.Mesh(shadeGeometry, shadeMaterial);
  shade.name = 'wildlife:shade';
  shade.frustumCulled = false;
  shade.raycast = () => {};

  const group = new THREE.Group();
  group.name = 'wildlife';
  group.add(mesh, shade);

  const animals: Animal[] = [];
  let map: WildMap | null = null;
  let mapOf: MapOf | null = null;
  let gathering: { of: MapOf; job: Generator<void, Sites, void> } | null = null;
  let wanted: Sites['wanted'] = { gull: [], deer: [], fox: [] };
  let last: Point | null = null;
  /** Just arrived: whatever is near is there already, rather than coming in out of sight. */
  let arrived = true;
  let drawn = '';

  const unhurt = (kind: AnimalKind): Body => ({ hurt: 0, dead: null, meat: QUARRY[kind].meat });
  // A dead one stays in the list until the player has gone, which is also what keeps its place
  // from bringing in another beside it.
  const populate = ({ data, x, z, night, groundAt, waterAt }: WildlifeFrame) => {
    if (last && Math.hypot(x - last.x, z - last.z) > JUMP) arrived = true;
    last = { x, z };
    for (let k = animals.length - 1; k >= 0; k -= 1) {
      const { kind, mind } = animals[k];
      const off = Math.hypot(mind.x - x, mind.z - z);
      if (off > PUT_AWAY || (kind === 'fox' && night < DARK && off > UNSEEN)) animals.splice(k, 1);
    }
    const cellX = Math.floor(x / WILD_CELL);
    const cellZ = Math.floor(z / WILD_CELL);
    if (!gathering && (mapOf?.data !== data || mapOf.cellX !== cellX || mapOf.cellZ !== cellZ)) {
      gathering = { of: { data, cellX, cellZ }, job: findSitesJob(data, x, z) };
    }
    const step = gathering?.job.next();
    if (gathering && step?.done) {
      ({ map, wanted } = step.value);
      mapOf = gathering.of;
      gathering = null;
      const off = (spot: WildSpot) => Math.hypot(spot.x - x, spot.z - z);
      for (const kind of kinds) wanted[kind].sort((a, b) => off(a) - off(b));
    }
    if (gathering || !map) return;
    // A gull may start anywhere on its circle.
    const unseen = (spot: WildSpot | GullSpot) => arrived || ('home' in spot
      ? Math.hypot(spot.home.x - x, spot.home.z - z) > UNSEEN + Math.max(spot.radius, SHORE_REACH)
      : Math.hypot(spot.x - x, spot.z - z) > UNSEEN);
    for (const kind of kinds) {
      if (kind === 'fox' && night < DARK) continue;
      let out = animals.reduce((sum, animal) => sum + (animal.kind === kind ? 1 : 0), 0);
      for (const spot of wanted[kind]) {
        if (out >= WILDLIFE_MOST[kind]) break;
        if (!unseen(spot) || animals.some(({ mind }) => mind.key === spot.key)) continue;
        if (kind === 'gull') {
          const gull = spot as GullSpot;
          const seatY = (gull.ashore ? null : waterAt(gull.x, gull.z)) ?? groundAt(gull.x, gull.z, Infinity);
          animals.push({ kind, mind: createGull(gull, seatY, night >= DARK), seatY, wait: 0, ...unhurt(kind) });
        } else {
          animals.push({ kind, mind: createGroundAnimal(kind, spot), y: groundAt(spot.x, spot.z, Infinity), slope: 0, graze: 0, look: 0, held: 0, wait: 0, ...unhurt(kind) });
        }
        out += 1;
      }
    }
    arrived = false;
  };

  const free = (x: number, z: number) => !!map && !map.water(x, z) && !map.built(x, z);
  /** Room for a body, for choosing a way by: a line along a wall has half a fox in the wall. */
  const passable = (x: number, z: number) => free(x + ROOM, z) && free(x - ROOM, z) && free(x, z + ROOM) && free(x, z - ROOM);
  const around: GroundSurroundings = {
    open: () => false, passable, cover: (x, z) => map?.wood(x, z) ?? false, danger: null, shot: null,
  };
  const heard = (shot: Point | null, at: Point) => (shot && Math.hypot(shot.x - at.x, shot.z - at.z) < SHOT_HEARD ? shot : null);

  const stepGround = (animal: Ground, dt: number, clock: number, frame: WildlifeFrame) => {
    const { mind, kind } = animal;
    around.open = kind === 'deer' ? (x, z) => map?.green(x, z) ?? false : passable;
    around.danger = frame.danger;
    around.shot = heard(frame.shot, mind);
    const { x, z } = mind;
    stepGroundAnimal(mind, dt, around);
    const moved = Math.hypot(mind.x - x, mind.z - z);
    if (moved > 0) {
      const near = Math.hypot(mind.x - frame.x, mind.z - frame.z) < SOLID;
      // Its nose, not its middle: turned from a wall it is free to go, however near it stands.
      const nose = NOSE[kind];
      const at = free(mind.x + Math.sin(mind.heading) * nose, mind.z + Math.cos(mind.heading) * nose) ? (near ? frame.slide(mind, animal.y) : mind) : { x, z };
      const got = Math.hypot(at.x - x, at.z - z);
      mind.x = at.x;
      mind.z = at.z;
      animal.held = got < moved * 0.4 ? animal.held + dt : 0;
      if (animal.held > 0.35) {
        animal.held = 0;
        turnBack(mind, around);
      }
    }
    animal.wait -= dt;
    if (moved > 0 || animal.wait <= 0) {
      // Standing, only now and then: finer ground may have come in under it.
      animal.wait = 1 + chance(mind.seed, 7);
      animal.y = frame.groundAt(mind.x, mind.z, animal.y);
      const reach = kind === 'deer' ? 0.35 : 0.22;
      const fall = (along: number) => frame.groundAt(mind.x + Math.sin(mind.heading) * along, mind.z + Math.cos(mind.heading) * along, animal.y);
      const slope = Math.max(-0.5, Math.min(0.5, Math.atan2(fall(-reach) - fall(reach), reach * 2)));
      animal.slope += (slope - animal.slope) * (moved > 0 ? 1 - Math.exp(-dt / 0.15) : 1);
    }
    // Down for a while, then up to look about, each on a time of its own.
    const own = clock + (Math.abs(mind.seed) % 997);
    const down = mind.mood === 'rest' && mind.speed < 0.2 && Math.sin(own * 0.5) > (kind === 'deer' ? -0.7 : 0.2) ? 1 : 0;
    animal.graze += (down - animal.graze) * (1 - Math.exp(-dt / (down ? 0.6 : 0.22)));
    let look = mind.mood === 'rest' ? Math.sin(Math.floor(own * 0.4) * 2.4) * 0.8 : 0;
    if (mind.mood === 'watch' && frame.danger) {
      const to = Math.atan2(frame.danger.x - mind.x, frame.danger.z - mind.z) - mind.heading;
      look = Math.max(-1.5, Math.min(1.5, Math.atan2(Math.sin(to), Math.cos(to))));
    }
    animal.look += (look - animal.look) * (1 - Math.exp(-dt / 0.2));
  };

  const stepDead = (animal: Animal, dt: number, frame: WildlifeFrame) => {
    const { mind } = animal;
    if (animal.kind !== 'gull') {
      const { mind: own } = animal;
      animal.dead = (animal.dead ?? 0) + dt;
      animal.wait -= dt;
      // Shot running, it comes down over a few metres rather than on the spot.
      own.speed *= Math.exp(-dt / SLIDE_SECONDS);
      const on = { x: own.x + Math.sin(own.heading) * own.speed * dt, z: own.z + Math.cos(own.heading) * own.speed * dt };
      if (own.speed > 0.1 && passable(on.x, on.z)) Object.assign(own, on);
      else own.speed = 0;
      if (animal.wait > 0 && own.speed === 0) return;
      animal.wait = 1.5;
      animal.y = frame.groundAt(mind.x, mind.z, animal.y);
      return;
    }
    const gull = animal.mind;
    if (!gull.flying) {
      animal.dead = (animal.dead ?? 0) + dt;
      return;
    }
    // Out of the air with what way it had on, turning over, and it lies where it lands.
    gull.vy -= 9.8 * dt;
    const drag = Math.exp(-dt / 1.2);
    gull.vx *= drag;
    gull.vz *= drag;
    const at = { x: gull.x + gull.vx * dt, z: gull.z + gull.vz * dt };
    if (free(at.x, at.z) || map?.water(at.x, at.z)) Object.assign(gull, at);
    const water = frame.waterAt(gull.x, gull.z);
    animal.seatY = water ?? frame.groundAt(gull.x, gull.z, gull.y);
    gull.y += gull.vy * dt;
    gull.bank += dt * 5;
    if (gull.y > animal.seatY) return;
    Object.assign(gull, { y: animal.seatY, flying: false, landing: false, vx: 0, vy: 0, vz: 0, bank: 0 });
    gull.spot = { ...gull.spot, ashore: water === null };
  };

  const stepBirds = (dt: number, frame: WildlifeFrame) => {
    for (const animal of animals) {
      if (animal.kind !== 'gull' || animal.dead !== null) continue;
      const { mind } = animal;
      animal.wait -= dt;
      if (animal.wait <= 0) {
        animal.wait = 2 + chance(mind.seed, 7);
        animal.seatY = (mind.spot.ashore ? null : frame.waterAt(mind.spot.x, mind.spot.z)) ?? frame.groundAt(mind.spot.x, mind.spot.z, Infinity);
      }
      if (!stepGull(mind, dt, { seatY: animal.seatY, danger: frame.danger, shot: heard(frame.shot, mind) !== null, night: frame.night >= DARK })) continue;
      // One up, and those beside it follow, not quite together.
      for (const other of animals) {
        if (other.kind !== 'gull' || other === animal || other.dead !== null || Math.hypot(other.mind.x - mind.x, other.mind.z - mind.z) > 14) continue;
        startleGull(other.mind, 0.1 + chance(other.mind.seed, 30) * 0.8);
      }
    }
  };

  const draw = (clock: number, { camera }: WildlifeFrame) => {
    // Kept near the player: ten kilometres from the origin a float is a millimetre wide.
    group.position.set(Math.round(camera.x), Math.round(camera.y), Math.round(camera.z));
    const { x: ox, y: oy, z: oz } = group.position;
    let at = 0;
    let shades = 0;
    let furthest = 0;
    const seen: Animal[] = [];
    let signature = '';
    for (const animal of animals) {
      const { kind, mind } = animal;
      const y = animal.kind === 'gull' ? animal.mind.y : animal.y;
      const off = Math.hypot(mind.x - camera.x, y - camera.y, mind.z - camera.z);
      if (off > DRAWN[kind]) continue;
      seen.push(animal);
      signature += `${mind.key};`;
      furthest = Math.max(furthest, off + 2);
      const shape = shapes[kind];
      const pose = poses[kind];
      if (animal.kind === 'gull') {
        const { flying, bank, vy, effort, beat, spot } = animal.mind;
        poseGull(shape, { flying, bank, climb: vy, effort, beat, ashore: spot.ashore, clock: clock + (Math.abs(mind.seed) % 997) }, pose);
      } else {
        const { speed, stride } = animal.mind;
        poseGroundAnimal(shape, animal.kind, { speed, stride, graze: animal.graze, look: animal.look, clock, buck: chance(mind.seed, 8) < 0.45 }, pose);
        pose.pitch += animal.slope;
      }
      if (animal.dead !== null) {
        const over = fallenShare(animal.dead);
        const tip = animal.kind === 'gull' ? 0 : animal.slope;
        pose.pitch -= tip;
        poseFallen(shape, kind, over, animal.kind === 'gull' && !animal.mind.spot.ashore, pose);
        pose.pitch += tip;
      }
      _root.makeRotationFromEuler(_euler.set(pose.pitch, mind.heading, pose.roll));
      _root.setPosition(mind.x - ox, y - oy + pose.lift, mind.z - oz);
      writeAnimal(shape, pose, _root, position.array as Float32Array, normal.array as Float32Array, at);
      at += shape.positions.length / 3;

      const grounded = animal.kind === 'gull' ? !animal.mind.flying && animal.mind.spot.ashore : true;
      const strength = grounded ? SHADE_STRENGTH * Math.min(1, (SHADE_DISTANCE - off) / 20) : 0;
      if (strength <= 0) continue;
      const base = shades * (SHADE_SIDES + 1);
      const [long, thick] = SHADE_SIZE[kind];
      const sin = Math.sin(mind.heading);
      const cos = Math.cos(mind.heading);
      // Lying down it is wider, and its middle is off to the side of where its feet were.
      const over = animal.dead === null ? 0 : fallenShare(animal.dead) * FALLEN_ASIDE[kind];
      const wide = thick + over * 0.7;
      const shadeX = mind.x - ox - cos * over;
      const shadeZ = mind.z - oz + sin * over;
      const fall = animal.kind === 'gull' ? 0 : Math.tan(animal.slope);
      shadePosition.setXYZ(base, shadeX, y - oy + SHADE_LIFT, shadeZ);
      shadeColor.setXYZW(base, 0, 0, 0, strength);
      for (let s = 0; s < SHADE_SIDES; s += 1) {
        const angle = (s / SHADE_SIDES) * Math.PI * 2;
        const ahead = Math.cos(angle) * long;
        const aside = Math.sin(angle) * wide;
        shadePosition.setXYZ(base + 1 + s, shadeX + sin * ahead + cos * aside, y - oy + SHADE_LIFT - fall * ahead, shadeZ + cos * ahead - sin * aside);
        shadeColor.setXYZW(base + 1 + s, 0, 0, 0, 0);
      }
      shades += 1;
    }
    mesh.visible = at > 0;
    shade.visible = shades > 0;
    bounds.radius = furthest;
    const send = (attribute: THREE.BufferAttribute, count: number) => {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, count * attribute.itemSize);
      attribute.needsUpdate = true;
    };
    if (at > 0) {
      send(position, at);
      send(normal, at);
    }
    if (shades > 0) {
      send(shadePosition, shades * (SHADE_SIDES + 1));
      send(shadeColor, shades * (SHADE_SIDES + 1));
      shadeGeometry.setDrawRange(0, shades * SHADE_SIDES * 3);
    }
    if (signature === drawn) return;
    // Who is drawn has changed, and with it what never moves: colours, corners and names.
    drawn = signature;
    records.length = 0;
    let corner = 0;
    let entry = 0;
    for (const { kind, mind } of seen) {
      const shape = shapes[kind];
      const light = 0.88 + chance(mind.seed, 9) * 0.24;
      for (let k = 0; k < shape.colors.length; k += 1) color.array[corner * 3 + k] = Math.min(1, shape.colors[k] * light);
      for (let k = 0; k < shape.index.length; k += 1) index.array[entry + k] = shape.index[k] + corner;
      const record: WorldInspectionRecord = { id: `runtime:${mind.key}`, category: 'object', title: TITLES[kind], source: 'runtime', properties: { kind } };
      for (let k = 0; k < shape.index.length; k += 3) records.push(record);
      corner += shape.positions.length / 3;
      entry += shape.index.length;
    }
    send(color, corner);
    send(index, entry);
    geometry.setDrawRange(0, entry);
  };

  return {
    group,
    update(dt, clock, frame) {
      populate(frame);
      for (const animal of animals) {
        if (animal.dead !== null) stepDead(animal, dt, frame);
        else if (animal.kind !== 'gull') stepGround(animal, dt, clock, frame);
      }
      stepBirds(dt, frame);
      draw(clock, frame);
    },
    states: () => animals.map((animal) => ({
      kind: animal.kind, x: animal.mind.x, z: animal.mind.z,
      y: animal.kind === 'gull' ? animal.mind.y : animal.y,
      mood: animal.dead !== null ? 'dead' : animal.kind === 'gull' ? (animal.mind.landing ? 'landing' : animal.mind.flying ? 'flying' : 'sitting') : animal.mind.mood,
    })),
    quarry: () => animals.filter(({ dead }) => dead === null).map((animal) => ({
      kind: animal.kind, x: animal.mind.x, z: animal.mind.z,
      y: (animal.kind === 'gull' ? animal.mind.y : animal.y) + QUARRY[animal.kind].centreY,
      hit(damage) {
        if (animal.dead !== null) return false;
        animal.hurt += damage;
        if (animal.hurt < QUARRY[animal.kind].hp) return false;
        animal.dead = 0;
        animal.wait = 0;
        return true;
      },
    })),
    carcasses: () => animals.filter(({ dead }) => dead !== null).map((animal) => {
      const { x, z, heading } = animal.mind;
      const aside = FALLEN_ASIDE[animal.kind];
      return {
        kind: animal.kind, x: x - Math.cos(heading) * aside, z: z + Math.sin(heading) * aside,
        y: animal.kind === 'gull' ? animal.mind.y : animal.y, meat: animal.meat,
        cut(pieces) { animal.meat -= pieces; },
      };
    }),
    dispose() {
      group.removeFromParent();
      geometry.dispose();
      material.dispose();
      shadeGeometry.dispose();
      shadeMaterial.dispose();
    },
  };
}
