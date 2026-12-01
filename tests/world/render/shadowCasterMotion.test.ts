import { describe, expect, it } from 'vitest';
import {
  createShadowCasterTracker, recordShadowCasters, shadowCastersMoved, type ShadowCaster,
} from '@/world/render/shadowCasterMotion';

const caster = (x: number, yaw = 0, visible = true): ShadowCaster => ({
  position: { x, y: 0, z: 0 }, rotation: { y: yaw }, visible,
});

describe('shadowCastersMoved', () => {
  it('asks for a first drawing, then nothing while nothing moves', () => {
    const tracker = createShadowCasterTracker();
    const casters = [caster(0), caster(5)];
    expect(shadowCastersMoved(tracker, casters)).toBe(true);
    recordShadowCasters(tracker, casters);
    expect(shadowCastersMoved(tracker, [caster(0), caster(5)])).toBe(false);
    // A millimetre and a hair of a turn are not a shadow anyone can see move.
    expect(shadowCastersMoved(tracker, [caster(0.001, 0.001), caster(5)])).toBe(false);
  });

  it('asks again when one moves, turns, appears, or the set changes', () => {
    const tracker = createShadowCasterTracker();
    recordShadowCasters(tracker, [caster(0), caster(5)]);
    expect(shadowCastersMoved(tracker, [caster(0.1), caster(5)])).toBe(true);
    expect(shadowCastersMoved(tracker, [caster(0, 0.2), caster(5)])).toBe(true);
    expect(shadowCastersMoved(tracker, [caster(0), caster(5, 0, false)])).toBe(true);
    expect(shadowCastersMoved(tracker, [caster(0), caster(5), caster(9)])).toBe(true);
    expect(shadowCastersMoved(tracker, [caster(0), null])).toBe(true);
  });

  it('ignores a hidden caster wherever it goes, and a turn the long way round', () => {
    const tracker = createShadowCasterTracker();
    recordShadowCasters(tracker, [caster(0, Math.PI - 0.001, false)]);
    expect(shadowCastersMoved(tracker, [caster(40, 0, false)])).toBe(false);
    recordShadowCasters(tracker, [caster(0, Math.PI - 0.001)]);
    // Just past pi is the same facing as just short of it.
    expect(shadowCastersMoved(tracker, [caster(0, -Math.PI + 0.001)])).toBe(false);
  });
});
