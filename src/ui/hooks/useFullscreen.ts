import { useCallback, useEffect, useState } from 'react';

/**
 * Tracks and drives the page's fullscreen state via the Fullscreen API. Reads
 * `document.fullscreenElement` rather than assuming the toggle succeeded, so a request
 * denied by the browser (or exited with Esc, outside this hook's own control) still
 * leaves `isFullscreen` correct.
 *
 * Fullscreen is only ever asked for from a button. It used to be requested by the first
 * tap anywhere on a touch device, which turned a tap meant for something else (focusing
 * the window, a touch stick, a HUD button) into a surprise mode change; the start
 * screen's fullscreen symbol and the HUD's toggle are now the only gestures that ask.
 */
export function useFullscreen() {
  const [isFullscreen, setIsFullscreen] = useState(() => document.fullscreenElement != null);
  const supported = typeof document.documentElement.requestFullscreen === 'function';

  useEffect(() => {
    const handleChange = () => setIsFullscreen(document.fullscreenElement != null);
    document.addEventListener('fullscreenchange', handleChange);
    return () => document.removeEventListener('fullscreenchange', handleChange);
  }, []);

  /** Asks for fullscreen if it is available and not already on; never leaves it. Must be
   * called from inside a user gesture, or the browser refuses. */
  const enterFullscreen = useCallback(() => {
    if (!supported || document.fullscreenElement) return;
    // Some browsers (e.g. iOS Safari) reject requestFullscreen outright; the
    // fullscreenchange listener above is the source of truth either way, so a
    // rejection here just leaves isFullscreen at its current value.
    void document.documentElement.requestFullscreen().catch(() => {});
  }, [supported]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      enterFullscreen();
    }
  }, [enterFullscreen]);

  return { isFullscreen, supported, toggleFullscreen, enterFullscreen };
}
