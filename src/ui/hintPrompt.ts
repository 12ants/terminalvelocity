/**
 * How a runtime hint is drawn. The runtime says what applies in words ('E · LISTEN',
 * 'PRESS B TO GET OFF', 'SWIM FOR SHORE'); the HUD decides what that is on screen.
 *
 * A line telling the player which key to press was the one kind of HUD text that asked
 * them to read and then go and find a key: on a phone there is no key, and with a mouse
 * in hand it is a detour. So a press the player can make is drawn as a button with its
 * key cap on it, which does the same thing as the key; and a press one of the floating
 * buttons already offers on the thing itself (ENTER on the car, MOUNT on the horse, GET
 * OFF on the bus door, TALK on the driver) is not drawn a second time at the foot of the screen. Only lines
 * that say what is happening (PULLING IN…, SWIM FOR SHORE) stay text.
 *
 * Pure, so the rules are unit tested without the HUD.
 */

type HintPrompt =
  /** Says what is happening; drawn as text. */
  | { kind: 'status'; text: string }
  /** A press the player can make: drawn as a button with `key` on its cap. */
  | { kind: 'press'; key: string; label: string }
  /** A press a floating button on the object already offers: not drawn again. */
  | { kind: 'floated'; key: string; label: string };

/** 'E · ENTER CAR': the runtime's prompts for a key that acts on what is in reach. */
const KEY_PROMPT = /^([A-Z]) · (.+)$/;
/** 'PRESS B TO GET OFF': the riding legend. */
const PRESS_PROMPT = /^PRESS ([A-Z]) TO (.+)$/;

/** Whether an E prompt names what a floating button over the object says already: the
 * ENTER button on a car or spawned vehicle, MOUNT on the horse, GET OFF on the bus door,
 * TALK on the bus driver. */
function isFloated(label: string): boolean {
  return label.startsWith('ENTER ') || label === 'MOUNT HORSE' || label === 'GET OFF' || label === 'TALK TO DRIVER';
}

export function readHintPrompt(hint: string): HintPrompt {
  const keyed = KEY_PROMPT.exec(hint);
  if (keyed) {
    const [, key, label] = keyed;
    return { kind: key === 'E' && isFloated(label) ? 'floated' : 'press', key, label };
  }
  const pressed = PRESS_PROMPT.exec(hint);
  if (pressed) return { kind: 'press', key: pressed[1], label: pressed[2] };
  return { kind: 'status', text: hint };
}
