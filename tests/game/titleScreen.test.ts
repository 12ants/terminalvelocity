import { describe, expect, it } from 'vitest';

import { keepRadioOn, wasRadioOn } from '@/game/titleScreen';

describe('the radio over a reload', () => {
  it('is on for the next page only when it was on in the last', () => {
    sessionStorage.clear();
    expect(wasRadioOn(sessionStorage)).toBe(false);
    keepRadioOn(sessionStorage, true);
    expect(wasRadioOn(sessionStorage)).toBe(true);
    keepRadioOn(sessionStorage, false);
    expect(wasRadioOn(sessionStorage)).toBe(false);
  });

  it('is off when storage refuses', () => {
    const broken = () => { throw new Error('denied'); };
    expect(() => keepRadioOn({ setItem: broken, removeItem: broken }, true)).not.toThrow();
    expect(wasRadioOn({ getItem: broken })).toBe(false);
  });
});
