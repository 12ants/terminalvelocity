/**
 * The opening ride's camera hold: the game opens on the cinematic director framing the
 * bus from outside as it heads into the city, and stays there, with no timer, until the
 * player presses WAKE UP or X, its unadvertised keyboard twin, to start the main game: the
 * view travels to chase (cameraBlend.ts), which aboard is the interior rig framing the
 * rider in the cabin. The film carries no text prompt; the button is the prompt. Beside it
 * there is only a dim fullscreen symbol, which is a separate choice and starts nothing.
 *
 * Only X, not any press: a stray click to focus the window, or a key tried to see what
 * it does, used to end the film by accident. Every other game key is swallowed while it
 * plays, so nothing walks the rider about unseen behind it.
 *
 * No timer because a timed hand-over decides for the player when the film ends: the
 * crane this replaced cut to the passenger seat after fifteen seconds whether or not
 * anyone was watching, and held the controls dead until it did.
 *
 * Pure: the runtime turns window events into an OpeningPress and applies the outcome,
 * so every decision here is testable without a DOM, a scene or a clock.
 */
import type { CameraMode } from './cameraModes';
import { isShortcutModifier } from '@/game/keyboardCommands';

/** The mode the opening is held on. */
export const OPENING_HOLD_CAMERA: CameraMode = 'cinematic';
/** The mode the release hands over to. */
export const OPENING_RELEASE_CAMERA: CameraMode = 'chase';
/** The key that starts the main game from the opening. */
const OPENING_START_KEY = 'x';
export const RIDING_HINT = 'PRESS B TO GET OFF';

/**
 * 'idle' until the scripted opening has the player aboard, 'holding' from then until the
 * release, 'released' for the rest of the runtime. Released is kept apart from idle
 * so that nothing can hold the camera a second time: the opening is a one-off, and after
 * it every press means only what it always has.
 */
export type OpeningHold = 'idle' | 'holding' | 'released';

/** Called once the opening ride has actually boarded; anything else has nothing to hold. */
export function beginOpeningHold(hold: OpeningHold): OpeningHold {
  return hold === 'idle' ? 'holding' : hold;
}

export interface OpeningPress {
  /** `KeyboardEvent.key`. */
  key: string;
  /** An auto-repeat, which is a key that went down before the hold began rather than a
   * press made while watching it. */
  repeat: boolean;
  /** Typed into a text field, where App does not read keys as commands either. */
  typing: boolean;
  /** Ctrl, Cmd or Alt held: a browser or system shortcut, which App ignores too. */
  chord?: boolean;
}

interface OpeningPressOutcome {
  hold: OpeningHold;
  /** The camera to switch to, or null to leave it alone. */
  camera: CameraMode | null;
  /** Whether the press must stop here instead of reaching App's own key handling. */
  consume: boolean;
}

/**
 * Keys the hold leaves to the browser: focus moves, Escape, function keys, and the
 * modifiers on their own. Everything else that is one character, or an arrow or Space, is
 * a game key, and the film swallows it.
 */
function isGameKey(key: string): boolean {
  return key.length === 1 || key.startsWith('Arrow');
}

/**
 * What a key does to the hold. X releases it onto chase and goes no further (X is also
 * crouch, which the first frame of the main game should not open with). Any other game
 * key is swallowed while the film plays, C included: let through, the camera cycle would
 * leave the held cinematic for freecam and end the hold by a side door.
 *
 * Not when typed into a text field, where App ignores keys and swallowing them would
 * only eat the letters. A shortcut chord or a lone modifier is no press at all: Alt+Tab
 * or Cmd+Tab away from the window is someone leaving the film, not asking for it to end.
 */
export function pressDuringOpening(hold: OpeningHold, press: OpeningPress): OpeningPressOutcome {
  const pass = { hold, camera: null, consume: false };
  if (hold !== 'holding' || press.typing) return pass;
  if (press.chord || isShortcutModifier(press.key) || !isGameKey(press.key)) return pass;
  if (press.key.toLowerCase() === OPENING_START_KEY && !press.repeat) {
    return { hold: 'released', camera: OPENING_RELEASE_CAMERA, consume: true };
  }
  return { hold, camera: null, consume: true };
}

/**
 * Ends the hold, switching nothing, once the camera has left the held mode by any route
 * other than a press: a mode picked on the HUD's camera panel or by WAKE UP,
 * which is the player's choice and so wins, or the ride ending, which puts the
 * camera on chase itself. Without this the next press would yank a camera the player had
 * just chosen back to chase.
 */
export function settleOpeningHold(hold: OpeningHold, cameraMode: CameraMode): OpeningHold {
  return hold === 'holding' && cameraMode !== OPENING_HOLD_CAMERA ? 'released' : hold;
}

/** The hint while the bus is driving: none during the hold, which is a film with only
 * WAKE UP over it, and after it how to get off. */
export function ridingHint(hold: OpeningHold): string | null {
  return hold === 'holding' ? null : RIDING_HINT;
}
