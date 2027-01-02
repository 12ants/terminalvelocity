import { describe, expect, it } from 'vitest';

import {
  DEFAULT_USER_SETTINGS,
  USER_SETTINGS_STORAGE_KEY,
  loadUserSettings,
  normalizeUserSettings,
  saveUserSettings,
} from '@/game/userSettings';
import { CAMERA_SETTING_BOUNDS, DEFAULT_CAMERA_SETTINGS } from '@/game/camera/cameraSettings';

/** A `Storage`-shaped pair backed by a Map — enough for the two calls these tests make.
 * The Map is handed back too, so a test can assert on what was actually written. */
function memoryStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
}

describe('user settings', () => {
  it('round-trips every preference through storage', () => {
    const storage = memoryStorage();
    const settings = {
      ...DEFAULT_USER_SETTINGS,
      cameraMode: 'cinematic' as const,
      autoTimeOfDay: false,
      showNearby: false,
      showSmsToast: true,
      enemies: true,
      quickMenu: ['map', 'radio'] as const,
      soundEffects: false,
      showDevPerf: true,
      showDevLog: true,
      showDevState: true,
      verboseSystemLog: true,
    };

    saveUserSettings(storage, settings);
    expect(loadUserSettings(storage)).toEqual(settings);
    expect(storage.store.has(USER_SETTINGS_STORAGE_KEY)).toBe(true);
  });

  it('keeps the chosen quick buttons, less any it has no button for', () => {
    expect(normalizeUserSettings({}).quickMenu).toEqual(['objectives']);
    expect(normalizeUserSettings({ quickMenu: 'map' }).quickMenu).toEqual(['objectives']);
    // None at all is a choice, not a missing one.
    expect(normalizeUserSettings({ quickMenu: [] }).quickMenu).toEqual([]);
    expect(normalizeUserSettings({ quickMenu: ['radio', 'jetpack', 'map', 'map'] }).quickMenu).toEqual(['map', 'radio']);
  });

  it('keeps enemies off until the player switches them on', () => {
    expect(DEFAULT_USER_SETTINGS.enemies).toBe(false);
    expect(normalizeUserSettings({ enemies: 'yes' }).enemies).toBe(false);
    expect(normalizeUserSettings({ enemies: true }).enemies).toBe(true);
  });

  it('starts every session at midnight with the clock cycling, whatever hour was saved', () => {
    expect(DEFAULT_USER_SETTINGS.timeOfDay).toBe(0);
    expect(DEFAULT_USER_SETTINGS.autoTimeOfDay).toBe(true);
    const storage = memoryStorage();
    saveUserSettings(storage, { ...DEFAULT_USER_SETTINGS, timeOfDay: 13.5 });
    expect(loadUserSettings(storage).timeOfDay).toBe(0);
  });

  it('starts a clock stopped before revision 1 running again, once', () => {
    const load = (stored: object) => loadUserSettings({ getItem: () => JSON.stringify(stored) });
    expect(load({ autoTimeOfDay: false, enemies: true })).toEqual({ ...DEFAULT_USER_SETTINGS, enemies: true });
    expect(load({ autoTimeOfDay: false, revision: 1 }).autoTimeOfDay).toBe(false);
  });

  it('brings the names over places and the buttons on screen to their new defaults, once', () => {
    const load = (stored: object) => loadUserSettings({ getItem: () => JSON.stringify(stored) });
    expect(load({ showNearby: true, revision: 1 }).showNearby).toBe(false);
    expect(load({ showNearby: true, revision: 2 }).showNearby).toBe(true);
    // The player's own buttons stay.
    expect(load({ quickMenu: ['inventory', 'radio', 'devtools'], revision: 2 }).quickMenu).toEqual(['objectives', 'radio']);
    expect(load({ quickMenu: ['inventory', 'radio', 'devtools'], revision: 3 }).quickMenu).toEqual(['objectives', 'inventory', 'radio', 'devtools']);
    // Taken off since, it stays off.
    expect(load({ quickMenu: ['radio'], revision: 4 }).quickMenu).toEqual(['radio']);
  });

  it('falls back to defaults for absent, unparseable or wrongly typed values', () => {
    expect(normalizeUserSettings(null)).toEqual(DEFAULT_USER_SETTINGS);
    expect(normalizeUserSettings('nonsense')).toEqual(DEFAULT_USER_SETTINGS);
    expect(normalizeUserSettings({})).toEqual(DEFAULT_USER_SETTINGS);
    expect(normalizeUserSettings({ showNearby: 'yes', timeOfDay: 'noon' }))
      .toEqual(DEFAULT_USER_SETTINGS);
    expect(loadUserSettings({ getItem: () => '{{{' })).toEqual(DEFAULT_USER_SETTINGS);
  });

  it('ignores a start location saved by an earlier build', () => {
    expect(normalizeUserSettings({ startLocation: 'Gamla Stan' })).toEqual(DEFAULT_USER_SETTINGS);
  });

  it('rejects a camera mode this build no longer has', () => {
    // localStorage outlives the build that wrote it, and an unknown mode would otherwise
    // reach the runtime and match none of its camera branches.
    expect(normalizeUserSettings({ cameraMode: 'helicopter' }).cameraMode)
      .toBe(DEFAULT_USER_SETTINGS.cameraMode);
    expect(normalizeUserSettings({ cameraMode: 'freecam' }).cameraMode).toBe('freecam');
  });

  it('rejects a blob control scheme this build no longer has', () => {
    expect(normalizeUserSettings({ blobControlScheme: 'mouse-orbit' }).blobControlScheme)
      .toBe(DEFAULT_USER_SETTINGS.blobControlScheme);
    expect(normalizeUserSettings({ blobControlScheme: 'blobby' }).blobControlScheme).toBe('blobby');
  });

  it('keeps a known character and falls back to the default for one this build lacks', () => {
    expect(DEFAULT_USER_SETTINGS.character).toBe('maja');
    expect(normalizeUserSettings({ character: 'signe' }).character).toBe('signe');
    // Bodies removed on 2026-12-28, which older settings still name.
    for (const old of ['boxman', 'diver', 'ps1-character', 'old-man', 'player-1', 'janitor', 'male-ps1', 'dude']) {
      expect(normalizeUserSettings({ character: old }).character).toBe('maja');
    }
    expect(normalizeUserSettings({ character: 'astronaut' }).character).toBe('maja');
    expect(normalizeUserSettings({ character: 7 }).character).toBe('maja');
  });

  it('wraps a stored clock back into 0-24 rather than passing it through', () => {
    expect(normalizeUserSettings({ timeOfDay: 26 }).timeOfDay).toBe(2);
    expect(normalizeUserSettings({ timeOfDay: -3 }).timeOfDay).toBe(21);
    expect(normalizeUserSettings({ timeOfDay: Number.POSITIVE_INFINITY }).timeOfDay)
      .toBe(DEFAULT_USER_SETTINGS.timeOfDay);
  });
});

describe('camera settings', () => {
  it('gives a build that predates the camera dials the defaults rather than undefined', () => {
    const settings = normalizeUserSettings({ cameraMode: 'orbit', timeOfDay: 9 });
    expect(settings.camera).toEqual(DEFAULT_CAMERA_SETTINGS);
    // Orbit is one of the retired views; a stored choice of it comes back as chase.
    expect(settings.cameraMode).toBe('chase');
  });

  it('keeps a saved camera framing across a reload', () => {
    const camera = { distance: 1.4, pitch: 12, responsiveness: 0.8, fov: 62, speedEffects: 0.5 };
    const storage = memoryStorage();
    saveUserSettings(storage, { ...DEFAULT_USER_SETTINGS, camera });
    expect(loadUserSettings(storage).camera).toEqual(camera);
  });

  it('validates the stored dials rather than trusting them', () => {
    const settings = normalizeUserSettings({ camera: { distance: 500, pitch: 'high', fov: 62 } });
    expect(settings.camera.distance).toBe(CAMERA_SETTING_BOUNDS.distance.max);
    expect(settings.camera.pitch).toBe(DEFAULT_CAMERA_SETTINGS.pitch);
    expect(settings.camera.fov).toBe(62);
  });
});
