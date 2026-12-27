/**
 * Where a bridge's lamps stand: in its railing.
 *
 * Placed along each road's own line, as a street's are, a lamp stood wherever that road's
 * edge was. On a bridge that is often not the edge of anything: two carriageways and a slip
 * road are one deck, and the posts between them stood in the lanes; and each piece the
 * bridge is mapped as began its rhythm again, two posts a few metres apart at every joint
 * and a dark stretch after it. The railing already runs along the edge of the whole deck and
 * opens at every connection (bridgeRailings.ts), so a lamp in it is in nobody's way, and one
 * walk along it is one rhythm from end to end.
 */
import { STREET_LAMP_SPACING, type LampPlacement, type LampStyle } from './streetLights';
import type { PavementOccupancy } from './pavementOccupancy';
import type { RailingSection } from '@/world/roads/bridgeRailings';
import type { LocalPoint, WorldRoad } from '@/world/types';

/** One deck's railing, the road it is known by and the lines of the ways it runs round. */
export interface LampRailing {
  road: WorldRoad;
  sections: readonly RailingSection[];
  along: ReadonlyArray<readonly LocalPoint[]>;
}

/** Metres between lamps along one railing. A bridge has a railing down either side, each
 * lit: at a street's own spacing it was twice as bright as the street it carries on. */
const RAILING_LAMP_SPACING = STREET_LAMP_SPACING * 1.4;
/** A railing shorter than this has no lamp of its own, metres: its street's will do. */
const SHORTEST_LIT = 24;
/** Lamps keep this far from each other, metres, where they stand on one level. */
const APART = 22;
const SAME_LEVEL = 4;
/** Where along its spacing a railing's first lamp may stand, tried in turn: the one furthest
 * from every lamp there already is, which falls between those of the railing opposite. */
const PHASES = [0.5, 0.25, 0.75, 0.1, 0.9];
/** Railings walked between two yields. */
const RAILINGS_PER_YIELD = 8;

/** A motorway's bridge is lit from as high as the motorway is; any other from low posts. */
function styleOn(kind: string): LampStyle {
  return kind.startsWith('motorway') || kind.startsWith('trunk') ? 'arm' : 'deck';
}

/** `sections` in the runs that follow on from each other. */
function runsOf(sections: readonly RailingSection[]): RailingSection[][] {
  const runs: RailingSection[][] = [];
  for (const section of sections) {
    const run = runs[runs.length - 1];
    const last = run?.[run.length - 1];
    if (last && Math.hypot(last.b.x - section.a.x, last.b.z - section.a.z) < 0.05) run.push(section);
    else runs.push([section]);
  }
  return runs;
}

/** The lamps of `railings`, evenly spaced along each run and staggered with the run across
 * the deck. Each is marked in `occupancy`, so a street's own keep their distance. */
export function* bridgeLampsJob(railings: readonly LampRailing[], occupancy: PavementOccupancy): Generator<void, LampPlacement[], void> {
  const lamps: LampPlacement[] = [];
  const nearest = (x: number, y: number, z: number) => {
    let best = Infinity;
    for (const lamp of lamps) if (Math.abs(lamp.y - y) < SAME_LEVEL) best = Math.min(best, Math.hypot(lamp.x - x, lamp.z - z));
    return best;
  };
  // Longest first, so a slip road's railing gives way to the bridge's.
  const runs = railings.flatMap(({ road, sections, along }) => runsOf(sections).map((run) => ({
    road, along, run, length: run.reduce((sum, { a, b }) => sum + Math.hypot(b.x - a.x, b.z - a.z), 0),
  }))).filter(({ length }) => length >= SHORTEST_LIT)
    .sort((one, two) => two.length - one.length || one.run[0].a.x - two.run[0].a.x || one.run[0].a.z - two.run[0].a.z);
  for (let index = 0; index < runs.length; index += 1) {
    if (index % RAILINGS_PER_YIELD === RAILINGS_PER_YIELD - 1) yield;
    const { road, along, run, length } = runs[index];
    const count = Math.max(1, Math.round(length / RAILING_LAMP_SPACING));
    const spots = (phase: number) => {
      const out: Array<{ x: number; y: number; z: number; dx: number; dz: number }> = [];
      let walked = 0;
      let next = (phase * length) / count;
      for (const { a, b } of run) {
        const span = Math.hypot(b.x - a.x, b.z - a.z);
        while (next <= walked + span && out.length < count) {
          const t = span > 0 ? (next - walked) / span : 0;
          out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, dx: (b.x - a.x) / (span || 1), dz: (b.z - a.z) / (span || 1) });
          next += length / count;
        }
        walked += span;
      }
      return out;
    };
    let best: ReturnType<typeof spots> = [];
    let clearest = -1;
    for (const phase of PHASES) {
      const tried = spots(phase);
      const clear = Math.min(RAILING_LAMP_SPACING / 2, ...tried.map(({ x, y, z }) => nearest(x, y, z)));
      if (clear > clearest + 1e-6) { best = tried; clearest = clear; }
    }
    for (const { x, y, z, dx, dz } of best) {
      if (nearest(x, y, z) < APART) continue;
      // Toward the road it lights: the side its ways' lines are on.
      const middle = closestOn(along, x, z);
      const side = middle && (middle.x - x) * dz - (middle.z - z) * dx < 0 ? -1 : 1;
      const lamp: LampPlacement = {
        x, y, z, yaw: Math.atan2(dx, dz), facing: Math.atan2(dz * side, -dx * side), onDeck: true, style: styleOn(road.kind),
      };
      lamps.push(lamp);
      occupancy.mark(x, z, 'deck-lamp', { owner: lamp, tag: road });
    }
  }
  return lamps;
}

/** The point of `lines` nearest (x, z). */
function closestOn(lines: ReadonlyArray<readonly LocalPoint[]>, x: number, z: number): LocalPoint | null {
  let best: LocalPoint | null = null;
  let distance = Infinity;
  for (const line of lines) {
    for (let index = 1; index < line.length; index += 1) {
      const a = line[index - 1];
      const dx = line[index].x - a.x;
      const dz = line[index].z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      const away = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
      if (away < distance) { distance = away; best = { x: a.x + dx * t, z: a.z + dz * t }; }
    }
  }
  return best;
}

/** How far from a railing a street's own lamp is still beside it, metres: the setback of a
 * post on the verge past the railing's inset. */
const BESIDE_RAILING = 2.4;
/** Metres across the squares railings are filed in for `railingProbeJob`. */
const PROBE_CELL = 16;
const SECTIONS_PER_YIELD = 2_000;

/** Whether a railing stands within BESIDE_RAILING of a point, in plan. */
export function* railingProbeJob(railings: readonly LampRailing[]): Generator<void, (x: number, z: number) => boolean, void> {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const { sections } of railings) {
    for (const { a, b } of sections) {
      minX = Math.min(minX, a.x, b.x);
      maxX = Math.max(maxX, a.x, b.x);
      minZ = Math.min(minZ, a.z, b.z);
      maxZ = Math.max(maxZ, a.z, b.z);
    }
  }
  minX -= BESIDE_RAILING;
  minZ -= BESIDE_RAILING;
  maxX += BESIDE_RAILING;
  maxZ += BESIDE_RAILING;
  if (!(maxX > minX)) return () => false;
  const columns = Math.floor((maxX - minX) / PROBE_CELL) + 1;
  const cellOf = (x: number, z: number) => Math.floor((z - minZ) / PROBE_CELL) * columns + Math.floor((x - minX) / PROBE_CELL);
  const cells = new Map<number, RailingSection[]>();
  let filed = 0;
  for (const { sections } of railings) {
    for (const section of sections) {
      filed += 1;
      if (filed % SECTIONS_PER_YIELD === 0) yield;
      const { a, b } = section;
      for (let x = Math.min(a.x, b.x) - BESIDE_RAILING; ; x += PROBE_CELL) {
        const px = Math.min(x, Math.max(a.x, b.x) + BESIDE_RAILING);
        for (let z = Math.min(a.z, b.z) - BESIDE_RAILING; ; z += PROBE_CELL) {
          const pz = Math.min(z, Math.max(a.z, b.z) + BESIDE_RAILING);
          const key = cellOf(px, pz);
          const held = cells.get(key);
          if (!held) cells.set(key, [section]);
          else if (held[held.length - 1] !== section) held.push(section);
          if (pz < z || pz === Math.max(a.z, b.z) + BESIDE_RAILING) break;
        }
        if (px < x || px === Math.max(a.x, b.x) + BESIDE_RAILING) break;
      }
    }
  }
  return (x, z) => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    return (cells.get(cellOf(x, z)) ?? []).some(({ a, b }) => {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) <= BESIDE_RAILING;
    });
  };
}
