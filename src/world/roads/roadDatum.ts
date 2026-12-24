/**
 * The real ground height each road's profile is measured from: its datum.
 *
 * The profile builder (roadElevationProfile.ts) works in heights over the ground — a deck's
 * lift, a ramp's 6% grade limit, a crossing's clearance are all about how far a road stands
 * off what is under it, not how far above the sea it is. Laid over a hill, those heights
 * are added to a datum. For an ordinary road that is the ground under each vertex. For a
 * bridge it cannot be: the ground under a bridge is the water or the street it spans, and
 * a deck measured from it sags into the channel and climbs out the other side.
 *
 * So a bridge's datum runs from the ground where it meets the street at one end to where it
 * meets it at the other — harmonic along the bridge and whatever other bridge ways it runs
 * into, which on a single span is a straight line by distance, and through a viaduct's
 * slip roads is the smooth surface pinned at each place one of them comes down to a street.
 * Tunnels the same, under the hill. Every vertex a structure shares with a street, and
 * every end that meets nothing, is where the chain is pinned to the ground.
 *
 * Two ways meeting at a node agree on the datum there by construction — a street and the
 * bridge it runs onto both read the ground at that node — so a lift handed across a
 * junction in the relief frame lands at the same height in the world.
 */
import type { ElevationSampler } from '@/world/terrain/elevation';
import type { LocalPoint, RoadStructure } from '@/world/types';

/** Same snap as the profile builder's JUNCTION_SNAP_METERS: two vertices this close are one
 * node. */
const NODE_SNAP_METERS = 0.75;
const CELL = NODE_SNAP_METERS * 2;
/** Relaxation sweeps over the reduced graph; it has a handful of nodes per bridge. */
const MAX_SWEEPS = 400;
const SETTLED = 1e-4;
/** Road vertices filed or tested between yields. */
const VERTICES_PER_SLICE = 20_000;
/** Filing a structure's vertex writes nine cells, and asking after one reads its whole crowd. */
const FILED_PER_SLICE = 1_500;

interface DatumRoad {
  points: readonly LocalPoint[];
  structure: RoadStructure;
}

function isStructure(structure: RoadStructure): boolean {
  return structure === 'bridge' || structure === 'tunnel';
}

/**
 * The datum at every vertex of every structure road, by road index. Ground roads are
 * absent: theirs is the ground under each vertex, which the caller reads directly. Empty
 * without elevation.
 */
export function* structureDatumsJob(
  roads: readonly DatumRoad[],
  elevation: ElevationSampler | null,
  boundaryEdge?: (x: number, z: number) => boolean,
): Generator<void, Map<number, Float64Array>, void> {
  const datums = new Map<number, Float64Array>();
  if (!elevation) return datums;
  const structures: number[] = [];
  for (let road = 0; road < roads.length; road += 1) {
    if (isStructure(roads[road].structure) && roads[road].points.length > 0) structures.push(road);
  }
  if (!structures.length) return datums;

  // Every structure vertex gets a slot; slots within the snap of each other on different
  // roads are one node (union-find).
  const slotOf = new Map<number, number>();
  let slots = 0;
  for (const road of structures) {
    slotOf.set(road, slots);
    slots += roads[road].points.length;
  }
  const parent = new Int32Array(slots);
  for (let slot = 0; slot < slots; slot += 1) parent[slot] = slot;
  const find = (slot: number): number => {
    while (parent[slot] !== slot) {
      parent[slot] = parent[parent[slot]];
      slot = parent[slot];
    }
    return slot;
  };
  const key = (x: number, z: number) => Math.floor(x / CELL) * 1_000_003 + Math.floor(z / CELL);
  const grid = new Map<number, number[]>();
  const pointOf = (slot: number, road: number) => roads[road].points[slot - slotOf.get(road)!];
  const roadOfSlot = new Int32Array(slots);
  // Filed into its own cell and the eight round it, so a query reads one bucket: the query
  // below runs once for every road vertex in the snapshot, nearly all of them far from any
  // bridge.
  let filed = 0;
  for (const road of structures) {
    if (filed > FILED_PER_SLICE) {
      filed = 0;
      yield;
    }
    filed += roads[road].points.length;
    const first = slotOf.get(road)!;
    roads[road].points.forEach((point, vertex) => {
      roadOfSlot[first + vertex] = road;
      const cx = Math.floor(point.x / CELL);
      const cz = Math.floor(point.z / CELL);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const cell = (cx + dx) * 1_000_003 + cz + dz;
          const bucket = grid.get(cell);
          if (bucket) bucket.push(first + vertex);
          else grid.set(cell, [first + vertex]);
        }
      }
    });
  }
  const near = (x: number, z: number, visit: (slot: number) => void) => {
    const bucket = grid.get(key(x, z));
    if (!bucket) return;
    for (const slot of bucket) {
      const point = pointOf(slot, roadOfSlot[slot]);
      if (Math.abs(point.x - x) <= NODE_SNAP_METERS && Math.abs(point.z - z) <= NODE_SNAP_METERS) visit(slot);
    }
  };
  for (const road of structures) {
    if (filed > FILED_PER_SLICE) {
      filed = 0;
      yield;
    }
    filed += roads[road].points.length;
    const first = slotOf.get(road)!;
    roads[road].points.forEach((point, vertex) => {
      near(point.x, point.z, (other) => {
        if (roadOfSlot[other] === road) return;
        const a = find(first + vertex);
        const b = find(other);
        if (a !== b) parent[a] = b;
      });
    });
  }
  yield;

  // Pinned nodes: where a street meets the structure, and every end that meets nothing.
  const pinned = new Map<number, number>();
  let tested = 0;
  for (let road = 0; road < roads.length; road += 1) {
    if (isStructure(roads[road].structure)) continue;
    for (const point of roads[road].points) {
      if (++tested % VERTICES_PER_SLICE === 0) yield;
      near(point.x, point.z, (slot) => {
        const node = find(slot);
        if (!pinned.has(node)) pinned.set(node, elevation.heightAt(point.x, point.z));
      });
    }
  }
  // Where a bridge runs straight into a tunnel, as Essingeleden does off Stora Essingen, the
  // node is the portal, at the ground. Left free, the relaxation put it between the two, and
  // the clamps below then pulled the deck's end up to the ground and left the tube's under
  // it: the two met nine metres apart, both in the relief frame at grade.
  const kinds = new Map<number, number>();
  for (const road of structures) {
    const first = slotOf.get(road)!;
    const bit = roads[road].structure === 'bridge' ? 1 : 2;
    for (let vertex = 0; vertex < roads[road].points.length; vertex += 1) {
      const node = find(first + vertex);
      kinds.set(node, (kinds.get(node) ?? 0) | bit);
    }
  }
  for (const [node, mask] of kinds) {
    if (mask !== 3 || pinned.has(node)) continue;
    const point = pointOf(node, roadOfSlot[node]);
    pinned.set(node, elevation.heightAt(point.x, point.z));
  }
  // Key nodes: every node shared by two roads, every pinned one, and every road's two ends.
  const members = new Map<number, number>();
  for (let slot = 0; slot < slots; slot += 1) {
    const node = find(slot);
    members.set(node, (members.get(node) ?? 0) + 1);
  }
  const isKey = (slot: number, vertex: number, count: number) => {
    const node = find(slot);
    return vertex === 0 || vertex === count - 1 || (members.get(node) ?? 1) > 1 || pinned.has(node);
  };
  // Links between consecutive key nodes along each road, weighted by 1/length.
  const links = new Map<number, Array<{ to: number; weight: number }>>();
  const link = (a: number, b: number, length: number) => {
    const weight = 1 / Math.max(length, 0.1);
    (links.get(a) ?? links.set(a, []).get(a)!).push({ to: b, weight });
    (links.get(b) ?? links.set(b, []).get(b)!).push({ to: a, weight });
  };
  for (const road of structures) {
    const first = slotOf.get(road)!;
    const points = roads[road].points;
    let previousKey = -1;
    let run = 0;
    for (let vertex = 0; vertex < points.length; vertex += 1) {
      if (vertex > 0) run += Math.hypot(points[vertex].x - points[vertex - 1].x, points[vertex].z - points[vertex - 1].z);
      if (!isKey(first + vertex, vertex, points.length)) continue;
      const node = find(first + vertex);
      if (previousKey >= 0 && previousKey !== node) link(previousKey, node, run);
      previousKey = node;
      run = 0;
    }
  }
  // An end no street and no other structure meets is pinned to the ground under it — except
  // when that loose end sits on the outer edge of the loaded tile snapshot AND its connected
  // bridge chain already has a real ground anchor elsewhere: leaving the cut boundary end
  // free lets Laplace relaxation hold the deck level instead of diving down to water level.
  const looseBoundary: number[] = [];
  for (const [node, list] of links) {
    if (list.length <= 1 && !pinned.has(node) && (members.get(node) ?? 1) === 1) {
      const point = pointOf(node, roadOfSlot[node]);
      if (boundaryEdge?.(point.x, point.z)) {
        looseBoundary.push(node);
      } else {
        pinned.set(node, elevation.heightAt(point.x, point.z));
      }
    }
  }
  if (looseBoundary.length) {
    // If an entire cut component has zero pinned anchors at all, pin its boundary ends so
    // it still resolves to a definite ground height.
    const seen = new Set<number>();
    for (const start of looseBoundary) {
      if (seen.has(start)) continue;
      const component: number[] = [];
      const queue = [start];
      seen.add(start);
      let hasAnchor = false;
      for (let head = 0; head < queue.length; head += 1) {
        const node = queue[head];
        component.push(node);
        if (pinned.has(node)) hasAnchor = true;
        for (const { to } of links.get(node) ?? []) {
          if (!seen.has(to)) {
            seen.add(to);
            queue.push(to);
          }
        }
      }
      if (!hasAnchor) {
        for (const node of component) {
          if (looseBoundary.includes(node)) {
            const point = pointOf(node, roadOfSlot[node]);
            pinned.set(node, elevation.heightAt(point.x, point.z));
          }
        }
      }
    }
  }
  yield;

  // Relax the free key nodes toward the weighted mean of their links, from the ground.
  const value = new Map<number, number>();
  for (const node of links.keys()) {
    const pin = pinned.get(node);
    if (pin !== undefined) {
      value.set(node, pin);
      continue;
    }
    const point = pointOf(node, roadOfSlot[node]);
    value.set(node, elevation.heightAt(point.x, point.z));
  }
  const free = [...links.keys()].filter((node) => !pinned.has(node));
  for (let sweep = 0; sweep < MAX_SWEEPS && free.length; sweep += 1) {
    let change = 0;
    for (const node of free) {
      let sum = 0;
      let weights = 0;
      for (const { to, weight } of links.get(node)!) {
        sum += value.get(to)! * weight;
        weights += weight;
      }
      if (!(weights > 0)) continue;
      const next = sum / weights;
      change = Math.max(change, Math.abs(next - value.get(node)!));
      value.set(node, next);
    }
    if (change < SETTLED) break;
  }
  yield;

  // Each road's vertices between its key nodes lie on the straight line by distance.
  for (const road of structures) {
    const first = slotOf.get(road)!;
    const points = roads[road].points;
    const datum = new Float64Array(points.length);
    const along = new Float64Array(points.length);
    for (let vertex = 1; vertex < points.length; vertex += 1) {
      along[vertex] = along[vertex - 1] + Math.hypot(points[vertex].x - points[vertex - 1].x, points[vertex].z - points[vertex - 1].z);
    }
    let previous = -1;
    for (let vertex = 0; vertex < points.length; vertex += 1) {
      if (!isKey(first + vertex, vertex, points.length)) continue;
      const node = find(first + vertex);
      datum[vertex] = value.get(node) ?? elevation.heightAt(points[vertex].x, points[vertex].z);
      if (previous >= 0) {
        const span = along[vertex] - along[previous];
        for (let between = previous + 1; between < vertex; between += 1) {
          const t = span > 1e-9 ? (along[between] - along[previous]) / span : 0;
          datum[between] = datum[previous] + (datum[vertex] - datum[previous]) * t;
        }
      }
      previous = vertex;
    }
    // A deck never below the ground it stands over, a tunnel never above the hill it runs
    // through: a bridge whose ends read low still clears the bank in its middle.
    const bridge = roads[road].structure === 'bridge';
    for (let vertex = 0; vertex < points.length; vertex += 1) {
      const ground = elevation.heightAt(points[vertex].x, points[vertex].z);
      datum[vertex] = bridge ? Math.max(datum[vertex], ground) : Math.min(datum[vertex], ground);
    }
    datums.set(road, datum);
  }
  return datums;
}

/** The datum at each vertex of one road: its structure datum if it has one, else the
 * ground under each vertex. */
export function roadDatum(
  points: readonly LocalPoint[],
  structureDatum: Float64Array | undefined,
  elevation: ElevationSampler | null,
): Float64Array {
  if (structureDatum) return structureDatum;
  const datum = new Float64Array(points.length);
  if (!elevation) return datum;
  for (let vertex = 0; vertex < points.length; vertex += 1) datum[vertex] = elevation.heightAt(points[vertex].x, points[vertex].z);
  return datum;
}
