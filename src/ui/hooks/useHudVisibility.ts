import { useCallback, useRef, useState } from 'react';

export interface HudVisibility {
  status: boolean;
  context: boolean;
  controls: boolean;
}

export type HudRegion = keyof HudVisibility;

const REGIONS: readonly HudRegion[] = ['status', 'context', 'controls'];

const ALL_VISIBLE: HudVisibility = {
  status: true,
  context: true,
  controls: true,
};

/** Whether this device is driven by touch, where the on-screen controls are the input. */
function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * Every session starts with the speed and clock and the places and speech showing, whatever
 * the last one left. Visibility is session-only state: nothing here reads or writes storage.
 *
 * The controls start on only on a touch device. There that region is the joystick and its
 * buttons, the only way to move at all; on a keyboard it is the list of keys, a wall of text
 * that Z brings up when it is wanted.
 */
export function useHudVisibility(touch: boolean = isTouchDevice()) {
  const [boot] = useState<HudVisibility>(() => ({ status: true, context: true, controls: touch }));
  const [visibility, setVisibility] = useState<HudVisibility>(boot);
  const lastCustomizedRef = useRef<HudVisibility>(ALL_VISIBLE);

  const setRegion = useCallback((region: HudRegion, visible: boolean) => {
    setVisibility((current) => {
      const next = { ...current, [region]: visible };
      if (Object.values(next).some(Boolean)) lastCustomizedRef.current = next;
      return next;
    });
  }, []);

  // From the boot state Z first brings up what is not showing, which is how a keyboard gets
  // its list of keys. A touch device boots with everything, so there it hides at once.
  const toggleAll = useCallback(() => {
    setVisibility((current) => {
      const isBoot = REGIONS.every((region) => current[region] === boot[region]);
      const allShown = REGIONS.every((region) => current[region]);
      if (REGIONS.some((region) => current[region]) && (allShown || !isBoot)) {
        lastCustomizedRef.current = current;
        return { status: false, context: false, controls: false };
      }
      return { ...lastCustomizedRef.current };
    });
  }, [boot]);

  return { visibility, setRegion, toggleAll };
}
