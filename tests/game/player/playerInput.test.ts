import { describe, expect, it } from 'vitest';
import { createPlayerInputController, isBlobControlScheme, keyboardToInput } from '@/game/player/playerInput';

describe('player input controller', () => {
  it('clamps axes and merges sources by greatest absolute value', () => {
    const input = createPlayerInputController();
    input.setSourceState('keyboard', { forward: 0.6, turn: -2, boost: true });
    input.setSourceState('touch', { forward: -0.9, turn: 0.4, brake: true });
    expect(input.snapshot()).toEqual({
      forward: -0.9,
      turn: -1,
      boost: true,
      brake: true,
      lookX: 0,
      lookY: 0,
      vertical: 0,
      jump: false,
      crouch: false,
      attack: false,
    });
  });

  it('preserves partial source updates and releases one source independently', () => {
    const input = createPlayerInputController();
    input.setSourceState('touch', { forward: 1, turn: 0.5 });
    input.setSourceState('touch', { boost: true });
    expect(input.snapshot()).toMatchObject({ forward: 1, turn: 0.5, boost: true });
    input.releaseSource('touch');
    expect(input.snapshot()).toMatchObject({ forward: 0, turn: 0, boost: false });
  });

  it('returns snapshots that callers cannot mutate', () => {
    const input = createPlayerInputController();
    input.setSourceState('keyboard', { forward: 1 });
    input.snapshot().forward = 0;
    expect(input.snapshot().forward).toBe(1);
  });
});

describe('isBlobControlScheme', () => {
  it('accepts only the two known schemes', () => {
    expect(isBlobControlScheme('direct')).toBe(true);
    expect(isBlobControlScheme('blobby')).toBe(true);
  });

  it('rejects anything else, including values from a build that no longer has them', () => {
    expect(isBlobControlScheme('orbit')).toBe(false);
    expect(isBlobControlScheme('')).toBe(false);
    expect(isBlobControlScheme(null)).toBe(false);
    expect(isBlobControlScheme(undefined)).toBe(false);
    expect(isBlobControlScheme(42)).toBe(false);
  });
});

describe('keyboardToInput', () => {
  const held = (...keys: string[]) => new Set(keys);

  it('crouches on X and never on C, which is the camera cycle', () => {
    expect(keyboardToInput(held('x'), false).crouch).toBe(true);
    expect(keyboardToInput(held('c'), false).crouch).toBe(false);
    // Control was considered as an alias and rejected: Ctrl+W leaves it held.
    expect(keyboardToInput(held('control'), false).crouch).toBe(false);
  });

  it('attacks on R, held', () => {
    expect(keyboardToInput(held('r'), false).attack).toBe(true);
    expect(keyboardToInput(held(), false).attack).toBe(false);
  });

  it('binds no held input to a key the HUD acts on', () => {
    // Every key App's keydown handler reacts to. A held input on any of them does two
    // things at once, which is how crouch came to step the camera.
    const hudKeys = ['c', 'b', 'e', 'g', 'v', 'z', 'o', 'p', 't', 'f', 'escape', '1', '2', '3', 'k'];
    for (const key of hudKeys) {
      for (const freecam of [false, true]) {
        const input = keyboardToInput(held(key), freecam);
        expect(input, `${key} in ${freecam ? 'freecam' : 'play'}`).toEqual(keyboardToInput(held(), freecam));
      }
    }
  });

  it('drives movement from the arrows too, except in freecam where they only look', () => {
    expect(keyboardToInput(held('arrowup'), false)).toMatchObject({ forward: 1, lookY: 1 });
    expect(keyboardToInput(held('arrowup'), true)).toMatchObject({ forward: 0, lookY: 1 });
    expect(keyboardToInput(held('a'), true)).toMatchObject({ turn: 1, lookX: 0 });
    expect(keyboardToInput(held(' ', 'shift'), false)).toMatchObject({ jump: true, vertical: 1, boost: true });
  });
});
