import { describe, expect, it } from 'vitest';
import {
  applyLookDelta, createLookState, LOOK, recentreLook, steerWalker,
} from '@/game/player/lookControls';

describe('steerWalker', () => {
  const DT = 1 / 60;

  it('walks the walker along its own facing on W, so the chase camera behind it looks ahead', () => {
    const move = steerWalker(0.7, createLookState(), 1, 0, 2.6, DT);
    expect(move.heading).toBeCloseTo(0.7);
    expect(move.moveHeading).toBeCloseTo(0.7);
    expect(move.magnitude).toBe(1);
  });

  it('turns it left on A and right on D, on the spot as well as walking', () => {
    expect(steerWalker(0, createLookState(), 0, 1, 2.6, 0.5).heading).toBeCloseTo(1.3);
    expect(steerWalker(0, createLookState(), 1, -1, 2.6, 0.5).heading).toBeCloseTo(-1.3);
  });

  it('backs it off on S without turning it round to face the camera', () => {
    const move = steerWalker(0, createLookState(), -1, 0, 2.6, DT);
    expect(move.heading).toBe(0);
    expect(Math.abs(move.moveHeading)).toBeCloseTo(Math.PI);
    expect(move.magnitude).toBe(LOOK.backpedal);
  });

  it('brings the walker round to a view dragged aside while walking, holding the view still', () => {
    const look = createLookState();
    look.yaw = 1;
    let heading = 0;
    for (let i = 0; i < 60; i += 1) {
      heading = steerWalker(heading, look, 1, 0, 2.6, DT).heading;
      // Heading plus offset is where the camera looks; it does not move.
      expect(heading + look.yaw).toBeCloseTo(1, 9);
    }
    expect(look.yaw).toBeCloseTo(0, 9);
    expect(heading).toBeCloseTo(1, 9);
  });

  it('leaves a look round alone while standing still', () => {
    const look = createLookState();
    look.yaw = 1;
    expect(steerWalker(0, look, 0, 0, 2.6, DT).heading).toBe(0);
    expect(look.yaw).toBe(1);
  });
});

describe('look state', () => {
  it('turns the view right on a drag right and looks up on a drag up', () => {
    const look = createLookState(0);
    applyLookDelta(look, 100, -50);
    expect(look.yaw).toBeLessThan(0);
    expect(look.pitchDeg).toBeLessThan(0);
    expect(look.idle).toBe(0);
  });

  it('stops the pitch offset winding up past its limits', () => {
    const look = createLookState(0);
    applyLookDelta(look, 0, 100_000);
    expect(look.pitchDeg).toBe(LOOK.maxPitchDeg);
  });

  it('brings the view back behind the body only once the drag has stopped a while', () => {
    const look = createLookState(0);
    applyLookDelta(look, 200, 0);
    const swung = look.yaw;
    recentreLook(look, LOOK.recentreDelay / 2);
    expect(look.yaw).toBe(swung);
    for (let i = 0; i < 120; i += 1) recentreLook(look, 1 / 30);
    expect(Math.abs(look.yaw)).toBeLessThan(Math.abs(swung) / 10);
  });
});
