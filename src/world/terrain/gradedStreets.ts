/**
 * Which of a snapshot's roads the ground is graded under, and in which of roadGrading.ts's
 * classes. Read off the road style tables, which belong to the renderer, so it is done here
 * on the main thread and the ground worker is posted the answer (groundProtocol.ts): the
 * grading it runs then carries none of the renderer with it.
 */
import type { WorldRoad } from '@/world/types';
import { getRoadFamily, getRoadStyleKey } from '@/world/roads/roadStyle';
import type { WorldElevation } from './elevation';
import { gradeElevationUnderStreetsJob, type GradingStreet } from './roadGrading';

/** The part of a road that grading reads. */
export type GradedRoad = Pick<WorldRoad, 'kind' | 'width' | 'points' | 'structure' | 'pedestrian'>;

/** Whether a way is a street the ground is graded under. Paths follow the ground, and a
 * structure stands off it or under it (roadDatum.ts). */
export function isGradedRoad(road: GradedRoad): boolean {
  if (road.points.length < 2) return false;
  if (road.structure && road.structure !== 'ground') return false;
  if (getRoadFamily(road.kind) === 'path' && !road.pedestrian) return false;
  return true;
}

/** Which of roadGrading.ts's TIERS a street is graded in. */
function tierOf(road: GradedRoad): number {
  if (getRoadStyleKey(road.kind) === 'highway') return 0;
  if (getRoadFamily(road.kind) === 'major') return 1;
  return 2;
}

/** The roads the ground is graded under, in their order, each with its class. */
export function gradingStreets(roads: readonly GradedRoad[]): GradingStreet[] {
  const streets: GradingStreet[] = [];
  for (const road of roads) {
    if (isGradedRoad(road)) streets.push({ points: road.points, width: road.width, tier: tierOf(road) });
  }
  return streets;
}

export function* gradeElevationUnderRoadsJob(
  elevation: WorldElevation,
  roads: readonly GradedRoad[],
): Generator<void, WorldElevation, void> {
  return yield* gradeElevationUnderStreetsJob(elevation, gradingStreets(roads));
}

export function gradeElevationUnderRoads(elevation: WorldElevation, roads: readonly GradedRoad[]): WorldElevation {
  const job = gradeElevationUnderRoadsJob(elevation, roads);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
