export interface PlayerInputState {
  forward: number;
  turn: number;
  boost: boolean;
  brake: boolean;
  lookX: number;
  lookY: number;
  vertical: number;
  /** On-foot jump — vertical impulse on press, gated to grounded pill/blob. */
  jump: boolean;
  /** Crouch, held. On foot it curls the pill or the blob into the ball for as long as it
   * is down (ballMotion.ts); mounted, it is the horse's walk gait. */
  crouch: boolean;
  /** The weapon in hand used, held: a held trigger fires at the weapon's own rate
   * (combat/weapons.ts). R on the keyboard; the left mouse button reaches the runtime on
   * its own path (setTrigger), since it is also the look drag. */
  attack: boolean;
}

export type PlayerInputSource = 'keyboard' | 'touch';

/**
 * The keyboard's share of the input, from the set of keys currently held (lower-cased
 * `KeyboardEvent.key` values).
 *
 * Kept out of the runtime's listener so the bindings can be read, and tested, as one
 * table. The rule it exists to hold: no key held for movement may also be one the HUD
 * acts on (see App's keydown handler). Crouch used to sit on C, which is also the camera
 * cycle, so every crouch also stepped the camera on a mode and saved it.
 */
export function keyboardToInput(keys: ReadonlySet<string>, freecam: boolean): PlayerInputState {
  return {
    // Outside freecam the arrows are a second set of movement keys; in freecam they
    // only look, because WASD is already flying the camera.
    forward: keys.has('w') || (!freecam && keys.has('arrowup')) ? 1
      : keys.has('s') || (!freecam && keys.has('arrowdown')) ? -1 : 0,
    turn: keys.has('a') || (!freecam && keys.has('arrowleft')) ? 1
      : keys.has('d') || (!freecam && keys.has('arrowright')) ? -1 : 0,
    boost: keys.has('shift'),
    brake: false,
    lookX: keys.has('arrowleft') ? 1 : keys.has('arrowright') ? -1 : 0,
    lookY: keys.has('arrowup') ? 1 : keys.has('arrowdown') ? -1 : 0,
    // E is "get in / get out" everywhere else, so it no longer doubles as fly-up — one
    // key meaning two things depending on the camera was the least predictable part of
    // these controls. Space rises, Q drops.
    vertical: keys.has(' ') ? 1 : keys.has('q') ? -1 : 0,
    // On foot/blob, Space is reused as jump (freecam claims the same key for rising, but
    // the two modes are never active at once).
    jump: keys.has(' '),
    // X, held. Not Control as well: Ctrl+W and Ctrl+Tab close or leave the tab, and the
    // key-up that would have uncurled the ball never arrives.
    crouch: keys.has('x'),
    attack: keys.has('r'),
  };
}

/**
 * Which input scheme drives the blob character. 'direct' is this project's usual
 * tank-style scheme (see the on-foot/blob movement block in terminalVelocityRuntime.tsx): WASD maps
 * straight onto forward/turn, and a held drag stands in for the same two axes. 'blobby'
 * is the alternate scheme ported from the blobby prototype's CharacterController.jsx (nacka repo, docs/misc/blobby/):
 * held-pointer movement is read relative to camera-centre, the character's own facing
 * eases independently of the camera's orbit, and the camera itself orbits on mouse-x
 * rather than always sitting behind whichever way the character is facing.
 */
const BLOB_CONTROL_SCHEMES = ['direct', 'blobby'] as const;
export type BlobControlScheme = typeof BLOB_CONTROL_SCHEMES[number];

export function isBlobControlScheme(value: unknown): value is BlobControlScheme {
  return typeof value === 'string' && (BLOB_CONTROL_SCHEMES as readonly string[]).includes(value);
}

interface PlayerInputController {
  setSourceState(source: PlayerInputSource, state: Partial<PlayerInputState>): void;
  releaseSource(source: PlayerInputSource): void;
  snapshot(): PlayerInputState;
}

const AXES: ReadonlyArray<keyof Pick<PlayerInputState, 'forward' | 'turn' | 'lookX' | 'lookY' | 'vertical'>> = [
  'forward',
  'turn',
  'lookX',
  'lookY',
  'vertical',
];

function emptyInput(): PlayerInputState {
  return {
    forward: 0,
    turn: 0,
    boost: false,
    brake: false,
    lookX: 0,
    lookY: 0,
    vertical: 0,
    jump: false,
    crouch: false,
    attack: false,
  };
}

function clampAxis(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0;
}

export function createPlayerInputController(): PlayerInputController {
  const sources: Record<PlayerInputSource, PlayerInputState> = {
    keyboard: emptyInput(),
    touch: emptyInput(),
  };

  return {
    setSourceState(source, state) {
      const next = { ...sources[source], ...state };
      for (const axis of AXES) next[axis] = clampAxis(next[axis]);
      sources[source] = next;
    },
    releaseSource(source) {
      sources[source] = emptyInput();
    },
    snapshot() {
      const keyboard = sources.keyboard;
      const touch = sources.touch;
      const merged = emptyInput();
      for (const axis of AXES) {
        merged[axis] = Math.abs(touch[axis]) > Math.abs(keyboard[axis])
          ? touch[axis]
          : keyboard[axis];
      }
      merged.boost = keyboard.boost || touch.boost;
      merged.brake = keyboard.brake || touch.brake;
      merged.jump = keyboard.jump || touch.jump;
      merged.crouch = keyboard.crouch || touch.crouch;
      merged.attack = keyboard.attack || touch.attack;
      return merged;
    },
  };
}
