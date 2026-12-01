/**
 * Which key presses are the game's to read. Every window-level key handler asks these
 * rather than spelling its own test, because the ones that spelled it differently were
 * each a bug: Ctrl+C cycled the camera and Ctrl+F lit the torch, a key pressed with Cmd
 * down stayed held for good on macOS, and a time slider dragged with the mouse swallowed
 * every shortcut after it, since a range input is an HTMLInputElement too.
 */

/** Input types that take no typing. A key pressed on one of these is not a letter in a
 * field, so it is still the game's (E still gets in after the time slider was dragged). */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit',
]);

/** Whether a key landing on `target` is being typed: a letter in a field, never a command. */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(target.type);
  return target instanceof HTMLElement && target.isContentEditable === true;
}

/**
 * Ctrl, Cmd or Alt held: a browser or system shortcut (Ctrl+C, Cmd+Tab, Alt+F4), never a
 * game key. Shift is not one of them: it is RUN, and Shift+W is still W.
 */
export function isShortcutChord(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  return event.ctrlKey || event.metaKey || event.altKey;
}

const SHORTCUT_MODIFIER_KEYS: ReadonlySet<string> = new Set([
  'Alt', 'AltGraph', 'Control', 'Fn', 'Meta', 'OS',
]);

/** The key that starts a chord, pressed on its own: the first half of Alt+Tab or Cmd+Tab
 * rather than a press anyone meant for the game. Not Shift, which is RUN. */
export function isShortcutModifier(key: string): boolean {
  return SHORTCUT_MODIFIER_KEYS.has(key);
}
