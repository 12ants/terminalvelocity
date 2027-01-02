import { beforeEach, describe, expect, it } from 'vitest';
import { createHordeField, SURFACE, type HordeField, type SurfaceProbe } from '@/game/combat/horde/hordeField';
import { createHorde, heapCeiling, HORDE, LAYER, type Horde, type HordeTarget } from '@/game/combat/horde/hordeMind';

const DT = 1 / 60;
/** Ground at 0, things standing on it where `top` says so, and water where it is negative. */
const probeOf = (top: (x: number, z: number) => number): SurfaceProbe => (x, z, _near, out) => {
  out.height = top(x, z);
  out.kind = out.height > 0 ? SURFACE.raised : out.height < 0 ? SURFACE.water : SURFACE.ground;
};

describe('the zombie horde', () => {
  let field: HordeField;
  let horde: Horde;
  let target: HordeTarget;
  let now: number;
  let blows: number;
  let highest: number;
  let random: () => number;

  beforeEach(() => {
    field = createHordeField();
    horde = createHorde(field);
    target = { x: 0.5, y: 0, z: 0.5, radius: 0.42, facing: 0 };
    now = blows = highest = 0;
    let seed = 1;
    random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  });

  const run = (seconds: number, top: (x: number, z: number) => number, spawning = true, each?: () => void) => {
    const probe = probeOf(top);
    for (let end = now + seconds; now < end; now += DT) {
      field.update(target.x, target.z, target.y, now, probe);
      blows += horde.step({ target, now, dt: DT, spawning, canHit: true, random });
      highest = Math.max(highest, horde.highest());
      each?.();
    }
  };

  it('comes by the hundred, out of reach at first, and gets to the player', () => {
    run(2, () => 0);
    expect(horde.zombies.length).toBeGreaterThan(10);
    for (const { x, z } of horde.zombies) expect(Math.hypot(x - target.x, z - target.z)).toBeGreaterThan(HORDE.spawnMinRadius - 5);
    expect(blows).toBe(0);
    run(18, () => 0);
    expect(horde.alive()).toBe(HORDE.size);
    expect(blows).toBeGreaterThan(10);
    // Blows are rationed: hundreds round one player are a few seconds, not an instant.
    expect(blows).toBeLessThan(20 / HORDE.blowGap);
  });

  it('climbs over its own to the player, and no higher on open ground than that takes', () => {
    run(20, () => 0);
    const over = horde.zombies.filter(({ y }) => y > LAYER * 0.8).length;
    expect(over).toBeGreaterThan(30);
    expect(highest).toBeLessThan(2.6);
  });

  it('heaps up against a wall too high for one until it is over the top', () => {
    const block = (x: number, z: number) => (Math.abs(x) < 4 && Math.abs(z) < 4 ? 4 : 0);
    target.y = 4;
    run(25, block);
    expect(highest).toBeGreaterThan(2.5);
    expect(horde.zombies.filter(({ x, y, z }) => block(x, z) === 4 && y >= 3.9).length).toBeGreaterThan(5);
    expect(blows).toBeGreaterThan(0);
  });

  it('cannot do so alone: one at the same wall stays at the foot of it', () => {
    const block = (x: number, z: number) => (Math.abs(x) < 4 && Math.abs(z) < 4 ? 4 : 0);
    target.y = 4;
    run(2, block, false);
    horde.add(0.5, 0, 12, now, 0.5);
    run(12, block, false);
    const [zombie] = horde.zombies;
    expect(zombie.y).toBeLessThan(0.1);
    expect(zombie.z).toBeGreaterThan(4);
    expect(zombie.z).toBeLessThan(5.5);
    expect(blows).toBe(0);
  });

  it('goes round a house rather than over it or through it', () => {
    const house = (x: number, z: number) => (z > 4 && z < 12 && Math.abs(x) < 10 ? 9 : 0);
    run(2, house, false);
    horde.add(0.5, 0, 20, now, 0.5);
    run(20, house, false, () => {
      const [{ x, y, z }] = horde.zombies;
      expect(house(x, z) > 0).toBe(false);
      expect(y).toBeLessThan(0.1);
    });
    expect(blows).toBeGreaterThan(0);
  });

  it('hauls itself up what is only chest high', () => {
    const car = (x: number, z: number) => (Math.abs(x) < 3 && Math.abs(z) < 3 ? 1.2 : 0);
    target.y = 1.2;
    run(2, car, false);
    horde.add(0.5, 0, 10, now, 0.5);
    run(8, car, false);
    expect(horde.zombies[0].y).toBeGreaterThan(1.1);
    expect(blows).toBeGreaterThan(0);
  });

  it('does not go into the water', () => {
    const lake = (x: number, z: number) => (Math.hypot(x, z) < 10 ? -2 : 0);
    run(20, lake);
    expect(horde.alive()).toBeGreaterThan(200);
    for (const { x, z } of horde.zombies) expect(Math.hypot(x, z)).toBeGreaterThan(8.5);
  });

  it('leaves those behind who are outrun, and comes again round where the player is now', () => {
    run(10, () => 0);
    target.x += 200;
    run(4, () => 0);
    expect(horde.zombies.length).toBeGreaterThan(30);
    for (const { x, z } of horde.zombies) expect(Math.hypot(x - target.x, z - target.z)).toBeLessThan(HORDE.strayRadius + 1);
  });

  it('flings a dead one, lets it lie a moment and uses it again', () => {
    run(1, () => 0, false);
    const zombie = horde.add(10, 0, 10, now, 0.5);
    zombie.diedAt = now;
    zombie.knockX = 8;
    let top = 0;
    run(1, () => 0, false, () => { top = Math.max(top, zombie.y); });
    expect(zombie.x).toBeGreaterThan(11);
    expect(top).toBeGreaterThan(0.5);
    expect(zombie.y).toBe(0);
    run(1, () => 0, false);
    expect(horde.zombies).toHaveLength(0);
    expect(horde.add(0, 0, 5, now, 0.5)).toBe(zombie);
    expect(zombie.diedAt).toBeNull();
  });

  it('is gone when cleared, and keeps away for the pause', () => {
    run(3, () => 0);
    horde.clear(now, 5);
    run(4, () => 0);
    expect(horde.zombies).toHaveLength(0);
    run(2, () => 0);
    expect(horde.zombies.length).toBeGreaterThan(0);
  });

  it('may heap as high as the wall at its foot and the player in the open, and less further off', () => {
    expect(heapCeiling(0, 1, 6, 0.5)).toBeGreaterThan(6);
    expect(heapCeiling(0, 20, 6, 4)).toBeLessThan(3);
    expect(heapCeiling(0, 1, 0, 1)).toBeGreaterThan(LAYER);
    expect(heapCeiling(0, 5, 0, 5)).toBeLessThan(LAYER);
  });
});
