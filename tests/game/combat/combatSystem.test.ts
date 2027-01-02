import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createCombatSystem, type CombatTickInput, type CombatVehicle, type CombatWorld } from '@/game/combat/combatSystem';
import { ENEMY, ENEMY_SPECS } from '@/game/combat/enemies';
import { hurtPlayer, PLAYER_HEALTH, PROP_HEALTH, VEHICLE_HEALTH } from '@/game/combat/health';
import { WEAPON_ORDER, WEAPONS, type WeaponKind } from '@/game/combat/weapons';
import type { ItemStack } from '@/game/inventory/inventory';
import { QUARRY, type Quarry, type QuarryKind } from '@/game/hunting/quarry';
import { createBody, type RigidBody } from '@/physics/rigidBody';
import { box, collider, CATEGORY_BUILDINGS, CATEGORY_CAR, CATEGORY_PROPS, CATEGORY_TRAINS } from '@/physics/types';
import { createPhysicsWorld, type PhysicsWorld } from '@/physics/world';

const DT = 1 / 60;

function setup(options: {
  vehicles?: CombatVehicle[];
  canSpawnAt?: (x: number, z: number) => boolean;
  /** What is carried, and how many rounds for each gun: everything, and plenty, unless
   * the test is about running out. */
  carried?: Set<WeaponKind>;
  rounds?: Partial<Record<WeaponKind, number>>;
  room?: boolean;
  hitPeer?: CombatWorld['hitPeer'];
  hitPeerVehicle?: CombatWorld['hitPeerVehicle'];
  quarry?: Quarry[];
  driven?: RigidBody;
  hauntAt?: CombatWorld['hauntAt'];
} = {}) {
  const physics = createPhysicsWorld();
  const vehicles = options.vehicles ?? [];
  const wreck = vi.fn((vehicle: CombatVehicle) => { vehicle.wrecked = true; });
  const carried = options.carried ?? new Set<WeaponKind>(WEAPON_ORDER);
  const rounds: Partial<Record<WeaponKind, number>> = options.rounds
    ?? { pistol: 999, shotgun: 999, rifle: 999, sniper: 999, launcher: 999, grenade: 999 };
  const pockets: ItemStack[] = [];
  const dead = new Set<Quarry>();
  for (const animal of options.quarry ?? []) {
    const { hit } = animal;
    animal.hit = (damage) => { const killed = hit.call(animal, damage); if (killed) dead.add(animal); return killed; };
  }
  const world: CombatWorld = {
    physics,
    groundAt: () => 0,
    canSpawnAt: options.canSpawnAt ?? (() => true),
    hauntAt: options.hauntAt,
    vehicles: () => vehicles,
    wreck,
    hasWeapon: (kind) => carried.has(kind),
    rounds: (kind) => (WEAPONS[kind].kind === 'melee' ? null : rounds[kind] ?? 0),
    spendRound: (kind) => {
      if (WEAPONS[kind].kind === 'melee') return true;
      if ((rounds[kind] ?? 0) <= 0) return false;
      rounds[kind] = (rounds[kind] ?? 0) - 1;
      return true;
    },
    hitPeer: options.hitPeer,
    hitPeerVehicle: options.hitPeerVehicle,
    quarry: () => (options.quarry ?? []).filter((animal) => !dead.has(animal)),
    driven: () => options.driven ?? null,
    take: (stacks) => {
      if (options.room === false) return false;
      pockets.push(...stacks);
      return true;
    },
  };
  for (const vehicle of vehicles) physics.addBody(vehicle.body);
  const combat = createCombatSystem(world);
  let now = 0;
  const base = (): CombatTickInput => ({
    now,
    dt: DT,
    position: new THREE.Vector3(0, 0, 0),
    aimYaw: 0,
    aimPitch: 0,
    walkerBody: null,
    onFoot: true,
    armed: true,
    trigger: false,
    enemiesOn: false,
    random: () => 0.5,
  });
  const run = (seconds: number, overrides: Partial<CombatTickInput> = {}) => {
    for (let t = 0; t < Math.round(seconds / DT); t += 1) {
      now += DT;
      combat.tick({ ...base(), ...overrides, now });
      physics.step(DT);
    }
  };
  return { physics, combat, world, wreck, run, now: () => now, carried, rounds, pockets };
}

/** A post box standing `z` metres ahead, anchored like the prop layer's. */
function postBox(physics: PhysicsWorld, z: number) {
  const body = createBody({
    id: 'prop:box',
    type: 'static',
    colliders: [collider(box(0.25, 0.7, 0.25), new THREE.Vector3(0, 0.7, 0))],
    position: new THREE.Vector3(0, 0, z),
    userData: { layer: 'props', propId: 'box', propKind: 'mailbox', mass: 60, anchorImpulse: 3_000, category: CATEGORY_PROPS },
  });
  physics.addBody(body);
  return body;
}

/** Another player on foot, as peerBodies.ts makes one: carried, in the trains' category. */
function peerWalker(physics: PhysicsWorld, id: string, z: number) {
  const body = createBody({
    id: `peer:${id}`,
    colliders: [collider(box(0.3, 0.7, 0.3), new THREE.Vector3(0, 0.7, 0))],
    position: new THREE.Vector3(0, 0.3, z),
    userData: { kind: 'peer', carried: true, category: CATEGORY_TRAINS, peerId: id },
  });
  physics.addBody(body);
  return body;
}

/** An animal standing at (x, z), its feet `y` up. */
function animal(kind: QuarryKind, z: number, x = 0, y = 0): Quarry & { hurt: number } {
  return {
    kind, x, y: y + QUARRY[kind].centreY, z, hurt: 0,
    hit(damage) {
      this.hurt += damage;
      return this.hurt >= QUARRY[kind].hp;
    },
  };
}

describe('animals', () => {
  it('are killed by shots, a deer by its second, with a kill heard', () => {
    const deer = animal('deer', 20, 1);
    const { combat, run } = setup({ quarry: [deer] });
    combat.selectWeapon('pistol');
    run(DT * 2, { trigger: true });
    expect(deer.hurt).toBe(25);
    expect(combat.lastHit()?.what).toBe('deer');
    run(0.4, { trigger: true });
    expect(deer.hurt).toBe(50);
    run(1, { trigger: true });
    expect(deer.hurt).toBe(50);
  });

  it('are shot out of the air, but not from straight overhead', () => {
    const over = animal('gull', 20, 0, 9);
    const above = animal('gull', 3, 0, 15);
    const { combat, run } = setup({ quarry: [above, over] });
    combat.selectWeapon('pistol');
    run(DT * 2, { trigger: true });
    expect(over.hurt).toBeGreaterThan(0);
    expect(above.hurt).toBe(0);
  });

  it('draw no fire off an enemy, or off something nearer in the way', () => {
    const fox = animal('fox', 12, -0.8);
    const first = setup({ quarry: [fox] });
    first.combat.spawnEnemyAt(0.6, 14, 0, 0, 0);
    first.combat.selectWeapon('pistol');
    first.run(DT * 2, { trigger: true, enemiesOn: true });
    expect(first.combat.lastHit()?.what).toBe('enemy');
    const second = setup({ quarry: [animal('fox', 12)] });
    postBox(second.physics, 5);
    second.combat.selectWeapon('pistol');
    second.run(DT * 2, { trigger: true });
    expect(second.combat.lastHit()?.what).toBe('prop:box');
  });

  it('are hit with the crowbar at the walker\'s feet, and not out of reach', () => {
    const fox = animal('fox', 1.4);
    const far = animal('fox', 4);
    const { combat, run } = setup({ quarry: [fox, far] });
    combat.selectWeapon('crowbar');
    run(DT * 2, { trigger: true });
    expect(fox.hurt).toBeGreaterThan(QUARRY.fox.hp);
    expect(far.hurt).toBe(0);
  });

  it('are run over by the vehicle being driven, which a horse slows', () => {
    const drive = (speed: number) => {
      const body = createBody({
        id: 'driven', type: 'dynamic', mass: 1200, colliders: [collider(box(0.9, 0.7, 2.2), new THREE.Vector3(0, 0.8, 0))],
        position: new THREE.Vector3(0, 0, 10), userData: { category: CATEGORY_CAR },
      });
      body.linearVelocity.set(0, 0, speed);
      const horse = animal('horse', 12.5);
      const { run } = setup({ quarry: [horse], driven: body });
      run(DT);
      return { horse, body };
    };
    const slow = drive(3);
    expect(slow.horse.hurt).toBe(0);
    const fast = drive(15);
    expect(fast.horse.hurt).toBe(Infinity);
    expect(fast.body.linearVelocity.z).toBeLessThan(13);
    expect(fast.body.linearVelocity.z).toBeGreaterThan(8);
  });
});

describe('other players', () => {
  it('reports a pistol shot at a player as one hit, though its body is carried', () => {
    const hitPeer = vi.fn();
    const { physics, combat, run } = setup({ hitPeer });
    peerWalker(physics, 'p1', 6);
    combat.selectWeapon('pistol');
    run(DT * 2, { trigger: true });
    expect(hitPeer).toHaveBeenCalledTimes(1);
    expect(hitPeer).toHaveBeenCalledWith('p1', WEAPONS.pistol.damage, 'pistol');
  });

  it('sums a shotgun blast into one hit rather than a hit a pellet', () => {
    const hitPeer = vi.fn();
    const { physics, combat, run } = setup({ hitPeer });
    peerWalker(physics, 'p1', 3);
    combat.selectWeapon('shotgun');
    run(DT * 2, { trigger: true });
    expect(hitPeer).toHaveBeenCalledTimes(1);
    const [, damage] = hitPeer.mock.calls[0];
    expect(damage).toBeGreaterThan(WEAPONS.shotgun.damage);
    expect(damage).toBeLessThanOrEqual(WEAPONS.shotgun.damage * 8);
  });

  it('lands a crowbar swing on a player in reach', () => {
    const hitPeer = vi.fn();
    const { physics, combat, run } = setup({ hitPeer });
    peerWalker(physics, 'p1', 1.2);
    combat.selectWeapon('crowbar');
    run(DT * 2, { trigger: true });
    expect(hitPeer).toHaveBeenCalledWith('p1', WEAPONS.crowbar.damage, 'crowbar');
  });

  it('hits a player\'s car as their vehicle, never as the people in it', () => {
    const hitPeer = vi.fn();
    const hitPeerVehicle = vi.fn();
    const { physics, combat, run } = setup({ hitPeer, hitPeerVehicle });
    const body = peerWalker(physics, 'p1', 6);
    delete body.userData.peerId;
    body.userData.peerVehicle = 'p1';
    combat.selectWeapon('pistol');
    run(DT * 2, { trigger: true });
    expect(hitPeer).not.toHaveBeenCalled();
    expect(hitPeerVehicle).toHaveBeenCalledWith('p1', WEAPONS.pistol.damage, 'pistol');
    // A stand-in carried to where the car is drawn: a shove there would be overwritten.
    expect(Math.hypot(body.linearVelocity.x, body.linearVelocity.z)).toBe(0);
  });

  it('takes a hit another player landed off health at the next tick, and says so', () => {
    const { combat, run } = setup();
    combat.receive(30);
    expect(combat.health.hp).toBe(PLAYER_HEALTH.max);
    run(DT);
    expect(combat.health.hp).toBe(PLAYER_HEALTH.max - 30);
  });

  it('knocks the walker down at zero as any other damage does', () => {
    const { combat, run } = setup();
    combat.receive(PLAYER_HEALTH.max + 5);
    run(DT);
    expect(combat.health.downs).toBe(1);
    expect(combat.health.hp).toBe(PLAYER_HEALTH.max);
  });
});

describe('guns', () => {
  it('wears a post box down and knocks it loose at the last hit, away from the walker', () => {
    const { physics, combat, run } = setup();
    const listener = vi.fn();
    physics.onDislodge(listener);
    const post = postBox(physics, 8);
    combat.selectWeapon('pistol');
    const shotsNeeded = Math.ceil(PROP_HEALTH.mailbox / WEAPONS.pistol.damage);
    // One cooldown short of the shot that breaks it.
    run(WEAPONS.pistol.cooldown * (shotsNeeded - 1) - DT, { trigger: true });
    expect(post.type).toBe('static');
    run(WEAPONS.pistol.cooldown + DT, { trigger: true });
    expect(post.type).toBe('dynamic');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(combat.ledger.destroyedCount()).toBe(1);
    // Goes over away from the walker. Not checked lying still: a loose box in this engine
    // turns about its base, and rocks rather than settles on its side.
    let leaned = 1;
    const up = new THREE.Vector3();
    for (let t = 0; t < 60; t += 1) {
      run(DT);
      leaned = Math.min(leaned, up.set(0, 1, 0).applyQuaternion(post.quaternion).y);
    }
    expect(post.position.z).toBeGreaterThan(8);
    expect(leaned).toBeLessThan(0.5);
  });

  it('dips onto something low it can damage, under a level aim', () => {
    const { physics, combat, run } = setup();
    // A bench-height crate six metres ahead: its top is well under the chest a shot
    // leaves from, so a level shot passes over it.
    const crate = createBody({
      id: 'prop:crate', type: 'static', colliders: [collider(box(0.6, 0.25, 0.3), new THREE.Vector3(0, 0.25, 0))],
      position: new THREE.Vector3(0, 0, 6),
      userData: { layer: 'props', propId: 'crate', propKind: 'bench', mass: 40, anchorImpulse: 900, category: CATEGORY_PROPS },
    });
    physics.addBody(crate);
    combat.selectWeapon('pistol');
    run(DT * 2, { trigger: true });
    expect(combat.ledger.remaining('prop:crate', PROP_HEALTH.bench)).toBe(PROP_HEALTH.bench - WEAPONS.pistol.damage);
  });

  it('stops at a wall: what is behind it is not hit', () => {
    const { physics, combat, run } = setup();
    physics.addBody(createBody({
      id: 'wall', type: 'static', colliders: [collider(box(3, 3, 0.2))], position: new THREE.Vector3(0, 1.5, 4),
      userData: { category: CATEGORY_BUILDINGS },
    }));
    const post = postBox(physics, 8);
    combat.selectWeapon('pistol');
    run(5, { trigger: true });
    expect(post.type).toBe('static');
    expect(combat.ledger.destroyedCount()).toBe(0);
  });

  it('kills an enemy a little off the aim through the assist, and counts it', () => {
    const { combat, run, now } = setup();
    const enemy = combat.spawnEnemyAt(Math.sin(0.07) * 15, Math.cos(0.07) * 15, 0, 0, now());
    combat.selectWeapon('pistol');
    run(WEAPONS.pistol.cooldown * Math.ceil(ENEMY_SPECS.bearman.maxHp / WEAPONS.pistol.damage), { trigger: true, enemiesOn: true });
    expect(enemy.diedAt).not.toBeNull();
    expect(combat.director.kills).toBe(1);
    expect(combat.reading(true).kills).toBe(1);
  });

  it('wrecks a vehicle once its health is gone, and throws it up', () => {
    const body = createBody({
      id: 'vehicle:car', mass: 1250, colliders: [collider(box(0.9, 0.7, 2.1), new THREE.Vector3(0, 0.7, 0))],
      position: new THREE.Vector3(0, 0, 10),
    });
    const car: CombatVehicle = { id: 'gta-car-1', kind: 'traffic', body, wrecked: false };
    const { combat, wreck, run } = setup({ vehicles: [car] });
    combat.selectWeapon('pistol');
    const shots = Math.ceil(VEHICLE_HEALTH.traffic / WEAPONS.pistol.damage);
    run(WEAPONS.pistol.cooldown * (shots - 1) + DT * 2, { trigger: true });
    expect(wreck).toHaveBeenCalledTimes(1);
    expect(car.wrecked).toBe(true);
    expect(body.linearVelocity.y).toBeGreaterThan(1);
  });

  it('wrecks a vehicle from a crash out of the same health gunfire wears down', () => {
    const body = createBody({
      id: 'vehicle:car', mass: 1250, colliders: [collider(box(0.9, 0.7, 2.1), new THREE.Vector3(0, 0.7, 0))],
      position: new THREE.Vector3(0, 0, 10),
    });
    const car: CombatVehicle = { id: 'gta-car-1', kind: 'traffic', body, wrecked: false };
    const { combat, wreck, run } = setup({ vehicles: [car] });
    combat.selectWeapon('pistol');
    run(DT * 2, { trigger: true });
    expect(car.wrecked).toBe(false);
    expect(combat.damageVehicle(car, VEHICLE_HEALTH.traffic - WEAPONS.pistol.damage - 1)).toBe(false);
    expect(combat.damageVehicle(car, 1)).toBe(true);
    expect(wreck).toHaveBeenCalledTimes(1);
    expect(combat.damageVehicle(car, 50)).toBe(false);
    // Heard with the next tick, which comes after the crash.
    const result = combat.tick({
      now: 99, dt: DT, position: new THREE.Vector3(), aimYaw: 0, aimPitch: 0, walkerBody: null,
      onFoot: true, armed: false, trigger: false, enemiesOn: false, random: () => 0.5,
    });
    expect(result.sounds).toContain('wreck');
  });

  it('does nothing holstered, or unarmed', () => {
    const { physics, combat, run } = setup();
    const post = postBox(physics, 3);
    run(3, { trigger: true });
    combat.selectWeapon('pistol');
    run(3, { trigger: true, armed: false });
    expect(post.type).toBe('static');
    expect(combat.weapon.shots).toBe(0);
  });
});

describe('the crowbar', () => {
  it('hits an enemy within reach, down to its death, and not one out of reach', () => {
    const { combat, run, now } = setup();
    const near = combat.spawnEnemyAt(0, 1.6, 0, 0, now());
    const far = combat.spawnEnemyAt(4, 6, 0, 0, now());
    combat.selectWeapon('crowbar');
    run(DT, { trigger: true, enemiesOn: true });
    expect(near.hp).toBe(ENEMY_SPECS.bearman.maxHp - WEAPONS.crowbar.damage);
    expect(far.hp).toBe(ENEMY_SPECS.bearman.maxHp);
    near.hp = 1;
    run(WEAPONS.crowbar.cooldown + DT * 2, { trigger: true, enemiesOn: true });
    expect(near.diedAt).not.toBeNull();
    expect(far.diedAt).toBeNull();
  });

  it('dents the post box it is swung at', () => {
    const { physics, combat, run } = setup();
    postBox(physics, 1.2);
    combat.selectWeapon('crowbar');
    run(DT * 2, { trigger: true });
    expect(combat.ledger.remaining('prop:box', PROP_HEALTH.mailbox)).toBe(PROP_HEALTH.mailbox - WEAPONS.crowbar.damage);
  });
});

describe('the inventory', () => {
  const tick = (combat: ReturnType<typeof setup>['combat'], t: number, overrides: Partial<CombatTickInput> = {}) => combat.tick({
    now: t, dt: DT, position: new THREE.Vector3(), aimYaw: 0, aimPitch: 0, walkerBody: null,
    onFoot: true, armed: true, trigger: false, enemiesOn: false, random: () => 0.5, ...overrides,
  });

  it('draws only a weapon that is carried', () => {
    const { combat } = setup({ carried: new Set(['crowbar']) });
    expect(combat.selectWeapon('pistol')).toBe(false);
    expect(combat.weapon.drawn).toBeNull();
    expect(combat.selectWeapon('crowbar')).toBe(true);
    expect(combat.weapon.drawn).toBe('crowbar');
  });

  it('cycles through carried weapons only', () => {
    const { combat } = setup({ carried: new Set(['crowbar', 'shotgun']) });
    const seen: Array<WeaponKind | null> = [];
    for (let i = 0; i < 3; i += 1) {
      combat.cycleWeapon();
      seen.push(combat.weapon.drawn);
    }
    expect(seen).toEqual(['crowbar', 'shotgun', null]);
  });

  it('spends a round a shot, then clicks dry and fires nothing', () => {
    const { combat, rounds } = setup({ rounds: { pistol: 2 } });
    combat.selectWeapon('pistol');
    let t = 0;
    const results = [];
    for (let i = 0; i < 4; i += 1) {
      t += WEAPONS.pistol.cooldown + DT;
      results.push(tick(combat, t, { trigger: true }));
    }
    expect(rounds.pistol).toBe(0);
    expect(results.map((result) => result.dry)).toEqual([false, false, true, true]);
    expect(results[0].sounds).toContain('pistol');
    expect(results[2].sounds).toEqual(['empty']);
    expect(combat.reading(false).ammo).toBe(0);
  });

  it('shows no flash or kick for an empty gun: nothing fired', () => {
    const { combat } = setup({ rounds: { pistol: 1 } });
    combat.selectWeapon('pistol');
    tick(combat, 1, { trigger: true });
    expect(combat.weapon.lastAttackAt).toBe(1);
    const dry = tick(combat, 1 + WEAPONS.pistol.cooldown + DT, { trigger: true });
    expect(dry.dry).toBe(true);
    expect(combat.weapon.lastAttackAt).toBe(1);
  });

  it('spends one shell a shotgun shot, whatever its pellets', () => {
    const { combat, rounds } = setup({ rounds: { shotgun: 5 } });
    combat.selectWeapon('shotgun');
    tick(combat, 1, { trigger: true });
    expect(rounds.shotgun).toBe(4);
    expect(combat.reading(false).ammo).toBe(4);
  });

  it('holsters a weapon no longer carried on the next tick', () => {
    const { combat, carried } = setup();
    combat.selectWeapon('pistol');
    carried.delete('pistol');
    const result = tick(combat, 1, { trigger: true });
    expect(combat.weapon.drawn).toBeNull();
    expect(result.sounds).toEqual([]);
  });

  it('reads no ammunition for the crowbar or empty hands', () => {
    const { combat } = setup();
    expect(combat.reading(false).ammo).toBeNull();
    combat.selectWeapon('crowbar');
    expect(combat.reading(false).ammo).toBeNull();
  });

  it('heals up to the maximum, and no further', () => {
    const { combat, now } = setup();
    hurtPlayer(combat.health, 70, now());
    combat.heal(40);
    expect(combat.health.hp).toBe(70);
    combat.heal(40);
    expect(combat.health.hp).toBe(PLAYER_HEALTH.max);
  });
});

describe('ammunition dropped by an enemy', () => {
  const tick = (combat: ReturnType<typeof setup>['combat'], t: number, overrides: Partial<CombatTickInput> = {}) => combat.tick({
    now: t, dt: DT, position: new THREE.Vector3(), aimYaw: 0, aimPitch: 0, walkerBody: null,
    onFoot: true, armed: true, trigger: false, enemiesOn: true, random: () => 0, ...overrides,
  });
  /** Kills one at (0, 1.5) with the crowbar, which drops what random() = 0 decides. */
  const killOne = (state: ReturnType<typeof setup>) => {
    const enemy = state.combat.spawnEnemyAt(0, 1.5, 0, 0, 0);
    state.combat.selectWeapon('crowbar');
    enemy.hp = 1;
    tick(state.combat, 1, { trigger: true });
    expect(enemy.diedAt).not.toBeNull();
  };

  it('is left where the enemy died, and picked up by walking onto it', () => {
    const state = setup();
    killOne(state);
    expect(state.combat.pickups()).toHaveLength(1);
    const [pickup] = state.combat.pickups();
    expect(pickup.stacks[0].item).toBe('pistol-rounds');
    // Away from it, nothing; onto it, taken.
    expect(tick(state.combat, 3, { position: new THREE.Vector3(10, 0, 10) }).picked).toEqual([]);
    const result = tick(state.combat, 4, { position: new THREE.Vector3(pickup.x, 0, pickup.z) });
    expect(result.picked).toEqual(pickup.stacks);
    expect(result.sounds).toContain('pickup');
    expect(state.pockets).toEqual(pickup.stacks);
    expect(state.combat.pickups()).toHaveLength(0);
  });

  it('stays when there is no room, saying so once', () => {
    const state = setup({ room: false });
    killOne(state);
    const [pickup] = state.combat.pickups();
    const at = new THREE.Vector3(pickup.x, 0, pickup.z);
    expect(tick(state.combat, 3, { position: at }).noRoom).toBe(true);
    expect(tick(state.combat, 3 + DT, { position: at }).noRoom).toBe(false);
    expect(state.combat.pickups()).toHaveLength(1);
  });

  it('is gone after a minute', () => {
    const state = setup();
    killOne(state);
    tick(state.combat, 60, { position: new THREE.Vector3(50, 0, 50), enemiesOn: false });
    expect(state.combat.pickups()).toHaveLength(1);
    tick(state.combat, 62, { position: new THREE.Vector3(50, 0, 50), enemiesOn: false });
    expect(state.combat.pickups()).toHaveLength(0);
  });

  it('is not left when the roll says not', () => {
    const state = setup();
    const enemy = state.combat.spawnEnemyAt(0, 1.5, 0, 0, 0);
    state.combat.selectWeapon('crowbar');
    enemy.hp = 1;
    tick(state.combat, 1, { trigger: true, random: () => 0.9 });
    expect(enemy.diedAt).not.toBeNull();
    expect(state.combat.pickups()).toHaveLength(0);
  });
});

describe('sounds', () => {
  it('hears each shot, swing, hit, kill and breakage once a tick', () => {
    const { physics, combat, now } = setup();
    let t = now();
    const tick = (overrides: Partial<CombatTickInput>) => {
      t += DT;
      const result = combat.tick({
        now: t, dt: DT, position: new THREE.Vector3(), aimYaw: 0, aimPitch: 0, walkerBody: null,
        onFoot: true, armed: true, trigger: true, enemiesOn: true, random: () => 0.5, ...overrides,
      });
      physics.step(DT);
      return result.sounds;
    };

    combat.selectWeapon('crowbar');
    expect(tick({})).toEqual(['swing']);

    const enemy = combat.spawnEnemyAt(0, 1.5, 0, 0, t);
    t += WEAPONS.crowbar.cooldown;
    expect(new Set(tick({}))).toEqual(new Set(['swing', 'thud', 'hit', 'hurt']));
    enemy.hp = 1;
    t += WEAPONS.crowbar.cooldown;
    expect(tick({})).toContain('kill');
    expect(enemy.diedAt).not.toBeNull();

    combat.selectWeapon('shotgun');
    t += 1;
    expect(tick({})).toEqual(['shotgun']);
    // Nothing fired, nothing heard.
    expect(tick({ trigger: false })).toEqual([]);

    postBox(physics, 2.5);
    combat.selectWeapon('pistol');
    const heard = new Set<string>();
    for (let i = 0; i < 4; i += 1) {
      t += WEAPONS.pistol.cooldown;
      for (const sound of tick({ enemiesOn: false })) heard.add(sound);
    }
    expect(heard).toEqual(new Set(['pistol', 'break']));
  });

  it('hears the walker hurt, and knocked down', () => {
    const { combat, now } = setup();
    let t = now();
    for (let i = 0; i < 2; i += 1) combat.spawnEnemyAt(Math.sin(i * 3) * 1.1, Math.cos(i * 3) * 1.1, 0, 0, t);
    const heard = new Set<string>();
    for (let i = 0; i < 600 && !heard.has('down'); i += 1) {
      t += DT;
      const result = combat.tick({
        now: t, dt: DT, position: new THREE.Vector3(), aimYaw: 0, aimPitch: 0, walkerBody: null,
        onFoot: true, armed: false, trigger: false, enemiesOn: true, random: () => 0.5,
      });
      for (const sound of result.sounds) heard.add(sound);
    }
    expect(heard).toEqual(new Set(['hurt', 'down']));
  });
});

describe('enemies', () => {
  it('spawn on the ring while switched on and on foot, and are cleared when switched off', () => {
    const { combat, run } = setup();
    run(ENEMY.bearmanSpawnInterval + DT * 3, { enemiesOn: true });
    expect(combat.director.enemies.length).toBe(2);
    const [first] = combat.director.enemies;
    expect(Math.hypot(first.x, first.z)).toBeGreaterThan(ENEMY.spawnMinRadius - ENEMY_SPECS.bearman.sprintSpeed * (ENEMY.bearmanSpawnInterval + 1));
    run(DT, { enemiesOn: false });
    expect(combat.director.enemies).toHaveLength(0);
  });

  it('do not spawn into water, nor while the player is not on foot', () => {
    const { combat, run } = setup({ canSpawnAt: () => false });
    run(5, { enemiesOn: true });
    expect(combat.director.enemies).toHaveLength(0);
    const dry = setup();
    dry.run(5, { enemiesOn: true, onFoot: false });
    expect(dry.combat.director.enemies).toHaveLength(0);
  });

  it('are not put down inside a building', () => {
    const { physics, combat, run } = setup();
    // A block covering the whole spawn ring: every point drawn is inside it.
    physics.addBody(createBody({
      id: 'block', type: 'static', colliders: [collider(box(60, 10, 60))], position: new THREE.Vector3(0, 10, 0),
      userData: { category: CATEGORY_BUILDINGS },
    }));
    run(5, { enemiesOn: true });
    expect(combat.director.enemies).toHaveLength(0);
  });

  it('knock the walker down, which clears them, refills health and pauses spawning', () => {
    const { combat, run, now } = setup();
    for (let i = 0; i < 4; i += 1) combat.spawnEnemyAt(Math.sin(i * 1.5) * 1.2, Math.cos(i * 1.5) * 1.2, 0, 0, now());
    run(1, { enemiesOn: true, armed: false });
    expect(combat.health.hp).toBeLessThan(PLAYER_HEALTH.max);
    run(12, { enemiesOn: true, armed: false });
    expect(combat.health.downs).toBeGreaterThanOrEqual(1);
    const downedSpawns = combat.director.pausedUntil;
    expect(downedSpawns).toBeGreaterThan(0);
  });

  it('are run over by a car going faster than a walk, and thrown on along its way', () => {
    const { physics, combat, run, now } = setup();
    const enemy = combat.spawnEnemyAt(0, 20, 0, 0, now());
    const car = createBody({
      id: 'vehicle:car', mass: 1250, colliders: [collider(box(0.9, 0.6, 2), new THREE.Vector3(0, 0.6, 0))],
      position: new THREE.Vector3(0, 0, 24), userData: { category: CATEGORY_CAR },
    });
    car.linearVelocity.set(0, 0, -12);
    physics.addBody(car);
    run(0.5, { enemiesOn: true, onFoot: false });
    expect(enemy.diedAt).not.toBeNull();
    expect(combat.director.kills).toBe(1);
    expect(enemy.knockZ).toBeLessThan(-3);
  });

  it('are nudged, not run over, by a car rolling at a walk, and go round one parked', () => {
    const { physics, combat, run, now } = setup();
    const enemy = combat.spawnEnemyAt(0, 20, 0, 0, now());
    // Parked across the enemy's way to the walker: 6 m wide, 2 m deep.
    const car = createBody({
      id: 'vehicle:car', mass: 1250, colliders: [collider(box(3, 0.7, 1), new THREE.Vector3(0, 0.7, 0))],
      position: new THREE.Vector3(0, 0, 10), userData: { category: CATEGORY_CAR },
    });
    physics.addBody(car);
    let entered = false;
    for (let t = 0; t < 600; t += 1) {
      run(DT, { enemiesOn: true, armed: false });
      if (Math.abs(enemy.x) < 3 && Math.abs(enemy.z - 10) < 1) entered = true;
    }
    expect(entered).toBe(false);
    expect(enemy.diedAt).toBeNull();
    expect(Math.hypot(enemy.x, enemy.z)).toBeLessThan(2);
  });

  it('cannot hurt a walker who is not on foot', () => {
    const { combat, run, now } = setup();
    combat.spawnEnemyAt(0, 1.2, 0, 0, now());
    run(3, { enemiesOn: true, onFoot: false });
    expect(combat.health.hp).toBe(PLAYER_HEALTH.max);
  });

  it('are bearmen up to the cap, which weapons and cars kill', () => {
    const { physics, combat, run, now } = setup();
    run(ENEMY.bearmanSpawnInterval + 1, { enemiesOn: true });
    expect(combat.director.enemies.map(({ kind }) => kind)).toEqual(Array(ENEMY.maxBearmen).fill('bearman'));

    // Pistol kills a bearman spawned ahead (takes several shots).
    combat.clearEnemies(now());
    const bear = combat.spawnEnemyAt(0, 10, 0, 0, now(), 'bearman');
    combat.selectWeapon('pistol');
    run(WEAPONS.pistol.cooldown * 2 + DT, { trigger: true, enemiesOn: true });
    expect(bear.diedAt).toBeNull();
    expect(bear.hp).toBeLessThan(ENEMY_SPECS.bearman.maxHp);
    const remainingShots = Math.ceil(bear.hp / WEAPONS.pistol.damage);
    run(WEAPONS.pistol.cooldown * (remainingShots + 1), { trigger: true, enemiesOn: true });
    expect(bear.diedAt).not.toBeNull();

    // A fast car runs a bearman over too.
    const bear2 = combat.spawnEnemyAt(0, 20, 0, 0, now(), 'bearman');
    const car = createBody({
      id: 'vehicle:car', mass: 1250, colliders: [collider(box(0.9, 0.6, 2), new THREE.Vector3(0, 0.6, 0))],
      position: new THREE.Vector3(0, 0, 24), userData: { category: CATEGORY_CAR },
    });
    car.linearVelocity.set(0, 0, -12);
    physics.addBody(car);
    run(0.5, { enemiesOn: true, onFoot: false });
    expect(bear2.diedAt).not.toBeNull();
  });

  it('are the night\'s own in a haunt after dark, the usual ones elsewhere and by day', () => {
    let roll = 0;
    const random = () => { roll = (roll + 0.618) % 1; return roll; };
    const { combat, run } = setup({ hauntAt: () => 'graves' });
    run(8, { enemiesOn: true, random });
    expect(combat.director.enemies.every(({ kind }) => kind === 'bearman')).toBe(true);
    const night = setup({ hauntAt: () => 'graves' });
    night.run(8, { enemiesOn: true, night: 1, random });
    const kinds = night.combat.director.enemies.map(({ kind }) => kind);
    expect(kinds.length).toBeGreaterThan(2);
    expect(kinds.every((kind) => kind === 'zombie' || kind === 'stalker')).toBe(true);
    const street = setup({ hauntAt: () => null });
    street.run(5, { enemiesOn: true, night: 1, random });
    expect(street.combat.director.enemies.some(({ kind }) => kind === 'bearman')).toBe(true);
    // Morning: they fall, and are nobody's kill.
    night.run(1, { enemiesOn: true, night: 0, onFoot: false, random });
    expect(night.combat.director.enemies).toHaveLength(0);
    expect(night.combat.director.kills).toBe(0);
  });

  it('are heard: a groan near by, and a stalker once as it breaks cover', () => {
    const { combat, now } = setup();
    combat.spawnEnemyAt(0, 6, 0, 0, now(), 'stalker');
    combat.spawnEnemyAt(8, 8, 0, 0, now(), 'zombie');
    const sounds: string[] = [];
    for (let t = 1; t < 40; t += 1) {
      sounds.push(...combat.tick({
        now: now() + t * DT, dt: DT, position: new THREE.Vector3(), aimYaw: 0, aimPitch: 0, walkerBody: null,
        onFoot: true, armed: false, trigger: false, enemiesOn: true, night: 1, random: () => 0.5,
      }).sounds);
    }
    expect(sounds.filter((sound) => sound === 'shriek')).toHaveLength(1);
    expect(sounds.filter((sound) => sound === 'groan')).toHaveLength(1);
  });
});

describe('the heavy weapons', () => {
  const blocker = (physics: PhysicsWorld, z: number, half = 3) => physics.addBody(createBody({
    id: 'wall', type: 'static',
    colliders: [collider(box(half, 3, 0.2), new THREE.Vector3(0, 3, 0))],
    position: new THREE.Vector3(0, 0, z),
    userData: { layer: 'buildings', category: CATEGORY_BUILDINGS },
  }));

  it('fires the AK-47 ten times a second for as long as it is held, a round each', () => {
    const { combat, run, rounds } = setup();
    combat.selectWeapon('rifle');
    run(1, { trigger: true });
    expect(999 - rounds.rifle!).toBeGreaterThanOrEqual(9);
    expect(999 - rounds.rifle!).toBeLessThanOrEqual(11);
  });

  it('drops an animal further off than any other gun reaches, dead on through the scope', () => {
    const deer = animal('deer', 250);
    const { combat, run } = setup({ quarry: [deer] });
    combat.selectWeapon('sniper');
    combat.toggleScope();
    const eye = 1.62;
    const aimPitch = Math.atan2(deer.y - eye, 250);
    run(DT * 2, { trigger: true, aimPitch });
    expect(deer.hurt).toBe(WEAPONS.sniper.damage);
    expect(combat.reading(false).scoped).toBe(true);
  });

  it('bends nothing onto a target through the scope: a miss is a miss', () => {
    const deer = animal('deer', 60, 3);
    const { combat, run } = setup({ quarry: [deer] });
    combat.selectWeapon('sniper');
    combat.toggleScope();
    run(DT * 2, { trigger: true });
    expect(deer.hurt).toBe(0);
  });

  it('lowers the scope when the weapon cannot be used', () => {
    const { combat, run } = setup();
    combat.selectWeapon('sniper');
    combat.toggleScope();
    run(DT, { armed: false });
    expect(combat.weapon.scoped).toBe(false);
  });

  it('sends a rocket that goes off on what it meets, and takes all round it', () => {
    const { physics, combat, run } = setup();
    const post = postBox(physics, 20);
    const near = combat.spawnEnemyAt(2.5, 21, 0, 0, 0);
    const far = combat.spawnEnemyAt(20, 21, 0, 0, 0);
    combat.selectWeapon('launcher');
    // Enemies off, they would be cleared; not on foot, they do not come or spawn.
    run(DT * 2, { trigger: true, enemiesOn: true, onFoot: false });
    expect(combat.projectiles()).toHaveLength(1);
    run(1, { enemiesOn: true, onFoot: false });
    expect(combat.projectiles()).toHaveLength(0);
    expect(post.type).toBe('dynamic');
    expect(near.diedAt).not.toBeNull();
    expect(far.hp).toBe(far.hp > 0 ? ENEMY_SPECS[far.kind].maxHp : -1);
  });

  it('does nothing to what a building stands in front of', () => {
    const { physics, combat, run } = setup();
    blocker(physics, 10);
    const sheltered = combat.spawnEnemyAt(0, 13, 0, 0, 0);
    combat.selectWeapon('launcher');
    run(DT * 2, { trigger: true, enemiesOn: true, onFoot: false });
    run(0.5, { enemiesOn: true, onFoot: false });
    expect(combat.projectiles()).toHaveLength(0);
    expect(sheltered.hp).toBe(ENEMY_SPECS[sheltered.kind].maxHp);
  });

  it('hurts the one who fired it into a wall in front of them, and not from across the street', () => {
    for (const [away, hurt] of [[2, true], [30, false]] as const) {
      const { physics, combat, run } = setup();
      blocker(physics, away);
      combat.selectWeapon('launcher');
      run(DT * 2, { trigger: true });
      run(1);
      expect(combat.health.hp < PLAYER_HEALTH.max, `${away} m`).toBe(hurt);
    }
  });

  it('lobs a grenade that waits for its fuse, one out of the inventory for each', () => {
    const { combat, run, rounds } = setup({ rounds: { grenade: 2 } });
    combat.selectWeapon('grenade');
    run(DT * 2, { trigger: true });
    expect(rounds.grenade).toBe(1);
    run(2);
    expect(combat.projectiles()).toHaveLength(1);
    run(0.6);
    expect(combat.projectiles()).toHaveLength(0);
  });

  it('counts a blast as one hit on another player', () => {
    const hitPeer = vi.fn();
    const { physics, combat, run } = setup({ hitPeer });
    // Near enough that it has not fallen by then: nothing holds up a carried body here.
    peerWalker(physics, 'bo', 9);
    combat.selectWeapon('launcher');
    run(DT * 2, { trigger: true });
    run(1);
    expect(hitPeer).toHaveBeenCalledTimes(1);
    expect(hitPeer.mock.calls[0][0]).toBe('bo');
    expect(hitPeer.mock.calls[0][2]).toBe('launcher');
  });

  it('saws through what the chainsaw is held against, needing nothing', () => {
    const { physics, combat, run } = setup();
    const post = postBox(physics, 1.6);
    combat.selectWeapon('chainsaw');
    run(0.6, { trigger: true });
    expect(post.type).toBe('dynamic');
    expect(combat.reading(false).ammo).toBeNull();
  });
});

describe('the horde', () => {
  const scattered = () => {
    let seed = 1;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  };

  it('comes with the other enemies off, by day, and is gone when switched off', () => {
    const { combat, run } = setup();
    run(4, { hordeOn: true, random: scattered() });
    expect(combat.horde.alive()).toBeGreaterThan(50);
    expect(combat.director.enemies).toHaveLength(0);
    expect(combat.reading(false, true).hordeOn).toBe(true);
    run(DT);
    expect(combat.horde.zombies).toHaveLength(0);
  });

  it('dies to what the player carries, and counts as kills', () => {
    for (const [kind, seconds] of [['rifle', 1.5], ['crowbar', 2], ['launcher', 1]] as const) {
      const { combat, run, now } = setup();
      run(1, { hordeOn: true, onFoot: false });
      const near = kind === 'crowbar' ? 1.6 : 12;
      for (let k = 0; k < 6; k += 1) combat.horde.add(k * 0.6 - 1.5, 0, near, now(), 0.5);
      combat.selectWeapon(kind);
      run(seconds, { hordeOn: true, trigger: true });
      expect(combat.reading(false).kills, kind).toBeGreaterThanOrEqual(kind === 'launcher' ? 4 : 1);
    }
  });

  it('knocks the player down in the end, and is off for a while then', () => {
    const { combat, run } = setup();
    const random = scattered();
    for (let k = 0; k < 40 && combat.health.downs === 0; k += 1) run(1, { hordeOn: true, random });
    expect(combat.health.downs).toBe(1);
    run(3, { hordeOn: true, random });
    expect(combat.horde.zombies).toHaveLength(0);
  });

  it('is run down by a fast car, which it slows, and beats on one that stands still until it is a wreck', () => {
    const body = createBody({
      id: 'car', mass: 1_400, colliders: [collider(box(0.9, 0.7, 2.2), new THREE.Vector3(0, 0.7, 0))],
      userData: { kind: 'gta-traffic', category: CATEGORY_CAR }, neverSleep: true,
    });
    const car: CombatVehicle = { id: 'car', kind: 'traffic', body, wrecked: false };
    const { combat, run, now, wreck } = setup({ vehicles: [car], driven: body });
    run(1, { hordeOn: true, onFoot: false, random: () => 0.999 });
    combat.horde.clear(now());
    combat.horde.add(0, 0, 4, now(), 0.5);
    body.linearVelocity.set(0, 0, 15);
    run(0.3, { hordeOn: true, onFoot: false });
    expect(combat.reading(false).kills).toBe(1);
    expect(combat.health.hp).toBe(PLAYER_HEALTH.max);

    const random = scattered();
    for (let k = 0; k < 60 && !car.wrecked; k += 1) {
      body.position.set(0, 0, 0);
      body.linearVelocity.set(0, 0, 0);
      run(1, { hordeOn: true, onFoot: false, random });
    }
    expect(wreck).toHaveBeenCalledWith(car);
    expect(combat.health.downs).toBe(0);
  });
});
