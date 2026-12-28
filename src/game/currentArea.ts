/**
 * What to call where the player is: the street under them, or away from any named street the
 * part of town they are in, or nothing. It used to fall back on the name of the coordinate
 * origin, which said Nacka on every path, park and unnamed road in Stockholm.
 */
import { hypot2 } from '@/world/hypot';
import type { LocalPoint, WorldLabel } from '@/world/types';

/** How far from its point, metres, a place of each kind can still be the one you are in. The
 * map gives a district as a point, not an outline, so the nearest wins, measured against how
 * large its kind runs: a block's name must not beat its island's from a kilometre off. */
const DISTRICT_REACH: Readonly<Record<string, number>> = {
  neighbourhood: 500, hamlet: 500, quarter: 900, suburb: 1_500, village: 1_500, borough: 2_000, island: 2_000, town: 2_000,
};
/** Only where nothing smaller is near: a city's point stands in the middle of one district. */
const CITY_REACH = 3_000;
/** Metres between two looks at whether the way to a district's point goes over water. */
const WATER_STEP = 40;
/** Metres the player moves before the district is asked for again. */
const DISTRICT_STEP = 25;

/** Whether water lies between the two: across a bay is another part of town, however near. */
function acrossWater(from: LocalPoint, to: LocalPoint, isWaterAt: (x: number, z: number) => boolean): boolean {
  const steps = Math.floor(hypot2(to.x - from.x, to.z - from.z) / WATER_STEP);
  for (let step = 1; step < steps; step += 1) {
    const part = step / steps;
    if (isWaterAt(from.x + (to.x - from.x) * part, from.z + (to.z - from.z) * part)) return true;
  }
  return false;
}

export function resolveDistrict(
  point: LocalPoint,
  districts: readonly WorldLabel[],
  isWaterAt: (x: number, z: number) => boolean,
): string | null {
  const near = districts
    .map((label) => {
      const distance = hypot2(label.point.x - point.x, label.point.z - point.z);
      const city = label.detail === 'city';
      return { label, city, score: distance / (city ? CITY_REACH : DISTRICT_REACH[label.detail ?? ''] ?? 0) };
    })
    .filter(({ score }) => score <= 1)
    .sort((a, b) => Number(a.city) - Number(b.city) || a.score - b.score);
  // Out on the water everything is across it.
  const onWater = isWaterAt(point.x, point.z);
  const found = near.find(({ label, city }) => city || onWater || !acrossWater(point, label.point, isWaterAt));
  return found?.label.text ?? null;
}

/** How long, ms, a new street has to last before it is named: at a crossing the other street
 * is the nearest for a moment. */
const STREET_SETTLE = 1_000;
/** The same for leaving a street, longer: its names are points along it with gaps between. */
const LEAVE_SETTLE = 4_000;
/** Metres in one update that nothing drives: the player was put somewhere else, and the name
 * of where they were goes at once. */
const JUMP = 200;

export interface AreaTracker {
  /** The name to show now, or null for none. */
  update(at: {
    point: LocalPoint;
    street: string | null;
    districts: readonly WorldLabel[] | undefined;
    isWaterAt: (x: number, z: number) => boolean;
    /** Milliseconds on any steady clock. */
    time: number;
  }): string | null;
}

export function createAreaTracker(): AreaTracker {
  let shown: string | null = null;
  let waiting: { name: string | null; since: number } | null = null;
  let last: LocalPoint | null = null;
  let asked: { point: LocalPoint; districts: readonly WorldLabel[] | undefined; name: string | null } | null = null;

  const districtAt = (point: LocalPoint, districts: readonly WorldLabel[] | undefined, isWaterAt: (x: number, z: number) => boolean) => {
    if (!asked || asked.districts !== districts || hypot2(point.x - asked.point.x, point.z - asked.point.z) > DISTRICT_STEP) {
      asked = { point: { x: point.x, z: point.z }, districts, name: districts?.length ? resolveDistrict(point, districts, isWaterAt) : null };
    }
    return asked.name;
  };

  return {
    update({ point, street, districts, isWaterAt, time }) {
      if (last && hypot2(point.x - last.x, point.z - last.z) > JUMP) {
        shown = null;
        waiting = null;
      }
      last = { x: point.x, z: point.z };
      const name = street ?? districtAt(point, districts, isWaterAt);
      if (name === shown) {
        waiting = null;
        return shown;
      }
      if (!waiting || waiting.name !== name) waiting = { name, since: time };
      if (shown === null || time - waiting.since >= (street ? STREET_SETTLE : LEAVE_SETTLE)) {
        shown = name;
        waiting = null;
      }
      return shown;
    },
  };
}
