/**
 * Names the street a point is standing on.
 *
 * Vector tiles carry a road's name as a separate label point somewhere near the middle
 * of the way, with no link back to the geometry — so this is a two-stage guess: find the
 * road the point is actually on, then find the name most likely to belong to it. Both
 * the HUD area readout and the bus's saloon sign run off this, which is why it prefers
 * returning a slightly stale-but-plausible name over returning nothing: a sign that
 * blanks out every time a label falls out of range reads as broken.
 */
import { hypot2 } from '@/world/hypot';
import type { LocalPoint, WorldLabel, WorldRoad } from '@/world/types';

/** How far a label may sit from a road and still be taken as that road's name. Vector
 * tiles place a way's label near its midpoint, but a long way spans several tiles and
 * each carries its own label point, so the offset is small in practice. */
const LABEL_ASSOCIATION_DISTANCE = 45;
/**
 * Fallback radius, used only when no label could be tied to the road underfoot. A
 * junction is the common case: the point sits on an unnamed service stub while the
 * street it is plainly part of has its label a few tens of metres away. Wide enough to
 * cross a junction, tight enough not to borrow the name of the next block.
 */
const NEAREST_LABEL_DISTANCE = 70;
/** Longest name a dot-matrix sign or the HUD line can show without truncating oddly. */
const DISPLAY_CHARACTER_LIMIT = 24;

/** A name that knows its street's direction lies on the street's own line, give or take the
 * tile's simplification of it. */
const NAME_ON_ROAD_DISTANCE = 6;
/** Cosine of the most a street may turn from its name: a junction is where names lie on the
 * wrong road, and the crossing street's runs across it. */
const SAME_WAY = 0.8;

const STREET_LABEL_CATEGORIES = new Set(['street', 'road']);

function isStreetLabel(label: WorldLabel): boolean {
  return STREET_LABEL_CATEGORIES.has((label.category ?? '').toLowerCase());
}

/**
 * Each road's XZ box, four numbers a road, per snapshot's roads array. Asked several times
 * a second (the HUD, and twice more on the bus), a scan of every segment of every road was
 * a few milliseconds over central Stockholm's twenty thousand ways, and a road whose box is
 * farther off than the best so far cannot be the nearest.
 */
const roadBoxes = new WeakMap<readonly WorldRoad[], Float64Array>();

function boxesOf(roads: readonly WorldRoad[]): Float64Array {
  let boxes = roadBoxes.get(roads);
  // The length too, in case an array is ever added to after it was first asked about.
  if (boxes && boxes.length === roads.length * 4) return boxes;
  boxes = new Float64Array(roads.length * 4);
  for (let index = 0; index < roads.length; index += 1) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const point of roads[index].points) {
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.z < minZ) minZ = point.z;
      if (point.z > maxZ) maxZ = point.z;
    }
    boxes[index * 4] = minX;
    boxes[index * 4 + 1] = maxX;
    boxes[index * 4 + 2] = minZ;
    boxes[index * 4 + 3] = maxZ;
  }
  roadBoxes.set(roads, boxes);
  return boxes;
}

/** The street labels of a snapshot's labels array, without lower-casing every label's
 * category on every question. */
const streetLabelsOf = new WeakMap<readonly WorldLabel[], { from: number; street: WorldLabel[] }>();

function streetLabels(labels: readonly WorldLabel[]): WorldLabel[] {
  const cached = streetLabelsOf.get(labels);
  if (cached && cached.from === labels.length) return cached.street;
  const street = labels.filter(isStreetLabel);
  streetLabelsOf.set(labels, { from: labels.length, street });
  return street;
}

function pointToSegmentDistance(point: LocalPoint, start: LocalPoint, end: LocalPoint): number {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared === 0) return hypot2(point.x - start.x, point.z - start.z);
  const amount = Math.min(1, Math.max(
    0,
    ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared,
  ));
  return hypot2(
    point.x - (start.x + dx * amount),
    point.z - (start.z + dz * amount),
  );
}

function distanceToRoad(point: LocalPoint, road: WorldRoad): number {
  if (road.points.length < 2) return Number.POSITIVE_INFINITY;
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 1; index < road.points.length; index += 1) {
    nearest = Math.min(
      nearest,
      pointToSegmentDistance(point, road.points[index - 1], road.points[index]),
    );
  }
  return nearest;
}

/** Whether the name runs the way the road does at `at`; one without a direction may. */
function runsWith(road: WorldRoad, at: LocalPoint, label: WorldLabel): boolean {
  if (!label.along) return true;
  let nearest = Number.POSITIVE_INFINITY;
  let turn = 0;
  for (let index = 1; index < road.points.length; index += 1) {
    const start = road.points[index - 1];
    const end = road.points[index];
    const distance = pointToSegmentDistance(at, start, end);
    const length = hypot2(end.x - start.x, end.z - start.z);
    if (distance >= nearest || length === 0) continue;
    nearest = distance;
    turn = Math.abs((end.x - start.x) * label.along.x + (end.z - start.z) * label.along.z) / length;
  }
  return turn >= SAME_WAY;
}

/** The street label closest to `point`, among those passing `accept`. */
function nearestLabel(
  point: LocalPoint,
  labels: readonly WorldLabel[],
  maximumDistance: number,
  accept: (label: WorldLabel) => boolean,
): string | null {
  let best: string | null = null;
  let bestDistance = maximumDistance;
  for (const label of labels) {
    // The distance first: it is the cheap test, and `accept` can be a walk along a road.
    const distance = hypot2(label.point.x - point.x, label.point.z - point.z);
    if (distance > bestDistance || !accept(label)) continue;
    bestDistance = distance;
    best = label.text.trim() || null;
  }
  return best;
}

/** The road whose centre line passes nearest `point`, among those passing `accept`. */
export function nearestRoadTo(
  point: LocalPoint,
  roads: readonly WorldRoad[],
  maximumDistance: number,
  accept?: (road: WorldRoad) => boolean,
): WorldRoad | null {
  let nearestRoad: WorldRoad | null = null;
  let nearestRoadDistance = maximumDistance;
  const boxes = boxesOf(roads);
  for (let index = 0; index < roads.length; index += 1) {
    const at = index * 4;
    // Strictly farther: a road exactly at the best distance still wins, as it did.
    if (point.x < boxes[at] - nearestRoadDistance || point.x > boxes[at + 1] + nearestRoadDistance
      || point.z < boxes[at + 2] - nearestRoadDistance || point.z > boxes[at + 3] + nearestRoadDistance) continue;
    const road = roads[index];
    if (accept && !accept(road)) continue;
    const distance = distanceToRoad(point, road);
    if (distance <= nearestRoadDistance) {
      nearestRoad = road;
      nearestRoadDistance = distance;
    }
  }
  return nearestRoad;
}

/** The name lying along `road` itself, the nearest to `point` where it carries several. */
export function streetNameOf(road: WorldRoad, point: LocalPoint, labels: readonly WorldLabel[]): string | null {
  const street = streetLabels(labels);
  return nearestLabel(
    point,
    street,
    Number.POSITIVE_INFINITY,
    (label) => distanceToRoad(label.point, road) <= (label.along ? NAME_ON_ROAD_DISTANCE : LABEL_ASSOCIATION_DISTANCE)
      && runsWith(road, label.point, label),
  ) ?? nearestLabel(point, street, NEAREST_LABEL_DISTANCE, (label) => !!label.along && runsWith(road, point, label));
}

export function resolveCurrentStreet(
  point: LocalPoint,
  roads: WorldRoad[],
  labels: WorldLabel[],
  maximumDistance = 35,
): string | null {
  const nearestRoad = nearestRoadTo(point, roads, maximumDistance);
  // No road underfoot means no street to be on, whatever labels happen to be nearby.
  if (!nearestRoad) return null;

  const name = streetNameOf(nearestRoad, point, labels)
    ?? nearestLabel(point, streetLabels(labels), NEAREST_LABEL_DISTANCE, () => true);
  return name ? name.slice(0, DISPLAY_CHARACTER_LIMIT) : null;
}
