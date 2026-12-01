import { describe, expect, it } from 'vitest';
import {
  cameraEaseTau,
  CABIN_FOV_BOOST,
  fovForAspect,
  landscapeFovScale,
  LANDSCAPE_FOV_SCALE,
  playerLensFov,
  PORTRAIT_FOV_MAX,
  CAMERA_SETTING_BOUNDS,
  DEFAULT_CAMERA_SETTINGS,
  isDefaultCameraSettings,
  normalizeCameraSettings,
  type CameraSettings,
} from '@/game/camera/cameraSettings';
import { CAMERA } from '@/game/gameplayConfig';

const settings = (patch: Partial<CameraSettings> = {}): CameraSettings =>
  ({ ...DEFAULT_CAMERA_SETTINGS, ...patch });

describe('normalizeCameraSettings', () => {
  it('answers a missing or malformed bag with the defaults', () => {
    for (const raw of [undefined, null, 'chase', 42, []]) {
      expect(normalizeCameraSettings(raw)).toEqual(DEFAULT_CAMERA_SETTINGS);
    }
  });

  it('falls back per field, so one bad dial does not discard the other three', () => {
    const result = normalizeCameraSettings({ distance: 1.5, pitch: 'up', responsiveness: NaN, fov: 70 });
    expect(result.distance).toBe(1.5);
    expect(result.fov).toBe(70);
    expect(result.pitch).toBe(DEFAULT_CAMERA_SETTINGS.pitch);
    expect(result.responsiveness).toBe(DEFAULT_CAMERA_SETTINGS.responsiveness);
  });

  it('opens settings saved before the speed-effects dial existed with the effects on', () => {
    expect(normalizeCameraSettings({ distance: 1.5, pitch: 0, responsiveness: 0.5, fov: 48 }).speedEffects).toBe(1);
  });

  it('clamps to the bounds the sliders offer, so stored data can never exceed them', () => {
    const high = normalizeCameraSettings({ distance: 99, pitch: 900, responsiveness: 4, fov: 179, speedEffects: 3 });
    const low = normalizeCameraSettings({ distance: -3, pitch: -900, responsiveness: -1, fov: 1, speedEffects: -2 });
    for (const key of ['distance', 'pitch', 'responsiveness', 'fov', 'speedEffects'] as const) {
      expect(high[key]).toBe(CAMERA_SETTING_BOUNDS[key].max);
      expect(low[key]).toBe(CAMERA_SETTING_BOUNDS[key].min);
    }
  });
});

describe('isDefaultCameraSettings', () => {
  it('recognises an untouched set, and any single dial moved off it', () => {
    expect(isDefaultCameraSettings(DEFAULT_CAMERA_SETTINGS)).toBe(true);
    expect(isDefaultCameraSettings({ ...DEFAULT_CAMERA_SETTINGS })).toBe(true);
    for (const key of ['distance', 'pitch', 'responsiveness', 'fov'] as const) {
      expect(isDefaultCameraSettings(settings({ [key]: DEFAULT_CAMERA_SETTINGS[key] + 1 }))).toBe(false);
    }
  });
});

describe('cameraEaseTau', () => {
  it('reproduces the pre-existing easing at the default responsiveness', () => {
    expect(cameraEaseTau(DEFAULT_CAMERA_SETTINGS.responsiveness)).toBeCloseTo(CAMERA.easeTau, 6);
  });

  it('is monotonically tighter as responsiveness rises, and never zero or negative', () => {
    const taus = [0, 0.2, 0.4, 0.6, 0.8, 1].map(cameraEaseTau);
    for (let index = 1; index < taus.length; index += 1) {
      expect(taus[index]).toBeLessThan(taus[index - 1]);
    }
    expect(taus[taus.length - 1]).toBeGreaterThan(0);
  });

  it('clamps out-of-range input rather than extrapolating to an absurd time constant', () => {
    expect(cameraEaseTau(-5)).toBe(cameraEaseTau(0));
    expect(cameraEaseTau(5)).toBe(cameraEaseTau(1));
  });
});

describe('fovForAspect', () => {
  const across = (vertical: number, aspect: number) =>
    (360 / Math.PI) * Math.atan(Math.tan((vertical * Math.PI) / 360) * aspect);

  it('draws a landscape screen as dialled', () => {
    expect(fovForAspect(95, 844 / 390)).toBe(95);
    expect(fovForAspect(60, 16 / 9)).toBe(60);
    expect(fovForAspect(70, 1)).toBe(70);
  });

  it('opens an upright screen up, wider across than holding the vertical angle', () => {
    const upright = 390 / 844;
    const fov = fovForAspect(95, upright);
    expect(fov).toBeGreaterThan(95);
    expect(fov).toBeLessThanOrEqual(PORTRAIT_FOV_MAX);
    expect(across(fov, upright)).toBeGreaterThan(across(95, upright) + 15);
  });

  it('is continuous through a square screen', () => {
    expect(fovForAspect(80, 0.999)).toBeCloseTo(80, 1);
  });

  it('never opens past the cap, and never narrows a lens already past it', () => {
    expect(fovForAspect(95, 0.2)).toBe(PORTRAIT_FOV_MAX);
    expect(fovForAspect(60, 0.5)).toBeLessThan(PORTRAIT_FOV_MAX);
  });

  it('ignores a screen with no size yet', () => {
    expect(fovForAspect(95, 0)).toBe(95);
    expect(fovForAspect(95, Number.NaN)).toBe(95);
  });
});

describe('playerLensFov', () => {
  it('narrows the lens across a wide screen, and leaves a square or upright one to fovForAspect', () => {
    expect(playerLensFov(95, 16 / 9)).toBeCloseTo(95 * LANDSCAPE_FOV_SCALE, 9);
    expect(playerLensFov(95, 844 / 390)).toBeCloseTo(95 * LANDSCAPE_FOV_SCALE, 9);
    expect(playerLensFov(95, 1)).toBe(95);
    expect(playerLensFov(95, 390 / 844)).toBe(fovForAspect(95, 390 / 844));
  });

  it('narrows without a jump as a window is dragged out of square', () => {
    expect(landscapeFovScale(1.001)).toBeCloseTo(1, 4);
    let last = 1;
    for (let aspect = 1; aspect <= 2.2; aspect += 0.05) {
      const scale = landscapeFovScale(aspect);
      expect(scale).toBeLessThanOrEqual(last + 1e-12);
      last = scale;
    }
    expect(last).toBe(LANDSCAPE_FOV_SCALE);
  });

  it('opens up aboard the bus, wider than the outdoor lens on any screen', () => {
    for (const aspect of [16 / 9, 844 / 390, 1, 390 / 844]) {
      expect(playerLensFov(95, aspect, 1)).toBeGreaterThan(playerLensFov(95, aspect, 0));
      // Halfway aboard is halfway between.
      const half = playerLensFov(95, aspect, 0.5);
      expect(half).toBeCloseTo((playerLensFov(95, aspect, 0) + playerLensFov(95, aspect, 1)) / 2, 9);
    }
    // In landscape the cabin is wider than the old, unnarrowed outdoor lens too.
    expect(playerLensFov(95, 16 / 9, 1)).toBe(95 + CABIN_FOV_BOOST);
    expect(playerLensFov(95, 16 / 9, 1)).toBeGreaterThan(95);
  });
});
