import type { MouseEvent, PointerEvent } from 'react';

/** How far a finger may slide, in pixels, and still have tapped. */
const TAP_SLACK = 10;

export function isTap(from: { x: number; y: number }, to: { clientX: number; clientY: number }): boolean {
  return Math.hypot(to.clientX - from.x, to.clientY - from.y) <= TAP_SLACK;
}

/** What makes a button over the game answer `press` once, to a finger as well as a mouse. With
 * a thumb on the stick a tap on it is a second touch, and a browser makes no click of one. */
export function pressHandlers(press: (button: HTMLElement) => void) {
  return {
    onClick: (event: MouseEvent<HTMLElement>) => press(event.currentTarget),
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'touch' && !event.isPrimary) press(event.currentTarget);
    },
  };
}
