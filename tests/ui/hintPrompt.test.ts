import { describe, expect, it } from 'vitest';

import { readHintPrompt } from '@/ui/hintPrompt';
import { RIDING_HINT } from '@/game/camera/openingCinematic';
import { DRIVER_TALK_HINT } from '@/game/vehicles/busDriver';
import { BUS_DOOR_HINT } from '@/game/vehicles/busExit';

describe('readHintPrompt', () => {
  it('draws a key the player can press as a button with that key on it', () => {
    expect(readHintPrompt(DRIVER_TALK_HINT)).toEqual({ kind: 'floated', key: 'E', label: 'TALK TO DRIVER' });
    expect(readHintPrompt('E · LISTEN')).toEqual({ kind: 'press', key: 'E', label: 'LISTEN' });
    expect(readHintPrompt('E · DISMOUNT')).toEqual({ kind: 'press', key: 'E', label: 'DISMOUNT' });
    expect(readHintPrompt(RIDING_HINT)).toEqual({ kind: 'press', key: 'B', label: 'GET OFF' });
  });

  it('leaves out a press a floating button on the object already offers', () => {
    expect(readHintPrompt('E · ENTER CAR').kind).toBe('floated');
    expect(readHintPrompt('E · ENTER SEDAN').kind).toBe('floated');
    expect(readHintPrompt('E · MOUNT HORSE').kind).toBe('floated');
    expect(readHintPrompt(BUS_DOOR_HINT).kind).toBe('floated');
  });

  it('keeps a line that says what is happening as text', () => {
    for (const text of ['PULLING IN…', 'GETTING OFF…', 'SWIM FOR SHORE', 'WATER — BACK OUT', 'ENGINE DEAD']) {
      expect(readHintPrompt(text)).toEqual({ kind: 'status', text });
    }
  });
});
