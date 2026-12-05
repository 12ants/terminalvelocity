/**
 * Whole features switched off for now, but kept wired and tested so turning one back on
 * is a one-line change. In a module of their own so the HUD can ask them too: it must not
 * offer an E prompt or a touch label for something the world will never contain.
 */

/** Whether the world opens with a car parked in it. Off: the car is only there once the
 * player summons it (CAR on the HUD), and the simulation keeps its model either way. */
export const CAR_ENABLED = false;

/** Whether the world opens with a horse standing in it. Off: it is loaded and stood beside
 * the player only once they summon it (the garage's Horse), as the car is. */
export const HORSE_ENABLED = false;

/** Whether the bonfire camp in the woods is built: the fire, the pills round it and their
 * voices. Off: none of it is in the scene, nothing offers LISTEN, and the story's
 * "Listen at the bonfire" beat has no place to fire at. The opening ride ends where it
 * always did. */
export const CAMP_ENABLED = false;
