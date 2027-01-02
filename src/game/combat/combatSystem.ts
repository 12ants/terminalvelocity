/**
 * Combat, as one object the runtime ticks: the weapon in hand, the enemies, the walker's
 * health and the ledger of what has been broken.
 *
 * The runtime hands it the walker's pose and the trigger once a fixed tick (`tick`) and
 * the clock once a frame (`draw`), and reads back what happened. Everything combat needs
 * of the world arrives through `CombatWorld`, so this file holds the rules of hitting
 * things and terminalVelocityRuntime holds only the wiring.
 *
 * What a hit does depends on what it lands on:
 * - an enemy loses health and is shoved along the shot;
 * - a piece of street furniture loses health and, at none, is torn loose through the
 *   physics world's own dislodge, so the prop layer remembers it lying where it falls;
 * - a spawned vehicle loses health and, at none, is wrecked: burnt out and thrown;
 * - an animal (hunting/quarry.ts) loses health and, at none, falls and lies there;
 * - anything else loose (a prop already down, the car) is shoved;
 * - buildings and the ground take the puff and nothing else.
 *
 * A rocket or a grenade (explosives.ts) does the same to everything its blast reaches, less
 * the further off it is and nothing behind a building; the walker is not spared either.
 */
import * as THREE from 'three';
import { applyImpulse, createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import { resolveCharacterMovement } from '@/physics/characterController';
import { collideBodies, type Manifold } from '@/physics/collision';
import {
  aabbOverlaps, bodyCategory, collider, sphere, CATEGORY_ALL, CATEGORY_BUILDINGS, CATEGORY_BUS, CATEGORY_CAR, CATEGORY_PROPS,
  CATEGORY_TRAINS,
} from '@/physics/types';
import { raycastBody } from '@/physics/raycast';
import type { PhysicsWorld } from '@/physics/world';
import type { PropKind } from '@/world/props/propProfiles';
import type { GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import type { CombatSound } from '@/game/audio/combatSounds';
import { QUARRY, type Quarry, type QuarryKind } from '@/game/hunting/quarry';
import type { ItemStack } from '@/game/inventory/inventory';
import type { ItemId } from '@/game/inventory/items';
import { createCombatModels, type CombatModels } from './combatModels';
import {
  addEnemy, aliveCount, clearEnemies, createEnemyDirector, createEnemyStepEffects, damageEnemy, ENEMY_SPECS, isAlive,
  pickSpawnKind, endDay, endNight, pruneEnemies, spawnPointAround, stepEnemies, wantsSpawn, type Enemy, type EnemyDirector,
  type EnemyKind, type EnemyWorld,
} from './enemies';
import { isNightKind, NIGHT, pickDayKind, pickNightKind, type DayHaunt, type Haunt } from './haunts';
import {
  createDamageLedger, createPlayerHealth, hurtPlayer, PLAYER_HEALTH, PROP_HEALTH, stepPlayerHealth, VEHICLE_HEALTH,
  type DamageLedger, type PlayerHealth,
} from './health';
import {
  aimAt, aimDirection, createWeaponState, cycleWeapon, meleeTargets, pelletOffset, pickAssistTarget, selectWeapon,
  takeInHand, toggleScope, tryAttack, WEAPON_ORDER, WEAPONS, type AimTarget, type GunWeapon, type LauncherWeapon,
  type MeleeWeapon, type RangedWeapon, type ThrownWeapon, type WeaponKind, type WeaponState,
} from './weapons';
import { createHordeField, SURFACE, type SurfaceProbe } from './horde/hordeField';
import { createHorde, HORDE, type Horde } from './horde/hordeMind';
import { createHordeModels } from './horde/hordeModels';
import {
  blastShare, landingPoint, stepProjectile, THROW_LOFT, throwSpeed, type FlightCast, type Projectile,
} from './explosives';

/** A spawned vehicle as combat sees it. */
export interface CombatVehicle {
  id: string;
  kind: GtaVehicleKind;
  body: RigidBody;
  wrecked: boolean;
}

export interface CombatWorld {
  physics: PhysicsWorld;
  /** Ground height at a point, no higher than `maxHeight`: what an enemy stands on. */
  groundAt(x: number, z: number, maxHeight?: number): number;
  /** Whether an enemy may be put here: dry ground, not open water. */
  canSpawnAt(x: number, z: number): boolean;
  /** What kind of place this is after dark (haunts.ts), if any. */
  hauntAt?(x: number, z: number): Haunt | null;
  /** What kind of urban place this is by day (haunts.ts), if any. */
  dayHauntAt?(x: number, z: number): DayHaunt | null;
  vehicles(): readonly CombatVehicle[];
  /** Burns a vehicle out (gtaVehicles.ts's wreckGtaVehicle). */
  wreck(vehicle: CombatVehicle): void;
  /** Whether the walker carries this weapon (the inventory). */
  hasWeapon(kind: WeaponKind): boolean;
  /** Rounds carried for a gun; null for the crowbar and the chainsaw, which need none. */
  rounds(kind: WeaponKind): number | null;
  /** Spends one round for a shot: whether there was one. Always true where none is needed. */
  spendRound(kind: WeaponKind): boolean;
  /** Puts what was picked up in the walker's pockets, all of it or none. */
  take(stacks: readonly ItemStack[]): boolean;
  /** The animals alive round the player, the one under them left out. */
  quarry?(): readonly Quarry[];
  /** The vehicle the player is at the wheel of, which runs animals over: other traffic does
   * not, or a horse left by the road would be dead when its rider came back for it. */
  driven?(): RigidBody | null;
  /** Another player was hit: `damage` is the whole of one shot or swing, its pellets summed.
   * Absent where there is no room to be in. */
  hitPeer?(peerId: string, damage: number, weapon: WeaponKind): void;
  /** The same for the vehicle another player drives or left parked: its owner's page
   * takes it off that vehicle's hit points. */
  hitPeerVehicle?(peerId: string, damage: number, weapon: WeaponKind): void;
}

/** Ammunition an enemy left where it died, to be walked over. */
export interface CombatPickup {
  x: number;
  y: number;
  z: number;
  stacks: ItemStack[];
  droppedAt: number;
  /** Refused for want of room while the walker stood on it, and said so: not said again
   * until the walker has stepped off and on again. */
  refused: boolean;
}

export interface CombatTickInput {
  now: number;
  dt: number;
  /** The walker's feet. */
  position: THREE.Vector3;
  /** Which way a shot goes: the walker's facing, squared up to the view. */
  aimYaw: number;
  aimPitch: number;
  /** Which way the view looks, which a stalker minds: what it hides from is being seen on
   * the screen, not the walker's nose. Absent is the aim's. */
  viewYaw?: number;
  /** The walker's own body, which its own shots pass through. */
  walkerBody: RigidBody | null;
  /** On horseback: the shot leaves from higher up, the crowbar is swung down past the
   * horse, and the enemies stop at the horse's flank rather than inside it. */
  mounted?: boolean;
  /** On foot and standing in the street, or riding a horse down it: the only time enemies come, hit, or are fought. */
  onFoot: boolean;
  /** On foot and able to use a weapon: not curled up, not swimming, not climbing. */
  armed: boolean;
  trigger: boolean;
  enemiesOn: boolean;
  /** The zombie horde (horde/hordeMind.ts), which comes whatever the hour and whether or not
   * the other enemies do. Absent is off. */
  hordeOn?: boolean;
  /** 0 by day to 1 at night (timeOfDay.ts's nightFactor). Absent is day. */
  night?: number;
  /** Walker's current stamina, read by boredom aura and boss wails. */
  stamina?: number;
  /** Whether the walker is grounded, read by boss stomp shockwaves. */
  grounded?: boolean;
  random: () => number;
}

export interface CombatTickResult {
  /** Health reached nothing this tick: the enemies are gone and health is back. */
  downed: boolean;
  /** What was heard this tick, each once however many times it happened: eight pellets
   * landing are one hit. */
  sounds: CombatSound[];
  /** The trigger was pulled on an empty gun. */
  dry: boolean;
  /** What was picked up off the ground this tick. */
  picked: readonly ItemStack[];
  /** A pickup was stood on with no room for it, for the first tick of standing on it. */
  noRoom: boolean;
  /** Stamina drained this tick by proximity auras or boss wails. */
  staminaDrain: number;
  /** Temporary movement speed multiplier (1 = normal, <1 = slowed by boredom/wail). */
  boredomSlow: number;
  /** Horizontal shove impulse (m/s) applied to the walker this tick (e.g. power walker). */
  shoveX: number;
  shoveZ: number;
}

/** What the HUD shows. */
export interface CombatReading {
  weapon: WeaponKind | null;
  hp: number;
  maxHp: number;
  enemiesOn: boolean;
  hordeOn: boolean;
  /** The horde left out: a number that changes forty times a second would have the whole HUD
   * drawn again as often. */
  enemies: number;
  kills: number;
  destroyed: number;
  /** Rounds carried for what is in hand; null for the crowbar, the chainsaw or empty hands. */
  ammo: number | null;
  /** Looking through a scope. */
  scoped: boolean;
}

export function combatReadingChanged(a: CombatReading | null, b: CombatReading): boolean {
  return !a || a.weapon !== b.weapon || a.hp !== b.hp || a.maxHp !== b.maxHp || a.enemiesOn !== b.enemiesOn || a.hordeOn !== b.hordeOn
    || a.enemies !== b.enemies || a.kills !== b.kills || a.destroyed !== b.destroyed || a.ammo !== b.ammo
    || a.scoped !== b.scoped;
}

export interface CombatSystem {
  models: CombatModels;
  readonly weapon: WeaponState;
  readonly health: PlayerHealth;
  readonly director: EnemyDirector;
  readonly ledger: DamageLedger;
  readonly horde: Horde;
  /** What the last shot or swing landed on, for the debug bridge: a body's id, 'enemy',
   * or null for nothing within range. */
  lastHit(): { what: string | null; distance: number; pitch: number } | null;
  /** Draws a carried weapon, or puts it away if it is in hand: false when not carried. */
  selectWeapon(kind: WeaponKind): boolean;
  /** Empty hands, then each carried weapon in turn, then empty hands again. */
  cycleWeapon(): void;
  /** Up to the scope of the gun in hand, or down from it. */
  toggleScope(): void;
  /** Gives back health, up to the maximum. */
  heal(points: number): void;
  /** Damage another player landed on this one, taken at the next tick: health recovers on
   * the simulation's clock, so the hit has to be stamped by it, not the wall clock's. */
  receive(damage: number): void;
  /** Takes hit points off a vehicle that was not shot from here: a crash, or a hit another
   * player landed on this page's vehicle. The same pool gunfire draws on, so a dented car
   * goes up sooner. Whether this wrecked it. */
  damageVehicle(vehicle: CombatVehicle, damage: number): boolean;
  /** Rockets and grenades in the air, or lying there about to go off. */
  projectiles(): readonly Projectile[];
  /** Ammunition lying where enemies died. */
  pickups(): readonly CombatPickup[];
  tick(input: CombatTickInput): CombatTickResult;
  /** Draws the enemies and effects at `now`, and the weapon in hand if `armed`. The
   * reticle needs the camera, to face it and to hold its size on screen. */
  draw(now: number, armed: boolean, camera: THREE.Camera): void;
  reading(enemiesOn: boolean, hordeOn?: boolean): CombatReading;
  /** An enemy on the ground at (x, z), for the debug bridge. */
  spawnEnemyAt(x: number, z: number, faceX: number, faceZ: number, now: number, kind?: EnemyKind): Enemy;
  /** Every enemy gone, as switching them off does. */
  clearEnemies(now: number): void;
  dispose(): void;
}

/** Where on the walker a shot leaves from, metres over the feet. Its collider is a sphere
 * at 0.85 m of 0.42 m: a ray from inside it starts inside no wall. */
const CHEST_HEIGHT = 1.3;
/** The same for a rider, over the ground the horse stands on. */
const MOUNTED_CHEST_HEIGHT = 2.05;
/** The same looking through a scope, where the camera is put too: at the eye, and for a
 * rider clear of the horse's ears. */
export const SCOPE_HEIGHT = 1.62;
export const MOUNTED_SCOPE_HEIGHT = 2.6;
/** Furthest off, metres, anything is looked for to bend a shot onto, and that the ring is
 * put. A rifle carries further, but every one of the ring's rays would have to as well. */
const AIM_REACH = 100;
/** Share of a blast the walker takes: standing over a rocket is all but a knock-down. */
const OWN_BLAST = 0.33;
/** Metres over the middle of a blast that shelter from it is looked for from: one lying on
 * a kerb is not in its shade. */
const BLAST_LIFT = 0.3;
/** How far up a blast throws things, as a share of how far away. */
const BLAST_THROW_UP = 0.6;
/** How much further than its reach a crowbar gets from the horse's middle: past its side. */
const MOUNTED_REACH = 0.7;
/** What an enemy comes up against, metres round `position`. */
const WALKER_RADIUS = 0.42;
const MOUNTED_RADIUS = 0.75;
/** Heights over the feet the crowbar is swung at, and the angles either side of the aim,
 * each a ray: one at a post box's height and one at a bench's. */
const SWING_HEIGHTS = [1.1, 0.5];
const SWING_ANGLES = [-0.45, 0, 0.45];
/** What a rigid thing is thrown with when it gives way, as m/s of its own mass. */
const DISLODGE_THROW = 3;
const WRECK_LIFT = 3.5;
/** Most a hit changes the speed of something loose by, m/s: a pistol shot shoves a lamp
 * already lying in the road along it, and barely rocks a car. */
const PUSH_SPEED_CAP = 4;
/** m/s a vehicle must be doing to run an enemy over rather than nudge it: a walking pace,
 * so a car rolling to a stop among them does not count. */
const RUN_OVER_SPEED = 4;
/** Share of the vehicle's speed an enemy run over is thrown on at. */
const RUN_OVER_THROW = 0.8;
/** Slower than this, m/s, a vehicle kills no animal at all. */
const SLOWEST_KILL = Math.min(...Object.values(QUARRY).map(({ runOver }) => runOver));
/** How far above or below the aim a shot still bends onto an animal, radians: a gull going
 * over, but not one straight overhead. */
const QUARRY_PITCH = 0.75;
const NO_SOUNDS: CombatSound[] = [];
const NOTHING_PICKED: readonly ItemStack[] = [];
/** Chance an enemy leaves ammunition where it dies. */
const DROP_CHANCE = 0.35;
/** The same for one of the horde, who die by the dozen. */
const HORDE_DROP_CHANCE = 0.15;
/** What it leaves, out of 1 between them: the fewest, and how many more it may be. */
const DROPS: ReadonlyArray<{ share: number; item: ItemId; least: number; extra: number }> = [
  { share: 0.35, item: 'pistol-rounds', least: 6, extra: 7 },
  { share: 0.25, item: 'shotgun-shells', least: 4, extra: 5 },
  { share: 0.24, item: 'rifle-rounds', least: 15, extra: 16 },
  { share: 0.08, item: 'sniper-rounds', least: 2, extra: 4 },
  { share: 0.05, item: 'grenade', least: 1, extra: 2 },
  { share: 0.03, item: 'rocket', least: 1, extra: 1 },
];
/** Least height over its feet, metres, an enemy's collider is centred at. */
const LEAST_CENTRE = 0.54;
/** Seconds before a place with all it may hold is asked again. */
const FULL_HAUNT_WAIT = 1;
/** A zombie near enough to be heard, metres, and the seconds between one groan and the next. */
const GROAN_RANGE = 18;
const GROAN_EVERY: readonly [number, number] = [4, 9];
/** And with the horde near. */
const HORDE_GROAN_EVERY: readonly [number, number] = [0.5, 1.3];
/** Radius of the vehicle the horde is after, metres, and its share of speed lost to each of
 * them it runs down: a few are nothing, a street full of them stops it. */
const RIDE_RADIUS = 1.5;
const HORDE_DRAG = 0.985;
/** What the horde goes round or up, and how far over the player's feet something has to hang
 * to be passed under: a bridge, a shop's awning. */
const HORDE_SOLIDS = CATEGORY_BUILDINGS | CATEGORY_PROPS | CATEGORY_CAR;
const HORDE_HEADROOM = 2.5;
/** What the others are heard by as they start for the walker. */
const RUSH_SOUND = { stalker: 'shriek', wolf: 'growl', hazmat: 'breath' } as const;
/** Seconds ammunition lies before it is gone, and how many lie at once. */
const PICKUP_SECONDS = 60;
const MAX_PICKUPS = 16;
/** Metres from the walker's feet at which a pickup is taken. */
const PICKUP_REACH = 1.2;
/** What runs an enemy over: a car, the bus, a train. */
const VEHICLE_CATEGORIES = CATEGORY_CAR | CATEGORY_BUS | CATEGORY_TRAINS;
/** Dips, radians below the aim, a shot tries for something it can damage, nearest the
 * aim first; the last is a little over it, for a sign or a lamp head. Down to 14 degrees:
 * the top of a car's bonnet at four metres from a chest at 1.3 m. */
const PITCH_ASSIST = [0, -0.05, -0.1, -0.17, -0.25, 0.06];
/** Seconds between the reticle's looks at what the aim is on. */
const RETICLE_INTERVAL = 1 / 30;
/** A spawn point the controller moves by more than this was inside or against a wall. */
const SPAWN_CLEARANCE_SLOP = 0.05;
/** Height a spawn point is looked down on from for a roof over it: over the tallest
 * tower in Stockholm, so the ray never starts inside one. */
const ROOF_PROBE_HEIGHT = 200;
const DOWN = new THREE.Vector3(0, -1, 0);
/** Within this of the enemy aimed at, the reticle turns red. */
const AIM_LOCK_COLOUR = 0xff4a3a;

const PUFF_ENEMY = 0xff3020;
const PUFF_PROP = 0xd8c8a0;
const PUFF_GROUND = 0x9a948a;

export function createCombatSystem(world: CombatWorld): CombatSystem {
  const models = createCombatModels();
  const weapon = createWeaponState();
  const health = createPlayerHealth();
  const director = createEnemyDirector();
  const ledger = createDamageLedger();
  const field = createHordeField();
  const horde = createHorde(field);
  const hordeModels = createHordeModels();
  models.group.add(hordeModels.group);

  // The walker's own collision against buildings and street furniture, at each enemy's radius,
  // so an enemy is held by what holds the walker; and by vehicles, which the walker shoves
  // through its own body but an enemy has none to shove with.
  const resolve = (feetY: number, x: number, z: number, radius: number) => resolveCharacterMovement(
    world.physics, feetY, x, z, radius, radius,
    CATEGORY_BUILDINGS | CATEGORY_PROPS | CATEGORY_TRAINS | CATEGORY_CAR, Math.max(LEAST_CENTRE, radius * 1.1),
    false, 'marked', CATEGORY_CAR,
  );

  // One probe body per kind for asking whether a vehicle is in an enemy: sphere radius and
  // centre height match what a bumper meets.
  const makeProbe = (kind: EnemyKind, centerY: number) => {
    const body = createBody({
      id: `combat:enemy-probe:${kind}`,
      colliders: [collider(sphere(ENEMY_SPECS[kind].radius), new THREE.Vector3(0, centerY, 0))],
      neverSleep: true,
    });
    body.type = 'dynamic';
    return body;
  };
  const probes = Object.fromEntries(Object.entries(ENEMY_SPECS).map(
    ([kind, spec]) => [kind, makeProbe(kind as EnemyKind, spec.radius)],
  )) as Record<EnemyKind, RigidBody>;
  const contacts: Manifold[] = [];
  const heard = new Set<CombatSound>();
  const pendingSounds = new Set<CombatSound>();
  /** An enemy hit, heard as a kill if it was one. */
  const pickups: CombatPickup[] = [];
  const drop = (): ItemStack => {
    let roll = random();
    const { item, least, extra } = DROPS.find(({ share }) => (roll -= share) < 0) ?? DROPS[0];
    return { item, count: least + Math.floor(random() * extra) };
  };
  /** The tick's random source, for what an enemy drops: the tick's input carries it. */
  let random: () => number = Math.random;
  const hitEnemy = (enemy: Enemy, damage: number, dirX: number, dirZ: number, knockback: number, now: number, dropChance = DROP_CHANCE) => {
    const killed = damageEnemy(director, enemy, damage, dirX, dirZ, knockback, now);
    heard.add(killed ? 'kill' : 'hit');
    if (killed && random() < dropChance) {
      const stacks: ItemStack[] = [enemy.kind === 'wolf' ? { item: 'meat', count: 1 } : drop()];
      pickups.push({ x: enemy.x, y: enemy.y, z: enemy.z, stacks, droppedAt: now, refused: false });
      if (pickups.length > MAX_PICKUPS) pickups.shift();
    }
  };

  /** Takes what the walker stands on, and lets go of what has lain too long. */
  const collect = (input: CombatTickInput): { picked: ItemStack[]; noRoom: boolean } => {
    const picked: ItemStack[] = [];
    let noRoom = false;
    for (let index = pickups.length - 1; index >= 0; index -= 1) {
      const pickup = pickups[index];
      if (input.now - pickup.droppedAt > PICKUP_SECONDS) {
        pickups.splice(index, 1);
        continue;
      }
      const near = input.onFoot
        && Math.hypot(pickup.x - input.position.x, pickup.z - input.position.z) <= PICKUP_REACH
        && Math.abs(pickup.y - input.position.y) < 2;
      if (!near) {
        pickup.refused = false;
        continue;
      }
      if (world.take(pickup.stacks)) {
        picked.push(...pickup.stacks);
        pickups.splice(index, 1);
        heard.add('pickup');
      } else if (!pickup.refused) {
        pickup.refused = true;
        noRoom = true;
      }
    }
    return { picked, noRoom };
  };
  const movers: RigidBody[] = [];
  const quarryProbes = new Map<QuarryKind, RigidBody>();

  const hitQuarry = (animal: Quarry, damage: number, now: number) => {
    centre.set(animal.x, animal.y, animal.z);
    models.addPuff(centre, PUFF_ENEMY, now);
    heard.add(animal.hit(damage) ? 'kill' : 'hit');
  };

  /** Kills every animal the vehicle being driven is in, if it is going fast enough. */
  const runOverQuarry = (now: number) => {
    const body = world.driven?.();
    if (!body || !world.quarry) return;
    const speed = body.linearVelocity.length();
    if (speed < SLOWEST_KILL) return;
    for (const animal of world.quarry()) {
      const spec = QUARRY[animal.kind];
      if (speed < spec.runOver) continue;
      let probe = quarryProbes.get(animal.kind);
      if (!probe) {
        probe = createBody({ id: `combat:quarry-probe:${animal.kind}`, colliders: [collider(sphere(spec.radius))], neverSleep: true });
        probe.type = 'dynamic';
        quarryProbes.set(animal.kind, probe);
      }
      probe.position.set(animal.x, animal.y, animal.z);
      updateBodyDerived(probe);
      if (!aabbOverlaps(probe.aabb, body.aabb)) continue;
      contacts.length = 0;
      collideBodies(probe, body, contacts);
      if (!contacts.some((manifold) => manifold.points.some((point) => point.penetration > 0))) continue;
      hitQuarry(animal, Infinity, now);
      heard.add('thud');
      impulse.copy(body.linearVelocity).multiplyScalar(-body.mass * spec.drag);
      applyImpulse(body, impulse, body.position);
    }
  };

  /** Kills every enemy a vehicle going faster than RUN_OVER_SPEED is in, and throws it on
   * along the vehicle's way. The count of those it killed. */
  const runOver = (now: number): number => {
    // The scan below walks every body in the world; with no enemy up there is nothing to find.
    if (aliveCount(director) === 0 && horde.zombies.length === 0) return 0;
    movers.length = 0;
    for (const body of world.physics.bodies()) {
      if ((bodyCategory(body.userData) & VEHICLE_CATEGORIES) === 0) continue;
      if (body.linearVelocity.lengthSq() < RUN_OVER_SPEED * RUN_OVER_SPEED) continue;
      movers.push(body);
    }
    if (movers.length === 0) return 0;
    let killed = 0;
    for (const enemy of director.enemies) {
      if (!isAlive(enemy)) continue;
      const spec = ENEMY_SPECS[enemy.kind];
      const probe = probes[enemy.kind];
      probe.position.set(enemy.x, enemy.y, enemy.z);
      updateBodyDerived(probe);
      for (const body of movers) {
        if (!aabbOverlaps(probe.aabb, body.aabb)) continue;
        contacts.length = 0;
        collideBodies(probe, body, contacts);
        if (!contacts.some((manifold) => manifold.points.some((point) => point.penetration > 0))) continue;
        const velocity = body.linearVelocity;
        if (spec.boss) {
          // A 5-metre street boss stops a sedan rather than being bowled over by it.
          velocity.multiplyScalar(-0.25);
          break;
        }
        hitEnemy(enemy, enemy.hp, velocity.x, velocity.z, Math.hypot(velocity.x, velocity.z) * RUN_OVER_THROW, now);
        centre.set(enemy.x, enemy.y + spec.hitCenterY, enemy.z);
        models.addPuff(centre, PUFF_ENEMY, now);
        killed += 1;
        break;
      }
    }
    for (const zombie of horde.zombies) {
      if (!isAlive(zombie)) continue;
      const { radius } = ENEMY_SPECS.zombie;
      for (const body of movers) {
        // By the numbers first: there are hundreds, and all but a few are nowhere near.
        const { min, max } = body.aabb;
        if (zombie.x + radius < min.x || zombie.x - radius > max.x || zombie.z + radius < min.z || zombie.z - radius > max.z
          || zombie.y > max.y || zombie.y + radius * 2 < min.y) continue;
        const probe = probes.zombie;
        probe.position.set(zombie.x, zombie.y, zombie.z);
        updateBodyDerived(probe);
        contacts.length = 0;
        collideBodies(probe, body, contacts);
        if (!contacts.some((manifold) => manifold.points.some((point) => point.penetration > 0))) continue;
        const velocity = body.linearVelocity;
        hitEnemy(zombie, zombie.hp, velocity.x, velocity.z, Math.hypot(velocity.x, velocity.z) * RUN_OVER_THROW, now, HORDE_DROP_CHANCE);
        if (bodyCategory(body.userData) === CATEGORY_CAR) velocity.multiplyScalar(HORDE_DRAG);
        heard.add('thud');
        centre.set(zombie.x, zombie.y + ENEMY_SPECS.zombie.hitCenterY, zombie.z);
        models.addPuff(centre, PUFF_ENEMY, now);
        killed += 1;
        break;
      }
    }
    return killed;
  };
  const enemyWorld: EnemyWorld = {
    groundAt: world.groundAt,
    move: (feetY, _fromX, _fromZ, toX, toZ, radius) => resolve(feetY, toX, toZ, radius),
  };
  /**
   * Whether an enemy put down here would stand in the open: under no roof, and clear of
   * every wall. Both, because the controller only pushes an enemy out of a wall it is near;
   * well inside a building the nearest face is the floor, and it stayed in there for good.
   */
  const inTheOpen = (x: number, y: number, z: number, kind: EnemyKind) => {
    const spec = ENEMY_SPECS[kind];
    origin.set(x, y + ROOF_PROBE_HEIGHT, z);
    const roof = world.physics.raycast(origin, DOWN, ROOF_PROBE_HEIGHT, null, CATEGORY_BUILDINGS);
    if (roof && roof.point.y > y + spec.height) return false;
    const settled = resolve(y, x, z, spec.radius);
    return Math.hypot(settled.x - x, settled.z - z) < SPAWN_CLEARANCE_SLOP;
  };

  /** Stalkers, wolves and hazmat men heard already on this rush of theirs, by id. */
  const rushing = new Set<number>();
  let nextGroanAt = 0;
  let nextMumbleAt = 0;
  let nextWailAt = 0;
  const stepEffects = createEnemyStepEffects();
  /** The voices of the night, each as it starts for the walker, and a groan now and then. */
  const listen = ({ position }: CombatTickInput, now: number) => {
    let groaner = false;
    for (const enemy of director.enemies) {
      if (!isNightKind(enemy.kind)) continue;
      const alive = isAlive(enemy);
      if (enemy.kind === 'zombie') {
        groaner ||= alive && Math.hypot(enemy.x - position.x, enemy.z - position.z) < GROAN_RANGE;
      } else if (alive && enemy.mood === 'rush') {
        if (!rushing.has(enemy.id)) heard.add(RUSH_SOUND[enemy.kind]);
        rushing.add(enemy.id);
      } else rushing.delete(enemy.id);
    }
    if (!groaner || now < nextGroanAt) return;
    heard.add('groan');
    nextGroanAt = now + GROAN_EVERY[0] + random() * (GROAN_EVERY[1] - GROAN_EVERY[0]);
  };

  // --- The horde (horde/). What it asks of the world is the top of each square metre, and that
  // is one ray at most for each thing standing in it. ---------------------------------------
  const column = { min: new THREE.Vector3(), max: new THREE.Vector3() };
  const above = new THREE.Vector3();
  const probeSurface: SurfaceProbe = (x, z, near, out) => {
    const ground = world.groundAt(x, z, near + HORDE_HEADROOM);
    out.height = ground;
    out.kind = world.canSpawnAt(x, z) ? SURFACE.ground : SURFACE.water;
    column.min.set(x, ground + 0.2, z);
    column.max.set(x, Infinity, z);
    const ride = world.driven?.() ?? null;
    for (const body of world.physics.bodiesWithin(column)) {
      const category = bodyCategory(body.userData);
      if ((category & HORDE_SOLIDS) === 0 || category === CATEGORY_ALL || body === ride) continue;
      // Of what moves, only vehicles: a lamp post rolling in the road is stepped over.
      if (body.type !== 'static' && category !== CATEGORY_CAR) continue;
      const { min, max } = body.aabb;
      if (max.y <= out.height || min.y > Math.max(ground, near) + HORDE_HEADROOM) continue;
      above.set(x, max.y + 0.01, z);
      const top = raycastBody(above, DOWN, max.y - min.y + 0.02, body);
      if (!top || top.point.y <= out.height) continue;
      out.height = top.point.y;
      out.kind = SURFACE.raised;
    }
  };
  let nextHordeGroanAt = 0;
  /** Moves the horde a tick on: the damage it does the player. */
  const stepHorde = (input: CombatTickInput): number => {
    const { now, dt, position } = input;
    if (!input.hordeOn) {
      if (horde.zombies.length > 0 || field.active()) {
        horde.clear(now);
        field.reset();
      }
      return 0;
    }
    const ride = input.onFoot ? null : world.driven?.() ?? null;
    field.update(position.x, position.z, position.y, now, probeSurface);
    const reached = horde.step({
      target: {
        x: position.x, y: position.y, z: position.z,
        radius: ride ? RIDE_RADIUS : input.mounted ? MOUNTED_RADIUS : WALKER_RADIUS,
        facing: input.viewYaw ?? input.aimYaw,
      },
      now, dt, random: input.random,
      // Not round a bus or a train, which the player cannot fight from or steer.
      spawning: input.onFoot || ride !== null,
      canHit: input.onFoot || (ride !== null && ride.linearVelocity.length() < HORDE.vehicleSpeed),
    });
    if (now >= nextHordeGroanAt && horde.zombies.some((zombie) => isAlive(zombie)
      && Math.abs(zombie.x - position.x) < GROAN_RANGE && Math.abs(zombie.z - position.z) < GROAN_RANGE)) {
      heard.add('groan');
      nextHordeGroanAt = now + HORDE_GROAN_EVERY[0] + input.random() * (HORDE_GROAN_EVERY[1] - HORDE_GROAN_EVERY[0]);
    }
    if (reached === 0) return 0;
    if (!ride) return reached * HORDE.damage;
    heard.add('thud');
    const vehicle = world.vehicles().find(({ body }) => body === ride);
    if (vehicle) damageVehicle(vehicle, reached * HORDE.vehicleDamage);
    return 0;
  };

  const origin = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const end = new THREE.Vector3();
  const muzzle = new THREE.Vector3();
  const impulse = new THREE.Vector3();
  const centre = new THREE.Vector3();

  // The same arrays and marks each time: with a horde up they are three hundred long, and
  // asked for thirty times a second by the reticle alone.
  const upright: Enemy[] = [];
  const marksOfUpright: AimTarget[] = [];
  const spareMarks: AimTarget[] = [];
  const enemyTargets = (): { targets: AimTarget[]; enemies: Enemy[] } => {
    upright.length = 0;
    marksOfUpright.length = 0;
    const mark = (enemy: Enemy) => {
      if (!isAlive(enemy)) return;
      const spec = ENEMY_SPECS[enemy.kind];
      const target = spareMarks[upright.length] ??= { x: 0, y: 0, z: 0, radius: 0 };
      target.x = enemy.x;
      target.y = enemy.y + spec.hitCenterY;
      target.z = enemy.z;
      target.radius = spec.radius;
      upright.push(enemy);
      marksOfUpright.push(target);
    };
    for (const enemy of director.enemies) mark(enemy);
    for (const zombie of horde.zombies) mark(zombie);
    return { enemies: upright, targets: marksOfUpright };
  };

  /** Distance along a unit ray to where it enters a sphere, or null. */
  const raySphere = (from: THREE.Vector3, dir: THREE.Vector3, c: AimTarget, radius: number, max: number): number | null => {
    const ox = from.x - c.x;
    const oy = from.y - c.y;
    const oz = from.z - c.z;
    const b = ox * dir.x + oy * dir.y + oz * dir.z;
    const cc = ox * ox + oy * oy + oz * oz - radius * radius;
    const disc = b * b - cc;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    const entry = t >= 0 ? t : cc <= 0 ? 0 : null;
    return entry !== null && entry <= max ? entry : null;
  };

  /** What a hit on a body of the world does to it. */
  const hitBody = (body: RigidBody, point: THREE.Vector3, dir: THREE.Vector3, damage: number, push: number, now: number) => {
    const userData = body.userData;
    const category = bodyCategory(userData);
    // Another player, checked ahead of the carried bodies below: a peer is carried too, and
    // would be swallowed there as a wall.
    if (typeof userData.peerId === 'string') {
      models.addPuff(point, PUFF_ENEMY, now);
      peerDamage.set(userData.peerId, (peerDamage.get(userData.peerId) ?? 0) + damage);
      return;
    }
    // Another player's vehicle: the hit is theirs to take off it, so nothing is shoved here,
    // where the body is only a stand-in carried to where they are drawn.
    if (typeof userData.peerVehicle === 'string') {
      models.addPuff(point, PUFF_PROP, now);
      peerVehicleDamage.set(userData.peerVehicle, (peerVehicleDamage.get(userData.peerVehicle) ?? 0) + damage);
      return;
    }
    // The bus and the trains are carried along paths of their own, and the walker's own
    // body is never shot: neither takes a shove, which their pose would overwrite.
    if (body === world.physics.ground || userData.carried || category === CATEGORY_BUS || category === CATEGORY_TRAINS) {
      models.addPuff(point, PUFF_GROUND, now);
      return;
    }
    if (category === CATEGORY_BUILDINGS) {
      models.addPuff(point, PUFF_GROUND, now);
      return;
    }

    const propId = userData.propId;
    const propKind = userData.propKind as PropKind | undefined;
    if (typeof propId === 'string' && propKind) {
      models.addPuff(point, PUFF_PROP, now);
      const outcome = ledger.hit(`prop:${propId}`, PROP_HEALTH[propKind], damage);
      if (outcome === 'destroyed' && world.physics.dislodge(body)) {
        heard.add('break');
        // Along the shot, at the top of the thing: a post goes over away from the walker
        // rather than sliding off its base, which a push at the hit point (chest height,
        // most of the way up a post box) did.
        impulse.set(dir.x, 0, dir.z).normalize().multiplyScalar(body.mass * DISLODGE_THROW);
        centre.set(point.x, body.aabb.max.y, point.z);
        applyImpulse(body, impulse, centre);
        return;
      }
      if (body.type === 'dynamic') shove(body, point, dir, push);
      return;
    }

    const vehicle = world.vehicles().find((entry) => entry.body === body);
    if (vehicle) {
      models.addPuff(point, PUFF_PROP, now);
      if (!vehicle.wrecked && ledger.hit(vehicle.id, VEHICLE_HEALTH[vehicle.kind], damage) === 'destroyed') {
        world.wreck(vehicle);
        heard.add('wreck');
        impulse.set(dir.x, 0, dir.z).normalize().multiplyScalar(body.mass);
        impulse.y = body.mass * WRECK_LIFT;
        applyImpulse(body, impulse, point);
        return;
      }
      shove(body, point, dir, push);
      return;
    }

    models.addPuff(point, PUFF_PROP, now);
    if (body.type === 'dynamic') shove(body, point, dir, push);
  };

  /** What one shot or swing did to each player, summed over its pellets: eight shotgun
   * pellets are one hit on the wire, not eight. */
  const peerDamage = new Map<string, number>();
  let incoming = 0;
  const peerVehicleDamage = new Map<string, number>();
  const flushPeerHits = (kind: WeaponKind) => {
    for (const [peerId, damage] of peerDamage) world.hitPeer?.(peerId, damage, kind);
    peerDamage.clear();
    for (const [peerId, damage] of peerVehicleDamage) world.hitPeerVehicle?.(peerId, damage, kind);
    peerVehicleDamage.clear();
  };

  const shove = (body: RigidBody, point: THREE.Vector3, dir: THREE.Vector3, push: number) => {
    if (body.invMass === 0) return;
    impulse.copy(dir).multiplyScalar(Math.min(push, body.mass * PUSH_SPEED_CAP));
    applyImpulse(body, impulse, point);
  };

  /** Whether a hit on this body does something: a prop, a vehicle, or something loose. */
  const isTarget = (body: RigidBody) => {
    if (typeof body.userData.peerId === 'string' || typeof body.userData.peerVehicle === 'string') return true;
    if (body === world.physics.ground || body.userData.carried) return false;
    const category = bodyCategory(body.userData);
    if (category === CATEGORY_BUILDINGS || category === CATEGORY_BUS || category === CATEGORY_TRAINS) return false;
    return typeof body.userData.propId === 'string' || body.type === 'dynamic';
  };

  /**
   * The pitch a shot along `yaw` goes at: the aim's own, unless something it can damage
   * lies a few degrees under it. A shot leaves at chest height and the view gives no way
   * to aim down at a car, a bench or a post box, all lower than a chest; this dips onto
   * the first of those it finds, nearest the aim first, as the early shooters' vertical
   * auto-aim did. A wall in the way still stops it: only a ray whose first hit is a target
   * counts.
   */
  const assistedPitch = (yaw: number, aimPitch: number, range: number, walkerBody: RigidBody | null): { pitch: number; distance: number } => {
    for (const dip of PITCH_ASSIST) {
      aimDirection(yaw, aimPitch + dip, direction);
      const hit = world.physics.raycast(origin, direction, range, walkerBody);
      if (hit && isTarget(hit.body)) return { pitch: aimPitch + dip, distance: hit.distance };
    }
    return { pitch: aimPitch, distance: Infinity };
  };

  /**
   * Where a shot from `origin` goes. Onto an enemy before an animal, so a gull passing over does
   * not draw fire off something with its fists up; and onto an animal only where it can be
   * seen and nothing else to shoot at stands nearer, so aiming at a car hits the car.
   */
  const aimShot = (spec: RangedWeapon, input: CombatTickInput, enemies: readonly AimTarget[], animals: readonly AimTarget[]) => {
    // Through a scope the player does the aiming, and the shot goes where the cross is.
    if (weapon.scoped) return { yaw: input.aimYaw, pitch: input.aimPitch, target: null, distance: Infinity };
    const range = Math.min(spec.range, AIM_REACH);
    const locked = pickAssistTarget(origin, input.aimYaw, enemies, spec.assistCone, range);
    if (locked >= 0) return { ...aimAt(origin, enemies[locked]), target: enemies[locked], distance: Infinity };
    const straight = assistedPitch(input.aimYaw, input.aimPitch, range, input.walkerBody);
    const near = animals.filter((animal) => Math.abs(aimAt(origin, animal).pitch - input.aimPitch) < QUARRY_PITCH);
    const picked = pickAssistTarget(origin, input.aimYaw, near, spec.assistCone, range);
    if (picked >= 0) {
      const target = near[picked];
      const away = Math.hypot(target.x - origin.x, target.y - origin.y, target.z - origin.z);
      const at = aimAt(origin, target);
      aimDirection(at.yaw, at.pitch, direction);
      if (away < straight.distance && away <= range
        && !world.physics.raycast(origin, direction, Math.max(0, away - target.radius), input.walkerBody)) return { ...at, target, distance: Infinity };
    }
    return { yaw: input.aimYaw, pitch: straight.pitch, target: null, distance: straight.distance };
  };

  const quarryTargets = (): { animals: readonly Quarry[]; marks: AimTarget[] } => {
    const animals = world.quarry?.() ?? [];
    return { animals, marks: animals.map(({ kind, x, y, z }) => ({ x, y, z, radius: QUARRY[kind].radius })) };
  };

  const muzzleWorld = (kind: WeaponKind, out: THREE.Vector3) => {
    models.hand.updateWorldMatrix(true, false);
    return models.hand.localToWorld(out.copy(models.muzzleLocal(kind)));
  };

  const shotHeight = (input: CombatTickInput) => (weapon.scoped
    ? (input.mounted ? MOUNTED_SCOPE_HEIGHT : SCOPE_HEIGHT)
    : (input.mounted ? MOUNTED_CHEST_HEIGHT : CHEST_HEIGHT));

  const fireGun = (spec: GunWeapon, kind: WeaponKind, input: CombatTickInput) => {
    origin.set(input.position.x, input.position.y + shotHeight(input), input.position.z);
    const { enemies, targets } = enemyTargets();
    const { animals, marks } = quarryTargets();
    const { yaw, pitch } = aimShot(spec, input, targets, marks);
    const from = muzzleWorld(kind, muzzle);

    for (let pellet = 0; pellet < spec.pellets; pellet += 1) {
      const offset = pelletOffset(weapon.shots, pellet, weapon.scoped ? 0 : spec.spread);
      aimDirection(yaw + offset.yaw, pitch + offset.pitch, direction);
      const worldHit = world.physics.raycast(origin, direction, spec.range, input.walkerBody);
      let nearest = worldHit ? worldHit.distance : spec.range;
      let enemyHit = -1;
      for (let i = 0; i < targets.length; i += 1) {
        const distance = raySphere(origin, direction, targets[i], ENEMY_SPECS[enemies[i].kind].hitRadius, nearest);
        if (distance === null || distance >= nearest) continue;
        nearest = distance;
        enemyHit = i;
      }
      let animalHit = -1;
      for (let i = 0; i < marks.length; i += 1) {
        const distance = raySphere(origin, direction, marks[i], marks[i].radius, nearest);
        if (distance === null || distance >= nearest) continue;
        nearest = distance;
        animalHit = i;
      }
      end.copy(origin).addScaledVector(direction, nearest);
      models.addTracer(from, end, input.now);
      last = { what: animalHit >= 0 ? animals[animalHit].kind : enemyHit >= 0 ? 'enemy' : worldHit ? worldHit.body.id : null, distance: nearest, pitch };
      if (animalHit >= 0) hitQuarry(animals[animalHit], spec.damage, input.now);
      else if (enemyHit >= 0) {
        hitEnemy(enemies[enemyHit], spec.damage, direction.x, direction.z, spec.knockback, input.now);
        models.addPuff(end, PUFF_ENEMY, input.now);
      } else if (worldHit) {
        hitBody(worldHit.body, worldHit.point, direction, spec.damage, spec.push, input.now);
      }
    }
  };

  const projectiles: Projectile[] = [];
  const launch = new THREE.Vector3();
  /** Which way and how fast a throw from `origin` goes, into `launch`: to come down by what
   * the aim is on, or a fair way off along it. */
  const aimThrow = (spec: ThrownWeapon, input: CombatTickInput) => {
    const { yaw, pitch, target, distance } = aimShot(spec, input, enemyTargets().targets, quarryTargets().marks);
    let speed = spec.speed;
    let loft = THROW_LOFT;
    // At the foot of an enemy rather than its middle: it drops there anyway, and rolls less.
    if (target) speed = throwSpeed(Math.hypot(target.x - origin.x, target.z - origin.z), target.y - origin.y - target.radius, loft);
    else if (distance < Infinity) speed = throwSpeed(distance * Math.cos(pitch), distance * Math.sin(pitch), loft);
    else loft = Math.min(1.2, Math.max(-0.3, THROW_LOFT + input.aimPitch));
    aimDirection(yaw, loft, launch).multiplyScalar(speed);
    return target;
  };

  const shoot = (spec: LauncherWeapon | ThrownWeapon, kind: WeaponKind, input: CombatTickInput) => {
    origin.set(input.position.x, input.position.y + shotHeight(input), input.position.z);
    if (spec.kind === 'thrown') aimThrow(spec, input);
    else {
      const { yaw, pitch } = aimShot(spec, input, enemyTargets().targets, quarryTargets().marks);
      aimDirection(yaw, pitch, launch).multiplyScalar(spec.speed);
    }
    const from = muzzleWorld(kind, muzzle);
    if (spec.kind === 'launcher') models.addBackblast(from, launch, input.now);
    projectiles.push({
      kind: spec.kind === 'launcher' ? 'rocket' : 'grenade',
      position: origin.clone(),
      velocity: launch.clone(),
      bornAt: input.now,
      burstsAt: input.now + (spec.kind === 'launcher' ? spec.range / spec.speed : spec.fuse),
      drawnFrom: from.clone().sub(origin),
    });
  };

  const toward = new THREE.Vector3();
  const blastFrom = new THREE.Vector3();
  /** Share of a blast at `at` that gets to a point: none past its reach or behind a
   * building. Leaves the way there, not a unit, in `toward`. */
  const reaches = (at: THREE.Vector3, point: THREE.Vector3, size: number, radius: number): number => {
    toward.copy(point).sub(at);
    const share = blastShare(Math.max(0, toward.length() - size), radius);
    if (share <= 0) return 0;
    blastFrom.set(at.x, at.y + BLAST_LIFT, at.z);
    direction.copy(point).sub(blastFrom);
    const away = direction.length();
    if (away - size > 0.1) {
      direction.divideScalar(away);
      if (world.physics.raycast(blastFrom, direction, away - size, null, CATEGORY_BUILDINGS)) return 0;
    }
    return share;
  };

  const explode = (projectile: Projectile, input: CombatTickInput) => {
    const kind: WeaponKind = projectile.kind === 'rocket' ? 'launcher' : 'grenade';
    const spec = WEAPONS[kind] as LauncherWeapon | ThrownWeapon;
    const { now } = input;
    const at = projectile.position;
    heard.add('explosion');
    models.addBlast(at, spec.blastRadius, now);
    const { enemies, targets } = enemyTargets();
    for (let i = 0; i < enemies.length; i += 1) {
      centre.set(targets[i].x, targets[i].y, targets[i].z);
      const share = reaches(at, centre, ENEMY_SPECS[enemies[i].kind].hitRadius, spec.blastRadius);
      if (share > 0) hitEnemy(enemies[i], spec.damage * share, toward.x, toward.z, spec.knockback * share, now);
    }
    const { animals, marks } = quarryTargets();
    for (let i = 0; i < animals.length; i += 1) {
      centre.set(marks[i].x, marks[i].y, marks[i].z);
      const share = reaches(at, centre, marks[i].radius, spec.blastRadius);
      if (share > 0) hitQuarry(animals[i], spec.damage * share, now);
    }
    const reach = spec.blastRadius;
    // Copied: knocking one loose is a change to the world the list is of.
    const near = [...world.physics.bodiesWithin({
      min: new THREE.Vector3(at.x - reach, at.y - reach, at.z - reach),
      max: new THREE.Vector3(at.x + reach, at.y + reach, at.z + reach),
    })];
    for (const body of near) {
      if (body === input.walkerBody || !isTarget(body)) continue;
      // To the nearest of it: a bus shelter is hit by a blast at its end, not at its middle.
      const point = at.clone().clamp(body.aabb.min, body.aabb.max);
      const share = reaches(at, point, 0, reach);
      if (share <= 0) continue;
      const away = body.aabb.min.clone().add(body.aabb.max).multiplyScalar(0.5).sub(at);
      away.y = Math.max(0, away.y) + Math.hypot(away.x, away.z) * BLAST_THROW_UP;
      if (away.lengthSq() < 1e-6) away.set(0, 1, 0);
      hitBody(body, point, away.normalize(), spec.damage * share, spec.push * share, now);
    }
    flushPeerHits(kind);
    // In a vehicle the vehicle has taken it.
    if (input.onFoot) {
      centre.set(input.position.x, input.position.y + CHEST_HEIGHT, input.position.z);
      const share = reaches(at, centre, input.mounted ? MOUNTED_RADIUS : WALKER_RADIUS, reach);
      incoming += spec.damage * share * OWN_BLAST;
    }
  };

  const flightNormal = new THREE.Vector3();
  /** Moves what is in the air on by a tick, and sets off what has met something or run out. */
  const flyProjectiles = (input: CombatTickInput) => {
    if (projectiles.length === 0) return;
    const { targets, enemies } = enemyTargets();
    const { marks } = quarryTargets();
    for (let index = projectiles.length - 1; index >= 0; index -= 1) {
      const projectile = projectiles[index];
      const cast: FlightCast = (from, along, distance) => {
        const solid = world.physics.raycast(from, along, distance, input.walkerBody);
        let nearest = solid?.distance ?? distance;
        let normal = solid?.normal ?? null;
        const meet = (target: AimTarget, radius: number) => {
          const met = raySphere(from, along, target, radius, nearest);
          // Zero is from inside it: a grenade that has rolled between its feet rolls on.
          if (met === null || (met === 0 && projectile.kind === 'grenade')) return;
          nearest = met;
          normal = flightNormal.copy(from).addScaledVector(along, met).sub(centre.set(target.x, target.y, target.z)).normalize();
        };
        for (let i = 0; i < targets.length; i += 1) meet(targets[i], ENEMY_SPECS[enemies[i].kind].hitRadius);
        for (const mark of marks) meet(mark, mark.radius);
        return normal ? { distance: nearest, normal } : null;
      };
      const burst = stepProjectile(projectile, input.now, input.dt, cast);
      if (projectile.kind === 'rocket') models.addTrail(projectile, input.now);
      if (!burst) continue;
      projectiles.splice(index, 1);
      explode(projectile, input);
    }
  };

  const swing = (spec: MeleeWeapon, input: CombatTickInput) => {
    origin.set(input.position.x, input.position.y + CHEST_HEIGHT, input.position.z);
    const { enemies, targets } = enemyTargets();
    const reach = spec.reach + (input.mounted ? MOUNTED_REACH : 0);
    const struck = meleeTargets(origin, input.aimYaw, targets, reach, spec.halfArc);
    const { animals, marks } = quarryTargets();
    // From where the crowbar comes down to, not the chest: a fox or a gull is at its feet.
    origin.y = input.position.y + SWING_HEIGHTS[1];
    const caught = meleeTargets(origin, input.aimYaw, marks, reach, spec.halfArc);
    origin.y = input.position.y + CHEST_HEIGHT;
    heard.add(spec.sound);
    if (struck.length + caught.length > 0) heard.add(spec.strikes);
    for (const index of caught) hitQuarry(animals[index], spec.damage, input.now);
    for (const index of struck) {
      const enemy = enemies[index];
      hitEnemy(enemy, spec.damage, enemy.x - origin.x, enemy.z - origin.z, spec.knockback, input.now);
      centre.set(targets[index].x, targets[index].y, targets[index].z);
      models.addPuff(centre, PUFF_ENEMY, input.now);
    }
    // One thing of the world per swing, the nearest any of the rays finds: a crowbar
    // dents the first thing it meets, not everything in the arc.
    let best: ReturnType<PhysicsWorld['raycast']> = null;
    let bestDirection = 0;
    for (const height of SWING_HEIGHTS) {
      origin.y = input.position.y + height;
      for (const angle of SWING_ANGLES) {
        aimDirection(input.aimYaw + angle, 0, direction);
        const hit = world.physics.raycast(origin, direction, reach, input.walkerBody);
        if (hit && hit.body !== world.physics.ground && (!best || hit.distance < best.distance)) {
          best = hit;
          bestDirection = input.aimYaw + angle;
        }
      }
    }
    last = { what: best ? best.body.id : struck.length > 0 ? 'enemy' : caught.length > 0 ? animals[caught[0]].kind : null, distance: best ? best.distance : 0, pitch: 0 };
    if (best) {
      heard.add(spec.strikes);
      aimDirection(bestDirection, 0, direction);
      hitBody(best.body, best.point, direction, spec.damage, spec.push, input.now);
    }
  };

  const reticleState = { point: new THREE.Vector3(), visible: false, locked: false };
  let last: ReturnType<CombatSystem['lastHit']> = null;

  let reticleAt = Number.NEGATIVE_INFINITY;
  const updateReticle = (input: CombatTickInput) => {
    // Up to seven rays, each walking every body's bounds: at the tick rate, several times
    // a frame, that is more than the reticle needs to keep up with a turning walker.
    if (input.armed && weapon.drawn && input.now - reticleAt < RETICLE_INTERVAL) return;
    reticleAt = input.now;
    reticleState.visible = false;
    const drawn = weapon.drawn;
    if (!input.armed || !drawn) return;
    const spec = WEAPONS[drawn];
    // The scope has a cross of its own.
    if (spec.kind === 'melee' || weapon.scoped) return;
    origin.set(input.position.x, input.position.y + shotHeight(input), input.position.z);
    if (spec.kind === 'thrown') {
      reticleState.locked = aimThrow(spec, input) !== null;
      landingPoint(origin, launch, (x, z) => world.groundAt(x, z, origin.y), reticleState.point);
      reticleState.visible = true;
      return;
    }
    const { targets } = enemyTargets();
    const { yaw, pitch, target } = aimShot(spec, input, targets, quarryTargets().marks);
    if (target) {
      reticleState.point.set(target.x, target.y, target.z);
    } else {
      aimDirection(yaw, pitch, direction);
      const range = Math.min(spec.range, AIM_REACH);
      const hit = world.physics.raycast(origin, direction, range, input.walkerBody);
      reticleState.point.copy(origin).addScaledVector(direction, hit ? hit.distance : range);
    }
    reticleState.visible = true;
    reticleState.locked = target !== null;
  };

  const damageVehicle = (vehicle: CombatVehicle, damage: number): boolean => {
    if (vehicle.wrecked || !(damage > 0)) return false;
    if (ledger.hit(vehicle.id, VEHICLE_HEALTH[vehicle.kind], damage) !== 'destroyed') return false;
    world.wreck(vehicle);
    // Heard with the next tick's sounds: this lands between ticks, after the last one's
    // were handed over.
    pendingSounds.add('wreck');
    impulse.set(0, vehicle.body.mass * WRECK_LIFT, 0);
    applyImpulse(vehicle.body, impulse, vehicle.body.position);
    return true;
  };

  /** Takes `damage` off the walker: whether that knocked them down, which sends everyone off. */
  const hurt = (damage: number, now: number): boolean => {
    if (!hurtPlayer(health, damage, now)) {
      heard.add('hurt');
      return false;
    }
    heard.add('down');
    clearEnemies(director, now, PLAYER_HEALTH.downedPause);
    horde.clear(now, PLAYER_HEALTH.downedPause);
    return true;
  };

  return {
    models,
    weapon,
    health,
    director,
    ledger,
    horde,
    lastHit: () => last,
    selectWeapon(kind) {
      if (!world.hasWeapon(kind)) return false;
      selectWeapon(weapon, kind);
      return true;
    },
    cycleWeapon() {
      cycleWeapon(weapon, WEAPON_ORDER.filter((kind) => world.hasWeapon(kind)));
    },
    toggleScope() {
      toggleScope(weapon);
    },
    heal(points) {
      health.hp = Math.min(health.max, health.hp + points);
    },
    projectiles: () => projectiles,
    pickups: () => pickups,
    receive(damage) {
      if (damage > 0) incoming += damage;
    },
    damageVehicle,

    tick(input) {
      const { now, dt } = input;
      let downed = false;
      let dry = false;
      heard.clear();
      for (const sound of pendingSounds) heard.add(sound);
      pendingSounds.clear();
      if (incoming > 0) {
        downed = hurt(incoming, now);
        incoming = 0;
      }
      random = input.random;
      // A weapon put down from the inventory is out of the hand before it can be used.
      if (weapon.drawn && !world.hasWeapon(weapon.drawn)) takeInHand(weapon, null);
      if (!input.armed) weapon.scoped = false;
      // Checked before anyone moves so a fast car that moved into an enemy during the last
      // physics tick runs it over instead of the character controller pushing it clear first.
      runOver(now);
      if (!input.enemiesOn) {
        if (director.enemies.length > 0) clearEnemies(director, now);
      } else {
        const isNight = (input.night ?? 0) >= NIGHT.comes;
        if (input.onFoot && wantsSpawn(director, now)) {
          const point = spawnPointAround(input.position.x, input.position.z, input.random);
          const haunt = isNight ? world.hauntAt?.(point.x, point.z) ?? null : null;
          const dayHaunt = !isNight ? world.dayHauntAt?.(point.x, point.z) ?? null : null;
          const kind = haunt
            ? pickNightKind(director, haunt, input.random)
            : dayHaunt
              ? pickDayKind(director, dayHaunt, input.random, now)
              : pickSpawnKind(director);
          // A place that has all it may hold is left at that, and asked again in a while.
          if (kind === null) director.nextSpawnAt = now + FULL_HAUNT_WAIT;
          // Open water and the inside of a building are no place for an enemy. Tried again
          // next tick rather than looped here: a walker on a jetty has water most of the
          // way round, and one in an alley walls.
          else if (world.canSpawnAt(point.x, point.z)) {
            const groundY = world.groundAt(point.x, point.z);
            if (inTheOpen(point.x, groundY, point.z, kind)) {
              addEnemy(director, point.x, groundY, point.z, input.position.x, input.position.z, now, kind);
            }
          }
        }
        if ((input.night ?? 0) < NIGHT.goes) endNight(director, now);
        else if (isNight) endDay(director);
        const damage = stepEnemies(director, {
          x: input.position.x, y: input.position.y, z: input.position.z,
          radius: input.mounted ? MOUNTED_RADIUS : WALKER_RADIUS,
          facing: input.viewYaw ?? input.aimYaw,
          stamina: input.stamina,
          grounded: input.grounded,
        }, now, dt, enemyWorld, stepEffects);
        listen(input, now);
        if (stepEffects.stomped && stepEffects.stompAt) {
          heard.add('stomp');
          centre.set(stepEffects.stompAt.x, world.groundAt(stepEffects.stompAt.x, stepEffects.stompAt.z) + 0.3, stepEffects.stompAt.z);
          models.addPuff(centre, PUFF_PROP, now);
        }
        if (stepEffects.poleJab) heard.add('clack');
        if (stepEffects.mumbling && now >= nextMumbleAt) {
          heard.add('mumble');
          nextMumbleAt = now + 1.8;
        }
        if (stepEffects.wailing && now >= nextWailAt) {
          heard.add('wail');
          nextWailAt = now + 1.1;
        }
        if (input.onFoot && damage > 0) downed = hurt(damage, now) || downed;
        pruneEnemies(director, now, input.position.x, input.position.z);
      }
      const mauled = stepHorde(input);
      if (mauled > 0) downed = hurt(mauled, now) || downed;
      runOverQuarry(now);
      stepPlayerHealth(health, now, dt);
      flyProjectiles(input);

      // Kept to put back on a dry click: the swing, the kick and the muzzle flash are all
      // drawn from lastAttackAt, and an empty gun that kicked and flashed looked fired.
      const lastAttackAt = weapon.lastAttackAt;
      if (input.armed && input.trigger && tryAttack(weapon, now)) {
        const kind = weapon.drawn!;
        const spec = WEAPONS[kind];
        if (spec.kind !== 'melee') {
          // The cooldown has run either way, so an empty gun clicks at its rate of fire.
          if (world.spendRound(kind)) {
            heard.add(spec.sound);
            if (spec.kind === 'gun') fireGun(spec, kind, input);
            else shoot(spec, kind, input);
            flushPeerHits(kind);
          } else {
            dry = true;
            weapon.lastAttackAt = lastAttackAt;
            heard.add('empty');
          }
        } else {
          swing(spec, input);
          flushPeerHits(kind);
        }
      }
      const { picked, noRoom } = pickups.length > 0 ? collect(input) : { picked: NOTHING_PICKED, noRoom: false };
      updateReticle(input);
      return {
        downed,
        sounds: heard.size > 0 ? [...heard] : NO_SOUNDS,
        dry,
        picked,
        noRoom,
        staminaDrain: input.enemiesOn && input.onFoot ? stepEffects.staminaDrain : 0,
        boredomSlow: input.enemiesOn && input.onFoot ? stepEffects.boredomSlow : 1,
        shoveX: input.enemiesOn && input.onFoot ? stepEffects.shoveX : 0,
        shoveZ: input.enemiesOn && input.onFoot ? stepEffects.shoveZ : 0,
      };
    },

    draw(now, armed, camera) {
      models.drawEnemies(director.enemies, now);
      hordeModels.draw(horde.zombies, now, camera);
      // The last grenade is out of the inventory before the tick that empties the hand.
      const loaded = weapon.drawn !== null && world.rounds(weapon.drawn) !== 0;
      models.drawWeapon(armed ? weapon.drawn : null, now, weapon.lastAttackAt, loaded);
      models.drawEffects(now, camera);
      models.drawProjectiles(projectiles, now);
      models.drawPickups(pickups, now);
      models.drawReticle(armed && reticleState.visible ? reticleState.point : null, reticleState.locked ? AIM_LOCK_COLOUR : null, camera);
    },

    reading(enemiesOn, hordeOn = false) {
      return {
        weapon: weapon.drawn,
        hp: Math.round(health.hp),
        maxHp: health.max,
        enemiesOn,
        hordeOn,
        enemies: aliveCount(director),
        kills: director.kills,
        destroyed: ledger.destroyedCount(),
        ammo: weapon.drawn ? world.rounds(weapon.drawn) : null,
        scoped: weapon.scoped,
      };
    },

    spawnEnemyAt(x, z, faceX, faceZ, now, kind) {
      return addEnemy(director, x, world.groundAt(x, z), z, faceX, faceZ, now, kind);
    },

    clearEnemies(now) {
      clearEnemies(director, now);
    },

    dispose() {
      hordeModels.dispose();
      models.dispose();
    },
  };
}
