import { describe, expect, it } from 'vitest';

import { isShortcutChord, isShortcutModifier, isTextEntryTarget } from '@/game/keyboardCommands';

const input = (type: string) => Object.assign(document.createElement('input'), { type });

describe('isTextEntryTarget', () => {
  it('counts text fields and text areas as typing', () => {
    for (const type of ['text', 'search', 'email', 'number', 'password', 'url', 'tel']) {
      expect(isTextEntryTarget(input(type))).toBe(true);
    }
    expect(isTextEntryTarget(document.createElement('textarea'))).toBe(true);
  });

  it('does not count a slider, a checkbox or a button, which take no typing', () => {
    // A range input is an HTMLInputElement too: testing for that alone made a dragged
    // time slider swallow every shortcut after it.
    for (const type of ['range', 'checkbox', 'radio', 'button', 'submit', 'color']) {
      expect(isTextEntryTarget(input(type))).toBe(false);
    }
    expect(isTextEntryTarget(document.createElement('button'))).toBe(false);
    expect(isTextEntryTarget(document.body)).toBe(false);
    expect(isTextEntryTarget(null)).toBe(false);
  });
});

describe('isShortcutChord', () => {
  const chord = (patch: Partial<Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey'>>) => ({
    ctrlKey: false, metaKey: false, altKey: false, ...patch,
  });

  it('is any press with Ctrl, Cmd or Alt held', () => {
    expect(isShortcutChord(chord({ ctrlKey: true }))).toBe(true);
    expect(isShortcutChord(chord({ metaKey: true }))).toBe(true);
    expect(isShortcutChord(chord({ altKey: true }))).toBe(true);
  });

  it('leaves a plain key, and Shift, to the game', () => {
    expect(isShortcutChord(chord({}))).toBe(false);
  });
});

describe('isShortcutModifier', () => {
  it('names the keys that start a chord, but not Shift, which is RUN', () => {
    for (const key of ['Alt', 'Control', 'Meta', 'AltGraph']) expect(isShortcutModifier(key)).toBe(true);
    for (const key of ['Shift', 'w', 'c', ' ', 'Escape']) expect(isShortcutModifier(key)).toBe(false);
  });
});
