/**
 * Fetches the road data a bus route needs and turns it into a path.
 *
 * The normal world stream only loads roads around the camera, but a bus's start and
 * destination can be picked anywhere on the overmap — and the opening ride spans five
 * kilometres — so this issues its own one-off provider call covering both picks,
 * independent of the camera-follow streaming radius, and never touches the streamed
 * world.
 *
 * It asks for a *corridor* (see WorldDataCorridor): the ribbon along the route rather
 * than a disc around its midpoint. The radius is kept as a fallback for providers that
 * cannot express one.
 */
import {
  buildRoadGraph,
  buildRideProfile,
  easeRideProfile,
  estimateRideDuration,
  findRoute,
  findRouteAcrossGaps,
  pathLength,
  sampleRide,
  simplifyPath,
  type RoadGraph,
} from './busRouting';
import { CAR_LINE, layDriveLine } from './busDriveLine';
import { findDriveRoute } from './driveRouting';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import {
  findRouteSignalStops,
  type RouteSignalStop,
} from '@/world/roads/trafficLights';
import { trafficSignalsOn } from '@/world/roads/crossingSignals';
import { inferDrivingSide, type DrivingSide } from '@/world/roads/drivingSide';
import { lngLatToLocal } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import type { LngLat, LocalPoint, WorldDataProvider, WorldRoad } from '@/world/types';

export type BusRouteResult =
  | { ok: true; path: LocalPoint[]; lengthMeters: number; etaSeconds: number; signalStops: RouteSignalStop[] }
  | { ok: false; reason: 'fetch-failed' | 'no-route' };

/** Extra meters fetched beyond the two picks, so a route that has to detour
 * sideways off the direct line still has road data to detour onto. */
const CORRIDOR_PADDING = 700;

/** The same for a drive with no good way inside that, as over water: round by a bridge. */
const WIDE_CORRIDOR_PADDING = 3000;
/** And where there is still no way at all: some seventy tiles, seconds of work, against the
 * player being told that there is none. */
const WIDEST_CORRIDOR_PADDING = 4500;
/** A way is a poor one, and the map is looked at more widely, when it costs this many times
 * the straight line and this much more, metres. */
const POOR_WAY_RATIO = 2.5;
const POOR_WAY_METRES = 600;

/** Buildings are irrelevant to routing — ask for the smallest radius the provider
 * accepts rather than paying for facade-grade building data we throw away. */
const CORRIDOR_BUILDING_RADIUS = 1;

type RouteResolver = (
  start: LngLat, destination: LngLat, signal: AbortSignal, provider?: WorldDataProvider,
) => Promise<BusRouteResult>;

/** The bus's own way from one pick to the other: the line it drives, in its lane, with a
 * point every metre (busDriveLine.ts). It follows it exactly, so it has to be drivable. */
export const resolveBusRoute: RouteResolver = (start, destination, signal, provider) =>
  resolveRoute(start, destination, signal, provider, layDriveLine,
    (path) => estimateRideDuration(easeRideProfile(buildRideProfile(path))));

/** Metres a car may stand from its line and still just steer onto it, as from the lane it is
 * in. Further off, the way over to the street is part of the route. */
const JOIN_REACH = 8;

/** The line a car drives from one pick to the other, for auto drive (autoDrive.ts): the
 * streets a driver would take, in its own lane. `heading` is the way the car points where it
 * sets off, radians, so it does not begin by turning round; null where that is not known. */
export async function resolveDriveRoute(
  start: LngLat, destination: LngLat, signal: AbortSignal, provider?: WorldDataProvider, heading: number | null = null,
): Promise<BusRouteResult> {
  const from = lngLatToLocal(WORLD_ORIGIN, start);
  const to = lngLatToLocal(WORLD_ORIGIN, destination);
  const straight = Math.hypot(to.x - from.x, to.z - from.z);
  let cost = Infinity;
  const plan = (padMeters: number) => resolveRoute(
    start, destination, signal, provider,
    (found, roads, side) => {
      const line = layDriveLine(found, roads, side, CAR_LINE);
      return Math.hypot(line[0].x - from.x, line[0].z - from.z) > JOIN_REACH ? [from, ...line] : line;
    },
    (path) => estimateRideDuration(buildRideProfile(path)),
    (graph, a, b, side) => {
      const found = findDriveRoute(graph, a, b, side, heading);
      cost = found?.cost ?? Infinity;
      return found?.path ?? null;
    },
    padMeters,
  );
  const near = await plan(CORRIDOR_PADDING);
  const nearCost = cost;
  if ((!near.ok && near.reason === 'fetch-failed') || nearCost <= straight * POOR_WAY_RATIO + POOR_WAY_METRES) return near;
  const wide = await plan(WIDE_CORRIDOR_PADDING);
  if (wide.ok && cost < nearCost) return wide;
  return near.ok ? near : plan(WIDEST_CORRIDOR_PADDING);
}

/** resolveDriveRoute for a player on foot or off the streets altogether, who only wants to be
 * shown the way (gps/gpsRoute.ts): see findRouteAcrossGaps. */
export const resolveGuideRoute: RouteResolver = (start, destination, signal, provider) =>
  // Without the simplification the ride profile reads the graph's quantization jitter as
  // tight corners and crawls down a straight road; see PATH_SIMPLIFY_TOLERANCE.
  resolveRoute(start, destination, signal, provider, (found) => simplifyPath(found),
    (path) => estimateRideDuration(buildRideProfile(path)), findRouteAcrossGaps);

async function resolveRoute(
  start: LngLat,
  destination: LngLat,
  signal: AbortSignal,
  provider: WorldDataProvider = createMapLibreProvider(),
  lay: (found: LocalPoint[], roads: WorldRoad[], side: DrivingSide) => LocalPoint[],
  duration: (path: LocalPoint[]) => number,
  find: (graph: RoadGraph, from: LocalPoint, to: LocalPoint, side: DrivingSide) => LocalPoint[] | null = findRoute,
  padMeters = CORRIDOR_PADDING,
): Promise<BusRouteResult> {
  const startLocal = lngLatToLocal(WORLD_ORIGIN, start);
  const destLocal = lngLatToLocal(WORLD_ORIGIN, destination);
  const center: LngLat = { lng: (start.lng + destination.lng) / 2, lat: (start.lat + destination.lat) / 2 };
  const halfSpan = Math.hypot(destLocal.x - startLocal.x, destLocal.z - startLocal.z) / 2;

  let roads;
  try {
    const data = await provider.load(
      center,
      { buildings: CORRIDOR_BUILDING_RADIUS, terrain: halfSpan + padMeters },
      signal,
      WORLD_ORIGIN,
      // Providers that understand a corridor fetch only the ribbon along the route; the
      // radius above stays as the fallback for those that don't. Both describe the same
      // area, so a provider honouring either one returns a routable corridor.
      { from: start, to: destination, padMeters },
    );
    roads = data.roads;
  } catch {
    return { ok: false, reason: 'fetch-failed' };
  }

  const side = inferDrivingSide(roads) ?? 'right';
  const found = find(buildRoadGraph(roads), startLocal, destLocal, side);
  if (!found) return { ok: false, reason: 'no-route' };

  const path = lay(found, roads, side);
  const lengthMeters = pathLength(path);
  // Found from the same corridor fetch the route itself used, not the render's own
  // draw-distance-limited search (threeWorld.ts) — a ride crosses ground well beyond
  // what's ever on screen at once, and the two must agree on where a route actually
  // stops regardless of what happens to be rendered at the time.
  const signalStops = findRouteSignalStops(path, trafficSignalsOn(roads, side));
  // ETA comes from the same accelerate/brake integration the ride itself runs, not
  // from length / cruise speed, so a corner-heavy route quotes honestly.
  return {
    ok: true,
    path,
    lengthMeters,
    etaSeconds: duration(path),
    signalStops,
  };
}

interface RideCorridorLeg {
  from: LocalPoint;
  to: LocalPoint;
}

/**
 * The next stretch of an already-known route worth streaming ahead of the bus, or null
 * if the last fetch is still comfortably ahead of it.
 *
 * Once a route is resolved its whole path is already in memory (see resolveBusRoute) —
 * unlike the free-roam camera stream, which only ever predicts a point ahead, this can
 * fetch the ribbon the bus is actually going to cross next, a leg at a time, rather than
 * a disc around wherever the camera happens to be pointed. `lastFetchedAtMeters` is the
 * traveled distance the previous leg was anchored to (or `-Infinity` before any fetch),
 * so due-ness is measured by progress since that fetch, not distance from the route's
 * start.
 */
export function nextRideCorridorLeg(
  path: LocalPoint[],
  traveledMeters: number,
  lastFetchedAtMeters: number,
  restreamMeters: number,
  lookaheadMeters: number,
): RideCorridorLeg | null {
  if (traveledMeters - lastFetchedAtMeters < restreamMeters) return null;
  return {
    from: sampleRide(path, traveledMeters).point,
    to: sampleRide(path, traveledMeters + lookaheadMeters).point,
  };
}
