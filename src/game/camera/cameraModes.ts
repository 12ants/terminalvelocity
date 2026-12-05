/**
 * The camera vocabulary, kept out of terminalVelocityRuntime so the HUD and the settings store can
 * both name a mode without importing the whole Three.js runtime.
 *
 * The order here is the order C cycles through: the chase boom behind whatever the player
 * is, the director's shots, then the detached camera. The hood, cockpit, orbit and
 * top-down views are gone; a stored choice of one reads as chase (see isCameraMode's
 * callers, which fall back to the default for anything not listed).
 */
export const CAMERA_MODES = ['chase', 'cinematic', 'freecam'] as const;

export type CameraMode = typeof CAMERA_MODES[number];

export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  cinematic: 'Cinematic',
  freecam: 'Freecam',
};

export function isCameraMode(value: unknown): value is CameraMode {
  return typeof value === 'string' && (CAMERA_MODES as readonly string[]).includes(value);
}

/** The next mode in CAMERA_MODES, wrapping at the end. */
export function nextCameraMode(current: CameraMode): CameraMode {
  const index = CAMERA_MODES.indexOf(current);
  return CAMERA_MODES[(index + 1) % CAMERA_MODES.length];
}
