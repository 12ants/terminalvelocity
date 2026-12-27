import { useCallback, useEffect, useRef, useState } from 'react';

export type Overlay = 'world' | 'map' | 'bus' | 'autodrive' | 'hud' | 'dev' | 'vehicles' | 'inventory' | 'lookfor' | 'radio'
  | 'character' | 'multiplayer' | 'saves' | 'sky' | 'objectives' | 'gps' | 'gpsmap';

const COVERS_GAME: ReadonlySet<Overlay> = new Set<Overlay>(['map', 'bus', 'autodrive', 'gpsmap']);

/** Whether an overlay hides the game. The maps fill the screen, so the game holds still
 * under them; every other one is a panel beside the view, and the game is played on. */
export function coversGame(overlay: Overlay | null): boolean {
  return overlay !== null && COVERS_GAME.has(overlay);
}

export function useOverlayController(releaseInput: () => void) {
  const [activeOverlay, setActiveOverlay] = useState<Overlay | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const close = useCallback(() => {
    setActiveOverlay(null);
    const trigger = triggerRef.current;
    triggerRef.current = null;
    trigger?.focus();
  }, []);

  const open = useCallback((overlay: Overlay, trigger?: HTMLElement | null) => {
    // Only for one that takes the game over: a menu opened at speed must not lift the
    // player's foot off the throttle or their thumb off the stick.
    if (coversGame(overlay)) releaseInput();
    triggerRef.current = trigger ?? null;
    setActiveOverlay(overlay);
  }, [releaseInput]);

  const toggle = useCallback((
    overlay: Overlay,
    trigger?: HTMLElement | null,
  ) => {
    if (activeOverlay === overlay) close();
    else open(overlay, trigger);
  }, [activeOverlay, close, open]);

  const activeRef = useRef(activeOverlay);
  useEffect(() => { activeRef.current = activeOverlay; }, [activeOverlay]);
  // Listened for once, not per overlay, so this stays ahead of App's own key handler, which
  // leaves an Escape already taken here alone: one press closes one thing.
  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && activeRef.current) {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [close]);

  return { activeOverlay, open, close, toggle };
}
