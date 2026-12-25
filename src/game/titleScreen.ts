/**
 * Whether the radio was on, for the page a load or a far jump reloads into: the radio is off
 * at every start, but the player who had it on did not turn it off by jumping to Oslo. Only
 * read by such a page (App), and rewritten by every page as it starts.
 */
const RADIO_ON_KEY = 'terminalvelocity:radio-on';

export function keepRadioOn(storage: Pick<Storage, 'setItem' | 'removeItem'>, on: boolean): void {
  try {
    if (on) storage.setItem(RADIO_ON_KEY, '1');
    else storage.removeItem(RADIO_ON_KEY);
  } catch {
    // Without it the reload is only silent.
  }
}

export function wasRadioOn(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage.getItem(RADIO_ON_KEY) === '1';
  } catch {
    return false;
  }
}
