import { useCallback, useRef, useState } from 'react';

export interface HudVisibility {
  status: boolean;
  actions: boolean;
  context: boolean;
  controls: boolean;
}

export type HudRegion = keyof HudVisibility;

const REGIONS: readonly HudRegion[] = ['status', 'actions', 'context', 'controls'];

const ALL_HIDDEN: HudVisibility = {
  status: false,
  actions: false,
  context: false,
  controls: false,
};
const ALL_VISIBLE: HudVisibility = {
  status: true,
  actions: true,
  context: true,
  controls: true,
};

/** Whether this device is driven by touch, where the on-screen controls are the input. */
function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: coarse)').matches;
}

/**
 * The app always boots in zen mode: every session starts with the chrome hidden,
 * regardless of what a previous session left it as. Visibility is therefore
 * session-only state — nothing here reads or writes persisted storage.
 *
 * Except the controls on a touch device. There that region is the joystick and its
 * buttons (the key legend is hidden by CSS), the only way to move at all, and a phone
 * that booted without it opened on a game nobody could play until they found the HUD
 * button. A keyboard has no such problem, so a desktop boots fully hidden.
 */
export function useHudVisibility(touch: boolean = isTouchDevice()) {
  const [boot] = useState<HudVisibility>(() => ({ ...ALL_HIDDEN, controls: touch }));
  const [visibility, setVisibility] = useState<HudVisibility>(boot);
  const lastCustomizedRef = useRef<HudVisibility>(ALL_VISIBLE);

  const setRegion = useCallback((region: HudRegion, visible: boolean) => {
    setVisibility((current) => {
      const next = { ...current, [region]: visible };
      if (Object.values(next).some(Boolean)) lastCustomizedRef.current = next;
      return next;
    });
  }, []);

  // From the boot state, Z reveals the HUD on a touch device as it does on a desktop:
  // the controls showing there are the zen default, not something the player chose.
  const toggleAll = useCallback(() => {
    setVisibility((current) => {
      const isBoot = REGIONS.every((region) => current[region] === boot[region]);
      if (Object.values(current).some(Boolean) && !isBoot) {
        lastCustomizedRef.current = current;
        return { status: false, actions: false, context: false, controls: false };
      }
      return { ...lastCustomizedRef.current };
    });
  }, [boot]);

  return { visibility, setRegion, toggleAll };
}
