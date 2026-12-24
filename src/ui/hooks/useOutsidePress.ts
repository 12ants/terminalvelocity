import { useEffect, useRef } from 'react';

/** How far a pointer may slip, in pixels, and still have pressed rather than dragged. */
const PRESS_SLOP = 10;

/**
 * What a press on is not a press on the game's view: the open panels themselves, and any
 * control, which does its own thing. The stick and the touch buttons above all, since the
 * game is played on with a menu up. The world inspector is a tool, read while pointing.
 */
const NOT_THE_VIEW = '[data-game-panel], [role="dialog"], .world-inspector, button, a, input, select, textarea, label, [role="slider"]';

/**
 * Closes what is open when the view behind it is pressed. On the release rather than on the
 * press: a drag of the view looks around, on a phone and with a mouse alike, and a menu that
 * went as the drag began could not be kept open while playing.
 */
export function useOutsidePress(active: boolean, onPress: () => void): void {
  const onPressRef = useRef(onPress);
  useEffect(() => { onPressRef.current = onPress; }, [onPress]);
  useEffect(() => {
    if (!active) return undefined;
    const presses = new Map<number, { x: number; y: number }>();
    const down = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(NOT_THE_VIEW)) return;
      presses.set(event.pointerId, { x: event.clientX, y: event.clientY });
    };
    const move = (event: PointerEvent) => {
      const press = presses.get(event.pointerId);
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > PRESS_SLOP) presses.delete(event.pointerId);
    };
    const up = (event: PointerEvent) => {
      if (presses.delete(event.pointerId)) onPressRef.current();
    };
    const cancel = (event: PointerEvent) => { presses.delete(event.pointerId); };
    // Capture: what is pressed may stop the event on its way up.
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', cancel, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', cancel, true);
    };
  }, [active]);
}
