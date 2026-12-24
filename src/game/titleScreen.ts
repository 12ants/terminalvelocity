/**
 * The one-shot flag NEW GAME leaves for the reload it makes: the player already chose to
 * ride the bus, so the fresh page loads the bus's world (config.ts' START_LOCATION, not the
 * START_PLACE the title opens on) and goes straight to the intro rather than back to the
 * title screen it was chosen from. In session storage, so it never outlives the tab, and taken
 * (read and removed) on the first read, so a later reload shows the title again.
 */
const STRAIGHT_TO_INTRO_KEY = 'terminalvelocity:straight-to-intro';

/** False when storage refuses it. */
export function markStraightToIntro(storage: Pick<Storage, 'setItem'>): boolean {
  try {
    storage.setItem(STRAIGHT_TO_INTRO_KEY, '1');
    return true;
  } catch {
    // Without it the reload would only show the title screen again.
    return false;
  }
}

export function takeStraightToIntro(storage: Pick<Storage, 'getItem' | 'removeItem'>): boolean {
  try {
    const set = storage.getItem(STRAIGHT_TO_INTRO_KEY) === '1';
    if (set) storage.removeItem(STRAIGHT_TO_INTRO_KEY);
    return set;
  } catch {
    return false;
  }
}
