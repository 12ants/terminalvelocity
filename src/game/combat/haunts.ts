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

export type Haunt = 'graves' | 'derelict' | 'wood' | 'park';
export type NightKind = 'zombie' | 'stalker' | 'wolf' | 'hazmat';

/** nightFactor (timeOfDay.ts) at which they start to come, and under which they go. Apart, so
 * the light at dusk cannot flick them on and off. */
export const NIGHT = { comes: 0.5, goes: 0.25 } as const;

/** How many of each are up at once. Few wolves: they are met now and then, not fought in packs. */
export const NIGHT_MOST: Readonly<Record<NightKind, number>> = { zombie: 6, stalker: 2, wolf: 2, hazmat: 3 };

/** Who comes in each, and in what share. */
const WHO: Readonly<Record<Haunt, ReadonlyArray<readonly [NightKind, number]>>> = {
  graves: [['zombie', 0.8], ['stalker', 0.2]],
  derelict: [['zombie', 0.45], ['hazmat', 0.4], ['stalker', 0.15]],
  wood: [['stalker', 0.5], ['wolf', 0.5]],
  park: [['stalker', 0.6], ['wolf', 0.4]],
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

/** Which haunt an area is, if any: what covers it says more than its class, as a `grass` that
 * is a park does. */
export function hauntOf({ kind, cover }: Pick<WorldArea, 'kind' | 'cover'>): Haunt | null {
  return HAUNT_OF[kind] ?? HAUNT_OF[cover ?? ''] ?? null;
}

/** Areas are gathered this far round a point, metres, and kept until one is asked about
 * further than KEEP from it: a snapshot has thousands, and spawning asks every tick it fails. */
const REACH = 160;
const KEEP = 100;

export interface Haunts {
  at(x: number, z: number, parks: readonly WorldArea[]): Haunt | null;
}

export function createHaunts(): Haunts {
  let patch: { parks: readonly WorldArea[]; x: number; z: number; areas: Array<{ haunt: Haunt; rings: LocalPoint[][]; bounds: Bounds }> } | null = null;
  return {
    at(x, z, parks) {
      if (!patch || patch.parks !== parks || Math.abs(x - patch.x) > KEEP || Math.abs(z - patch.z) > KEEP) {
        patch = { parks, x, z, areas: [] };
        for (const area of parks) {
          const haunt = hauntOf(area);
          const bounds = haunt && boundsOfPoints(area.rings[0] ?? []);
          if (!haunt || !bounds) continue;
          if (bounds.minX > x + REACH || bounds.maxX < x - REACH || bounds.minZ > z + REACH || bounds.maxZ < z - REACH) continue;
          patch.areas.push({ haunt, rings: area.rings, bounds });
        }
        patch.areas.sort((a, b) => ORDER.indexOf(a.haunt) - ORDER.indexOf(b.haunt));
      }
      const point = { x, z };
      const found = patch.areas.find(({ rings, bounds }) => x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ
        && pointInRing(point, rings[0]) && !rings.slice(1).some((hole) => pointInRing(point, hole)));
      return found?.haunt ?? null;
    },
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

export function isNightKind(kind: EnemyKind): kind is NightKind {
  return kind in NIGHT_MOST;
}
