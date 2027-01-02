/**
 * The way a car takes over the road graph (busRouting.ts), for auto drive.
 *
 * The bus asks for the shortest way between two junctions, which is what it had auto drive
 * do as well until 2026-12-28. A driver minds other things: which way the car already
 * points, every turn, and the size of the street. So the search here runs over directed
 * stretches of road rather than junctions, since only those know what is a turn, and it
 * starts and ends part way along a street rather than at the nearest of its points.
 */
import type { Link } from 'ngraph.graph';
import { wrapAngle } from '@/world/angle';
import type { DrivingSide } from '@/world/roads/drivingSide';
import type { LocalPoint } from '@/world/types';
import { DRAWN_SNAP_REACH, mainNetwork, type RoadGraph, type RoadLink } from './busRouting';

/** What a turn costs, in metres of open road: the slowing down, the turn and the getting
 * going again. Without it the way through a grid of streets was a staircase. */
const NEAR_TURN_COST = 25;
/** The one across the oncoming traffic: to the left where it keeps right. */
const FAR_TURN_COST = 45;
/** Turning round in the street, or setting off against the way the car points. High enough
 * that going round a block is chosen first where there is one. */
const TURN_BACK_COST = 250;
/** Radians a junction may bend before it is a turn, and past which it is turning back. */
const TURN_ANGLE = 0.6;
const TURN_BACK_ANGLE = 2.6;
/** What a metre over open ground costs, to a street that is not the nearest. */
const OPEN_GROUND_COST = 10;
/** Metres further off than the nearest street another may lie and be the one meant: the two
 * copies of a street that neighbouring map tiles carry lie centimetres apart. */
const SAME_STREET = 0.5;

type DriveLink = Link<RoadLink>;

/** A pick's place on a stretch of road, and how far off it lies. */
interface Foothold { link: DriveLink; t: number; point: LocalPoint; away: number }

export interface DriveRoute {
  path: LocalPoint[];
  /** In metres of open road; several times its length where the way is a poor one. */
  cost: number;
}

interface Reached {
  /** The stretch driven to its end; null for the destination. */
  link: DriveLink | null;
  cost: number;
  from: Reached | null;
  /** The destination lies further on along the very stretch it sets off on. */
  direct?: true;
}

/** A binary heap on the cost so far and the straight line left. */
class Queue {
  private readonly items: Array<{ rank: number; reached: Reached }> = [];

  push(rank: number, reached: Reached): void {
    const { items } = this;
    let at = items.length;
    items.push({ rank, reached });
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (items[parent].rank <= items[at].rank) break;
      [items[parent], items[at]] = [items[at], items[parent]];
      at = parent;
    }
  }

  pop(): Reached | undefined {
    const { items } = this;
    const first = items[0];
    const last = items.pop();
    if (!first || !last) return undefined;
    if (items.length) {
      items[0] = last;
      for (let at = 0; ;) {
        const left = 2 * at + 1;
        let least = at;
        if (left < items.length && items[left].rank < items[least].rank) least = left;
        if (left + 1 < items.length && items[left + 1].rank < items[least].rank) least = left + 1;
        if (least === at) break;
        [items[least], items[at]] = [items[at], items[least]];
        at = least;
      }
    }
    return first.reached;
  }
}

/** Where `point` meets the nearest street, on every stretch of it: both ways along it, and
 * its copy. Drawn streets only, unless `anyRoad`; only those `within` a set of junctions. */
function footholds(graph: RoadGraph, point: LocalPoint, anyRoad: boolean, within: Set<number> | null): Foothold[] {
  let nearest = DRAWN_SNAP_REACH;
  let found: Foothold[] = [];
  graph.forEachLink((link) => {
    if (within && !within.has(link.fromId as number)) return;
    const a = graph.getNode(link.fromId)!.data;
    const b = graph.getNode(link.toId)!.data;
    if (!anyRoad && !(a.drawn && b.drawn)) return;
    const reach = nearest + SAME_STREET;
    if (Math.min(a.x, b.x) - point.x > reach || point.x - Math.max(a.x, b.x) > reach
      || Math.min(a.z, b.z) - point.z > reach || point.z - Math.max(a.z, b.z) > reach) return;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const squared = dx * dx + dz * dz;
    const t = squared > 0 ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.z - a.z) * dz) / squared)) : 0;
    const at = { x: a.x + dx * t, z: a.z + dz * t };
    const away = Math.hypot(at.x - point.x, at.z - point.z);
    if (away > reach) return;
    nearest = Math.min(nearest, away);
    found.push({ link, t, point: at, away });
    if (found.length > 64) found = found.filter((foothold) => foothold.away <= nearest + SAME_STREET);
  });
  return found.filter((foothold) => foothold.away <= nearest + SAME_STREET);
}

function search(graph: RoadGraph, starts: Foothold[], goals: Foothold[], heading: number | null, side: DrivingSide): DriveRoute | null {
  if (!starts.length || !goals.length) return null;
  const at = (id: DriveLink['fromId']) => graph.getNode(id)!.data;
  const lengthOf = (link: DriveLink) => Math.hypot(at(link.toId).x - at(link.fromId).x, at(link.toId).z - at(link.fromId).z);
  const headingOf = (link: DriveLink) => Math.atan2(at(link.toId).x - at(link.fromId).x, at(link.toId).z - at(link.fromId).z);
  const { point: end } = goals[0];
  const left = (link: DriveLink) => Math.hypot(at(link.toId).x - end.x, at(link.toId).z - end.z);
  const goalOn = new Map(goals.map((goal) => [goal.link, goal]));
  const goalsFrom = new Map<DriveLink['fromId'], Foothold[]>();
  for (const goal of goals) goalsFrom.set(goal.link.fromId, [...goalsFrom.get(goal.link.fromId) ?? [], goal]);

  const turnCost = (from: DriveLink, to: DriveLink): number => {
    if (to.toId === from.fromId) return TURN_BACK_COST;
    const turn = wrapAngle(headingOf(to) - headingOf(from));
    if (Math.abs(turn) > TURN_BACK_ANGLE) return TURN_BACK_COST;
    if (Math.abs(turn) < TURN_ANGLE) return 0;
    // A positive turn is to the left.
    return (turn > 0) === (side === 'right') ? FAR_TURN_COST : NEAR_TURN_COST;
  };

  const queue = new Queue();
  const best = new Map<DriveLink, number>();
  const offer = (link: DriveLink, cost: number, from: Reached | null) => {
    if (cost >= (best.get(link) ?? Infinity)) return;
    best.set(link, cost);
    queue.push(cost + left(link), { link, cost, from });
  };
  const startOn = new Map(starts.map((start) => [start.link, start]));
  for (const start of starts) {
    const { link, t } = start;
    const about = heading !== null && Math.cos(headingOf(link) - heading) < 0 ? TURN_BACK_COST : 0;
    const goal = goalOn.get(link);
    if (goal && goal.t >= t) {
      const cost = about + (goal.t - t) * lengthOf(link) * link.data.drive;
      queue.push(cost, { link: null, cost, from: { link, cost: about, from: null }, direct: true });
    }
    offer(link, about + (1 - t) * lengthOf(link) * link.data.drive, null);
  }

  for (let reached = queue.pop(); reached; reached = queue.pop()) {
    const { link, cost } = reached;
    if (!link) {
      const chain: DriveLink[] = [];
      for (let step = reached.from; step; step = step.from) chain.push(step.link!);
      chain.reverse();
      const first = startOn.get(chain[0])!;
      const path = [first.point];
      if (!reached.direct) for (const each of chain) path.push(at(each.toId));
      path.push(end);
      return { path: path.map(({ x, z }) => ({ x, z })), cost };
    }
    if (cost > best.get(link)!) continue;
    for (const goal of goalsFrom.get(link.toId) ?? []) {
      const whole = cost + turnCost(link, goal.link) + goal.t * lengthOf(goal.link) * goal.link.data.drive;
      queue.push(whole, { link: null, cost: whole, from: reached });
    }
    for (const next of graph.getLinks(link.toId) ?? []) {
      if (next.fromId !== link.toId) continue;
      offer(next, cost + turnCost(link, next) + lengthOf(next) * next.data.drive, reached);
    }
  }
  return null;
}

/**
 * The cheapest way for a car from one pick to the other, or null where there is none within
 * reach. `heading` is the way the car points, if it is known.
 *
 * Between the nearest drawn streets where they join up. Where one is an island in the map (a
 * yard whose gate is not mapped), from the nearest street of the main network instead: a car
 * can cross the bit of ground between, which a bus cannot. And over a tunnel only when there
 * is no drawn street near at all.
 */
export function findDriveRoute(
  graph: RoadGraph, start: LocalPoint, destination: LocalPoint, side: DrivingSide, heading: number | null = null,
): DriveRoute | null {
  const between = (anyRoad: boolean, within: Set<number> | null) => {
    const starts = footholds(graph, start, anyRoad, within);
    const goals = footholds(graph, destination, anyRoad, within);
    const found = search(graph, starts, goals, heading, side);
    if (found && within) found.cost += (starts[0].away + goals[0].away) * OPEN_GROUND_COST;
    return found;
  };
  const direct = between(false, null);
  if (direct) return direct;
  const main = mainNetwork(graph);
  return between(false, main) ?? between(true, main);
}
