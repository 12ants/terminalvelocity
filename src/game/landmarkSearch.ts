/**
 * Finding a landmark by name. The search is over the written list (landmarks/landmarkPlaces.ts),
 * so it reaches every one of them, wherever the player is and whatever has been loaded.
 */
import { greatCircleMeters } from '@/world/geo';
import { LANDMARK_PLACES, lngLatOf, type LandmarkPlace } from '@/world/landmarks/landmarkPlaces';
import type { FoundPlace } from '@/world/providers/poiSearch';
import type { LngLat } from '@/world/types';

export interface FoundLandmark extends FoundPlace {
  name: string;
  place: LandmarkPlace;
}

/** Past this the listed landmarks are another city's, and no use to someone on the road. */
const LANDMARKS_REACH = 60_000;

/** Without case or accents, since "hogalid" is what a foreign keyboard types. */
const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

const SEARCHED = LANDMARK_PLACES.map((place) => ({
  place,
  names: [place.name, ...(place.also?.split(', ') ?? [])].map(plain),
  kind: plain(place.kind),
}));

/** How well `query` names it, lower better, or null for not at all. */
function rank({ names, kind }: (typeof SEARCHED)[number], query: string): number | null {
  const startsWord = (text: string) => text.startsWith(query) || text.includes(` ${query}`);
  if (names.some((name) => name.startsWith(query))) return 0;
  if (names.some(startsWord)) return 1;
  if (startsWord(kind)) return 2;
  return names.some((name) => name.includes(query)) ? 3 : null;
}

function found(place: LandmarkPlace, from: LngLat): FoundLandmark {
  const at = lngLatOf(place.at);
  return { id: `landmark:${place.name}`, name: place.name, class: 'landmark', subclass: 'landmark', ...at, distance: greatCircleMeters(from, at), place };
}

/** The landmarks `query` names, best match first and the nearer first among equals. */
export function findLandmarks(query: string, from: LngLat): FoundLandmark[] {
  const wanted = plain(query.trim());
  if (!wanted) return [];
  return SEARCHED
    .flatMap((entry) => {
      const score = rank(entry, wanted);
      return score === null ? [] : [{ score, landmark: found(entry.place, from) }];
    })
    .sort((a, b) => a.score - b.score || a.landmark.distance - b.landmark.distance)
    .map(({ landmark }) => landmark);
}

/** Every listed landmark of the city the player is in, nearest first. */
export function landmarksAround(from: LngLat): FoundLandmark[] {
  return LANDMARK_PLACES
    .map((place) => found(place, from))
    .filter(({ distance }) => distance <= LANDMARKS_REACH)
    .sort((a, b) => a.distance - b.distance);
}
