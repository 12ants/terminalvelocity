import { useState, type ReactNode } from 'react';

import { findLandmarks, type FoundLandmark } from '@/game/landmarkSearch';
import { distanceWords } from '@/game/placeTags';
import type { LngLat } from '@/world/types';
import './landmark-search.css';

/** A field that finds a landmark by name. What was found takes the place of `children` for as
 * long as something is typed. */
export function LandmarkSearch({ getHere, onPick, children }: {
  getHere: () => LngLat | null;
  onPick: (landmark: FoundLandmark) => void;
  children?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<FoundLandmark[]>([]);
  return (
    <>
      <input
        type="search"
        className="landmark-search"
        placeholder="Search landmarks"
        aria-label="Search landmarks"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          setMatches(findLandmarks(next, getHere() ?? { lng: 0, lat: 0 }));
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && matches.length) onPick(matches[0]);
        }}
      />
      {query.trim() ? (
        <div aria-live="polite">
          {matches.length ? (
            <ul className="landmark-matches" aria-label="Landmarks found">
              {matches.map((landmark) => (
                <li key={landmark.id}>
                  <button type="button" onClick={() => onPick(landmark)}>
                    <span>{landmark.name}<small>{landmark.place.kind}</small></span>
                    <small>{distanceWords(landmark.distance)}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="landmark-none">No landmark by that name</p>}
        </div>
      ) : children}
    </>
  );
}
