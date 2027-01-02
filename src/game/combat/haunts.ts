/**
 * What comes out at night, and where: the dead on burial ground and round the works, the
 * rails and the hospitals, hazmat men there too but for the graves, stalkers among trees and in parks, wolves in the woods. Read off
 * the map's own land use at the point an enemy would be put down, so walking out of a
 * churchyard is walking away from what lives in it.
 */
import { pointInRing } from '@/world/geo';
import { boundsOfPoints, type Bounds } from '@/world/spatialGrid';
import type { LocalPoint, WorldArea } from '@/world/types';
import { aliveCountByKind, type EnemyDirector, type EnemyKind } from './enemies';
import { isDayKind, type DayKind } from './dayMinds';

export type Haunt = 'graves' | 'derelict' | 'wood' | 'park';
export type DayHaunt = 'commercial' | 'park' | 'residential';
export type NightKind = 'zombie' | 'stalker' | 'wolf' | 'hazmat';
export type BatchedEnemyKind = NightKind | DayKind;

/** nightFactor (timeOfDay.ts) at which they start to come, and under which they go. Apart, so
 * the light at dusk cannot flick them on and off. */
export const NIGHT = { comes: 0.5, goes: 0.25 } as const;

/** How many of each are up at once. Few wolves: they are met now and then, not fought in packs. */
export const NIGHT_MOST: Readonly<Record<NightKind, number>> = { zombie: 6, stalker: 2, wolf: 2, hazmat: 3 };
export const DAY_MOST: Readonly<Record<DayKind, number>> = { office_rat: 3, power_walker: 4, man_baby: 1 };

/** Who comes in each night haunt, and in what share. */
const WHO: Readonly<Record<Haunt, ReadonlyArray<readonly [NightKind, number]>>> = {
  graves: [['zombie', 0.8], ['stalker', 0.2]],
  derelict: [['zombie', 0.45], ['hazmat', 0.4], ['stalker', 0.15]],
  wood: [['stalker', 0.5], ['wolf', 0.5]],
  park: [['stalker', 0.6], ['wolf', 0.4]],
};

/** Who comes in each daytime haunt, and in what share. */
const WHO_BY_DAY: Readonly<Record<DayHaunt, ReadonlyArray<readonly [DayKind, number]>>> = {
  commercial: [['office_rat', 0.88], ['man_baby', 0.12]],
  park: [['power_walker', 0.9], ['man_baby', 0.1]],
  residential: [['power_walker', 0.72], ['office_rat', 0.2], ['man_baby', 0.08]],
};

/** Most telling first: a churchyard with trees on it is a churchyard. */
const ORDER: readonly Haunt[] = ['graves', 'derelict', 'wood', 'park'];
const HAUNT_OF: Readonly<Record<string, Haunt>> = {
  cemetery: 'graves', grave_yard: 'graves', religious: 'graves',
  industrial: 'derelict', railway: 'derelict', hospital: 'derelict', military: 'derelict', quarry: 'derelict',
  brownfield: 'derelict', construction: 'derelict', landfill: 'derelict',
  wood: 'wood', forest: 'wood',
  park: 'park', heath: 'park', nature_reserve: 'park', scrub: 'park', meadow: 'park',
};

const DAY_ORDER: readonly DayHaunt[] = ['commercial', 'park', 'residential'];
const DAY_HAUNT_OF: Readonly<Record<string, DayHaunt>> = {
  commercial: 'commercial', retail: 'commercial', office: 'commercial', civic: 'commercial',
  park: 'park', garden: 'park', meadow: 'park', grassland: 'park', heath: 'park',
  nature_reserve: 'park', scrub: 'park', recreation_ground: 'park', village_green: 'park',
  residential: 'residential', suburb: 'residential', neighbourhood: 'residential', quarter: 'residential',
};

/** Which haunt an area is, if any: what covers it says more than its class, as a `grass` that
 * is a park does. */
export function hauntOf({ kind, cover }: Pick<WorldArea, 'kind' | 'cover'>): Haunt | null {
  return HAUNT_OF[kind] ?? HAUNT_OF[cover ?? ''] ?? null;
}

export function dayHauntOf({ kind, cover }: Pick<WorldArea, 'kind' | 'cover'>): DayHaunt | null {
  return DAY_HAUNT_OF[cover ?? ''] ?? DAY_HAUNT_OF[kind] ?? null;
}

/** Areas are gathered this far round a point, metres, and kept until one is asked about
 * further than KEEP from it: a snapshot has thousands, and spawning asks every tick it fails. */
const REACH = 160;
const KEEP = 100;

export interface Haunts {
  at(x: number, z: number, parks: readonly WorldArea[]): Haunt | null;
  dayAt(x: number, z: number, parks: readonly WorldArea[]): DayHaunt | null;
}

function makeLookup<T extends string>(
  classify: (area: WorldArea) => T | null,
  order: readonly T[],
): (x: number, z: number, parks: readonly WorldArea[]) => T | null {
  let patch: { parks: readonly WorldArea[]; x: number; z: number; areas: Array<{ haunt: T; rings: LocalPoint[][]; bounds: Bounds }> } | null = null;
  return (x, z, parks) => {
    if (!patch || patch.parks !== parks || Math.abs(x - patch.x) > KEEP || Math.abs(z - patch.z) > KEEP) {
      patch = { parks, x, z, areas: [] };
      for (const area of parks) {
        const haunt = classify(area);
        const bounds = haunt && boundsOfPoints(area.rings[0] ?? []);
        if (!haunt || !bounds) continue;
        if (bounds.minX > x + REACH || bounds.maxX < x - REACH || bounds.minZ > z + REACH || bounds.maxZ < z - REACH) continue;
        patch.areas.push({ haunt, rings: area.rings, bounds });
      }
      patch.areas.sort((a, b) => order.indexOf(a.haunt) - order.indexOf(b.haunt));
    }
    const point = { x, z };
    const found = patch.areas.find(({ rings, bounds }) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ
      && pointInRing(point, rings[0]) && !rings.slice(1).some((hole) => pointInRing(point, hole)));
    return found?.haunt ?? null;
  };
}

export function createHaunts(): Haunts {
  return {
    at: makeLookup(hauntOf, ORDER),
    dayAt: makeLookup(dayHauntOf, DAY_ORDER),
  };
}

/** Who comes next in this haunt, or null when as many as may be are up already. */
export function pickNightKind(director: EnemyDirector, haunt: Haunt, random: () => number): NightKind | null {
  const free = WHO[haunt].filter(([kind]) => aliveCountByKind(director, kind) < NIGHT_MOST[kind]);
  let roll = random() * free.reduce((sum, [, share]) => sum + share, 0);
  for (const [kind, share] of free) {
    roll -= share;
    if (roll < 0) return kind;
  }
  return free[free.length - 1]?.[0] ?? null;
}

/** Who comes next in this daytime haunt, honouring the rare boss cooldown. */
export function pickDayKind(director: EnemyDirector, haunt: DayHaunt, random: () => number, now = 0): DayKind | null {
  const free = WHO_BY_DAY[haunt].filter(([kind]) => {
    if (aliveCountByKind(director, kind) >= DAY_MOST[kind]) return false;
    if (kind === 'man_baby' && now < director.nextBossAt) return false;
    return true;
  });
  let roll = random() * free.reduce((sum, [, share]) => sum + share, 0);
  for (const [kind, share] of free) {
    roll -= share;
    if (roll < 0) return kind;
  }
  return free[free.length - 1]?.[0] ?? null;
}

export function isNightKind(kind: EnemyKind): kind is NightKind {
  return kind in NIGHT_MOST;
}

export function isBatchedEnemyKind(kind: EnemyKind): kind is BatchedEnemyKind {
  return isNightKind(kind) || isDayKind(kind);
}
