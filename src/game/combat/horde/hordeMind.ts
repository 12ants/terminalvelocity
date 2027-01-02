/**
 * The horde: hundreds of zombies that run at the player and, where there are too many of them
 * or something is in the way, go up over each other.
 *
 * Nobody decides to build a heap. Each has three rules, and the heap is what they come to:
 * - run along the way hordeField.ts gives, and keep a body's width from the others;
 * - stopped by one that is itself stopped, climb onto its shoulders, as long as that is toward
 *   something worth reaching: the player, or the top of the wall between;
 * - stand still while somebody stands on you.
 * So the first to reach a wall stop there, the next get up on them, and when the last can
 * reach the edge they go over it. `heapCeiling` is what gives the heap its slope.
 *
 * What makes three hundred cheap: one map and one search for all of them, a grid of who is
 * where rebuilt each tick, and each one's thinking done every other tick, half of them on
 * each, or every fourth for one standing still. Nothing is allocated in a tick once they are all up.
 *
 * Pure state over injected ground, like enemies.ts. Each is an `Enemy` of the zombie kind, so the
 * weapons, the drops and the tally treat it as any other.
 */
import { ENEMY_SPECS, isAlive, type Enemy } from '../enemies';
import { HAUL_UP, STEP_UP, SURFACE, type HordeField, type WayOn } from './hordeField';

export const HORDE = {
  /** Up at once. */
  size: 300,
  /** New ones a second until they are: all there in eight seconds or so. */
  perSecond: 38,
  /** Ring, metres round the player, they come in: inside the field's 48, and past where a
   * street shows one person appearing. In front, only from `seenRadius` on. */
  spawnMinRadius: 30,
  spawnMaxRadius: 46,
  seenRadius: 41,
  /** Further off than this one is taken out, to come again nearer: a car outruns them all. */
  strayRadius: 53,
  /** Less than a lone zombie's 90: two pistol shots, three of a rifle, one swing and a bit. */
  hp: 45,
  /** m/s, and how much slower and faster than that they come. A walker does 1.5 to 2, a
   * sprinting one outruns most of them until out of breath. */
  speed: 3.7,
  speedSpread: 0.28,
  /** What one blow does, and the least seconds between two landing, from however many: a ring
   * of twenty hitting at their own pace is a knock-down before the player has seen it. */
  damage: 6,
  blowGap: 0.2,
  /** The same against what the player drives, and the speed it must be under, m/s. */
  vehicleDamage: 3,
  vehicleSpeed: 5,
  /** Seconds one lies, flung or fallen, before it is gone. */
  dyingSeconds: 1.5,
  /** Seconds after the player went down, or the horde was called. */
  pause: 6,
} as const;

/** How they pack, metres: a body's width; how far over the one below the next one's feet are,
 * which is waist-deep in it, as a heap of people is; and how far off its middle still holds. */
const BODY = 0.62;
export const LAYER = 0.85;
const FOOTING = 0.74;
/** Under this much apart in height two are beside each other, over it one is on the other. */
const BESIDE = 0.5;
const REACH_AHEAD = 0.82;
const WALL_GAP = 0.3;

const CLIMB_SPEED = 2.4;
const GRAVITY = 16;
const TURN_RATE = 9;
/** Share of its pace one has over the backs of others, and with somebody on it. */
const OVER_OTHERS = 0.7;
const LOADED_PACE = 0.12;
/** And behind somebody who is not moving: at a run the crowd was pressed four to a place. */
const JAMMED_PACE = 0.2;
/** Most one is lifted by somebody coming in under it, metres. */
const HEAVE = 0.3;
/** Share of its pace below which one counts as stopped. */
const STOPPED = 0.35;
/** Most of a push apart, m/s. */
const MOST_PUSH = 3.2;

/** The heap's shape: how high over the player's feet, or over a wall's top, it may reach, how
 * far out at that height, and how steeply it falls off from there. Steep against a wall: three
 * hundred make a heap some six metres high at this slope and under four at a gentle one. */
const ON_PLAYER = { over: 1.75, out: 1.5, slope: 0.55 } as const;
const ON_WALL = { over: 0.2, out: 1, slope: 1.2 } as const;

/** The grid of who is where: squares along a side and their size. Wider than strayRadius. */
const GRID = 128;
const GRID_CELL = 0.86;

/** What it is drawn doing. */
export type HordeClip = 'run' | 'climb' | 'claw' | 'brace' | 'fall';

export interface HordeZombie extends Enemy {
  vx: number;
  vy: number;
  vz: number;
  pace: number;
  dirX: number;
  dirZ: number;
  /** Height it is climbing to, and when it gives that up; NaN when not climbing. */
  climbTo: number;
  climbUntil: number;
  /** Till when somebody is standing on it. */
  loadedUntil: number;
  /** What holds it up: the ground, or another's shoulders. */
  support: number;
  onOthers: boolean;
  stopped: boolean;
  /** At the player, or held by a wall or a load: others give way to it, not it to them. */
  planted: boolean;
  walled: boolean;
  /** Standing where it means to stay, and so thought about half as often. */
  still: boolean;
  clip: HordeClip;
  /** Turns of the clip, 1 a whole one. */
  phase: number;
  flung: boolean;
}

export interface HordeTarget {
  x: number;
  /** Feet height. */
  y: number;
  z: number;
  radius: number;
  /** Which way the player looks. */
  facing: number;
}

export interface HordeTick {
  target: HordeTarget;
  now: number;
  dt: number;
  /** Whether more may come. */
  spawning: boolean;
  /** Whether a blow lands: not on someone in a bus. */
  canHit: boolean;
  random: () => number;
}

export interface Horde {
  /** Everyone, the falling too. The same array for the horde's lifetime. */
  readonly zombies: HordeZombie[];
  /** Blows landed on the player this tick. */
  step(tick: HordeTick): number;
  /** Puts one at (x, z), for tests and the debug bridge. */
  add(x: number, y: number, z: number, now: number, seed: number): HordeZombie;
  clear(now: number, pauseSeconds?: number): void;
  alive(): number;
  /** How far off its ground the highest stands, metres, for tests and the debug bridge. */
  highest(): number;
}

/** How high the heap may be where one stands: on whom it may climb. Exported for its test. */
export function heapCeiling(playerTop: number, playerAway: number, crest: number, crestAway: number): number {
  return Math.max(
    playerTop + ON_PLAYER.over - ON_PLAYER.slope * Math.max(0, playerAway - ON_PLAYER.out),
    crest + ON_WALL.over - ON_WALL.slope * Math.max(0, crestAway - ON_WALL.out),
  );
}

export function createHorde(field: HordeField, size: number = HORDE.size): Horde {
  const zombies: HordeZombie[] = [];
  const spare: HordeZombie[] = [];
  const heads = new Int16Array(GRID * GRID);
  let after = new Int16Array(size * 2);
  let nextId = 1;
  let tickCount = 0;
  let due = 0;
  let pausedUntil = Number.NEGATIVE_INFINITY;
  let nextBlowAt = Number.NEGATIVE_INFINITY;
  const spec = ENEMY_SPECS.zombie;
  const way: WayOn = { dirX: 0, dirZ: 0, length: 0, crest: 0, crestAway: 0 };

  const add: Horde['add'] = (x, y, z, now, seed) => {
    const zombie = spare.pop() ?? {} as HordeZombie;
    const id = nextId;
    nextId += 1;
    // Every field, each time: a spare one is as it died.
    Object.assign(zombie, {
      id, kind: 'zombie', x, y, z, heading: 0, hp: HORDE.hp, maxHp: HORDE.hp, moveState: 'sprint',
      knockX: 0, knockZ: 0, nextAttackAt: now, diedAt: null, hitAt: Number.NEGATIVE_INFINITY, spawnedAt: now,
      detourUntil: 0, detourStartedAt: 0, detourSide: 1, walked: 0, mood: 'hunt', moodUntil: now, watched: 0,
      roamHeading: 0, choices: 0, nextSpecialAt: 0,
      vx: 0, vy: 0, vz: 0, pace: HORDE.speed * (1 + (seed * 2 - 1) * HORDE.speedSpread), dirX: 0, dirZ: 0,
      climbTo: NaN, climbUntil: 0, loadedUntil: 0, support: y, onOthers: false, stopped: false, planted: false,
      walled: false, still: false, clip: 'run', phase: (id * 0.381966) % 1, flung: false,
    } satisfies HordeZombie);
    zombies.push(zombie);
    return zombie;
  };

  const remove = (index: number) => {
    spare.push(zombies[index]);
    zombies[index] = zombies[zombies.length - 1];
    zombies.pop();
  };

  const spawn = ({ target, now, dt, random }: HordeTick, alive: number) => {
    due = Math.min(3, due + HORDE.perSecond * dt);
    for (let tries = 0; tries < 6 && due >= 1 && alive < size; tries += 1) {
      const angle = random() * Math.PI * 2;
      const away = HORDE.spawnMinRadius + random() * (HORDE.spawnMaxRadius - HORDE.spawnMinRadius);
      if (away < HORDE.seenRadius && Math.cos(angle - target.facing) > 0.45) continue;
      const x = target.x + Math.sin(angle) * away;
      const z = target.z + Math.cos(angle) * away;
      // On the ground, and from where there is a way: not on a roof, in the water, or in the
      // shaft of a yard nothing leads out of.
      if (field.kindAt(x, z) !== SURFACE.ground || !field.wayFrom(x, z, way)) continue;
      const zombie = add(x, field.standAt(x, z), z, now, random());
      zombie.heading = Math.atan2(target.x - x, target.z - z);
      due -= 1;
      alive += 1;
    }
  };

  const gridAt = (value: number, middle: number) => Math.floor((value - middle) / GRID_CELL) + GRID / 2;
  const fillGrid = (cx: number, cz: number) => {
    heads.fill(-1);
    if (after.length < zombies.length) after = new Int16Array(zombies.length * 2);
    for (let index = 0; index < zombies.length; index += 1) {
      const zombie = zombies[index];
      if (zombie.diedAt !== null) continue;
      const gx = gridAt(zombie.x, cx);
      const gz = gridAt(zombie.z, cz);
      if (gx < 1 || gx >= GRID - 1 || gz < 1 || gz >= GRID - 1) continue;
      const cell = gz * GRID + gx;
      after[index] = heads[cell];
      heads[cell] = index;
    }
  };

  /** Which way it wants to go, who is in the way, and what it does about that. */
  const think = (zombie: HordeZombie, index: number, { target, now, dt }: HordeTick, playerTop: number) => {
    const toX = target.x - zombie.x;
    const toZ = target.z - zombie.z;
    const away = Math.sqrt(toX * toX + toZ * toZ) || 1e-6;
    const hasWay = field.wayFrom(zombie.x, zombie.z, way);
    // Straight at the player where nothing is between, which looks like running at someone;
    // the map's way goes by eighths of a turn. Asked now and then: it walks the line.
    const direct = !hasWay || way.length < 2;
    if (direct || zombie.choices > 0) {
      zombie.dirX = toX / away;
      zombie.dirZ = toZ / away;
    } else {
      // Each a little to its own side while there is far to go: along the same squares they
      // came in single file.
      const aside = way.length > 7 && way.crestAway > 4 ? ((zombie.id * 0.618034) % 1 - 0.5) * 0.9 : 0;
      const along = 1 / Math.sqrt(1 + aside * aside);
      zombie.dirX = (way.dirX + way.dirZ * aside) * along;
      zombie.dirZ = (way.dirZ - way.dirX * aside) * along;
    }
    if ((tickCount >> 1) % 10 === zombie.id % 10) {
      zombie.choices = hasWay && away < 30 && !zombie.onOthers && field.clear(zombie.x, zombie.z, target.x, target.z) ? 1 : 0;
    }

    const reach = spec.radius + target.radius + spec.contactGap;
    const atPlayer = away <= reach && Math.abs(target.y - zombie.y) <= spec.contactHeight;
    const loaded = now < zombie.loadedUntil;
    const ceiling = heapCeiling(playerTop, away, hasWay ? way.crest : -Infinity, hasWay ? way.crestAway : 0);

    let pushX = 0;
    let pushZ = 0;
    let onto = NaN;
    let jammed = false;
    let ground = field.standAt(zombie.x, zombie.z);
    if (Number.isNaN(ground)) ground = zombie.support;
    let support = ground;
    zombie.onOthers = false;
    const planted = atPlayer || loaded || zombie.walled;
    const gx = gridAt(zombie.x, target.x);
    const gz = gridAt(zombie.z, target.z);
    if (gx >= 1 && gx < GRID - 1 && gz >= 1 && gz < GRID - 1) {
      for (let row = gz - 1; row <= gz + 1; row += 1) {
        for (let column = gx - 1; column <= gx + 1; column += 1) {
          for (let other = heads[row * GRID + column]; other >= 0; other = after[other]) {
            if (other === index) continue;
            const mate = zombies[other];
            const dx = mate.x - zombie.x;
            const dz = mate.z - zombie.z;
            const squared = dx * dx + dz * dz;
            if (squared > REACH_AHEAD * REACH_AHEAD) continue;
            const dy = mate.y - zombie.y;
            const between = Math.sqrt(squared);
            if (dy < -BESIDE) {
              if (between < FOOTING && dy > -LAYER - BESIDE) {
                // Not by one on its way up past it, which would lift the whole heap a layer a time.
                const shoulders = mate.y + LAYER;
                if (shoulders > support && shoulders < zombie.y + HEAVE && Number.isNaN(mate.climbTo)) support = shoulders;
                zombie.onOthers = true;
                mate.loadedUntil = now + dt * 8;
              }
              continue;
            }
            if (dy > BESIDE) continue;
            if (between < BODY) {
              // Two in one spot go apart whichever way their numbers say.
              const nx = between > 1e-4 ? dx / between : Math.sin(zombie.id);
              const nz = between > 1e-4 ? dz / between : Math.cos(zombie.id);
              const share = mate.planted === planted ? 0.5 : planted ? 0.1 : 0.9;
              const push = ((BODY - between) * share) / (dt * 4);
              pushX -= nx * push;
              pushZ -= nz * push;
            }
            if ((mate.stopped || mate.planted) && dx * zombie.dirX + dz * zombie.dirZ > between * 0.55) {
              if (between < BODY * 1.1) jammed = true;
              const top = mate.y + LAYER;
              if (top <= ceiling && !(top <= onto)) onto = top;
            }
          }
        }
      }
    }
    zombie.support = support;
    zombie.planted = planted;

    const climbing = now < zombie.climbUntil && zombie.y < zombie.climbTo;
    if (!climbing) {
      zombie.climbTo = NaN;
      // Up on its own hands where the top is near enough, or up on whoever is in front.
      let top = NaN;
      if (zombie.walled && !atPlayer) {
        const wall = field.topAt(zombie.x + zombie.dirX * 0.75, zombie.z + zombie.dirZ * 0.75);
        if (wall - zombie.y > STEP_UP && wall - zombie.y <= HAUL_UP) top = wall + 0.05;
      }
      if (Number.isNaN(top) && !atPlayer && !loaded && (zombie.stopped || zombie.walled)) top = onto;
      if (!Number.isNaN(top)) {
        zombie.climbTo = top;
        zombie.climbUntil = now + (top - zombie.y) / CLIMB_SPEED + 0.35;
      }
    }

    // Out of the player's own space, whoever is in it: it is them that give way.
    const room = target.radius + 0.35;
    if (away < room && zombie.y < target.y + 1.5) {
      pushX -= (toX / away) * (room - away) * 8;
      pushZ -= (toZ / away) * (room - away) * 8;
    }
    const pushed = Math.sqrt(pushX * pushX + pushZ * pushZ);
    if (pushed > MOST_PUSH) {
      pushX *= MOST_PUSH / pushed;
      pushZ *= MOST_PUSH / pushed;
    }
    const going = !Number.isNaN(zombie.climbTo);
    const pace = away < reach * 0.85 ? 0
      : zombie.pace * (loaded ? LOADED_PACE : going ? 0.4 : jammed ? JAMMED_PACE : zombie.onOthers ? OVER_OTHERS : 1);
    zombie.vx = zombie.dirX * pace + pushX + zombie.knockX;
    zombie.vz = zombie.dirZ * pace + pushZ + zombie.knockZ;
    zombie.still = pace < 0.9 && pushed < 0.3 && !going;
    zombie.clip = going ? 'climb' : atPlayer ? 'claw' : loaded ? 'brace' : zombie.stopped || zombie.walled ? 'claw' : 'run';
  };

  /** Whether a zombie at height `y` may have its middle at (x, z), coming from `from` there. */
  const open = (x: number, z: number, y: number) => {
    const top = field.topAt(x, z);
    return !(top - y > STEP_UP) && field.kindAt(x, z) !== SURFACE.water;
  };

  const move = (zombie: HordeZombie, dt: number) => {
    const fromX = zombie.x;
    const fromZ = zombie.z;
    zombie.walled = false;
    // Its own square higher than it stands: what it stood by has moved, or come into being.
    const inside = field.topAt(fromX, fromZ) - zombie.y > STEP_UP;
    const stepX = zombie.vx * dt;
    const stepZ = zombie.vz * dt;
    if (inside || open(fromX + stepX + Math.sign(stepX) * WALL_GAP, fromZ, zombie.y)) zombie.x += stepX;
    else zombie.walled = Math.abs(zombie.dirX) > 0.3;
    if (inside || open(zombie.x, fromZ + stepZ + Math.sign(stepZ) * WALL_GAP, zombie.y)) zombie.z += stepZ;
    else zombie.walled ||= Math.abs(zombie.dirZ) > 0.3;

    if (zombie.y < zombie.climbTo) {
      zombie.y = Math.min(zombie.climbTo, zombie.y + CLIMB_SPEED * dt);
      zombie.vy = 0;
    } else if (zombie.y > zombie.support + 0.02) {
      zombie.vy -= GRAVITY * dt;
      zombie.y = Math.max(zombie.support, zombie.y + zombie.vy * dt);
    } else {
      zombie.vy = 0;
      zombie.y = Math.min(zombie.support, zombie.y + CLIMB_SPEED * 1.5 * dt);
    }
    const fade = Math.exp(-6 * dt);
    zombie.knockX *= fade;
    zombie.knockZ *= fade;

    const wentX = zombie.x - fromX;
    const wentZ = zombie.z - fromZ;
    const progress = wentX * zombie.dirX + wentZ * zombie.dirZ;
    zombie.stopped = progress < zombie.pace * dt * STOPPED;
    const turn = Math.atan2(zombie.dirX, zombie.dirZ) - zombie.heading;
    const wrapped = Math.atan2(Math.sin(turn), Math.cos(turn));
    zombie.heading += Math.max(-TURN_RATE * dt, Math.min(TURN_RATE * dt, wrapped));
    zombie.phase += zombie.clip === 'run' ? Math.max(0.25 * dt, Math.sqrt(wentX * wentX + wentZ * wentZ) / 1.7)
      : dt * (zombie.clip === 'climb' ? 1.5 : zombie.clip === 'claw' ? 1.25 : 0.6);
  };

  /** A dead one goes the way it was hit, and down. */
  const fall = (zombie: HordeZombie, dt: number) => {
    if (!zombie.flung) {
      zombie.flung = true;
      zombie.clip = 'fall';
      // A shot drops it; a blast or a bonnet throws it.
      const hard = Math.hypot(zombie.knockX, zombie.knockZ);
      zombie.vy = hard > 2.5 ? Math.min(6.5, hard * 0.8) : 0;
    }
    const nx = zombie.x + zombie.knockX * dt;
    const nz = zombie.z + zombie.knockZ * dt;
    if (!(field.topAt(nx, nz) - zombie.y > STEP_UP)) {
      zombie.x = nx;
      zombie.z = nz;
    }
    let ground = field.standAt(zombie.x, zombie.z);
    if (Number.isNaN(ground)) ground = zombie.support;
    zombie.vy -= GRAVITY * dt;
    zombie.y += zombie.vy * dt;
    if (zombie.y <= ground) {
      zombie.y = ground;
      zombie.vy = 0;
      const drag = Math.exp(-7 * dt);
      zombie.knockX *= drag;
      zombie.knockZ *= drag;
    }
  };

  return {
    zombies,
    add,
    step(tick) {
      const { target, now, dt } = tick;
      tickCount += 1;
      let alive = 0;
      const stray = HORDE.strayRadius * HORDE.strayRadius;
      for (let index = zombies.length - 1; index >= 0; index -= 1) {
        const zombie = zombies[index];
        if (zombie.diedAt !== null) {
          if (now - zombie.diedAt > HORDE.dyingSeconds) remove(index);
          continue;
        }
        const dx = zombie.x - target.x;
        const dz = zombie.z - target.z;
        if (dx * dx + dz * dz > stray) remove(index);
        else alive += 1;
      }
      if (tick.spawning && now >= pausedUntil) spawn(tick, alive);
      fillGrid(target.x, target.z);

      // Under a player in the air the heap goes no higher than off what is under them.
      const floor = field.topAt(target.x, target.z);
      const playerTop = Number.isNaN(floor) ? target.y : Math.min(target.y, floor + 1.5);
      let blows = 0;
      for (let index = 0; index < zombies.length; index += 1) {
        const zombie = zombies[index];
        if (zombie.diedAt !== null) {
          fall(zombie, dt);
          continue;
        }
        if (((zombie.id + tickCount) & (zombie.still ? 3 : 1)) === 0) think(zombie, index, tick, playerTop);
        move(zombie, dt);
        if (!tick.canHit || now < nextBlowAt || now < zombie.nextAttackAt || zombie.clip !== 'claw') continue;
        const reach = spec.radius + target.radius + spec.contactGap;
        if (Math.hypot(zombie.x - target.x, zombie.z - target.z) > reach || Math.abs(zombie.y - target.y) > spec.contactHeight) continue;
        zombie.nextAttackAt = now + spec.attackInterval;
        nextBlowAt = now + HORDE.blowGap;
        blows += 1;
      }
      return blows;
    },
    clear(now, pauseSeconds = 0) {
      for (let index = zombies.length - 1; index >= 0; index -= 1) remove(index);
      pausedUntil = now + pauseSeconds;
      due = 0;
    },
    alive() {
      let count = 0;
      for (const zombie of zombies) if (isAlive(zombie)) count += 1;
      return count;
    },
    highest() {
      let most = 0;
      for (const zombie of zombies) {
        const ground = field.topAt(zombie.x, zombie.z);
        if (isAlive(zombie) && zombie.y - ground > most) most = zombie.y - ground;
      }
      return most;
    },
  };
}
