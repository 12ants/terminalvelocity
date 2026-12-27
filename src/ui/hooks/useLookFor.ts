import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { landmarksAround, type FoundLandmark } from '@/game/landmarkSearch';
import { isLookedFor, LOOK_FOR, type LedPlace, type LookForType, type LookTargets } from '@/game/lookFor';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import { greatCircleMeters, lngLatToLocal } from '@/world/geo';
import { searchPlaces, type FoundPlace } from '@/world/providers/poiSearch';
import type { LngLat } from '@/world/types';

const LOOK_AGAIN_EVERY_MS = 2000;
/** Metres travelled before the places are looked up again: other ones are nearest by then. */
const LOOK_AGAIN_AFTER = 400;

export interface LookForState {
  type: LookForType | null;
  /** Nearest to `here` first, each `distance` from there. */
  places: readonly FoundPlace[];
  phase: 'searching' | 'done' | 'failed';
  pickedId: string | null;
  /** The one place the story leads to, in place of a type; choosing anything ends it. */
  led: LedPlace | null;
  leadTo: (place: LedPlace) => void;
  choose: (type: LookForType | null) => void;
  pick: (id: string | null) => void;
  /** Leads to a landmark found by name, with the other landmarks as the list behind it. */
  pickLandmark: (landmark: FoundLandmark) => void;
  getHere: () => LngLat | null;
}

/**
 * What the player is looking for and what has been found. The search follows the player, and
 * a place they picked stays however far off it falls, until something else is asked for.
 */
export function useLookFor(
  getHere: () => LngLat | null,
  setTargets: (targets: LookTargets | null) => void,
  initialLed: LedPlace | null = null,
): LookForState {
  const [type, setType] = useState<LookForType | null>(null);
  const [found, setFound] = useState<readonly FoundPlace[]>([]);
  const [phase, setPhase] = useState<LookForState['phase']>('done');
  const [picked, setPicked] = useState<FoundPlace | null>(null);
  const [led, setLed] = useState<LedPlace | null>(initialLed);
  const [here, setHere] = useState<LngLat | null>(null);
  const getHereRef = useRef(getHere);
  const setTargetsRef = useRef(setTargets);
  useEffect(() => {
    getHereRef.current = getHere;
    setTargetsRef.current = setTargets;
  });

  const choose = useCallback((next: LookForType | null) => {
    setLed(null);
    setType(next);
    setFound([]);
    setPicked(null);
    setPhase(next ? 'searching' : 'done');
  }, []);
  const leadTo = useCallback((place: LedPlace) => {
    choose(null);
    setLed(place);
  }, [choose]);

  useEffect(() => {
    if (!type) return undefined;
    let searchedFrom: LngLat | null = null;
    let running: AbortController | null = null;
    const look = (from: LngLat) => {
      const first = searchedFrom === null;
      searchedFrom = from;
      running?.abort();
      const landmarks = type === 'landmark' ? landmarksAround(from) : [];
      if (landmarks.length) {
        setFound(landmarks);
        setPhase('done');
        return;
      }
      const search = new AbortController();
      running = search;
      searchPlaces(
        from,
        // No landmarks are listed for this city, but the map knows its sights.
        (kind) => isLookedFor(type === 'landmark' ? 'sight' : type, kind),
        search.signal,
        // Only the first time, when there is nothing up yet: later, the few read so far
        // would take the place of a full list for a moment.
        first ? (places) => { if (!search.signal.aborted) setFound(places); } : undefined,
      ).then((places) => {
        if (search.signal.aborted) return;
        setFound(places);
        setPhase('done');
      }).catch(() => {
        if (search.signal.aborted) return;
        // Tried again at the next tick, and what was found before stays up meanwhile.
        searchedFrom = null;
        setPhase('failed');
      });
    };
    const tick = () => {
      const at = getHereRef.current();
      if (!at) return;
      setHere((last) => (last && greatCircleMeters(last, at) < 5 ? last : at));
      if (!searchedFrom || greatCircleMeters(searchedFrom, at) > LOOK_AGAIN_AFTER) look(at);
    };
    tick();
    const timer = window.setInterval(tick, LOOK_AGAIN_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      running?.abort();
    };
  }, [type]);

  const places = useMemo(() => {
    const all = picked && !found.some((place) => place.id === picked.id) ? [...found, picked] : found;
    if (!here) return all;
    return all
      .map((place) => ({ ...place, distance: greatCircleMeters(here, place) }))
      .sort((a, b) => a.distance - b.distance);
  }, [found, picked, here]);

  const pickedId = picked?.id ?? null;
  // From what was found rather than from the list above, which is new every time the player moves.
  useEffect(() => {
    if (!type) {
      setTargetsRef.current(led && {
        pickedId: led.id,
        places: [{ id: led.id, name: led.name, ...lngLatToLocal(WORLD_ORIGIN, led) }],
      });
      return;
    }
    const all = picked && !found.some((place) => place.id === picked.id) ? [...found, picked] : found;
    setTargetsRef.current({
      pickedId,
      places: all.map((place) => ({
        id: place.id,
        name: place.name ?? LOOK_FOR[type].one,
        ...lngLatToLocal(WORLD_ORIGIN, place),
      })),
    });
  }, [type, found, picked, pickedId, led]);

  const placesRef = useRef(places);
  useEffect(() => { placesRef.current = places; }, [places]);
  const pick = useCallback((id: string | null) => {
    setPicked(placesRef.current.find((place) => place.id === id) ?? null);
  }, []);

  const pickLandmark = useCallback((landmark: FoundLandmark) => {
    // Choosing the type already up would empty its list with nothing to fill it again.
    if (type !== 'landmark') choose('landmark');
    setPicked(landmark);
  }, [choose, type]);
  const hereNow = useCallback(() => getHereRef.current(), []);

  return { type, places, phase, pickedId, led, leadTo, choose, pick, pickLandmark, getHere: hereNow };
}
