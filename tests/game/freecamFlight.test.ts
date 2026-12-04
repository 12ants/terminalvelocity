import { describe, expect, it } from 'vitest';
import { freecamMove, integrateFreecamLook, seedFreecamLook } from '@/game/freecamFlight';
import { FREECAM } from '@/game/gameplayConfig';
import { LOOK } from '@/game/player/lookControls';

const closeTo = (actual: number, expected: number, epsilon = 1e-9) => {
  expect(Math.abs(actual - expected)).toBeLessThan(epsilon);
};

describe('seedFreecamLook', () => {
  it('recovers yaw and pitch from the direction the camera faces', () => {
    // Looking down -Z: yaw 0, pitch 0.
    const forward = seedFreecamLook({ x: 0, y: 0, z: -1 });
    closeTo(forward.yaw, 0);
    closeTo(forward.pitch, 0);

    // Looking up: pitch a quarter turn.
    const up = seedFreecamLook({ x: 0, y: 1, z: 0 });
    closeTo(up.pitch, Math.PI / 2);

    // Looking toward -X: yaw a quarter turn toward -X (positive yaw turns toward -X).
    const left = seedFreecamLook({ x: -1, y: 0, z: 0 });
    closeTo(left.yaw, Math.PI / 2);
  });

  it('clamps a facing vector longer than unit length', () => {
    const look = seedFreecamLook({ x: 0, y: 5, z: 0 });
    closeTo(look.pitch, Math.PI / 2);
  });
});

describe('integrateFreecamLook', () => {
  const base = { yaw: 0, pitch: 0 };
  const still = { lookX: 0, lookY: 0, lookDx: 0, lookDy: 0, lookDt: 0.016 };

  it('leaves the angles alone with no input', () => {
    const next = integrateFreecamLook(base, still);
    closeTo(next.yaw, 0);
    closeTo(next.pitch, 0);
  });

  it('turns at the configured rate, independent of frame time', () => {
    const halfSecond = integrateFreecamLook(base, { ...still, lookX: 1, lookDt: 0.5 });
    closeTo(halfSecond.yaw, FREECAM.lookSpeed * 0.5);
  });

  it('applies a drag as a per-pixel offset', () => {
    const dragged = integrateFreecamLook(base, { ...still, lookDx: 10 });
    closeTo(dragged.yaw, -10 * LOOK.yawPerPixel);
  });

  it('clamps the pitch to the configured limit', () => {
    const up = integrateFreecamLook(base, { ...still, lookY: 1, lookDt: 10 });
    closeTo(up.pitch, FREECAM.maxPitch);

    const down = integrateFreecamLook(base, { ...still, lookY: -1, lookDt: 10 });
    closeTo(down.pitch, -FREECAM.maxPitch);
  });
});

describe('freecamMove', () => {
  const still = { forward: 0, turn: 0, vertical: 0 };

  it('flies W toward whatever is in view, not away from it', () => {
    // The regression this pins: the forward vector used to be built without the
    // negations, so W flew backwards. Looking down -Z, W must move toward -Z.
    const forward = freecamMove({ yaw: 0, pitch: 0 }, { ...still, forward: 1 });
    closeTo(forward.x, 0);
    closeTo(forward.y, 0);
    closeTo(forward.z, -1);
  });

  it('moves left when turn is positive', () => {
    // Looking down -Z, the camera's right is +X, and the frame loop feeds
    // `addScaledVector(flyRight, -turn)`, so a positive turn moves toward -X.
    const left = freecamMove({ yaw: 0, pitch: 0 }, { ...still, turn: 1 });
    closeTo(left.x, -1);
    closeTo(left.z, 0);
  });

  it('normalizes a diagonal so it is not faster', () => {
    const diagonal = freecamMove({ yaw: 0, pitch: 0 }, { ...still, forward: 1, turn: 1 });
    closeTo(Math.hypot(diagonal.x, diagonal.y, diagonal.z), 1);
  });

  it('adds vertical after normalizing, without slowing the forward run', () => {
    const up = freecamMove({ yaw: 0, pitch: 0 }, { ...still, forward: 1, vertical: 1 });
    closeTo(up.x, 0);
    closeTo(up.y, 1);
    closeTo(up.z, -1);
  });

  it('is zero with no input', () => {
    const none = freecamMove({ yaw: 0.3, pitch: 0.2 }, still);
    closeTo(none.x, 0);
    closeTo(none.y, 0);
    closeTo(none.z, 0);
  });

  it('flies forward along the pitched view', () => {
    const look = { yaw: 0, pitch: Math.PI / 4 };
    const forward = freecamMove(look, { ...still, forward: 1 });
    closeTo(forward.y, Math.sin(Math.PI / 4));
    closeTo(forward.z, -Math.cos(Math.PI / 4));
  });
});