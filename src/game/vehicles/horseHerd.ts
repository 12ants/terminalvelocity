/**
 * The horses loose in the fields round the player: brought in and put away as the player
 * moves, wandering (horseRoam.ts), each in a coat of its own (horseCoats.ts).
 *
 * The runtime rides one horse, the one its refs name. Any of these can become it: `take`
 * hands a horse over whole, body, model and mind, and `give` puts one back, so a player who
 * walks up to another horse swaps the two and nothing on screen changes.
 */
import * as THREE from 'three';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { createTransformHistory, presentInterpolated, recordTick, restoreSimulated, type TransformHistory } from '@/game/renderInterpolation';
import { fallenShare, QUARRY, type Carcass, type Quarry } from '@/game/hunting/quarry';
import { canMount, createHorseState, stepHorse, type HorseState } from './horseBody';
import { horseCoat } from './horseCoats';
import { FIELD_CELL, gatherFieldsJob, horsesInCell, type FieldData, type FieldMap, type HorseSpot } from './horseField';
import { loadHorseModel, type HorseModel } from './horseModel';
import { createHorseRoam, HORSE_NOTICE_DISTANCE, stepRoam, type HorseRoam, type RoamSurroundings } from './horseRoam';

/** Loose horses out at once. Each is a skinned draw of a thousand triangles, twice near by. */
export const HERD_MOST = 9;
/** Squares looked at on each side of the player's own, and how far off a horse is put away,
 * metres, which is past where the squares bring one in. */
const HERD_CELLS = 2;
const PUT_AWAY = 380;
/** How far a horse strays from the middle of its band, metres. */
export const HERD_RANGE = 42;
/** Nearer than this a horse casts a shadow, metres. */
const SHADOW_DISTANCE = 60;
/** Nearer than this it goes round what stands in its way; past it nobody sees. */
const SOLID_DISTANCE = 120;
/** Metres fore and aft its footing is read at for the slope, and the steepest it tips. */
const SLOPE_REACH = 0.7;
const MAX_SLOPE = 0.45;
/** Two horses are kept this far apart, middle to middle, metres. */
const ELBOW_ROOM = 2;
/** How far to the side of where it stood the middle of a dead one lies, metres. */
const FALLEN_ASIDE = 1;
/** How fast one killed on the run stops, seconds. */
const SLIDE_SECONDS = 0.25;

export interface LooseHorse {
  /** Its place in the fields, or null for one that has none (summoned). */
  key: string | null;
  seed: number;
  state: HorseState;
  model: HorseModel;
  roam: HorseRoam;
  /** Damage it has taken so far. */
  hurt?: number;
}

interface Member extends LooseHorse {
  group: THREE.Group;
  history: TransformHistory;
  slope: number;
  turning: number;
  /** Seconds since it was last posed, and ticks since its footing was last read. */
  owed: number;
  settled: number;
  shadowed: boolean;
  /** Seconds since it was killed, or null alive; and the meat left on it. */
  dead: number | null;
  meat: number;
}

export interface HerdGround {
  groundAt(point: { x: number; z: number }, y: number): number;
  canStandAt(point: { x: number; z: number }, y: number): boolean;
  slide(point: { x: number; z: number }, y: number): { x: number; z: number };
}

export interface HerdTick extends HerdGround {
  /** The player, whatever they are in. */
  x: number;
  z: number;
  /** On foot, and so somebody to look at. */
  person: { x: number; z: number } | null;
  /** Where the horse the player rides or last rode stands, for the others to keep off it. */
  other: { x: number; z: number } | null;
  threatTo(state: HorseState): { x: number; z: number } | null;
}

export interface HorseHerd {
  /** Brings in and puts away. Once a frame; it does nothing until something has changed. */
  populate(data: FieldData, x: number, z: number, ground: HerdGround): void;
  /** Open grass, by the last map gathered. False before there is one. */
  open(x: number, z: number): boolean;
  restore(): void;
  tick(dt: number, tick: HerdTick): void;
  /** Poses and draws them, `alpha` of the way between ticks. */
  draw(dt: number, clock: number, alpha: number, camera: THREE.Vector3, person: { x: number; z: number } | null): void;
  /** The nearest one a walker at `point` could get on. */
  inReach(point: { x: number; z: number }): { horse: LooseHorse; distance: number } | null;
  take(horse: LooseHorse): void;
  give(horse: LooseHorse): void;
  /** The living ones, to be shot at, and the dead ones with meat on them. */
  quarry(): Quarry[];
  carcasses(): Carcass[];
  /** Those near enough to cast a shadow, for the shadow pass to watch. */
  casters(): THREE.Object3D[];
  states(): Array<HorseState & { dead: boolean }>;
  /** Their footing again, the ground under them having changed. */
  reground(): void;
  dispose(): void;
}

/** The ground's fall under a horse, nose down positive. */
function slopeUnder(state: HorseState, groundAt: HerdGround['groundAt']): number {
  const at = (along: number) => groundAt({ x: state.x + Math.sin(state.heading) * along, z: state.z + Math.cos(state.heading) * along }, state.y + 0.2);
  return THREE.MathUtils.clamp(Math.atan2(at(-SLOPE_REACH) - at(SLOPE_REACH), SLOPE_REACH * 2), -MAX_SLOPE, MAX_SLOPE);
}

/** What a map of the fields was gathered for. */
interface MapOf { data: FieldData; cellX: number; cellZ: number }

export function createHorseHerd(scene: THREE.Object3D, load: (seed: number) => Promise<HorseModel> = loadHorseModel): HorseHerd {
  const members: Member[] = [];
  /** Models put away, to be brought out in another coat. */
  const stable: HorseModel[] = [];
  /** Horses that have been ridden out of their field, which does not grow another. */
  const away = new Set<string>();
  let map: FieldMap | null = null;
  let mapOf: MapOf | null = null;
  /** The next map, on its way. */
  let gathering: { of: MapOf; job: Generator<void, FieldMap, void> } | null = null;
  let wanted: HorseSpot[] = [];
  let loading = false;
  let retryAt = 0;
  let disposed = false;
  let frame = 0;

  const add = (horse: LooseHorse): Member => {
    const group = new THREE.Group();
    group.name = 'horse:loose';
    group.userData[INSPECTION_USER_DATA_KEY] = {
      id: `runtime:horse:${horse.key ?? horse.seed}`, category: 'player', title: 'Horse', source: 'runtime',
      properties: { kind: 'horse', coat: horseCoat(horse.seed).name },
    } satisfies WorldInspectionRecord;
    const { x, y, z, heading } = horse.state;
    group.position.set(x, y, z);
    group.rotation.y = heading;
    group.add(horse.model.group);
    scene.add(group);
    const member: Member = {
      ...horse, group, history: createTransformHistory(), slope: Number.NaN, turning: 0, owed: 0, settled: 0, shadowed: true,
      dead: null, meat: QUARRY.horse.meat,
    };
    members.push(member);
    return member;
  };
  const remove = (index: number): Member => {
    const [member] = members.splice(index, 1);
    scene.remove(member.group);
    member.group.remove(member.model.group);
    return member;
  };
  const shade = (model: HorseModel, casts: boolean) => {
    model.group.traverse((object) => { if (object instanceof THREE.Mesh) object.castShadow = casts; });
  };

  const bringIn = (spot: HorseSpot, model: HorseModel, ground: HerdGround) => {
    const state = createHorseState(spot.x, spot.z, spot.heading, ground.groundAt(spot, Infinity));
    add({ key: spot.key, seed: spot.seed, state, model, roam: createHorseRoam(spot.seed, spot.home, HERD_RANGE) });
  };

  const kill = (member: Member) => {
    member.dead = 0;
    member.state = { ...member.state, mode: 'idle', gait: 'stand' };
  };
  /** Down off a leap it was killed in, and its footing now and then, as a standing one's is. */
  const lieStill = (member: Member, dt: number, tick: HerdTick) => {
    let { state } = member;
    member.dead = (member.dead ?? 0) + dt;
    if (state.speed > 0) {
      // Killed on the run it goes down over a few metres, not on the spot.
      const speed = state.speed < 0.1 ? 0 : state.speed * Math.exp(-dt / SLIDE_SECONDS);
      const on = tick.slide({ x: state.x + Math.sin(state.heading) * speed * dt, z: state.z + Math.cos(state.heading) * speed * dt }, state.y);
      state = tick.canStandAt(on, state.y) ? { ...state, ...on, speed, y: state.vy === null ? tick.groundAt(on, state.y) : state.y } : { ...state, speed: 0 };
      member.state = state;
    }
    member.settled += 1;
    if (state.vy !== null) {
      const vy = state.vy - 9.8 * dt;
      const floor = tick.groundAt(state, state.y);
      const y = state.y + vy * dt;
      member.state = y > floor ? { ...state, y, vy } : { ...state, y: floor, vy: null };
    } else if (member.settled % 40 === 0 || Number.isNaN(member.slope)) {
      member.state = { ...state, y: tick.groundAt(state, state.y) };
      member.slope = slopeUnder(member.state, tick.groundAt);
    }
    member.group.position.set(state.x, member.state.y, state.z);
    recordTick(member.history, member.group);
  };

  return {
    populate(data, x, z, ground) {
      for (let index = members.length - 1; index >= 0; index -= 1) {
        const { state } = members[index];
        if (Math.hypot(state.x - x, state.z - z) <= PUT_AWAY) continue;
        const gone = remove(index);
        if (gone.key) away.delete(gone.key);
        shade(gone.model, true);
        stable.push(gone.model);
      }
      const cellX = Math.floor(x / FIELD_CELL);
      const cellZ = Math.floor(z / FIELD_CELL);
      if (!gathering && (mapOf?.data !== data || mapOf.cellX !== cellX || mapOf.cellZ !== cellZ)) {
        gathering = { of: { data, cellX, cellZ }, job: gatherFieldsJob(data, x, z, FIELD_CELL * (HERD_CELLS + 1) + HERD_RANGE) };
      }
      // A step a call while there is an older map to go by; the first is waited for.
      let step = gathering?.job.next();
      while (step && !step.done && !map) step = gathering?.job.next();
      if (gathering && step?.done) {
        const next = step.value;
        const { of } = gathering;
        map = next;
        mapOf = of;
        gathering = null;
        wanted = [];
        for (let dz = -HERD_CELLS; dz <= HERD_CELLS; dz += 1) {
          for (let dx = -HERD_CELLS; dx <= HERD_CELLS; dx += 1) wanted.push(...horsesInCell(next, of.cellX + dx, of.cellZ + dz));
        }
        const far = (spot: HorseSpot) => Math.hypot(spot.x - x, spot.z - z);
        wanted.sort((a, b) => far(a) - far(b));
      }
      if (loading || members.length >= HERD_MOST || performance.now() < retryAt) return;
      const spot = wanted.find(({ key }) => !away.has(key) && !members.some((member) => member.key === key));
      if (!spot) return;
      const kept = stable.pop();
      if (kept) {
        kept.setCoat(spot.seed);
        bringIn(spot, kept, ground);
        return;
      }
      loading = true;
      load(spot.seed).then((model) => {
        if (disposed) model.dispose();
        // The player may have gone on, or the horse been counted another way, meanwhile.
        else if (members.length < HERD_MOST && wanted.includes(spot) && !members.some((member) => member.key === spot.key)) bringIn(spot, model, ground);
        else stable.push(model);
      }).catch((error: unknown) => {
        console.error('[terminalvelocity] a field horse failed to load', error);
        retryAt = performance.now() + 20_000;
      }).finally(() => { loading = false; });
    },
    open: (x, z) => map?.open(x, z) ?? false,
    restore() {
      for (const member of members) restoreSimulated(member.history, member.group);
    },
    tick(dt, tick) {
      const open: RoamSurroundings['open'] = (x, z) => map?.open(x, z) ?? false;
      for (const member of members) {
        const { state } = member;
        if (member.dead !== null) {
          lieStill(member, dt, tick);
          continue;
        }
        const input = stepRoam(member.roam, state, dt, { open, person: tick.person, threat: tick.threatTo(state) });
        member.settled += 1;
        if (input.gait === 'stand' && state.speed === 0 && state.vy === null) {
          // Standing costs nothing, but the ground may come in under it, finer or higher.
          if (member.settled % 40 === 0 || Number.isNaN(member.slope)) {
            const y = tick.groundAt(state, state.y);
            if (y !== state.y) member.state = { ...state, y };
            member.slope = slopeUnder(member.state, tick.groundAt);
          }
          member.turning = 0;
        } else {
          const solid = Math.hypot(state.x - tick.x, state.z - tick.z) < SOLID_DISTANCE;
          member.state = stepHorse(state, input, dt, (point) => tick.groundAt(point, state.y), (point) => tick.canStandAt(point, state.y), (point) => {
            const at = solid ? tick.slide(point, state.y) : point;
            for (const neighbour of [...members.map((each) => (each === member ? null : each.state)), tick.other]) {
              if (!neighbour) continue;
              const apart = Math.hypot(at.x - neighbour.x, at.z - neighbour.z);
              if (apart >= ELBOW_ROOM || apart < 1e-3) continue;
              const push = Math.min(0.05, ELBOW_ROOM - apart) / apart;
              at.x += (at.x - neighbour.x) * push;
              at.z += (at.z - neighbour.z) * push;
            }
            return at;
          });
          member.turning = dt > 0 ? (member.state.heading - state.heading) / dt : 0;
          const fall = member.state.vy === null ? slopeUnder(member.state, tick.groundAt) : 0;
          member.slope = Number.isNaN(member.slope) ? fall : THREE.MathUtils.lerp(member.slope, fall, 1 - Math.exp(-dt / 0.15));
        }
        member.group.position.set(member.state.x, member.state.y, member.state.z);
        member.group.rotation.y = member.state.heading;
        recordTick(member.history, member.group);
      }
    },
    draw(dt, clock, alpha, camera, person) {
      frame += 1;
      members.forEach((member, index) => {
        presentInterpolated(member.history, member.group, alpha);
        member.owed += dt;
        const off = member.group.position.distanceTo(camera);
        // Far off, a pose every few frames is as many as can be told apart.
        const every = off < 50 ? 1 : off < 120 ? 2 : 4;
        if ((frame + index) % every) return;
        const { state, model } = member;
        if (member.dead !== null) model.lie(fallenShare(member.dead), Number.isNaN(member.slope) ? 0 : member.slope);
        else model.update(member.owed, {
          speed: state.speed, turning: member.turning, ridden: false, vy: state.vy,
watch: state.speed === 0 ? watchOf(state, person) : null,
        }, idleClock(clock, member.seed), Number.isNaN(member.slope) ? 0 : member.slope);
        member.owed = 0;
        const shadowed = off < SHADOW_DISTANCE;
        if (shadowed !== member.shadowed) shade(model, member.shadowed = shadowed);
      });
    },
    inReach(point) {
      let best: { horse: LooseHorse; distance: number } | null = null;
      for (const member of members) {
        if (member.dead !== null || !canMount(member.state, point)) continue;
        const distance = Math.hypot(member.state.x - point.x, member.state.z - point.z);
        if (!best || distance < best.distance) best = { horse: member, distance };
      }
      return best;
    },
    take(horse) {
      const index = members.indexOf(horse as Member);
      if (index < 0) return;
      remove(index);
      shade(horse.model, true);
      if (horse.key) away.add(horse.key);
    },
    give(horse) {
      const member = add(horse);
      if (horse.hurt !== undefined && horse.hurt >= QUARRY.horse.hp) kill(member);
    },
    quarry: () => members.filter((member) => member.dead === null).map((member) => ({
      kind: 'horse', x: member.state.x, y: member.state.y + QUARRY.horse.centreY, z: member.state.z,
      hit(damage) {
        if (member.dead !== null) return false;
        member.hurt = (member.hurt ?? 0) + damage;
        if (member.hurt < QUARRY.horse.hp) return false;
        kill(member);
        return true;
      },
    })),
    carcasses: () => members.filter((member) => member.dead !== null).map((member) => {
      const { x, y, z, heading } = member.state;
      return {
        // It goes over to its right, off its own feet.
        kind: 'horse', x: x - Math.cos(heading) * FALLEN_ASIDE, y, z: z + Math.sin(heading) * FALLEN_ASIDE, meat: member.meat,
        cut(pieces) { member.meat -= pieces; },
      };
    }),
    casters: () => members.filter((member) => member.shadowed).map((member) => member.group),
    states: () => members.map((member) => ({ ...member.state, dead: member.dead !== null })),
    reground() { for (const member of members) member.slope = Number.NaN; },
    dispose() {
      disposed = true;
      while (members.length) remove(members.length - 1).model.dispose();
      for (const model of stable) model.dispose();
      stable.length = 0;
    },
  };
}

/** Which way somebody near enough to be looked at is, left of the horse's nose, or null. */
export function watchOf(state: HorseState, person: { x: number; z: number } | null): number | null {
  if (!person || Math.hypot(person.x - state.x, person.z - state.z) > HORSE_NOTICE_DISTANCE) return null;
  const angle = Math.atan2(person.x - state.x, person.z - state.z) - state.heading;
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** Each horse on a time of its own, or a field of them would graze and rear as one. */
export function idleClock(clock: number, seed: number): number {
  return clock + (Math.abs(seed) % 9973) * 1.37;
}
