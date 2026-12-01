/**
 * The camera dials a player can actually turn: what they are, what range each may
 * take, and how to read a set of them back out of untrusted storage.
 *
 * Deliberately *not* four more numbers in `cameraRig.ts`'s per-body rigs. Those rigs exist
 * because a framing tuned around a 4.25m car frames mostly empty street around a 1.7m
 * pill, and there are four of them (vehicle, foot, horse, bus interior) with more likely
 * to follow. A preference expressed as absolute metres would have to be re-stated for
 * every one of them and would still be wrong for the next; expressed as a *transform on
 * whichever rig is active*, one setting means the same thing — "closer than this body's
 * normal framing" — whatever the player currently is. `cameraRig.ts`'s
 * `applyCameraSettings` is that transform: it lives next to the rigs whose geometry it
 * reasons about, so this module never has to know what a boom is.
 *
 * Pure, no three.js, no React: the settings store validates against this, and the HUD
 * renders its sliders straight off `CAMERA_SETTING_BOUNDS`.
 */
import { CAMERA } from '@/game/gameplayConfig';

export interface CameraSettings {
  /**
   * Multiplier on the active rig's framing distance: how far back the follow modes sit.
   * 1 is whatever that body's rig was tuned to.
   */
  distance: number;
  /**
   * Degrees added to the follow camera's elevation above the body it follows: positive
   * looks down from higher, negative drops toward eye level.
   */
  pitch: number;
  /**
   * How hard the camera chases its target pose. 0 is a long, floaty settle; 1 is bolted
   * to the rig. The default reproduces the fixed easing this had before the dial existed.
   */
  responsiveness: number;
  /** Vertical field of view, in degrees. */
  fov: number;
  /**
   * How much speed shows in the lens — the FOV kick, the dolly that goes with it and the
   * boost shake (see speedFeel.ts). 0 turns them off for anyone they make queasy; a dial
   * rather than a switch so it can also just be toned down.
   */
  speedEffects: number;
}

/**
 * Bounds for each dial, shared by the normalizer and the HUD sliders so a control can
 * never offer a value the normalizer would clamp away. `step` is the slider's granularity.
 */
export const CAMERA_SETTING_BOUNDS = {
  distance: { min: 0.45, max: 2.2, step: 0.05 },
  pitch: { min: -20, max: 45, step: 1 },
  responsiveness: { min: 0, max: 1, step: 0.01 },
  fov: { min: 35, max: 95, step: 1 },
  speedEffects: { min: 0, max: 1, step: 0.05 },
} as const satisfies Record<keyof CameraSettings, { min: number; max: number; step: number }>;

export const DEFAULT_CAMERA_SETTINGS: CameraSettings = {
  // Closer than the rigs were tuned to, to go with the wide lens below: at 95 degrees a
  // full-length boom shrinks the body to a speck in the middle of the street.
  distance: 0.65,
  pitch: 0,
  // 0.5 lands exactly on CAMERA.easeTau — see cameraEaseTau.
  responsiveness: 0.5,
  fov: 95,
  speedEffects: 1,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Reads one dial off an untrusted bag (localStorage, a URL, an older build's saved
 * settings), falling back to the default rather than to a clamped `NaN`. */
function readSetting(input: Record<string, unknown>, key: keyof CameraSettings): number {
  const value = input[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CAMERA_SETTINGS[key];
  const bounds = CAMERA_SETTING_BOUNDS[key];
  return clamp(value, bounds.min, bounds.max);
}

export function normalizeCameraSettings(raw: unknown): CameraSettings {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_CAMERA_SETTINGS };
  const input = raw as Record<string, unknown>;
  return {
    distance: readSetting(input, 'distance'),
    pitch: readSetting(input, 'pitch'),
    responsiveness: readSetting(input, 'responsiveness'),
    fov: readSetting(input, 'fov'),
    speedEffects: readSetting(input, 'speedEffects'),
  };
}

/**
 * Ends of the easing range, as exponential time constants in seconds.
 *
 * Their geometric mean is `CAMERA.easeTau`, which is what puts the default
 * `responsiveness` of 0.5 exactly on the value the camera used before this was
 * adjustable — the dial reframes the existing feel as its midpoint rather than moving it.
 * Geometric rather than linear interpolation because a time constant is a *rate*: halving
 * it is the same perceptual step wherever you are on the scale, so a linear slider over
 * seconds would spend most of its travel in the floaty end and cross the useful range in
 * its last centimetre.
 */
const EASE_TAU_FLOATY = CAMERA.easeTau * 3;
const EASE_TAU_TIGHT = CAMERA.easeTau / 3;

/** The exponential time constant (seconds) the follow camera should settle with. */
export function cameraEaseTau(responsiveness: number): number {
  const amount = clamp(responsiveness, 0, 1);
  return EASE_TAU_FLOATY * Math.pow(EASE_TAU_TIGHT / EASE_TAU_FLOATY, amount);
}

/**
 * Whether a set of dials is untouched. Lives here rather than in the HUD that asks the
 * question, because "are these the defaults" is a fact about the settings and the cast
 * `Object.keys` needs belongs next to the type that justifies it.
 */
export function isDefaultCameraSettings(settings: CameraSettings): boolean {
  return (Object.keys(DEFAULT_CAMERA_SETTINGS) as (keyof CameraSettings)[])
    .every((key) => settings[key] === DEFAULT_CAMERA_SETTINGS[key]);
}

/** The widest vertical lens a portrait screen is opened up to, degrees: past this the top
 * and bottom of a tall phone stretch into the fisheye. */
export const PORTRAIT_FOV_MAX = 120;

/**
 * The vertical field of view to draw with for a lens dialled at `fov` on a screen of
 * `aspect` (width over height), for the player's own cameras.
 *
 * Three's `fov` is vertical, so a lens tuned on a landscape screen kept its vertical
 * angle on a phone turned upright and lost the sides: 95 degrees is 134 across at
 * 844×390 and 53 across at 390×844, a slot onto the road with the body filling it.
 * Landscape (aspect ≥ 1) is drawn as dialled. Upright, the lens opens by the square root
 * of how tall the screen is, which keeps tan(v/2)·√aspect, the angle across the screen's
 * mean side, constant through the turn: at 390×844 that is 116 up and 73 across. Holding
 * the angle across instead would ask for 134 up, deep in the fisheye; holding the angle
 * up is what this replaced. Continuous at a square screen, so a window dragged through it
 * does not jump.
 */
export function fovForAspect(fov: number, aspect: number): number {
  if (!(aspect > 0) || aspect >= 1) return fov;
  const half = (fov * Math.PI) / 360;
  const opened = (360 / Math.PI) * Math.atan(Math.tan(half) / Math.sqrt(aspect));
  return Math.min(Math.max(fov, PORTRAIT_FOV_MAX), opened);
}

/**
 * How much the player's lens is narrowed on a wide (landscape) screen, at most: a
 * fraction of the dialled vertical angle. 95 degrees up is 134 across at 16:9 and 140 on
 * a phone turned sideways, so the street in front of the body was pushed out into a
 * fisheye rim and the body itself was a speck in the middle; at 0.84 it is 80 up and 110
 * across. Full from LANDSCAPE_FOV_FULL_ASPECT, and eased in from a square screen, where
 * fovForAspect hands over, so a window dragged through it does not jump.
 */
export const LANDSCAPE_FOV_SCALE = 0.84;
const LANDSCAPE_FOV_FULL_ASPECT = 1.6;

/**
 * Degrees added to the player's lens aboard the bus, walking its saloon. The cabin rig's
 * boom is short (INTERIOR_RIG), so at the outdoor lens the view was a body and a seat
 * back; wider, the aisle, both window rows and the street through them are in shot. Not
 * narrowed for a landscape screen: the cabin is the one place the extra width is all
 * room rather than distortion at the rim, as nothing there is far from the lens.
 */
export const CABIN_FOV_BOOST = 13;

/**
 * The vertical field of view to draw the player's own cameras with: `fov` as dialled,
 * shaped to the screen (fovForAspect upright, LANDSCAPE_FOV_SCALE across a wide screen),
 * and opened up aboard the bus by CABIN_FOV_BOOST. `cabin` is how far aboard the lens is,
 * 0 to 1, eased by the caller so stepping off is a widening of the view, not a cut.
 */
export function playerLensFov(fov: number, aspect: number, cabin = 0): number {
  const outside = fovForAspect(fov, aspect) * landscapeFovScale(aspect);
  if (!(cabin > 0)) return outside;
  const inside = fovForAspect(fov + CABIN_FOV_BOOST, aspect);
  return outside + (inside - outside) * clamp(cabin, 0, 1);
}

/** The landscape narrowing for a screen of `aspect`: 1 up to square, LANDSCAPE_FOV_SCALE
 * from LANDSCAPE_FOV_FULL_ASPECT, on a smoothstep between. */
export function landscapeFovScale(aspect: number): number {
  if (!(aspect > 1)) return 1;
  const t = clamp((aspect - 1) / (LANDSCAPE_FOV_FULL_ASPECT - 1), 0, 1);
  return 1 - (1 - LANDSCAPE_FOV_SCALE) * t * t * (3 - 2 * t);
}
