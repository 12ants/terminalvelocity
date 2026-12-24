/**
 * Which nearby places carry a name tag over them, what the tag says, and where the tags
 * stand on screen so that no two cover each other.
 *
 * The names used to be a line of text at the top of the screen, which named two places
 * without saying which of the buildings in view they were. Pure, so the choice and the
 * layout are unit tested without a canvas; `placeTagLayer.ts` puts the result on screen.
 */
import type { WorldLabel } from '@/world/types';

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
  x: number;
  z: number;
}

function isStreet(label: WorldLabel): boolean {
  return STREET_CATEGORIES.has((label.category ?? '').toLowerCase());
}

/** Rounded, so the words on a tag change every few steps rather than several times a second. */
function distanceWords(distance: number): string {
  const step = distance < 100 ? 5 : 10;
  return `${Math.max(step, Math.round(distance / step) * step)} m`;
}

function kindWords(label: WorldLabel, street: boolean): string {
  if (street) return 'street';
  const detail = label.detail ?? '';
  return KIND_WORDS[detail] ?? detail.replaceAll('_', ' ');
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
        name: key.length > NAME_LIMIT ? `${key.slice(0, NAME_LIMIT - 1).trimEnd()}…` : key,
        note: kind ? `${kind} · ${distanceWords(distance)}` : distanceWords(distance),
        street,
        x: label.point.x,
        z: label.point.z,
      };
    });
}

/** The line from the place up to its tag, in CSS pixels, when nothing is in the way. */
export const PLACE_TAG_STEM = 16;
const SIDE_MARGIN = 8;
/** Clear of the readout and the buttons along the top edge. */
const TOP_MARGIN = 70;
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
 */
export function stackPlaceTags(boxes: readonly (PlaceTagBox | null)[], viewportWidth: number): (PlaceTagOffset | null)[] {
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  return boxes.map((box) => {
    if (!box) return null;
    const half = box.width / 2;
    const least = half + SIDE_MARGIN;
    const centre = Math.min(Math.max(least, viewportWidth - least), Math.max(least, box.x));
    const left = centre - half;
    const right = centre + half;
    let bottom = Math.max(box.y - PLACE_TAG_STEM, TOP_MARGIN + box.height);
    // Each raise clears one placed tag for good, since tags only ever move up.
    for (let pass = 0; pass < placed.length; pass += 1) {
      const hit = placed.find((other) => left < other.right + GAP && right > other.left - GAP
        && bottom > other.top - GAP && bottom - box.height < other.bottom + GAP);
      if (!hit) break;
      bottom = hit.top - GAP;
    }
    if (bottom - box.height < TOP_MARGIN) return null;
    placed.push({ left, right, top: bottom - box.height, bottom });
    return { dx: centre - box.x, dy: bottom - box.y };
  });
}
