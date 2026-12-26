import { describe, expect, it } from 'vitest';
import {
  RESTREAM_COVERAGE_SAFE,
  STREAM_RESTREAM_DISTANCE,
  metresToRestream,
  shouldPreload,
  shouldRestream,
  type RestreamState,
} from '@/game/streamRestream';
import type { LocalPoint } from '@/world/types';

const AHEAD = 420;

interface Sample { position: LocalPoint; heading: number }

/** Runs the runtime's once-a-second check over a path; counts restreams and the furthest the player got from a loaded centre. */
function drive(path: Sample[], rule: 'old' | 'new') {
  const state: RestreamState = { anchor: { x: 0, z: 0 }, position: null, centre: null };
  let count = 0;
  let worstFromCentre = 0;
  for (const { position, heading } of path) {
    const focus = { x: position.x + Math.sin(heading) * AHEAD, z: position.z + Math.cos(heading) * AHEAD };
    const due = rule === 'old'
      ? Math.hypot(focus.x - state.anchor.x, focus.z - state.anchor.z) > STREAM_RESTREAM_DISTANCE
      : shouldRestream(state, position, focus);
    if (due) {
      count += 1;
      state.anchor = focus;
      state.position = { ...position };
      state.centre = focus;
    }
    if (state.centre) {
      worstFromCentre = Math.max(worstFromCentre, Math.hypot(position.x - state.centre.x, position.z - state.centre.z));
    }
  }
  return { count, worstFromCentre };
}

const straight = (speed: number, seconds: number): Sample[] =>
  Array.from({ length: seconds }, (_, t) => ({ position: { x: 0, z: speed * t }, heading: 0 }));

/** Drives north, then turns on the spot and drives back, at `speed`. */
const uTurn = (speed: number, legSeconds: number): Sample[] => [
  ...straight(speed, legSeconds),
  ...Array.from({ length: legSeconds }, (_, t) => ({ position: { x: 0, z: speed * (legSeconds - t) }, heading: Math.PI })),
];

/** Laps of a 200 m square block at town speed, the heading turning at each corner. */
const blockLaps = (laps: number): Sample[] => {
  const out: Sample[] = [];
  const side = 200;
  const speed = 14;
  const corners = [{ x: 0, z: 0 }, { x: 0, z: side }, { x: side, z: side }, { x: side, z: 0 }];
  for (let lap = 0; lap < laps; lap++) {
    for (let c = 0; c < 4; c++) {
      const a = corners[c]!;
      const b = corners[(c + 1) % 4]!;
      const heading = Math.atan2(b.x - a.x, b.z - a.z);
      for (let d = 0; d < side; d += speed) {
        const f = d / side;
        out.push({ position: { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }, heading });
      }
    }
  }
  return out;
};

describe('shouldRestream', () => {
  it('restreams a straight drive exactly as often as before', () => {
    for (const speed of [14, 40, 120]) {
      const path = straight(speed, 120);
      expect(drive(path, 'new').count).toBe(drive(path, 'old').count);
    }
  });

  it('does not replace the world for laps of a block', () => {
    const path = blockLaps(5);
    const old = drive(path, 'old');
    const now = drive(path, 'new');
    expect(old.count).toBeGreaterThan(5);
    expect(now.count).toBeLessThanOrEqual(2);
  });

  it('restreams fewer times on a U-turn and keeps the player inside a snapshot', () => {
    const path = uTurn(30, 40);
    const now = drive(path, 'new');
    expect(now.count).toBeLessThanOrEqual(drive(path, 'old').count);
    expect(now.worstFromCentre).toBeLessThanOrEqual(RESTREAM_COVERAGE_SAFE + 120);
  });

  it('does not restream while the point ahead is within reach of the last', () => {
    const state: RestreamState = { anchor: { x: 0, z: 0 }, position: { x: 0, z: 0 }, centre: { x: 0, z: 0 } };
    expect(shouldRestream(state, { x: 0, z: 0 }, { x: 0, z: STREAM_RESTREAM_DISTANCE })).toBe(false);
  });

  it('restreams a player who turned in place but is far from the centre', () => {
    const state: RestreamState = { anchor: { x: 0, z: 900 }, position: { x: 0, z: 800 }, centre: { x: 0, z: 0 } };
    expect(shouldRestream(state, { x: 0, z: 800 }, { x: 0, z: 300 })).toBe(true);
  });

  it('always restreams before the first stream', () => {
    const state: RestreamState = { anchor: { x: 0, z: 0 }, position: null, centre: null };
    expect(shouldRestream(state, { x: 0, z: 0 }, { x: 0, z: 600 })).toBe(true);
  });
});

describe('the preload of the snapshot ahead', () => {
  /** Runs the once-a-second check over a path; the seconds before each restream it was
   * preloaded (null: never), and how many snapshots were preloaded in all. */
  function preloads(path: Sample[]) {
    const state: RestreamState = { anchor: { x: 0, z: AHEAD }, position: { x: 0, z: 0 }, centre: { x: 0, z: AHEAD } };
    let loaded: LocalPoint | null = null;
    let before: LocalPoint | null = null;
    let loadedAt = 0;
    let count = 0;
    const leads: Array<number | null> = [];
    let last = path[0].position;
    path.forEach(({ position, heading }, second) => {
      const speed = Math.hypot(position.x - last.x, position.z - last.z);
      last = position;
      const at = (metres: number) => ({ x: position.x + Math.sin(heading) * metres, z: position.z + Math.cos(heading) * metres });
      const focus = at(AHEAD);
      if (shouldRestream(state, position, focus)) {
        leads.push(loaded && Math.hypot(loaded.x - focus.x, loaded.z - focus.z) <= 200 ? second - loadedAt : null);
        Object.assign(state, { anchor: focus, position: { ...position }, centre: focus });
        loaded = null;
      }
      const toGo = metresToRestream(state, position, focus);
      const predicted = at(AHEAD + toGo);
      if (shouldPreload(toGo, speed, predicted, before, loaded)) {
        loaded = predicted;
        loadedAt = second;
        count += 1;
      }
      before = predicted;
    });
    return { leads, count };
  }

  it('is in time for a drive at any speed, and is loaded once for each restream', () => {
    for (const speed of [5, 14, 30, 60]) {
      const { leads, count } = preloads(straight(speed, Math.ceil(3_000 / speed)));
      expect(leads.length).toBeGreaterThan(3);
      for (const lead of leads) expect(lead).toBeGreaterThanOrEqual(Math.min(18, Math.floor(520 / speed) - 1));
      expect(count).toBeLessThanOrEqual(leads.length + 1);
    }
  });

  it('is not asked for by a player who walks about', () => {
    const about = Array.from({ length: 120 }, (_value, second): Sample => ({
      position: { x: Math.sin(second / 6) * 30, z: Math.cos(second / 6) * 30 }, heading: second / 6 + Math.PI / 2,
    }));
    expect(preloads(about).count).toBe(0);
  });
});
