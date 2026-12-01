import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  createTransformHistory, presentInterpolated, recordTick, restoreSimulated,
} from '@/game/renderInterpolation';

/** One frame of the runtime's loop: restore, `ticks` simulation steps, then draw. */
function frame(
  history: ReturnType<typeof createTransformHistory>,
  object: THREE.Object3D,
  ticks: Array<(object: THREE.Object3D) => void>,
  alpha: number,
) {
  restoreSimulated(history, object);
  const seen = { x: object.position.x, heading: object.rotation.y };
  for (const tick of ticks) {
    tick(object);
    recordTick(history, object);
  }
  presentInterpolated(history, object, alpha);
  return seen;
}

const drive = (metres: number, turn = 0) => (object: THREE.Object3D) => {
  object.position.x += metres;
  object.rotation.y += turn;
};

describe('render interpolation', () => {
  it('draws between the last two ticks, and the simulation only ever sees the ticks', () => {
    const history = createTransformHistory();
    const body = new THREE.Object3D();
    frame(history, body, [drive(1)], 0);
    // A 120 Hz display: every other frame owes no tick at all.
    frame(history, body, [drive(1)], 0.25);
    expect(body.position.x).toBeCloseTo(1.25, 9);
    const seen = frame(history, body, [], 0.75);
    // The frame with no tick still moves on screen...
    expect(body.position.x).toBeCloseTo(1.75, 9);
    // ...while the frame itself started from the latest tick, not from what was drawn.
    expect(seen.x).toBe(2);
    expect(frame(history, body, [drive(1)], 0).x).toBe(2);
    expect(body.position.x).toBe(2);
  });

  it('keeps a heading as the angle it is steered by, however far round it has turned', () => {
    // three re-derives Euler angles from a quaternion in XYZ order, which folds a heading
    // past a quarter turn into (pi, pi - h, pi): a reader of rotation.y would turn round.
    const history = createTransformHistory();
    const body = new THREE.Object3D();
    body.rotation.y = 2.5;
    frame(history, body, [drive(0, 0.1)], 0);
    frame(history, body, [drive(0, 0.1)], 0.5);
    expect(body.rotation.x).toBe(0);
    expect(body.rotation.z).toBe(0);
    expect(body.rotation.y).toBeCloseTo(2.65, 9);
    expect(frame(history, body, [], 0).heading).toBeCloseTo(2.7, 9);
  });

  it('turns the short way across the wrap rather than all the way round', () => {
    const history = createTransformHistory();
    const body = new THREE.Object3D();
    body.rotation.y = Math.PI - 0.05;
    frame(history, body, [], 0);
    frame(history, body, [(object) => { object.rotation.y = -Math.PI + 0.05; }], 0.5);
    expect(Math.abs(Math.sin(body.rotation.y))).toBeLessThan(1e-9);
    expect(Math.cos(body.rotation.y)).toBeCloseTo(-1, 9);
  });

  it('takes a move made between frames as the new pose, with nothing to slide from', () => {
    const history = createTransformHistory();
    const body = new THREE.Object3D();
    frame(history, body, [drive(1)], 0);
    frame(history, body, [drive(1)], 0.5);
    // A teleport, from an event handler, while the body is drawn mid-tick.
    body.position.set(500, 0, 0);
    const seen = frame(history, body, [], 0.5);
    expect(seen.x).toBe(500);
    expect(body.position.x).toBe(500);
  });

  it('keeps a move made inside the frame but outside a tick, on a frame that owes no tick', () => {
    const history = createTransformHistory();
    const body = new THREE.Object3D();
    frame(history, body, [drive(1)], 0);
    frame(history, body, [drive(1)], 0.5);
    // The opening ride places the bus from inside the frame loop, before the ticks; at a
    // display rate above the tick rate, that frame can owe none.
    restoreSimulated(history, body);
    body.position.set(40, 0, 7);
    presentInterpolated(history, body, 0.5);
    expect(body.position.toArray()).toEqual([40, 0, 7]);
    restoreSimulated(history, body);
    expect(body.position.toArray()).toEqual([40, 0, 7]);
  });

  it('cuts rather than streaking when a tick jumps the body somewhere else', () => {
    const history = createTransformHistory();
    const body = new THREE.Object3D();
    frame(history, body, [drive(1)], 0);
    // A respawn inside a tick: drawn where it landed, not halfway across the map.
    frame(history, body, [(object) => object.position.set(-300, 2, 40)], 0.5);
    expect(body.position.toArray()).toEqual([-300, 2, 40]);
  });

  it('starts afresh for a different object, and leaves a missing one alone', () => {
    const history = createTransformHistory();
    const first = new THREE.Object3D();
    frame(history, first, [drive(1)], 0);
    const second = new THREE.Object3D();
    second.position.x = 10;
    frame(history, second, [drive(1)], 0.5);
    // Halfway along its own tick, 10 to 11; carried over from the first object it would
    // have slid from x = 1.
    expect(second.position.x).toBe(10.5);
    expect(() => {
      restoreSimulated(history, null);
      recordTick(history, null);
      presentInterpolated(history, null, 0.5);
    }).not.toThrow();
  });
});
