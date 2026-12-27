/**
 * Which nearby places carry a name tag over them, what the tag says, and where the tags
 * stand on screen so that no two cover each other.
 *
 * The names used to be a line of text at the top of the screen, which named two places
 * without saying which of the buildings in view they were. Pure, so the choice and the
 * layout are unit tested without a canvas; `placeTagLayer.ts` puts the result on screen.
 */
import type { WorldLabel } from '@/world/types';
import type { LookTargets } from './lookFor';

/** Few enough to read at a glance, and to be nothing to draw on a phone. */
export const PLACE_TAG_LIMIT = 3;
/** Past this a tag names a building the player cannot make out. */
const PLACE_RANGE = 160;
const STREET_RANGE = 90;
/** Metres a label is ranked behind its real distance: streets and things seldom worth a
 * detour give way to a café or a museum a little farther off. */
const STREET_PENALTY = 60;
const PLAIN_PLACE_PENALTY = 45;
/** How much nearer a tag already up counts as, and how much farther out it is kept, so two
 * places at much the same distance do not take turns as the player walks between them. */
const KEPT_FACTOR = 0.75;
const KEPT_RANGE_FACTOR = 1.15;
/** Longer names are cut: a tag wider than this covers half of a phone held upright. */
const NAME_LIMIT = 28;

const STREET_CATEGORIES = new Set(['road', 'street']);
const PLAIN_PLACES = new Set([
  'atm', 'bicycle', 'bicycle_parking', 'bicycle_rental', 'bus', 'entrance', 'information',
  'office', 'parking', 'recycling', 'toilets', 'waste_basket',
]);
/** The tiles' class names that are not already the word for the thing. */
const KIND_WORDS: Readonly<Record<string, string>> = {
  alcohol_shop: 'wine shop', attraction: 'sight', beer: 'pub', bicycle: 'bike shop',
  bus: 'bus stop', cafe: 'café', car: 'car shop', clothing_store: 'clothes shop',
  doctors: 'doctor', fuel: 'filling station', harbor: 'harbour', lodging: 'hotel',
  music: 'music shop', pitch: 'sports ground', place: '', post: 'post office',
  railway: 'station', swimming: 'swimming', town_hall: 'public hall',
};

export interface PlaceTag {
  /** The name in full, which is what tells one tag from another. */
  key: string;
  name: string;
  /** What the place is and how far, such as "café · 40 m". */
  note: string;
  street: boolean;
  /** The place the player is led to: held at the side of the screen when out of view. */
  pinned: boolean;
  x: number;
  z: number;
}

function isStreet(label: WorldLabel): boolean {
  return STREET_CATEGORIES.has((label.category ?? '').toLowerCase());
}

/** Rounded, so the words on a tag change every few steps rather than several times a second. */
export function distanceWords(distance: number): string {
  if (distance >= 995) return `${(distance / 1000).toFixed(1)} km`;
  const step = distance < 100 ? 5 : 10;
  return `${Math.max(step, Math.round(distance / step) * step)} m`;
}

function kindWords(label: WorldLabel, street: boolean): string {
  if (street) return 'street';
  const detail = label.detail ?? '';
  return KIND_WORDS[detail] ?? detail.replaceAll('_', ' ');
}

function shortName(name: string): string {
  return name.length > NAME_LIMIT ? `${name.slice(0, NAME_LIMIT - 1).trimEnd()}…` : name;
}

/**
 * The best-placed tags, best first. `inView` says whether a point is on screen, and is only
 * asked about labels in range. `currentStreet` is the one the HUD already names.
 */
export function choosePlaceTags(
  labels: readonly WorldLabel[],
  origin: Readonly<{ x: number; z: number }>,
  currentStreet: string | null,
  shown: ReadonlySet<string>,
  inView: (x: number, z: number) => boolean,
): PlaceTag[] {
  // One entry a name: a street is labelled per tile, and a big place more than once.
  const best = new Map<string, { label: WorldLabel; street: boolean; distance: number; score: number }>();
  for (const label of labels) {
    const distance = Math.hypot(label.point.x - origin.x, label.point.z - origin.z);
    if (distance > PLACE_RANGE * KEPT_RANGE_FACTOR) continue;
    const name = label.text.trim();
    // The current street is cut to its sign's length (currentStreet.ts), hence startsWith.
    const street = isStreet(label);
    if (!name || (street && currentStreet && name.startsWith(currentStreet))) continue;
    const kept = shown.has(name);
    if (distance > (street ? STREET_RANGE : PLACE_RANGE) * (kept ? KEPT_RANGE_FACTOR : 1)) continue;
    const penalty = street ? STREET_PENALTY : PLAIN_PLACES.has(label.detail ?? '') ? PLAIN_PLACE_PENALTY : 0;
    const score = (distance + penalty) * (kept ? KEPT_FACTOR : 1);
    const other = best.get(name);
    if (other && other.score <= score) continue;
    if (!inView(label.point.x, label.point.z)) continue;
    best.set(name, { label, street, distance, score });
  }
  return [...best.entries()]
    .sort(([, a], [, b]) => a.score - b.score)
    .slice(0, PLACE_TAG_LIMIT)
    .map(([key, { label, street, distance }]) => {
      const kind = kindWords(label, street);
      return {
        key,
        name: shortName(key),
        note: kind ? `${kind} · ${distanceWords(distance)}` : distanceWords(distance),
        street,
        pinned: false,
        x: label.point.x,
        z: label.point.z,
      };
    });
}

/**
 * The tags while the player looks for a type of place: the one to go to first, wherever it
 * is, then the nearest others in view. Only the first is held on screen, since three tags
 * along the edges of a phone say no more about where to go than one.
 */
export function chooseLookTags(
  { places, pickedId }: LookTargets,
  origin: Readonly<{ x: number; z: number }>,
  inView: (x: number, z: number) => boolean,
): PlaceTag[] {
  const near = places
    .map((place) => ({ place, distance: Math.hypot(place.x - origin.x, place.z - origin.z) }))
    .sort((a, b) => a.distance - b.distance);
  const goal = near.find(({ place }) => place.id === pickedId) ?? near[0];
  if (!goal) return [];
  const others = pickedId === goal.place.id ? [] : near.filter((item) => item !== goal && inView(item.place.x, item.place.z));
  return [goal, ...others].slice(0, PLACE_TAG_LIMIT).map(({ place, distance }, index) => ({
    key: place.id,
    name: shortName(place.name),
    note: distanceWords(distance),
    street: false,
    pinned: index === 0,
    x: place.x,
    z: place.z,
  }));
}

export type TagEdge = 'left' | 'right' | 'top' | 'bottom';

/** Edge tags stay above this share of the screen: a phone's stick and buttons are below. */
const EDGE_LOWEST = 0.55;
/** Where a tag for something behind the camera stands: about eye level. */
const EDGE_BEHIND = 0.4;

/**
 * Where a pinned tag stands when its place is off screen, from the place in clip space
 * (undivided, as floatingButtonPlacement.ts). Behind the camera is always a side, the one
 * that is the shorter turn: an arrow down at the player's own feet says nothing of which way.
 */
export function edgeTagPoint(
  clipX: number, clipY: number, clipW: number, width: number, height: number,
): { x: number; y: number; edge: TagEdge } {
  if (clipW <= 1e-6) {
    const edge = clipX < 0 ? 'left' : 'right';
    return { x: edge === 'left' ? 0 : width, y: height * EDGE_BEHIND, edge };
  }
  const x = (clipX / clipW + 1) / 2 * width;
  const y = (1 - clipY / clipW) / 2 * height;
  return {
    x: Math.min(width, Math.max(0, x)),
    y: Math.min(Math.round(height * EDGE_LOWEST), Math.max(0, y)),
    edge: x < 0 ? 'left' : x > width ? 'right' : y < 0 ? 'top' : 'bottom',
  };
}

/** The line from the place up to its tag, in CSS pixels, when nothing is in the way. */
export const PLACE_TAG_STEM = 16;
const SIDE_MARGIN = 8;
/** Clear of the readout and the buttons along the top edge. */
const TOP_MARGIN = 70;
/** The same, and clear of the line that says what is being looked for. */
export const LOOK_TOP_MARGIN = 124;
/** A tag held at the right edge stays there, so it stands beside the on-screen buttons
 * (QuickMenu), which are drawn over it, where an ordinary one only passes under them. */
export const LOOK_RIGHT_MARGIN = 62;
const GAP = 4;

export interface PlaceTagBox {
  /** The place itself on screen, in CSS pixels from the top left. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlaceTagOffset {
  /** From the place to the middle of the tag's lower edge. */
  dx: number;
  dy: number;
}

/**
 * Stands each tag over its place, in order: one that would cover an earlier tag is raised
 * above it on a longer line, and one with no room left under the top of the screen is null.
 * `corner` is what stands on the left edge (the GPS): a tag that would lie under it stands
 * beside it.
 */
export function stackPlaceTags(
  boxes: readonly (PlaceTagBox | null)[], viewportWidth: number, topMargin = TOP_MARGIN, rightMargin = SIDE_MARGIN,
  corner: Readonly<{ right: number; top: number; bottom: number }> | null = null,
): (PlaceTagOffset | null)[] {
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  return boxes.map((box) => {
    if (!box) return null;
    const half = box.width / 2;
    const least = half + SIDE_MARGIN;
    let bottom = Math.max(box.y - PLACE_TAG_STEM, topMargin + box.height);
    let centre = Math.min(Math.max(least, viewportWidth - half - rightMargin), Math.max(least, box.x));
    if (corner && centre - half < corner.right + GAP && bottom > corner.top - GAP && bottom - box.height < corner.bottom + GAP) {
      centre = corner.right + GAP + half;
    }
    const left = centre - half;
    const right = centre + half;
    // Each raise clears one placed tag for good, since tags only ever move up.
    for (let pass = 0; pass < placed.length; pass += 1) {
      const hit = placed.find((other) => left < other.right + GAP && right > other.left - GAP
        && bottom > other.top - GAP && bottom - box.height < other.bottom + GAP);
      if (!hit) break;
      bottom = hit.top - GAP;
    }
    if (bottom - box.height < topMargin) return null;
    placed.push({ left, right, top: bottom - box.height, bottom });
    return { dx: centre - box.x, dy: bottom - box.y };
  });
}
