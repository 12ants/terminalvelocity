import { describe, expect, it } from 'vitest';
import {
  SWIM_ENTER_DEPTH,
  SWIM_MAX_SPEED,
  initialSwimBody,
  settleHeight,
  stepSwim,
  stepWaterMovement,
  swimBodyY,
  swimSurfaceY,
  wadeSpeedFactor,
} from '@/game/player/waterSwim';
import { buildTerrainIndex } from '@/world/terrain/terrain';
import { WATER_SHELF_WIDTH, buildWaterIndex, waterSampleAtXZ } from '@/world/terrain/waterIndex';

describe('swim bounds', () => {
  it('clamps horizontal swim speed', () => {
    const state = stepSwim({ x: 0, z: 0, vx: 0, vz: 0 }, 100, 100, 1 / 60);
    const speed = Math.hypot(state.vx, state.vz);
    expect(speed).toBeLessThanOrEqual(SWIM_MAX_SPEED + 1e-6);
  });

  it('floats the body with its head out and the rest of it under', () => {
    // The origin of every playable body here is at its feet, so a swimmer's origin has to
    // be *below* the surface — placing it above would float the whole pill like a boat.
    const y = swimSurfaceY(2);
    expect(y).toBeLessThan(2);
    // Still enough of a 1.66m pill above the line to see it.
    expect(2 - y).toBeLessThan(1.3);
  });

  it('floats at exactly the height a body wading out is already at, so there is no step', () => {
    // Wading, the body stands on the implied bed; at SWIM_ENTER_DEPTH its feet are that
    // far under. Matching the two is what makes the changeover a lift-off, not a pop.
    expect(swimSurfaceY(10)).toBeCloseTo(10 - SWIM_ENTER_DEPTH, 6);
  });
});

describe('wadeSpeedFactor', () => {
  it('is full pace on dry land and slows as the water deepens', () => {
    expect(wadeSpeedFactor(0)).toBe(1);
    expect(wadeSpeedFactor(0.3)).toBeLessThan(1);
    expect(wadeSpeedFactor(0.9)).toBeLessThan(wadeSpeedFactor(0.3));
  });

  it('never stops a body outright — deeper than this and it is swimming instead', () => {
    expect(wadeSpeedFactor(SWIM_ENTER_DEPTH)).toBeGreaterThan(0.3);
    expect(wadeSpeedFactor(50)).toBe(wadeSpeedFactor(SWIM_ENTER_DEPTH));
  });
});

describe('stepWaterMovement', () => {
  const dt = 1 / 60;

  it('walks on dry land, and reports the walking pace as its speed', () => {
    const body = initialSwimBody();
    // Heading 0 is +z in this world's convention, the same one the on-foot walk uses.
    const move = stepWaterMovement(body, { x: 0, z: 0 }, 0, 1, 4, null, 0, dt);
    expect(move.swimming).toBe(false);
    expect(move.z).toBeCloseTo(4 * dt, 6);
    expect(move.speed).toBeCloseTo(4, 6);
  });

  it('starts swimming once the water is over its head, and keeps swimming in shallower water than it took to start', () => {
    const body = initialSwimBody();
    // Between the two thresholds: not deep enough to start in...
    expect(stepWaterMovement(body, { x: 0, z: 0 }, 0, 1, 4, 1, 0, dt).swimming).toBe(false);
    // ...deep enough once it is, and still swimming back at that same depth afterwards.
    expect(stepWaterMovement(body, { x: 0, z: 0 }, 0, 1, 4, SWIM_ENTER_DEPTH + 0.2, 0, dt).swimming).toBe(true);
    expect(stepWaterMovement(body, { x: 0, z: 0 }, 0, 1, 4, 1, 0, dt).swimming).toBe(true);
    // And out again on the beach, where the hysteresis band ends.
    expect(stepWaterMovement(body, { x: 0, z: 0 }, 0, 1, 4, 0.5, 0, dt).swimming).toBe(false);
  });

  it('measures depth against the ground underfoot, not against sea level', () => {
    // A sandbank standing 1.5m up inside a 2m-deep lake is knee-deep, not over your head.
    const body = initialSwimBody();
    expect(stepWaterMovement(body, { x: 0, z: 0 }, 0, 1, 4, 2, 1.5, dt).swimming).toBe(false);
  });

  it('builds up to the swim speed rather than reaching it on the first stroke, and never past it', () => {
    const body = initialSwimBody();
    let position = { x: 0, z: 0 };
    const first = stepWaterMovement(body, position, 0, 1, 4, 3, 0, dt);
    expect(first.speed).toBeLessThan(SWIM_MAX_SPEED);
    for (let tick = 0; tick < 600; tick += 1) {
      const move = stepWaterMovement(body, position, 0, 1, 4, 3, 0, dt);
      position = { x: move.x, z: move.z };
      expect(move.speed).toBeLessThanOrEqual(SWIM_MAX_SPEED + 1e-9);
    }
    expect(Math.hypot(body.vx, body.vz)).toBeCloseTo(SWIM_MAX_SPEED, 3);
  });

  it('drops swim momentum the moment it stands up, so a stroke does not slide it up the beach', () => {
    const body = initialSwimBody();
    for (let tick = 0; tick < 60; tick += 1) stepWaterMovement(body, { x: 0, z: 0 }, 0, 1, 4, 3, 0, dt);
    expect(Math.hypot(body.vx, body.vz)).toBeGreaterThan(1);
    stepWaterMovement(body, { x: 0, z: 0 }, 0, 0, 4, null, 0, dt);
    expect(body.vx).toBe(0);
    expect(body.vz).toBe(0);
  });

  it('is a pure function of the fixed tick: the same input twice moves the same distance', () => {
    // The acceptance criterion behind item 10 — the same recorded input has to produce the
    // same sequence whatever the render rate is doing.
    const a = initialSwimBody();
    const b = initialSwimBody();
    let pa = { x: 0, z: 0 };
    let pb = { x: 0, z: 0 };
    for (let tick = 0; tick < 120; tick += 1) {
      const ma = stepWaterMovement(a, pa, 0.7, 1, 4, 3, 0, dt);
      const mb = stepWaterMovement(b, pb, 0.7, 1, 4, 3, 0, dt);
      pa = { x: ma.x, z: ma.z };
      pb = { x: mb.x, z: mb.z };
    }
    expect(pa.x).toBe(pb.x);
    expect(pa.z).toBe(pb.z);
  });
});

describe('swimBodyY', () => {
  it('eases onto the surface instead of snapping to it', () => {
    const target = swimSurfaceY(4);
    const first = swimBodyY(0, 4, 1 / 60);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(target);
  });

  it('settles at the floating height and stays there', () => {
    let y = 0;
    for (let tick = 0; tick < 300; tick += 1) y = swimBodyY(y, 4, 1 / 60);
    expect(y).toBeCloseTo(swimSurfaceY(4), 5);
  });

  it('eases downward too, so a body that was standing higher settles onto the surface', () => {
    let y = 6;
    for (let tick = 0; tick < 300; tick += 1) y = swimBodyY(y, 4, 1 / 60);
    expect(y).toBeCloseTo(swimSurfaceY(4), 5);
  });
});

describe('wading in from the shore', () => {
  // The seam between the two modules: waterIndex's implied bed says how deep it is,
  // waterSwim says what the body does about it. Walking straight out from a beach has to
  // produce one continuous descent — no step at the water's edge, and none at the moment
  // the body lifts off the bottom — which is the whole reason swimSurfaceY is pinned to
  // SWIM_ENTER_DEPTH.
  const index = buildWaterIndex(
    [{ id: 'bay', kind: 'water', rings: [[{ x: 0, z: -100 }, { x: 300, z: -100 }, { x: 300, z: 100 }, { x: 0, z: 100 }]] }],
    buildTerrainIndex([]),
  );
  const dt = 1 / 60;

  /** What the runtime does per tick: stand on the bed where there is water and on the
   * ground where there is not, or float once it is swimming. */
  function walkOut() {
    const body = initialSwimBody();
    let position = { x: -3, z: 0 };
    let y = 0;
    const track: { x: number; y: number; swimming: boolean }[] = [];
    for (let tick = 0; tick < 900; tick += 1) {
      const sample = waterSampleAtXZ(position.x, position.z, index);
      const standY = sample ? sample.surface - sample.depth : 0;
      const move = stepWaterMovement(body, position, 0.5 * Math.PI, 1, 3.1, sample?.surface ?? null, standY, dt);
      position = { x: move.x, z: move.z };
      y = move.swimming ? swimBodyY(y, sample!.surface, dt) : standY;
      track.push({ x: position.x, y, swimming: move.swimming });
    }
    return track;
  }

  it('walks dry, wades in, and ends up swimming', () => {
    const track = walkOut();
    expect(track[0].swimming).toBe(false);
    expect(track[0].y).toBe(0);
    expect(track[track.length - 1].swimming).toBe(true);
    // Out past the shelf, so the body is floating at the open-water line rather than still
    // standing on a slope.
    expect(track[track.length - 1].x).toBeGreaterThan(WATER_SHELF_WIDTH);
  });

  it('descends without a step anywhere, the changeover included', () => {
    const track = walkOut();
    for (let index = 1; index < track.length; index += 1) {
      expect(Math.abs(track[index].y - track[index - 1].y)).toBeLessThan(0.05);
    }
  });

  it('never leaves the body standing above the water it is in', () => {
    for (const step of walkOut()) {
      const sample = waterSampleAtXZ(step.x, 0, index);
      if (!sample) continue;
      expect(step.y).toBeLessThanOrEqual(sample.surface + 1e-6);
    }
  });
});

describe('settleHeight', () => {
  it('stands a body on the ground where there is no water', () => {
    // The bug this replaced: a literal y = 0, which buries a body in any landuse mound.
    expect(settleHeight(1.4, null)).toEqual({ y: 1.4, swimming: false });
  });

  it('stands a body in water too shallow to swim in', () => {
    expect(settleHeight(0, 0.4)).toEqual({ y: 0, swimming: false });
  });

  it('floats a body set down in open water rather than leaving it on the bottom', () => {
    const settled = settleHeight(0, 4);
    expect(settled.swimming).toBe(true);
    expect(settled.y).toBe(swimSurfaceY(4));
  });

  it('never leaves a body below the water it was placed in', () => {
    // "Never spawns below the surface" — an acceptance criterion of backlog item 10.
    for (const depth of [0, 0.5, 0.9, 1.2, 2, 5, 20]) {
      const settled = settleHeight(0, depth);
      expect(settled.y, `depth ${depth}`).toBeLessThanOrEqual(depth);
      if (settled.swimming) expect(settled.y, `depth ${depth}`).toBeGreaterThan(depth - 1.3);
    }
  });

  it('measures the water against the surface underfoot, not against sea level', () => {
    // A sandbank standing 3m up inside 4m of water is ankle-deep, not over your head.
    expect(settleHeight(3.5, 4).swimming).toBe(false);
  });
});
