/**
 * Where the traffic lights stand: between the two halves of a zebra crossing, on its refuge
 * island (crossingIslands.ts), and nowhere else. One mast on the half of the island its lamp
 * does not take, with a head for each direction of traffic, and beside it on either half a
 * walk signal for the walkers waiting at the kerb across from it.
 *
 * The lights used to be guessed from the road network as well, four masts to a junction and
 * two more at the kerbs of a crossing, and most stood where nobody crosses.
 *
 * Crossings near each other are one installation. Where they cross two streets that cross
 * each other they are the arms of a junction and run its two phases, so one street's traffic
 * has red while the other's has green; a crossing on its own runs its own cycle. All of it a
 * pure function of the crossings, so the same light is where it was, showing what it showed,
 * after every rebuild, and the bus stops at the lights that are drawn.
 */
import { axisSeparation } from '@/world/angle';
import { createSpatialGrid } from '@/world/spatialGrid';
import type { WorldRoad } from '@/world/types';
import { ISLAND_POST_OFFSET, type Refuge } from './crossingIslands';
import type { DrivingSide } from './drivingSide';
import type { StopLine } from './roadMarkings';
import { refugesOn } from './roadCrossings';
import { SIGNAL_CYCLE_SECONDS, type PedestrianSignal, type TrafficSignal } from './trafficLights';

/** Islands nearer than this to each other are one installation: the arms of a junction,
 * whose crossings lie 10 to 20 m out from its middle. */
const INSTALLATION_REACH = 35;
/** Two streets within this angle are the same street, not a crossing. 35 degrees: a real
 * junction can be well off square, but not nearly parallel. */
const MIN_AXIS_SEPARATION = 0.61;
/** From the crossing's middle to the walk signal on each half of the island: past the edge of
 * the gap, and clear of the post further out. */
const WALK_SIGNAL_OFFSET = 1.95;
/** How far upstream of the crossing's middle traffic stops, and the painted bar lies: its
 * half-width and a metre. */
const STOP_LINE_SETBACK = 2.6;
/** Installations looked at between two yields of the sliced plan. */
const REFUGES_PER_YIELD = 64;

export interface CrossingSignals {
  vehicle: TrafficSignal[];
  walk: PedestrianSignal[];
}

/** Deterministic 0..1 from an installation's own position, for its cycle offset. */
function positionSeed(x: number, z: number): number {
  const hash = Math.imul(Math.round(x * 4) | 0, 374_761_393) ^ Math.imul(Math.round(z * 4) | 0, 668_265_263);
  return ((hash >>> 0) % 10_007) / 10_007;
}

/** The refuges that stand within INSTALLATION_REACH of one another, however many steps
 * between the first and the last, in the order given. */
function* installationsJob(refuges: readonly Refuge[]): Generator<void, Refuge[][], void> {
  const grid = createSpatialGrid(
    refuges,
    ({ island }) => ({ minX: island.x, maxX: island.x, minZ: island.z, maxZ: island.z }),
    { cellMeters: INSTALLATION_REACH },
  );
  const taken = new Set<Refuge>();
  const installations: Refuge[][] = [];
  for (const first of refuges) {
    if (taken.has(first)) continue;
    taken.add(first);
    const members = [first];
    for (let at = 0; at < members.length; at += 1) {
      const { x, z } = members[at].island;
      grid.forEachNear(
        { minX: x - INSTALLATION_REACH, maxX: x + INSTALLATION_REACH, minZ: z - INSTALLATION_REACH, maxZ: z + INSTALLATION_REACH },
        (other) => {
          if (taken.has(other) || Math.hypot(other.island.x - x, other.island.z - z) > INSTALLATION_REACH) return;
          taken.add(other);
          members.push(other);
        },
      );
    }
    installations.push(members);
    if (installations.length % REFUGES_PER_YIELD === 0) yield;
  }
  return installations;
}

/** The lights and walk signals of every crossing with an island. */
export function* planCrossingSignalsJob(
  refuges: readonly Refuge[],
  side: DrivingSide = 'right',
): Generator<void, CrossingSignals, void> {
  const signals: CrossingSignals = { vehicle: [], walk: [] };
  if (!refuges.length) return signals;
  for (const members of yield* installationsJob(refuges)) {
    const centreX = members.reduce((sum, { island }) => sum + island.x, 0) / members.length;
    const centreZ = members.reduce((sum, { island }) => sum + island.z, 0) / members.length;
    const offsetSeconds = positionSeed(centreX, centreZ) * SIGNAL_CYCLE_SECONDS;
    const yawOf = ({ island }: Refuge) => Math.atan2(island.dirX, island.dirZ);
    // The widest street is the first phase, whatever order the crossings came in.
    const primary = members.reduce((best, member) => {
      const by = member.island.road.width - best.island.road.width || best.island.x - member.island.x || best.island.z - member.island.z;
      return by > 0 ? member : best;
    });
    const phaseOf = (refuge: Refuge): 0 | 1 => (axisSeparation(yawOf(refuge), yawOf(primary)) >= MIN_AXIS_SEPARATION ? 1 : 0);
    const isJunction = members.some((member) => phaseOf(member) === 1);
    /** Whether traffic at (x, z) heading (tx, tz) is on its way out of the junction, whose own
     * line it has already waited at: the nearest crossing over the other street is behind it. */
    const leaves = (refuge: Refuge, x: number, z: number, tx: number, tz: number) => {
      let nearest = Infinity;
      let ahead = 0;
      for (const other of members) {
        if (phaseOf(other) === phaseOf(refuge)) continue;
        const apart = Math.hypot(other.island.x - x, other.island.z - z);
        if (apart >= nearest) continue;
        nearest = apart;
        ahead = (other.island.x - x) * tx + (other.island.z - z) * tz;
      }
      return ahead < 0;
    };

    for (const refuge of members) {
      const { island, places } = refuge;
      const { dirX, dirZ } = island;
      const group = isJunction ? phaseOf(refuge) : undefined;
      for (const half of [1, -1] as const) {
        signals.walk.push({
          x: island.x + dirX * WALK_SIGNAL_OFFSET * half,
          z: island.z + dirZ * WALK_SIGNAL_OFFSET * half,
          yaw: Math.atan2(-dirZ * half, dirX * half),
          offsetSeconds,
          // With the traffic running alongside it, never the traffic it crosses.
          ...(group === undefined ? {} : { junctionGroup: (1 - group) as 0 | 1 }),
        });
      }
      const stops: StopLine[] = [];
      for (const { road, x, z, dirX: alongX, dirZ: alongZ } of places) {
        const reach = Math.max(0.35, road.width / 2 - 0.35);
        for (const way of road.oneway ? [road.oneway] : [1, -1]) {
          const tx = alongX * way;
          const tz = alongZ * way;
          if (isJunction && leaves(refuge, x, z, tx, tz)) continue;
          // A two-way street's bar crosses only the half its traffic drives on.
          const [acrossStart, acrossEnd] = road.oneway ? [-reach, reach]
            : side === 'right' ? [island.width / 2, reach] : [-reach, -island.width / 2];
          stops.push({
            x: x - tx * STOP_LINE_SETBACK, z: z - tz * STOP_LINE_SETBACK, dirX: tx, dirZ: tz, acrossStart, acrossEnd,
          });
        }
      }
      signals.vehicle.push({
        x: island.x - dirX * ISLAND_POST_OFFSET,
        z: island.z - dirZ * ISLAND_POST_OFFSET,
        // Toward the traffic that reaches this end of the island first; the head on its back
        // faces the other way's.
        yaw: Math.atan2(-dirX, -dirZ),
        ...(group === undefined ? {} : { group }),
        offsetSeconds,
        stops,
      });
    }
  }
  return signals;
}

/** The lights along a route's roads, in one call (busCorridor.ts). */
export function trafficSignalsOn(roads: readonly WorldRoad[], side: DrivingSide = 'right'): TrafficSignal[] {
  const job = planCrossingSignalsJob(refugesOn(roads), side);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value.vehicle;
}
