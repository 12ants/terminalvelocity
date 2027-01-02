/**
 * The player's own preferences, persisted between sessions.
 *
 * Render options (see world/renderOptions) and HUD region visibility (see
 * useHudVisibility) already had their own stores; this covers everything else the HUD
 * used to reset on every reload — which camera you were in, whether the sky was cycling,
 * and which readouts you had switched on. The clock itself is saved but not restored:
 * every session starts at DEFAULT_TIME_OF_DAY (see loadUserSettings).
 *
 * Every field is validated on load rather than trusted: the value comes from
 * localStorage, which survives across versions of the app that did not have the same
 * fields, and a bad camera name or an out-of-range clock would otherwise reach the
 * runtime.
 */
import { isCameraMode, type CameraMode } from '@/game/camera/cameraModes';
import { DEFAULT_CAMERA_SETTINGS, normalizeCameraSettings, type CameraSettings } from '@/game/camera/cameraSettings';
import { DEFAULT_CHARACTER, isCharacterId, type CharacterId } from '@/game/player/characterCatalog';
import { isBlobControlScheme, type BlobControlScheme } from '@/game/player/playerInput';
import { DEFAULT_RADIO_VOLUME } from '@/game/audio/radio';
import { isRadioStationId, OPENING_STATION, type RadioStationId } from '@/game/audio/radioStations';
import { DEFAULT_QUICK_MENU, normalizeQuickMenu, withQuickMenuEntry, type QuickMenuId } from '@/game/quickMenu';
import { GPS_SPANS, type GpsSpan } from '@/game/gps/gpsScreen';
import { DEFAULT_TIME_OF_DAY } from '@/world/render/timeOfDay';
import { WEATHER_CHOICES, type WeatherChoice } from '@/world/render/weather';

export interface UserSettings {
  cameraMode: CameraMode;
  /** How the follow camera is framed and how hard it chases — see cameraSettings.ts.
   * Persisted as a nested object rather than four flat fields so the normalizer that owns
   * their bounds is the one that validates them. */
  camera: CameraSettings;
  /** Which input scheme drives the blob character (see playerInput.ts) — a persisted
   * preference, same as cameraMode, so a player who prefers blobby's click-to-move
   * doesn't have to reselect it every session. */
  blobControlScheme: BlobControlScheme;
  /** Which body the walker wears (characterCatalog.ts). A character dropped from the
   * catalog since it was saved falls back to the default one rather than to nothing. */
  character: CharacterId;
  timeOfDay: number;
  /** Run the clock on its own (see timeOfDayPace) instead of holding still. */
  autoTimeOfDay: boolean;
  /** The weather: left to change, or held at one kind (weather.ts). */
  weather: WeatherChoice;
  showNearby: boolean;
  /** The frame rate in the corner even with the HUD hidden, as it is at every start. */
  showFrameRate: boolean;
  /** Off by default: the mid-screen SMS/message toast is opt-in, separate from zen mode. */
  showSmsToast: boolean;
  /** The buttons the player keeps on screen (quickMenu.ts). */
  quickMenu: readonly QuickMenuId[];
  /** The GPS's map on screen, once there is one, and how far it reaches (gps/gpsScreen.ts). */
  showGps: boolean;
  gpsSpan: GpsSpan;
  /** Whether enemies come for the walker (combat/enemies.ts). Off by default: the game
   * is a quiet one until the player asks for a fight. */
  enemies: boolean;
  /** Whether the fight is heard: shots, hits, the walker hurt (combatSounds.ts). The
   * radio has its own switch. */
  soundEffects: boolean;
  /** Where the radio's dial was left, and how loud. Not whether it was on: it is off at
   * every start but a new game's (App). */
  radioStation: RadioStationId;
  /** 0..1. */
  radioVolume: number;
  /** Dev mode, switched from the HUD; `?dev=1` switches it on at load as well. */
  devMode: boolean;
  /** Developer-only floating panels, shown only while dev mode is on. */
  showDevPerf: boolean;
  showDevLog: boolean;
  showDevState: boolean;
  /** The verbose system log (gameLogger.ts's logSystem) in the game log: builds, streams,
   * shaders and play as they happen. Only while dev mode is on. */
  verboseSystemLog: boolean;
}

export const DEFAULT_USER_SETTINGS: UserSettings = {
  cameraMode: 'chase',
  camera: { ...DEFAULT_CAMERA_SETTINGS },
  blobControlScheme: 'direct',
  character: DEFAULT_CHARACTER,
  timeOfDay: DEFAULT_TIME_OF_DAY,
  autoTimeOfDay: true,
  weather: 'changing',
  showNearby: false,
  showFrameRate: true,
  showSmsToast: false,
  quickMenu: DEFAULT_QUICK_MENU,
  showGps: true,
  gpsSpan: 'mid',
  enemies: false,
  soundEffects: true,
  radioStation: OPENING_STATION,
  radioVolume: DEFAULT_RADIO_VOLUME,
  devMode: false,
  showDevPerf: false,
  showDevLog: false,
  showDevState: false,
  verboseSystemLog: false,
};

export const USER_SETTINGS_STORAGE_KEY = 'terminalvelocity:user-settings';

/**
 * Stamped on what `saveUserSettings` stores, as RENDER_OPTIONS_REVISION is on the render
 * options.
 *
 * - Before 1: a stopped clock is read as running. Setting the hour stops the clock, so one
 *   touch of the slider had left every later session standing at midnight. One stopped since
 *   stays stopped.
 * - Before 2: the names over nearby places are read as off, the default since. Every save
 *   holds every setting, so a changed default reaches nobody who has played before without
 *   this.
 * - Before 3: the inventory and dev tools buttons are taken off the screen, where they stood
 *   by default. The others were the player's own choice and stay.
 * - Before 4: the objectives button is put on the screen, where it stands by default since.
 */
export const USER_SETTINGS_REVISION = 4;

export function normalizeUserSettings(raw: unknown): UserSettings {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_USER_SETTINGS };
  const input = raw as Record<string, unknown>;
  const settings = { ...DEFAULT_USER_SETTINGS };
  if (isCameraMode(input.cameraMode)) settings.cameraMode = input.cameraMode;
  // Always normalized, never merely copied: a build that predates these fields stored no
  // `camera` at all, and normalizeCameraSettings answers that with the defaults.
  settings.camera = normalizeCameraSettings(input.camera);
  if (isBlobControlScheme(input.blobControlScheme)) settings.blobControlScheme = input.blobControlScheme;
  if (isCharacterId(input.character)) settings.character = input.character;
  if (isRadioStationId(input.radioStation)) settings.radioStation = input.radioStation;
  if (typeof input.radioVolume === 'number' && Number.isFinite(input.radioVolume)) {
    settings.radioVolume = Math.max(0, Math.min(1, input.radioVolume));
  }
  settings.quickMenu = normalizeQuickMenu(input.quickMenu);
  if (typeof input.gpsSpan === 'string' && Object.hasOwn(GPS_SPANS, input.gpsSpan)) settings.gpsSpan = input.gpsSpan as GpsSpan;
  if (typeof input.timeOfDay === 'number' && Number.isFinite(input.timeOfDay)) {
    settings.timeOfDay = ((input.timeOfDay % 24) + 24) % 24;
  }
  if ((WEATHER_CHOICES as readonly unknown[]).includes(input.weather)) settings.weather = input.weather as WeatherChoice;
  for (const flag of ['autoTimeOfDay', 'showNearby', 'showFrameRate', 'showSmsToast', 'showGps', 'enemies', 'soundEffects', 'devMode', 'showDevPerf', 'showDevLog', 'showDevState', 'verboseSystemLog'] as const) {
    if (typeof input[flag] === 'boolean') settings[flag] = input[flag];
  }
  return settings;
}

/** Everything but the clock comes back as it was left. The clock restarts at
 * DEFAULT_TIME_OF_DAY: the game opens at midnight by design, and a session that resumed
 * at whatever hour the last one was quit on would open on noon as often as not. */
export function loadUserSettings(storage: Pick<Storage, 'getItem'>): UserSettings {
  try {
    const stored = storage.getItem(USER_SETTINGS_STORAGE_KEY);
    if (!stored) return { ...DEFAULT_USER_SETTINGS };
    const raw: unknown = JSON.parse(stored);
    const settings = { ...normalizeUserSettings(raw), timeOfDay: DEFAULT_TIME_OF_DAY };
    const stamp = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).revision : undefined;
    const revision = typeof stamp === 'number' && Number.isFinite(stamp) ? stamp : 0;
    if (revision < 1) settings.autoTimeOfDay = DEFAULT_USER_SETTINGS.autoTimeOfDay;
    if (revision < 2) settings.showNearby = DEFAULT_USER_SETTINGS.showNearby;
    if (revision < 3) settings.quickMenu = settings.quickMenu.filter((id) => id !== 'inventory' && id !== 'devtools');
    if (revision < 4) settings.quickMenu = withQuickMenuEntry(settings.quickMenu, 'objectives', true);
    return settings;
  } catch {
    return { ...DEFAULT_USER_SETTINGS };
  }
}

export function saveUserSettings(storage: Pick<Storage, 'setItem'>, settings: UserSettings): void {
  try {
    storage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ ...settings, revision: USER_SETTINGS_REVISION }));
  } catch {
    // Persistence is best-effort.
  }
}
