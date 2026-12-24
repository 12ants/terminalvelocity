import type { Ref } from 'react';

import { PLACE_TAG_LIMIT } from '@/game/placeTags';
import './hud-place-tags.css';

const SLOTS = Array.from({ length: PLACE_TAG_LIMIT }, (_, index) => index);

/**
 * The names of the places near the player, each hovering over its place. Only the empty tags
 * are React's: the runtime writes their words and moves them every frame
 * (game/placeTagLayer.ts), so this never renders again while the player moves.
 *
 * Hidden from screen readers: the distances change all the time, and where a tag stands is
 * most of what it says.
 */
export function HudPlaceTags({ ref, shown }: { ref: Ref<HTMLDivElement>; shown: boolean }) {
  return (
    <div ref={ref} className="hud-place-tags" hidden={!shown} aria-hidden="true">
      {SLOTS.map((slot) => (
        <div key={slot} className="place-tag" data-place-tag="">
          <i data-tag-stem="" />
          <div data-tag-box="">
            <strong data-tag-name="" />
            <span data-tag-note="" />
          </div>
        </div>
      ))}
    </div>
  );
}
