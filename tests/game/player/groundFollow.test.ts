import { describe, expect, it } from 'vitest';

import { groundedFeetY, WALK_OFF_DROP, walksOffLedge } from '@/game/player/groundFollow';
import { boxmanClip } from '@/game/player/boxmanAnimation';
import { BUS_RIDE_FLOOR_Y } from '@/game/vehicles/busModel';
import { CHARACTER } from '@/game/gameplayConfig';

const DT = 1 / 60;

/** Walks a body along a ground `heightAt(distance)` at `speed`, from standing on it, and
 * gives the largest gap between its feet and the ground once it has settled into its pace. */
function worstGap(heightAt: (s: number) => number, speed: number, seconds = 4): number {
  let s = 0;
  let previous: number | null = null;
  let y = heightAt(0);
  let worst = 0;
  for (let tick = 0; tick < seconds / DT; tick += 1) {
    s += speed * DT;
    const ground = heightAt(s);
    y = groundedFeetY(y, ground, ground, previous, speed * DT, DT, CHARACTER.groundSnapTau);
    previous = ground;
    if (tick > 30) worst = Math.max(worst, Math.abs(y - ground));
  }
  return worst;
}

describe('groundedFeetY', () => {
  it('keeps a runner on a steady slope, down and up, instead of trailing it', () => {
    for (const grade of [-0.3, -0.2, 0.2, 0.3]) {
      expect(worstGap((s) => s * grade, 9)).toBeLessThan(0.005);
    }
  });

  it('still eases onto a kerb rather than snapping', () => {
    const kerb = (s: number) => (s > 1 ? 0.15 : 0);
    let previous: number | null = 0;
    let y = 0;
    // The tick the kerb passes under a walker: it is not carried up at once.
    y = groundedFeetY(y, 0.15, 0.15, previous, 1.5 * DT, DT, CHARACTER.groundSnapTau);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(0.15);
    previous = kerb(2);
    // And a step down is a smooth drop, not a fall through.
    const down = groundedFeetY(0.15, 0, 0, previous, 1.5 * DT, DT, CHARACTER.groundSnapTau);
    expect(down).toBeGreaterThan(0.1);
  });

  it('treats a kerb taken at a sprint as a step too', () => {
    const y = groundedFeetY(0, 0.15, 0.15, 0, 12 * DT, DT, CHARACTER.groundSnapTau);
    expect(y).toBeLessThan(0.15);
  });

  it('eases as before on the first grounded tick, with no ground to ride from', () => {
    const y = groundedFeetY(1, 0, 0, null, 0.1, DT, CHARACTER.groundSnapTau);
    expect(y).toBeGreaterThan(0);
    expect(y).toBeLessThan(1);
  });
});

describe('walking off an edge', () => {
  it('is a fall off a roof or a bridge deck, which the animator plays as falling', () => {
    // Off a 6 m roof onto the street, and off a deck 8 m over the road below.
    expect(walksOffLedge(6, 0)).toBe(true);
    expect(walksOffLedge(28, 20)).toBe(true);
    expect(boxmanClip({ speed: 2, running: false, grounded: false, verticalVelocity: 0, swimming: false, climbing: false })).toBe('falling');
  });

  it('is still a step down off a kerb, a stair or the bus floor', () => {
    expect(walksOffLedge(0.15, 0)).toBe(false);
    expect(walksOffLedge(0.6, 0)).toBe(false);
    expect(BUS_RIDE_FLOOR_Y).toBeLessThan(WALK_OFF_DROP);
    expect(walksOffLedge(BUS_RIDE_FLOOR_Y, 0)).toBe(false);
  });
});
