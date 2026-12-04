/**
 * The one-shot flag START OVER leaves for the reload it makes: the player already chose to
 * ride the bus, so the fresh page goes straight to the intro rather than back to the title
 * screen it was chosen from. In session storage, so it never outlives the tab, and taken
 * (read and removed) on the first read, so a later reload shows the title again.
 */
const STRAIGHT_TO_INTRO_KEY = 'terminal-velocity:straight-to-intro';

export function markStraightToIntro(storage: Pick<Storage, 'setItem'>): void {
  try {
    storage.setItem(STRAIGHT_TO_INTRO_KEY, '1');
  } catch {
    // Best-effort: without it the reload shows the title screen, one press more.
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
