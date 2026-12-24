import { useEffect } from 'react';
import { isTextEntryTarget } from '@/game/keyboardCommands';

/** Keys a focused button or slider would act on itself, and that the game also reads:
 * Space is jump, the arrows walk. */
const CONTESTED_KEYS: ReadonlySet<string> = new Set([' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/**
 * Hands Space, Enter and the arrows back to the game when a HUD control holds focus only
 * because it was clicked. A clicked button keeps focus, so the next Space, a jump, clicked
 * it again: RANDOM teleported a second time, CAR recalled the car, DEV MODE switched back
 * off; and the arrows scrubbed a time slider the mouse had last dragged. Focus that arrived
 * by Tab is left alone, since a keyboard user pressing Space on a button means the button,
 * and so is anything inside a dialog that covers the game, whose keys are its own.
 *
 * A panel beside the game (`data-game-panel`) is played over, so there a control reached by
 * Tab gets these keys and the game does not: otherwise the Space that pressed a button also
 * jumped, and an arrow on a slider also walked.
 */
export function usePointerFocusRelease(): void {
  useEffect(() => {
    let pointerFocused = false;
    const onPointerDown = () => { pointerFocused = true; };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        pointerFocused = false;
        return;
      }
      if (!CONTESTED_KEYS.has(event.key)) return;
      const focused = document.activeElement;
      const panel = focused?.closest('[data-game-panel]');
      if (panel && (focused instanceof HTMLSelectElement || (!pointerFocused && focused !== panel))) {
        // Stops it before the game's listeners; the control's own default action still runs.
        event.stopPropagation();
        return;
      }
      if (!pointerFocused) return;
      if (!(focused instanceof HTMLButtonElement || focused instanceof HTMLInputElement)) return;
      if (isTextEntryTarget(focused) || (!panel && focused.closest('[role="dialog"]'))) return;
      // Blurred so a Space's keyup, which is what clicks a button, lands on the page; and
      // prevented so Enter's click on keydown, and a slider's own step, never happen.
      event.preventDefault();
      focused.blur();
    };
    // Capture, so this runs before the focused control's own default action is decided.
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
}
