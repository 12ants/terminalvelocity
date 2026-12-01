import { describe, expect, it } from 'vitest';
import { CAMERA_MODES, isCameraMode, nextCameraMode, type CameraMode } from '@/game/camera/cameraModes';

describe('cameraModes', () => {
  it('cycles through every mode and wraps at the end', () => {
    const seen: CameraMode[] = [CAMERA_MODES[0]];
    for (let step = 1; step < CAMERA_MODES.length; step += 1) seen.push(nextCameraMode(seen[step - 1]));
    expect(seen).toEqual([...CAMERA_MODES]);
    expect(nextCameraMode(CAMERA_MODES[CAMERA_MODES.length - 1])).toBe(CAMERA_MODES[0]);
  });

  it('reads a stored mode that is no longer offered as not a mode', () => {
    expect(isCameraMode('chase')).toBe(true);
    expect(isCameraMode('orbit')).toBe(false);
    expect(isCameraMode(3)).toBe(false);
  });
});
