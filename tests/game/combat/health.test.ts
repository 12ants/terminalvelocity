import { describe, expect, it } from 'vitest';
import {
  createDamageLedger, createPlayerHealth, hurtPlayer, PLAYER_HEALTH, PROP_HEALTH, stepPlayerHealth,
} from '@/game/combat/health';

describe('player health', () => {
  it('takes hits, and a knock-down refills it and is counted', () => {
    const health = createPlayerHealth();
    expect(hurtPlayer(health, 30, 1)).toBe(false);
    expect(health.hp).toBe(70);
    expect(hurtPlayer(health, 0, 2)).toBe(false);
    expect(health.hurtAt).toBe(1);
    expect(hurtPlayer(health, 80, 3)).toBe(true);
    expect(health.hp).toBe(PLAYER_HEALTH.max);
    expect(health.downs).toBe(1);
  });

  it('regenerates only after the delay, and never past the maximum', () => {
    const health = createPlayerHealth();
    hurtPlayer(health, 50, 0);
    stepPlayerHealth(health, PLAYER_HEALTH.regenDelay * 0.5, 1);
    expect(health.hp).toBe(50);
    stepPlayerHealth(health, PLAYER_HEALTH.regenDelay, 1);
    expect(health.hp).toBe(50 + PLAYER_HEALTH.regenPerSecond);
    stepPlayerHealth(health, PLAYER_HEALTH.regenDelay + 1, 100);
    expect(health.hp).toBe(PLAYER_HEALTH.max);
  });
});

describe('damage ledger', () => {
  it('counts a thing down by id and destroys it once', () => {
    const ledger = createDamageLedger();
    const max = PROP_HEALTH.mailbox;
    expect(ledger.hit('box-1', max, 30)).toBe('hit');
    expect(ledger.remaining('box-1', max)).toBe(max - 30);
    expect(ledger.remaining('box-2', max)).toBe(max);
    expect(ledger.hit('box-1', max, 30)).toBe('destroyed');
    expect(ledger.hit('box-1', max, 30)).toBe('spent');
    expect(ledger.destroyedCount()).toBe(1);
  });

  it('leaves masonry alone', () => {
    const ledger = createDamageLedger();
    expect(ledger.hit('fountain-1', PROP_HEALTH.fountain, 1_000)).toBe('immune');
    expect(ledger.destroyedCount()).toBe(0);
  });
});
