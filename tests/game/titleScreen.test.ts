import { describe, expect, it } from 'vitest';

import { markStraightToIntro, takeStraightToIntro } from '@/game/titleScreen';

describe('straight to the intro', () => {
  it('is taken once: the reload after START OVER skips the title, the next one does not', () => {
    sessionStorage.clear();
    expect(takeStraightToIntro(sessionStorage)).toBe(false);
    markStraightToIntro(sessionStorage);
    expect(takeStraightToIntro(sessionStorage)).toBe(true);
    expect(takeStraightToIntro(sessionStorage)).toBe(false);
  });

  it('shows the title when storage refuses', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, removeItem: () => undefined };
    expect(takeStraightToIntro(broken)).toBe(false);
    expect(() => markStraightToIntro({ setItem: () => { throw new Error('denied'); } })).not.toThrow();
  });
});
