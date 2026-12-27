import { useEffect, useRef } from 'react';

import { alongRoute, GPS_ARRIVED, GPS_ROUTE_REACH, hasStrayed } from '@/game/gps/gpsRoute';
import { resolveGuideRoute } from '@/game/vehicles/busCorridor';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import { greatCircleMeters, lngLatToLocal } from '@/world/geo';
import type { LngLat, LocalPoint } from '@/world/types';

const LOOK_EVERY_MS = 1000;
/** Between one asking and the next: each reads the streets all the way there. */
const ASK_AGAIN_MS = 10_000;

/**
 * Finds the way along the streets to `goal` and hands it to the GPS, and finds another when
 * the player leaves it. Null where there is none: at the place, too far off, or no street.
 */
export function useGpsRoute(
  goal: (LngLat & { id: string }) | null,
  getHere: () => LngLat | null,
  setRoute: (path: readonly LocalPoint[] | null) => void,
): void {
  const callbacks = useRef({ getHere, setRoute });
  useEffect(() => { callbacks.current = { getHere, setRoute }; });
  const goalRef = useRef(goal);
  useEffect(() => { goalRef.current = goal; });
  const goalId = goal?.id ?? null;

  useEffect(() => {
    const to = goalRef.current;
    if (!goalId || !to) return undefined;
    const stop = new AbortController();
    let path: readonly LocalPoint[] | null = null;
    let offAtStart = 0;
    let asking = false;
    let askedAt = -Infinity;
    const show = (next: readonly LocalPoint[] | null) => {
      path = next;
      callbacks.current.setRoute(next);
    };
    const look = () => {
      const here = callbacks.current.getHere();
      if (!here || asking) return;
      const distance = greatCircleMeters(here, to);
      if (distance < GPS_ARRIVED || distance > GPS_ROUTE_REACH) {
        if (path) show(null);
        return;
      }
      const at = lngLatToLocal(WORLD_ORIGIN, here);
      if (path && !hasStrayed(path, at.x, at.z, offAtStart)) return;
      if (performance.now() - askedAt < ASK_AGAIN_MS) return;
      asking = true;
      askedAt = performance.now();
      void resolveGuideRoute(here, to, stop.signal).then((found) => {
        if (stop.signal.aborted) return;
        asking = false;
        offAtStart = found.ok ? alongRoute(found.path, at.x, at.z)?.off ?? 0 : 0;
        show(found.ok ? found.path : null);
      });
    };
    look();
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    return () => {
      stop.abort();
      window.clearInterval(timer);
      callbacks.current.setRoute(null);
    };
  }, [goalId]);
}
