import { describe, expect, it } from 'vitest';
import {
  aimAt, aimDirection, createWeaponState, cycleWeapon, meleeTargets, pelletOffset, pickAssistTarget, selectWeapon,
  toggleScope, tryAttack, WEAPON_ORDER, WEAPONS, type AimTarget,
} from '@/game/combat/weapons';

const ORIGIN = { x: 0, y: 1.2, z: 0 };
const box = (x: number, z: number, y = 1.2): AimTarget => ({ x, y, z, radius: 0.45 });

describe('weapon state', () => {
  it('draws with a number key and puts away with the same key', () => {
    const state = createWeaponState();
    selectWeapon(state, 'pistol');
    expect(state.drawn).toBe('pistol');
    selectWeapon(state, 'crowbar');
    expect(state.drawn).toBe('crowbar');
    selectWeapon(state, 'crowbar');
    expect(state.drawn).toBeNull();
  });

  it('cycles through every weapon in the order of the keys, then holsters', () => {
    const state = createWeaponState();
    const seen: Array<string | null> = [];
    for (let i = 0; i <= WEAPON_ORDER.length; i += 1) {
      cycleWeapon(state);
      seen.push(state.drawn);
    }
    expect(seen).toEqual([...WEAPON_ORDER, null]);
    expect(new Set(WEAPON_ORDER)).toEqual(new Set(Object.keys(WEAPONS)));
  });

  it('are named in letters alone, or a hit on another player is dropped on the way', () => {
    for (const kind of WEAPON_ORDER) expect(kind).toMatch(/^[a-z]{1,12}$/);
  });

  it('looks through a scope only with a gun that has one, and not with the next weapon', () => {
    const state = createWeaponState();
    expect(toggleScope(state)).toBe(false);
    selectWeapon(state, 'rifle');
    expect(toggleScope(state)).toBe(false);
    selectWeapon(state, 'sniper');
    expect(toggleScope(state)).toBe(true);
    expect(state.scoped).toBe(true);
    selectWeapon(state, 'pistol');
    expect(state.scoped).toBe(false);
  });

  it('does nothing holstered, and fires a held trigger at the cooldown rate', () => {
    const state = createWeaponState();
    expect(tryAttack(state, 0)).toBe(false);
    selectWeapon(state, 'pistol');
    let shots = 0;
    for (let t = 0; t < 120; t += 1) if (tryAttack(state, t / 60)) shots += 1;
    // Two seconds of held trigger at 0.28 s a shot: 0, 0.28 ... 1.96.
    expect(shots).toBe(Math.floor((119 / 60) / WEAPONS.pistol.cooldown) + 1);
    expect(state.shots).toBe(shots);
  });
});

describe('aim', () => {
  it('points along the heading convention: forward is (sin h, 0, cos h)', () => {
    const d = aimDirection(Math.PI / 2, 0, { x: 0, y: 0, z: 0 });
    expect(d.x).toBeCloseTo(1, 6);
    expect(d.z).toBeCloseTo(0, 6);
    const up = aimDirection(0, Math.PI / 6, { x: 0, y: 0, z: 0 });
    expect(Math.hypot(up.x, up.y, up.z)).toBeCloseTo(1, 6);
    expect(up.y).toBeCloseTo(0.5, 6);
  });

  it('aims straight at a target', () => {
    const aim = aimAt(ORIGIN, { x: 10, y: 1.2, z: 10 });
    expect(aim.yaw).toBeCloseTo(Math.PI / 4, 6);
    expect(aim.pitch).toBeCloseTo(0, 6);
  });

  it('scatters pellets inside the spread, differently per pellet and per shot, and repeatably', () => {
    const spread = WEAPONS.shotgun.kind === 'gun' ? WEAPONS.shotgun.spread : 0;
    const offsets = Array.from({ length: 8 }, (_, pellet) => pelletOffset(3, pellet, spread));
    for (const offset of offsets) expect(Math.hypot(offset.yaw, offset.pitch)).toBeLessThanOrEqual(spread + 1e-9);
    expect(new Set(offsets.map((o) => o.yaw.toFixed(6))).size).toBe(8);
    expect(pelletOffset(4, 0, spread)).not.toEqual(pelletOffset(3, 0, spread));
    expect(pelletOffset(3, 5, spread)).toEqual(offsets[5]);
    expect(pelletOffset(3, 5, 0)).toEqual({ yaw: 0, pitch: 0 });
  });
});

describe('aim assist', () => {
  it('bends onto a box a few degrees off the aim, and ignores one outside the cone', () => {
    const near = box(Math.sin(0.06) * 20, Math.cos(0.06) * 20);
    const wide = box(Math.sin(0.5) * 20, Math.cos(0.5) * 20);
    expect(pickAssistTarget(ORIGIN, 0, [wide, near], 0.1, 80)).toBe(1);
    expect(pickAssistTarget(ORIGIN, 0, [wide], 0.1, 80)).toBe(-1);
  });

  it('ignores a box out of range, and prefers the nearer of two on the line', () => {
    expect(pickAssistTarget(ORIGIN, 0, [box(0, 90)], 0.1, 80)).toBe(-1);
    expect(pickAssistTarget(ORIGIN, 0, [box(0, 30), box(0, 10)], 0.1, 80)).toBe(1);
  });

  it('widens the cone for a box close by', () => {
    // 20 degrees off at a metre and a half: well outside the cone's angle, but the box's
    // own half-width there covers most of the difference.
    const close = box(Math.sin(0.35) * 1.5, Math.cos(0.35) * 1.5);
    expect(pickAssistTarget(ORIGIN, 0, [close], 0.1, 80)).toBe(0);
  });
});

describe('melee', () => {
  const reach = 2.1;
  const halfArc = 0.9;

  it('hits what is in front within reach, and not what is behind or too far', () => {
    const targets = [box(0, 1.8), box(0, -1.5), box(0, 3.2), box(1.2, 1.2)];
    expect(meleeTargets(ORIGIN, 0, targets, reach, halfArc)).toEqual([0, 3]);
  });

  it('does not reach a box a storey above or below', () => {
    expect(meleeTargets(ORIGIN, 0, [box(0, 1.5, 4)], reach, halfArc)).toEqual([]);
  });

  it('hits a box the walker is standing inside, whichever way it swings', () => {
    expect(meleeTargets(ORIGIN, Math.PI, [box(0, 0.2)], reach, halfArc)).toEqual([0]);
  });
});
