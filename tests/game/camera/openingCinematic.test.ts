import { describe, expect, it } from 'vitest';

import { CAMERA_MODES, nextCameraMode } from '@/game/camera/cameraModes';
import {
  beginOpeningHold, OPENING_HOLD_CAMERA, OPENING_RELEASE_CAMERA, pressDuringOpening,
  ridingHint, RIDING_HINT, settleOpeningHold, type OpeningHold, type OpeningPress,
} from '@/game/camera/openingCinematic';

const key = (name: string, patch: Partial<OpeningPress> = {}): OpeningPress =>
  ({ key: name, repeat: false, typing: false, ...patch });

describe('the opening hold', () => {
  it('opens on the cinematic director and hands over to chase', () => {
    expect(OPENING_HOLD_CAMERA).toBe('cinematic');
    expect(OPENING_RELEASE_CAMERA).toBe('chase');
  });

  it('starts only from idle, so a released opening can never hold the camera again', () => {
    expect(beginOpeningHold('idle')).toBe('holding');
    expect(beginOpeningHold('holding')).toBe('holding');
    expect(beginOpeningHold('released')).toBe('released');
  });

  it('is released onto chase by X, and only X, which goes no further', () => {
    for (const name of ['x', 'X']) {
      expect(pressDuringOpening('holding', key(name))).toEqual({
        hold: 'released', camera: OPENING_RELEASE_CAMERA, consume: true,
      });
    }
  });

  it('swallows every other game key while the film plays, C included', () => {
    // Let through, C would cycle from the held cinematic on to freecam, and W would walk
    // the rider about unseen.
    expect(nextCameraMode(OPENING_HOLD_CAMERA)).not.toBe(OPENING_RELEASE_CAMERA);
    for (const name of ['c', 'C', 'w', 'b', 'z', 'e', ' ', 'ArrowUp']) {
      expect(pressDuringOpening('holding', key(name))).toEqual({ hold: 'holding', camera: null, consume: true });
    }
  });

  it('leaves the browser its own keys: focus moves, Escape and function keys', () => {
    for (const name of ['Tab', 'Escape', 'F11', 'Enter']) {
      expect(pressDuringOpening('holding', key(name))).toEqual({ hold: 'holding', camera: null, consume: false });
    }
  });

  it('never eats or acts on a key typed into a text field', () => {
    for (const name of ['x', 'c']) {
      expect(pressDuringOpening('holding', key(name, { typing: true }))).toEqual({
        hold: 'holding', camera: null, consume: false,
      });
    }
  });

  it('is not released by a shortcut, or by leaving the window with Alt+Tab or Cmd+Tab', () => {
    for (const press of [key('Alt'), key('Meta'), key('Control'), key('c', { chord: true }), key('Tab', { chord: true })]) {
      expect(pressDuringOpening('holding', press)).toEqual({ hold: 'holding', camera: null, consume: false });
    }
  });

  it('is not released by an auto-repeat, which is a key held from before the hold began', () => {
    expect(pressDuringOpening('holding', key('x', { repeat: true })).hold).toBe('holding');
  });

  it('does nothing outside the hold: before the opening boards, and after its release', () => {
    for (const hold of ['idle', 'released'] as OpeningHold[]) {
      for (const press of [key('w'), key('c'), key('x')]) {
        expect(pressDuringOpening(hold, press)).toEqual({ hold, camera: null, consume: false });
      }
    }
  });

  it('is released once and only once', () => {
    const first = pressDuringOpening(beginOpeningHold('idle'), key('x'));
    const second = pressDuringOpening(first.hold, key('x'));
    expect(first.camera).toBe(OPENING_RELEASE_CAMERA);
    expect(second).toEqual({ hold: 'released', camera: null, consume: false });
  });
});

describe('settleOpeningHold', () => {
  it('ends the hold when the camera is changed by another route, such as the HUD panel', () => {
    for (const mode of CAMERA_MODES) {
      if (mode === OPENING_HOLD_CAMERA) continue;
      expect(settleOpeningHold('holding', mode)).toBe('released');
    }
  });

  it('holds on for as long as the camera stays on the held mode', () => {
    expect(settleOpeningHold('holding', OPENING_HOLD_CAMERA)).toBe('holding');
  });

  it('never starts a hold of its own', () => {
    for (const mode of CAMERA_MODES) {
      expect(settleOpeningHold('idle', mode)).toBe('idle');
      expect(settleOpeningHold('released', mode)).toBe('released');
    }
  });
});

describe('ridingHint', () => {
  it('says nothing while held, and how to get off once released', () => {
    expect(RIDING_HINT).toBe('PRESS B TO GET OFF');
    expect(ridingHint('holding')).toBeNull();
    expect(ridingHint('released')).toBe(RIDING_HINT);
    // A ride the opening never held — the planner's, the debug board's — is just a ride.
    expect(ridingHint('idle')).toBe(RIDING_HINT);
  });
});
