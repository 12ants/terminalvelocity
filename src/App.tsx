/**
 * Root UI shell for the Terminal Velocity game: hosts the Three.js canvas (owned by
 * terminalVelocityRuntime) and the HUD chrome around it (speed readout, world/camera
 * settings panel, place tags, teleport overlay, dev performance/log panels).
 * This component owns no rendering itself — it only reflects/drives runtime state.
 */
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createTerminalVelocityRuntime, type CameraMode, type InspectionHit, type TerminalVelocityRuntime, type PlayerMode, type RuntimeStatus } from '@/game/terminalVelocityRuntime';
import type { WorldSource } from '@/world/types';
import { applyQualityPreset, GRASS_AVAILABLE, loadRenderOptions, matchesQualityPreset, saveRenderOptions, type RenderOptions, type RenderQuality } from '@/world/render/renderOptions';
import { advanceTimeOfDay } from '@/world/render/timeOfDay';
import { dayCharacter, type WeatherChoice } from '@/world/render/weather';
import { loadUserSettings, saveUserSettings, type UserSettings } from '@/game/userSettings';
import { CAMERA_LABELS, CAMERA_MODES, nextCameraMode } from '@/game/camera/cameraModes';
import { CAMERA_BLEND_SECONDS } from '@/game/camera/cameraBlend';
import { createRadio, type Radio } from '@/game/audio/radio';
import { OPENING_STATION, RADIO_STATIONS, stationAlong, stationLabel, type RadioStationId } from '@/game/audio/radioStations';
import { createCombatSounds, type CombatSounds } from '@/game/audio/combatSounds';
import { loadInventory, saveInventory } from '@/game/inventory/inventorySave';
import { InventoryPanel } from '@/ui/components/InventoryPanel';
import { newGameInventory, type Inventory } from '@/game/inventory/inventory';
import { Icon } from '@/ui/components/Icon';
import { readHintPrompt } from '@/ui/hintPrompt';
import { ControlLegend } from '@/ui/components/ControlLegend';
import {
  CAMERA_SETTING_BOUNDS, DEFAULT_CAMERA_SETTINGS, isDefaultCameraSettings, type CameraSettings,
} from '@/game/camera/cameraSettings';
import { FrameRate } from '@/ui/components/FrameRate';
import { HudReadout } from '@/ui/components/HudReadout';
import { HudAnnounce } from '@/ui/components/HudAnnounce';
import { HudPlaceTags } from '@/ui/components/HudPlaceTags';
import { HudSpeech, type SpeechLine } from '@/ui/components/HudSpeech';
import { HudNotice, type HudNoticeLine } from '@/ui/components/HudNotice';
import { TimeOfDayBar } from '@/ui/components/TimeOfDayBar';
import { formatClock } from '@/game/formatClock';
// Both overlays pull in maplibre-gl, which the rest of the game never touches — the
// renderer only ever consumes vector tiles as data (see README "Where the world comes
// from"). Deferring the import keeps that ~200kB out of the bundle the player waits on
// at first paint and only fetches it when the map or bus planner is actually opened.
const OverMap = lazy(async () => ({ default: (await import('@/ui/components/OverMap')).OverMap }));
const BusOverMap = lazy(async () => ({ default: (await import('@/ui/components/BusOverMap')).BusOverMap }));
import type { LngLat, LocalPoint } from '@/world/types';
import { START_LOCATION, START_PLACE, STOCKHOLM_CENTER, STOCKHOLM_MAP_ZOOM } from '@/game/config';
import { AT_HOME, WORLD_ORIGIN, isFarFrom } from '@/game/worldOrigin';
import { lngLatToLocal } from '@/world/geo';
import { isTap } from '@/ui/tap';
import { WorldInspectorPanel } from '@/ui/components/WorldInspectorPanel';
import { WorldLoading } from '@/ui/components/WorldLoading';
import { useHudVisibility } from '@/ui/hooks/useHudVisibility';
import { useOverlayController } from '@/ui/hooks/useOverlayController';
import { useFullscreen } from '@/ui/hooks/useFullscreen';
import { usePointerFocusRelease } from '@/ui/hooks/usePointerFocusRelease';
import { HudActions } from '@/ui/components/HudActions';
import { DevToolsPanel } from '@/ui/components/DevToolsPanel';
import { DevPerfPanel } from '@/ui/components/DevPerfPanel';
import { DevGameLogPanel } from '@/ui/components/DevGameLogPanel';
import { DevStatePanel } from '@/ui/components/DevStatePanel';
import { installConsoleCapture, pushLog } from '@/game/gameLogger';
import { Phone, PhoneToast } from '@/ui/components/Phone';
import {
  addToInbox,
  advanceForestRaveSchedule,
  advanceMysteriousSchedule,
  advanceSmsSchedule,
  createForestRaveSchedule,
  FOREST_RAVE_ENABLED,
  createMysteriousSchedule,
  createRandom,
  createSmsSchedule,
  markRead,
  MONKEY_CAGE_REVEAL_ID,
  sendPreset,
  unreadCount,
  type ForestRaveSchedule,
  type MysteriousSchedule,
  type PhoneMessage,
  type PhonePreset,
  type SmsSchedule,
} from '@/game/quests/phone';
import { PHONE_FOUND_FLAG } from '@/game/quests/phonePickup';
import { LOADING_VERSES } from '@/game/loadingPoetry';
import { createStoryRuntime, setFlag } from '@/story/storyRuntime';
import {
  loadStoryEngineFromStorage,
  saveStoryEngineToStorage,
  serializeStoryEngine,
  stepStoryEngine,
  type QuestLogEntry,
} from '@/story/storyEngine';
import terminalVelocityOpeningProject from '@/story/projects/terminalvelocity-opening.json';
import type { StoryProject } from '@/story/types';
import { CAMP_LOCATION } from '@/game/quests/bonfireCamp';
import { GameMenu } from '@/ui/components/GameMenu';
import type { ChatMessage, MultiplayerSession, MultiplayerStatus } from '@/game/multiplayer/multiplayerClient';
import {
  apinatorConfig, randomRoomCode, randomUserId, readPlayerName, roomFromSearch, withRoom, writePlayerName,
} from '@/game/multiplayer/multiplayerConfig';
import { TouchControls } from '@/ui/components/TouchControls';
import { VehicleSpawnMenu } from '@/ui/components/VehicleSpawnMenu';
import { GTA_VEHICLES, type GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import { installPerformanceBridge } from '@/performance/installPerformanceBridge';
import { resetTerminalVelocityProgress, resetTerminalVelocityStorage } from '@/game/resetGame';
import {
  AUTOSAVE_INTERVAL_MS, clearResume, loadAutosave, loadSaveSlots, prepareLoad, readResume, writeAutosave,
  writeResume, writeSaveSlot, type SavedGame,
} from '@/game/saveGame';
import { SpeedTest } from '@/ui/components/SpeedTest';
import { ResetConfirmDialog } from '@/ui/components/ResetConfirmDialog';
import { DriverDialogue, type DriverChoice } from '@/ui/components/DriverDialogue';
import { OPENING_RELEASE_CAMERA, RIDING_HINT } from '@/game/camera/openingCinematic';
import { TitleScreen } from '@/ui/components/StartScreen';
import { START_MODE_VEHICLE, START_MODES, type StartMode } from '@/game/startModes';
import { keepRadioOn, markStraightToIntro, takeStraightToIntro, wasRadioOn } from '@/game/titleScreen';
import { WorldOptions } from '@/ui/components/WorldOptions';
import { GraphicsOptions } from '@/ui/components/GraphicsOptions';
import { ImpactBars } from '@/ui/components/ImpactBars';
import { ChoiceRow, type Choice } from '@/ui/components/ChoiceRow';
import { SettingRow } from '@/ui/components/SettingRow';
import { LookOptions } from '@/ui/components/LookOptions';
import { CAMP_ENABLED, HORSE_ENABLED } from '@/game/features';
import { StaminaHud } from '@/ui/components/StaminaHud';
import { CombatHud } from '@/ui/components/CombatHud';
import type { CombatReading } from '@/game/combat/combatSystem';
import { WEAPON_ORDER } from '@/game/combat/weapons';
import type { StaminaPickup, StaminaReading } from '@/game/player/stamina';
import type { CharacterId } from '@/game/player/characterCatalog';
import {
  createSaveThrottle, loadStaminaSave, saveStaminaSave, staminaForSession, staminaSaveScope, type SaveThrottle,
} from '@/game/player/staminaSave';
import { loadPlaceSave, placeSaveScope, savePlaceSave, type PlaceMemory } from '@/game/places/placeSave';
import { isDevModeEnabled, isDevModeRequested, setDevModeEnabled } from '@/game/devMode';
import { isShortcutChord, isTextEntryTarget } from '@/game/keyboardCommands';

/**
 * The hints zen mode hides, which every session boots in. Only this one. A hint is up only
 * while it applies and says what can be done or what is happening right now (E · LISTEN,
 * SWIM FOR SHORE, PULLING IN…), which is not chrome: hidden, the player walked past the
 * fire never knowing the pills would talk, and a B pressed at speed answered nothing for
 * seconds. The riding legend is the exception, up for the whole ride and the key legend in
 * all but name, so it goes with the rest of the HUD.
 */
const ZEN_HIDDEN_HINTS: ReadonlySet<string> = new Set([RIDING_HINT]);
/** How the runtime's prompts for E begin ('E · ENTER CAR'): the touch interact button is
 * up while one is, named by the rest. */
/** The clock a new game starts at: 00:01, in the hours timeOfDay is kept in. */
const NEW_GAME_CLOCK_HOURS = 1 / 60;
const WEATHER_LABELS: Choice<WeatherChoice>[] = [
  { value: 'changing', label: 'Changing' }, { value: 'clear', label: 'Clear' }, { value: 'fair', label: 'Fair' },
  { value: 'cloudy', label: 'Cloudy' }, { value: 'mist', label: 'Mist' }, { value: 'overcast', label: 'Overcast' },
  { value: 'rain', label: 'Rain' },
];
/** How long NEW GAME holds black before the picture fades in. */
const NEW_GAME_BLACK_HOLD_MS = 4000;
const INTERACT_HINT_PREFIX = 'E · ';
/** What E does on foot, as the key legend names it. */
const FOOT_INTERACT_LABEL = HORSE_ENABLED ? 'ENTER CAR / MOUNT HORSE' : 'ENTER CAR';

const QUALITIES: Array<{ value: RenderQuality; label: string }> = [
  { value: 'performance', label: 'Performance' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'high', label: 'High' },
];
// Quality tier, camera mode, time of day and what the world is generated from are the
// player surface — visible on every load. Physics wireframe, the performance monitor and
// game log, per-surface toggles and the terrain sliders are developer tools and only
// render in dev mode (see devMode.ts).
const QUALITY_OPTIONS: Array<{
  key: keyof Pick<RenderOptions, 'retro' | 'cinematicMaterials' | 'streetLights' | 'facadeDetails' | 'groundPatterns' | 'grass'>;
  label: string;
}> = [
  { key: 'retro', label: 'PS2 look' },
  { key: 'cinematicMaterials', label: 'Cinematic materials' },
  { key: 'streetLights', label: 'Street lights' },
  { key: 'facadeDetails', label: 'Facade details' },
  { key: 'groundPatterns', label: 'Ground patterns' },
  // Switched off for now (GRASS_AVAILABLE): no switch for what cannot be had.
  ...(GRASS_AVAILABLE ? [{ key: 'grass' as const, label: 'Grass' }] : []),
];
// The story projects evaluated live by item 11's engine. Just terminalvelocity-opening for now —
// a second authored project (e.g. item 15's stable quest) would simply join this array.
/** How long a load's resume waits for the opening ride to be leavable: a few seconds, far
 * past the frame or two it takes, and short of leaving a player looking at a film with no
 * start screen on it. */
const RESUME_TRIES = 20;
const RESUME_RETRY_MS = 250;

const STORY_PROJECTS: readonly StoryProject[] = [terminalVelocityOpeningProject as unknown as StoryProject];
// Where 'ryssbergen-camp', the one authored place terminalvelocity-opening uses, actually is in
// local space — resolved once since WORLD_ORIGIN/CAMP_LOCATION never move at runtime.
// Left out while the camp is switched off, so its beat has nowhere to fire.
const STORY_PLACES: Readonly<Record<string, LocalPoint>> = CAMP_ENABLED
  ? { 'ryssbergen-camp': lngLatToLocal(WORLD_ORIGIN, CAMP_LOCATION) }
  : {};
const resolveStoryPlace = (placeId: string): LocalPoint | null => STORY_PLACES[placeId] ?? null;

export default function App() {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<TerminalVelocityRuntime | null>(null);
  /** The ENTER button the runtime floats over a vehicle in reach — see setEnterButton. */
  const enterButtonRef = useRef<HTMLButtonElement | null>(null);
  /** The game menu's button in the top-right corner, where focus goes back to when an
   * overlay opened from the menu closes. */
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  /** The GET OFF button the runtime floats on the bus door — see setExitBusButton. */
  const exitBusButtonRef = useRef<HTMLButtonElement | null>(null);
  const talkButtonRef = useRef<HTMLButtonElement | null>(null);
  /** The name tags the runtime keeps over nearby places; see setPlaceTags. */
  const placeTagsRef = useRef<HTMLDivElement | null>(null);
  // WorldSource has one live value, so this never changes at runtime — kept as state
  // rather than a constant because it still flows through onStatus, the pipeline
  // readout and the runtime the same way a selectable source would.
  const [source] = useState<WorldSource>('maplibre');
  // Dev mode is the HUD toggle's saved choice, or ?dev=1 at load (the same shape as
  // installPerformanceBridge's ?perfCapture=1 gate), which switches it on whatever was
  // saved without saving it. The shared flag is set here, before the runtime exists, so
  // its loading logs are captured from the first one.
  const [devMode, setDevMode] = useState(() => {
    const enabled = isDevModeRequested(window.location.search) || loadUserSettings(localStorage).devMode;
    setDevModeEnabled(enabled);
    return enabled;
  });
  const [renderOptions, setRenderOptions] = useState<RenderOptions>(() => loadRenderOptions(localStorage));
  /** A loaded save's place, left by the load for the reload it made (saveGame.ts). While
   * it is pending the start screen is skipped, and it is cleared once the player is there. */
  const [resume, setResume] = useState(() => readResume(localStorage));
  /** The reload START OVER makes, which was already a choice to ride the bus: the intro
   * starts by itself, with no title screen in front of it. Taken once, at boot. */
  const [straightToIntro] = useState(() => takeStraightToIntro(sessionStorage));
  /** The title screen (StartScreen.tsx's TitleScreen): the first thing shown. Skipped for
   * a load's resume, which goes straight to the saved place, and for START OVER's reload.
   * Nothing plays behind it: the bus intro runs only once NEW GAME starts it. */
  const [titleOpen, setTitleOpen] = useState(() => !resume && !straightToIntro);
  /** Whether the title's MAP is open, waiting for a place picked on it, and how the player
   * starts there. */
  const [titleMapOpen, setTitleMapOpen] = useState(false);
  const [titleMapMode, setTitleMapMode] = useState<StartMode>('foot');
  // The loaded save's clock, from the first frame rather than a jump to it after.
  const [settings, setSettings] = useState<UserSettings>(() => {
    const loaded = loadUserSettings(localStorage);
    if (resume) return { ...loaded, timeOfDay: resume.timeOfDay };
    // NEW GAME over saved progress reloads into the intro, which starts at the new-game clock.
    return straightToIntro
      ? { ...loaded, timeOfDay: NEW_GAME_CLOCK_HOURS, radioStation: OPENING_STATION }
      : loaded;
  });
  const straightToIntroRef = useRef(straightToIntro);
  const resumeAtBootRef = useRef(resume !== null);
  const startupSourceRef = useRef(source);
  const startupRenderOptionsRef = useRef(renderOptions);
  const startupSettingsRef = useRef(settings);
  /** The settings as they are now, for handlers that outlive a render. */
  const settingsRef = useRef(settings);
  const [speed, setSpeed] = useState(0);
  const [fps, setFps] = useState(0);
  const [speedTestOpen, setSpeedTestOpen] = useState(false);
  const [qualityScale, setQualityScale] = useState(1);
  const [area, setArea] = useState<string | null>(null);
  const cameraMode = settings.cameraMode;
  const camera = settings.camera;
  const cameraIsDefault = isDefaultCameraSettings(camera);
  const blobControlScheme = settings.blobControlScheme;
  const timeOfDay = settings.timeOfDay;
  const showNearby = settings.showNearby;
  const showDevPerf = settings.showDevPerf;
  const showDevLog = settings.showDevLog;
  const showDevState = settings.showDevState;
  const verboseSystemLog = settings.verboseSystemLog;
  // Mirrors of state read inside the mount-only keydown effect below, which would
  // otherwise close over stale values — refs always read fresh regardless of when
  // the closure was created.
  const cameraModeRef = useRef(cameraMode);
  const blobControlSchemeRef = useRef(blobControlScheme);
  const showDevPerfRef = useRef(showDevPerf);
  const chooseCameraRef = useRef<(next: CameraMode) => void>(() => {});
  const toggleBlobControlSchemeRef = useRef<() => void>(() => {});
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [flashlight, setFlashlight] = useState(false);
  const [inbox, setInbox] = useState<PhoneMessage[]>([]);
  /** The message currently flashing across the middle of the screen. Cleared on a timer
   * rather than by the player: it is a glance, not a notification to dismiss. */
  const [arrival, setArrival] = useState<PhoneMessage | null>(null);
  /** Where the player is, for the phone's signal meter. Sampled on the same slow tick as
   * the rest of the HUD rather than per frame. */
  const [playerAt, setPlayerAt] = useState<LocalPoint>({ x: 0, z: 0 });
  const [playerLngLat, setPlayerLngLat] = useState<LngLat>(WORLD_ORIGIN);
  const smsScheduleRef = useRef<SmsSchedule | null>(null);
  // Seeded once per session: the ad run is then reproducible for as long as the page
  // lives, which is what makes the schedule testable at all (see phone.ts).
  const smsRandomRef = useRef<(() => number) | null>(null);
  // The infinite_monkey_cage hook: a separate schedule and PRNG stream from the ad
  // ticker's, so mixing the two never perturbs either one's reproducible draw order.
  const mysteriousScheduleRef = useRef<MysteriousSchedule | null>(null);
  const mysteriousRandomRef = useRef<(() => number) | null>(null);
  // The minimal story-flag store item 15 introduced (src/story/storyRuntime.ts) is
  // reused here rather than duplicated: the reveal text sets 'monkey-cage:contacted' the
  // same way a stable visit sets 'stable:visited', ahead of item 11's full runtime.
  const storyRuntimeRef = useRef(createStoryRuntime());
  // Item 11's real story engine (src/story/storyEngine.ts): evaluates STORY_PROJECTS'
  // triggers live and keeps a quest log the phone's notes screen reads. Loaded once from
  // localStorage so quest progress survives a reload, same convention as renderOptions
  // and userSettings above.
  const [initialStoryEngine] = useState(() => loadStoryEngineFromStorage(localStorage));
  const storyEngineRef = useRef(initialStoryEngine);
  const [questLog, setQuestLog] = useState<QuestLogEntry[]>(() => initialStoryEngine.questLog);
  const [storyFlags, setStoryFlags] = useState<string[]>(() => [...initialStoryEngine.runtime.flags]);
  /** Flags set by something the player did rather than by a beat's trigger. On the engine's
   * own runtime, unlike the monkey-cage reveal's, so a beat can require them and they are
   * saved with the rest of the story. Each is declared in terminalvelocity-opening.json. */
  const recordStoryFlags = useCallback((flags: readonly string[]) => {
    for (const flag of flags) setFlag(storyEngineRef.current.runtime, flag);
    setStoryFlags([...storyEngineRef.current.runtime.flags]);
    saveStoryEngineToStorage(localStorage, storyEngineRef.current);
  }, []);
  /** Whether the player has found the phone on Sergels torg (phonePickup.ts). Until then
   * there is no phone to open, no torch and no toast; messages still land in its inbox,
   * waiting for whoever picks it up. Mirrored in a ref for the key handler. */
  const hasPhone = storyFlags.includes(PHONE_FOUND_FLAG);
  const hasPhoneRef = useRef(hasPhone);
  useEffect(() => {
    hasPhoneRef.current = hasPhone;
    runtimeRef.current?.setPhonePickupAvailable(!hasPhone);
  }, [hasPhone]);
  // The forest-rave mission trigger's own schedule and PRNG stream, same shape as the
  // mysterious/ad tickers above — a separate stream so it never perturbs their draws.
  const forestRaveScheduleRef = useRef<ForestRaveSchedule | null>(null);
  const forestRaveRandomRef = useRef<(() => number) | null>(null);
  // How many presets the player has sent this session, which is also what makes each
  // sent message's id unique — see sendPreset in phone.ts.
  const sentCountRef = useRef(0);
  const handleSendPreset = useCallback((preset: PhonePreset) => {
    const at = performance.now() / 1000;
    setInbox((current) => sendPreset(current, preset, at, sentCountRef.current++));
  }, []);
  useEffect(() => { runtimeRef.current?.setFlashlight(flashlight); }, [flashlight]);

  /**
   * The junk-SMS ticker. One second is far finer than the gaps involved, and doing it on
   * an interval rather than per frame keeps the whole HUD out of the render loop.
   */
  useEffect(() => {
    // Seeded here rather than at construction because a clock read is not something a
    // render may do — and the effect runs once, which is exactly the lifetime wanted.
    const random = smsRandomRef.current ?? createRandom((Date.now() ^ 0x9e3779b9) >>> 0);
    smsRandomRef.current = random;
    const startedAt = performance.now();
    smsScheduleRef.current = createSmsSchedule(random, 0);

    const mysteriousRandom = mysteriousRandomRef.current ?? createRandom((Date.now() ^ 0x1eaf1eaf) >>> 0);
    mysteriousRandomRef.current = mysteriousRandom;
    mysteriousScheduleRef.current = createMysteriousSchedule(mysteriousRandom, LOADING_VERSES.length, 0);

    const forestRaveRandom = forestRaveRandomRef.current ?? createRandom((Date.now() ^ 0x5eed5eed) >>> 0);
    forestRaveRandomRef.current = forestRaveRandom;
    forestRaveScheduleRef.current = createForestRaveSchedule(forestRaveRandom, 0);

    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - startedAt) / 1000;
      const { message, schedule } = advanceSmsSchedule(smsScheduleRef.current!, elapsed, random);
      smsScheduleRef.current = schedule;

      const mysterious = advanceMysteriousSchedule(mysteriousScheduleRef.current!, elapsed, mysteriousRandom, LOADING_VERSES);
      mysteriousScheduleRef.current = mysterious.schedule;
      if (mysterious.message?.id === MONKEY_CAGE_REVEAL_ID) setFlag(storyRuntimeRef.current, 'monkey-cage:contacted');

      const forestRave = FOREST_RAVE_ENABLED
        ? advanceForestRaveSchedule(forestRaveScheduleRef.current!, elapsed)
        : { message: null, schedule: forestRaveScheduleRef.current! };
      forestRaveScheduleRef.current = forestRave.schedule;

      const arrived = message ?? mysterious.message ?? forestRave.message;
      const here = runtimeRef.current?.getPlayerLngLat();
      const localHere = here ? lngLatToLocal(WORLD_ORIGIN, here) : null;

      // Step item 11's story engine every tick, not just when a message lands — near-place
      // beats (e.g. meeting the bonfire) have nothing to do with the phone at all.
      const { unlocked } = stepStoryEngine(storyEngineRef.current, STORY_PROJECTS, {
        at: elapsed,
        phoneMessageIds: forestRave.message ? [forestRave.message.id] : [],
        playerPosition: localHere,
        resolvePlace: resolveStoryPlace,
      });
      if (unlocked.length > 0) {
        setQuestLog([...storyEngineRef.current.questLog]);
        setStoryFlags([...storyEngineRef.current.runtime.flags]);
        saveStoryEngineToStorage(localStorage, storyEngineRef.current);
        if (isDevModeEnabled()) for (const item of unlocked) pushLog('info', 'story', item.beat.title);
      }

      if (here) setPlayerLngLat(here);
      if (localHere) setPlayerAt(localHere);
      if (!arrived) return;
      // All three schedules run off the same one-second tick, so a rare coincidence could
      // have more than one due in the same call — fold every arrival into the inbox
      // rather than dropping any.
      setInbox((current) => {
        let next = current;
        if (message) next = addToInbox(next, message);
        if (mysterious.message) next = addToInbox(next, mysterious.message);
        if (forestRave.message) next = addToInbox(next, forestRave.message);
        return next;
      });
      setArrival(arrived);
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  /** Where the bus planner starts from — the player's position, captured when the
   * overlay opens. See handleBusAction. */
  const [busStart, setBusStart] = useState<LngLat>(WORLD_ORIGIN);
  /** Where the player was when the teleport map opened, which it opens on: with the whole
   * globe to pick from, the start of the game can be a continent away. */
  const [mapStart, setMapStart] = useState<LngLat>(WORLD_ORIGIN);
  const [status, setStatus] = useState<RuntimeStatus>({
    source,
    phase: 'loading',
    mode: 'initial',
    progress: 0,
    message: 'Starting Three.js world',
    retryable: false,
  });
  /** Whether the first world has been revealed. The day starts then rather than at mount:
   * a cycle running behind the loading curtain spent the midnight opening on a load
   * screen, and a slow machine arrived at dawn. Latched, so a later stream does not stop
   * the clock. */
  const [worldShown, setWorldShown] = useState(false);
  const [inspectorEnabled, setInspectorEnabled] = useState(false);
  const [inspectionHit, setInspectionHit] = useState<InspectionHit | null>(null);
  /** A mouse has been over the view, so the inspector reads under that. */
  const [inspectorPointed, setInspectorPointed] = useState(false);
  // What the player currently is. The runtime is the authority — it changes this on
  // its own when a bus reaches the end of its route — and announces every change
  // through onMode, which is the single place this mirror is written.
  const [mode, setMode] = useState<PlayerMode>('car');
  /** Which spawned vehicle the player is in, mirrored from onVehicleKind like `mode`. */
  const [vehicleKind, setVehicleKind] = useState<GtaVehicleKind | null>(null);
  /** Whether the active vehicle's headlights are on, mirrored from onHeadlights. */
  const [headlightsOn, setHeadlightsOn] = useState(true);
  /** Whether autopilot is currently driving or flying the active vehicle, mirrored from onAutoDrive. */
  const [autoDriveOn, setAutoDriveOn] = useState(false);
  const autoDriveRef = useRef(false);
  /** The mouse drag that aims the view: the pointer it belongs to and where it last was. */
  const lookDragRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const inspectPressRef = useRef<{ x: number; y: number } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  /** Whether the bus driver is talking to the player. A mirror of the runtime's own state,
   * written only by onDriverDialogue, like `mode`: the runtime ends the conversation by
   * itself when the bus stops driving. */
  const [driverDialogueOpen, setDriverDialogueOpen] = useState(false);
  /** The last line said to the player. Stamped with a sequence number because a speaker's
   * lines wrap, and the same sentence twice running is two events — see HudSpeech. */
  const [speech, setSpeech] = useState<SpeechLine | null>(null);
  const speechSeqRef = useRef(0);
  /** Why the last thing the player asked for was refused. See HudNotice. */
  const [notice, setNotice] = useState<HudNoticeLine | null>(null);
  const noticeSeqRef = useRef(0);
  const notify = useCallback((text: string) => {
    noticeSeqRef.current += 1;
    setNotice({ text, id: noticeSeqRef.current });
  }, []);
  /** The multiplayer room: from a `?room=` link at load, or the menu's join. */
  const [multiplayerRoom, setMultiplayerRoom] = useState<string | null>(() => roomFromSearch(window.location.search));
  const [playerName, setPlayerName] = useState(() => readPlayerName(localStorage));
  const [multiplayerStatus, setMultiplayerStatus] = useState<MultiplayerStatus | null>(null);
  /** The room's last lines of chat, oldest first, this player's own included. */
  const [chatLog, setChatLog] = useState<ChatMessage[]>([]);
  /** The other players when the map was opened: markers are placed once at open, like the
   * map's first view. */
  const [mapFriends, setMapFriends] = useState<Array<{ id: string; name: string; lng: number; lat: number }>>([]);
  const receiveChat = useCallback((message: ChatMessage) => {
    setChatLog((log) => [...log.slice(-49), message]);
    notify(`${message.name}: ${message.text}`);
  }, [notify]);
  const [userId] = useState(() => randomUserId());
  const multiplayerSession: MultiplayerSession | null = useMemo(() => (multiplayerRoom
    ? { ...apinatorConfig(import.meta.env), room: multiplayerRoom, name: playerName || 'Guest', userId }
    : null), [multiplayerRoom, playerName, userId]);
  /** Read by the runtime's mount effect, which can run again and make a new runtime: the
   * room has to follow the player onto it. */
  const multiplayerSessionRef = useRef(multiplayerSession);
  /** Who was in the room at the last status, to announce arrivals and departures. */
  const knownPeersRef = useRef<Map<string, string> | null>(null);
  const announceMultiplayer = useCallback((next: MultiplayerStatus | null) => {
    setMultiplayerStatus(next);
    if (!next || next.connection !== 'connected') {
      knownPeersRef.current = null;
      return;
    }
    const known = knownPeersRef.current;
    const current = new Map(next.peers.map((peer) => [peer.id, peer.name]));
    // The first status after connecting lists who was already there: not news.
    if (known) {
      for (const [id, name] of current) if (!known.has(id)) notify(`${name} joined`);
      for (const [id, name] of known) if (!current.has(id)) notify(`${name} left`);
    }
    knownPeersRef.current = current;
  }, [notify]);
  /** The ball's stamina as the runtime last pushed it (only on a change the meter can
   * show), and the last item picked up: a new object per item, which is what lets the
   * announcement repeat (see StaminaHud). */
  const [stamina, setStamina] = useState<StaminaReading | null>(null);
  const [pickup, setPickup] = useState<StaminaPickup | null>(null);
  /** The weapon in hand, health and tally, pushed by the runtime on change. */
  const [combat, setCombat] = useState<CombatReading | null>(null);
  /** What the player carries, as the runtime last reported it. */
  const [inventory, setInventory] = useState<Inventory | null>(null);
  /**
   * The inventory a session starts from (inventorySave.ts), and the one it has now, kept
   * from onInventory and written back through a throttle as the stamina save is. Unlike
   * that and the places it is read and written away from home too: what is carried is
   * not measured from the origin.
   */
  const [initialInventory] = useState(() => loadInventory(localStorage));
  const inventoryProgressRef = useRef<Inventory>(initialInventory);
  const inventorySaveThrottleRef = useRef<SaveThrottle | null>(null);
  /**
   * The stamina maximum and the collected items, saved across reloads (staminaSave.ts).
   * Loaded once and handed to the runtime, which starts from it; kept up to date here from
   * onPickup, and written back through a throttle, so a ball rolling through a cluster of
   * items is one write rather than one per item. Scoped to the origin the item ids are
   * measured from, so a save from another origin starts the collection over.
   *
   * The save is home's, whichever origin this page plays from: away from home a session
   * keeps the maximum, starts the collection empty and writes nothing back
   * (staminaForSession), so a trip abroad never costs the collection at home.
   */
  const [staminaScope] = useState(() => staminaSaveScope(START_LOCATION));
  const [storedStaminaSave] = useState(() => loadStaminaSave(localStorage, staminaScope));
  const [initialStaminaSave] = useState(() => staminaForSession(storedStaminaSave, AT_HOME));
  const staminaProgressRef = useRef({
    max: initialStaminaSave.max,
    collected: new Set<number>(initialStaminaSave.collected),
  });
  /**
   * How the player left the places they went into (placeSave.ts): doors, lights, spots
   * searched, finds taken. Loaded once and handed to the runtime, kept up to date here from
   * onPlaceMemory, and written back through a throttle, as the stamina save is. Home's only:
   * away from home a session starts every place as found and writes nothing back.
   */
  const [placeScope] = useState(() => placeSaveScope(START_LOCATION));
  const [initialPlaces] = useState(() => (AT_HOME ? loadPlaceSave(localStorage, placeScope) : {}));
  const placesProgressRef = useRef<Record<string, PlaceMemory>>({ ...initialPlaces });
  const placeSaveThrottleRef = useRef<SaveThrottle | null>(null);
  const [saveSlots, setSaveSlots] = useState<Array<SavedGame | null>>(() => loadSaveSlots(localStorage, staminaScope));
  const [autosave, setAutosave] = useState<SavedGame | null>(() => loadAutosave(localStorage, staminaScope));
  /** Created with the pagehide flush below. */
  const staminaSaveThrottleRef = useRef<SaveThrottle | null>(null);
  // Set just before a reset deletes storage, so the throttled settings and stamina saves,
  // their pagehide flush and a late pickup do not race the deletion and write it back.
  const resettingRef = useRef(false);
  // Same stale-closure reason as cameraModeRef: the keydown effect below is
  // mount-only and must read the current mode/overlay state, not the first render's.
  const modeRef = useRef<PlayerMode>('car');
  const announcedModeRef = useRef<PlayerMode | null>(null);
  useEffect(() => { modeRef.current = mode; }, [mode]);
  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((current) => ({ ...current, ...patch }));
  }, []);
  /** A patch over the camera dials — one field from a slider, or the whole set from the
   * reset button, which is the same operation with every field supplied. */
  const updateCamera = useCallback((patch: Partial<CameraSettings>) => {
    setSettings((current) => ({ ...current, camera: { ...current.camera, ...patch } }));
  }, []);
  const { visibility, setRegion, toggleAll } = useHudVisibility();
  /** The opening film is up, waiting for X or the corner button (openingCinematic.ts).
   * Mirrored from onOpeningHold, like `mode`. */
  const [openingHeld, setOpeningHeld] = useState(false);
  /** Whether the radio (radio.ts), the game's only music, is on: off at every start until
   * the player turns it on, except that a new game opens with its piano playing. A page
   * reloaded by a load or a far jump keeps it as it was. */
  const [radioOn, setRadioOn] = useState(() => (resume ? wasRadioOn(sessionStorage) : straightToIntro));
  const [radioTitle, setRadioTitle] = useState<string | null>(null);
  const radioRef = useRef<Radio | null>(null);
  const radioOnRef = useRef(radioOn);
  useEffect(() => {
    radioOnRef.current = radioOn;
    keepRadioOn(sessionStorage, radioOn);
  }, [radioOn]);
  /** The fight's sounds (combatSounds.ts), played as the runtime reports them. */
  const combatSoundsRef = useRef<CombatSounds | null>(null);
  useEffect(() => {
    const radio = createRadio({
      station: startupSettingsRef.current.radioStation,
      volume: startupSettingsRef.current.radioVolume,
      onTitle: setRadioTitle,
    });
    radioRef.current = radio;
    const combatSounds = createCombatSounds();
    combatSoundsRef.current = combatSounds;
    // The browser holds audio back until the page is pressed; any press lets it go.
    const unlock = () => {
      radio.unlock();
      combatSounds.unlock();
    };
    const events = ['pointerdown', 'keydown', 'touchend'] as const;
    for (const type of events) window.addEventListener(type, unlock, { capture: true });
    return () => {
      for (const type of events) window.removeEventListener(type, unlock, { capture: true });
      radio.dispose();
      if (radioRef.current === radio) radioRef.current = null;
      combatSounds.dispose();
      if (combatSoundsRef.current === combatSounds) combatSoundsRef.current = null;
    };
  }, []);
  useEffect(() => { combatSoundsRef.current?.setEnabled(settings.soundEffects); }, [settings.soundEffects]);
  // Silent over the title menu, whatever the switch says, and back when it goes.
  const titleShown = titleOpen && !resume;
  const titleShownRef = useRef(titleShown);
  const radioPlaying = radioOn && !titleShown;
  const radioPlayedRef = useRef(false);
  useEffect(() => {
    // Only the player's own switch, in play, is quick: the opening and the title fade.
    const switched = titleShownRef.current === titleShown && radioPlayedRef.current;
    titleShownRef.current = titleShown;
    radioPlayedRef.current = true;
    radioRef.current?.setPlaying(radioPlaying, switched ? 'quick' : 'slow');
  }, [radioPlaying, titleShown]);
  useEffect(() => { radioRef.current?.setStation(settings.radioStation); }, [settings.radioStation]);
  useEffect(() => { radioRef.current?.setVolume(settings.radioVolume); }, [settings.radioVolume]);
  /** The radio from the keyboard, which has no panel open to show what it did. */
  const toggleRadio = useCallback(() => {
    if (titleShownRef.current) return;
    const on = !radioOnRef.current;
    setRadioOn(on);
    notify(on ? `Radio: ${stationLabel(settingsRef.current.radioStation)}` : 'Radio off');
  }, [notify]);
  const turnRadioDial = useCallback((steps: number) => {
    if (!radioOnRef.current || titleShownRef.current) return;
    const radioStation = stationAlong(settingsRef.current.radioStation, steps);
    updateSettings({ radioStation });
    notify(`Radio: ${stationLabel(radioStation)}`);
  }, [notify, updateSettings]);
  /** The hand-over out of the film is under way: the letterbox opens as slowly as the
   * camera leaves (see .is-opening in index.css), and only then. */
  const [openingLeaving, setOpeningLeaving] = useState(false);
  const openingLeavingTimerRef = useRef<number | null>(null);
  const openingHeldRef = useRef(false);
  /** NEW GAME's fade up from black: 'idle' (not up), 'black' (opaque), 'fading' (lifting). */
  const [newGameVeil, setNewGameVeil] = useState<'idle' | 'black' | 'fading'>(
    straightToIntro && !resume ? 'black' : 'idle',
  );
  const newGameVeilTimerRef = useRef<number | null>(null);
  /** The story starts a minute past midnight, and comes up out of black: dark at once,
   * held for two seconds, then faded in slowly (.new-game-veil). */
  const holdNewGameBlack = useCallback(() => {
    if (newGameVeilTimerRef.current !== null) window.clearTimeout(newGameVeilTimerRef.current);
    newGameVeilTimerRef.current = window.setTimeout(() => {
      newGameVeilTimerRef.current = null;
      setNewGameVeil('fading');
    }, NEW_GAME_BLACK_HOLD_MS);
  }, []);
  const beginNewGame = useCallback(() => {
    updateSettings({ timeOfDay: NEW_GAME_CLOCK_HOURS, radioStation: OPENING_STATION });
    setRadioOn(true);
    setNewGameVeil('black');
    holdNewGameBlack();
  }, [updateSettings, holdNewGameBlack]);
  // NEW GAME over saved progress reloads straight into the intro, already black: the same
  // hold and fade, after it.
  useEffect(() => {
    if (straightToIntro && !resume) holdNewGameBlack();
    return () => {
      if (newGameVeilTimerRef.current !== null) window.clearTimeout(newGameVeilTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);
  const announceOpeningHold = useCallback((held: boolean) => {
    const wasHeld = openingHeldRef.current;
    openingHeldRef.current = held;
    setOpeningHeld(held);
    if (!wasHeld || held) return;
    // The film is over (the wake-up, X or a MAP start), so the menu in front of it is too.
    setTitleOpen(false);
    setOpeningLeaving(true);
    if (openingLeavingTimerRef.current !== null) window.clearTimeout(openingLeavingTimerRef.current);
    openingLeavingTimerRef.current = window.setTimeout(() => {
      openingLeavingTimerRef.current = null;
      setOpeningLeaving(false);
    }, CAMERA_BLEND_SECONDS * 1000);
  }, []);
  useEffect(() => () => {
    if (openingLeavingTimerRef.current !== null) window.clearTimeout(openingLeavingTimerRef.current);
  }, []);
  const { isFullscreen, supported: fullscreenSupported, toggleFullscreen } = useFullscreen();
  usePointerFocusRelease();
  const releaseInput = useCallback(() => {
    runtimeRef.current?.releaseInputSource('keyboard');
    runtimeRef.current?.releaseInputSource('touch');
    runtimeRef.current?.releaseBlobPointer();
  }, []);
  const { activeOverlay, open: openOverlay, close: closeOverlay, toggle: toggleOverlay } =
    useOverlayController(releaseInput);
  const worldDialogRef = useRef<HTMLElement>(null);
  useDialogFocus(worldDialogRef, closeOverlay, activeOverlay === 'world');
  const devDialogRef = useRef<HTMLElement>(null);
  useDialogFocus(devDialogRef, closeOverlay, activeOverlay === 'dev');

  useEffect(() => {
    if (!hostRef.current) return;
    const performanceBridge = installPerformanceBridge();
    // Avoid appending identical progress heartbeats to DevGameLogPanel twice a second while loading.
    let lastLoggedStatus = '';
    const runtime = createTerminalVelocityRuntime({
      host: hostRef.current,
      onStatus: (status) => {
        setStatus(status);
        if (status.phase === 'ready') setWorldShown(true);
        const line = `${status.phase}: ${status.message}`;
        if (isDevModeEnabled() && line !== lastLoggedStatus) {
          lastLoggedStatus = line;
          pushLog(status.phase === 'error' ? 'error' : 'info', 'world', line);
        }
      },
      onSpeed: setSpeed,
      onFps: (nextFps, nextQualityScale) => {
        setFps(nextFps);
        setQualityScale(nextQualityScale);
      },
      onArea: setArea,
      // Fires for arrival and for an explicit stopBusRide alike, so this is the one
      // place the mode mirror is written — no polling of getMode() needed.
      onMode: (next) => {
        // Off the bus and on foot, however it happened (B, the driver's yes, the end of the
        // line): the bonfire's first beat waits on this flag, and nothing else sets it.
        // Read off the runtime's own previous announcement rather than modeRef, which an
        // effect updates only after the render that follows.
        if (announcedModeRef.current === 'bus' && next === 'foot') recordStoryFlags(['opening:left-bus']);
        announcedModeRef.current = next;
        setMode(next);
        if (isDevModeEnabled()) pushLog('info', 'mode', `now ${next}`);
      },
      // The runtime changes the camera itself when a bus ride starts or ends, so this is
      // what keeps the persisted choice honest without polling.
      onCameraMode: (next) => {
        updateSettings({ cameraMode: next });
        if (isDevModeEnabled()) pushLog('info', 'camera', next);
      },
      onHint: setHint,
      onSpeech: (line) => {
        speechSeqRef.current += 1;
        setSpeech(line === null ? null : { text: line, id: speechSeqRef.current });
      },
      onDriverDialogue: (open) => {
        setDriverDialogueOpen(open);
        if (open) recordStoryFlags(['opening:asked-driver']);
      },
      onStamina: setStamina,
      onPickup: (next) => {
        setPickup(next);
        const progress = staminaProgressRef.current;
        progress.max = next.max;
        progress.collected.add(next.key);
        staminaSaveThrottleRef.current?.request();
      },
      onVehicleKind: setVehicleKind,
      onHeadlights: setHeadlightsOn,
      onAutoDrive: (active) => {
        autoDriveRef.current = active;
        setAutoDriveOn(active);
      },
      onOpeningHold: announceOpeningHold,
      onPhoneFound: () => recordStoryFlags([PHONE_FOUND_FLAG]),
      onInspection: setInspectionHit,
      onCombat: setCombat,
      onMultiplayer: announceMultiplayer,
      onChat: receiveChat,
      onInventory: (next) => {
        setInventory(next);
        inventoryProgressRef.current = next;
        inventorySaveThrottleRef.current?.request();
      },
      initialInventory,
      onCombatSound: (sound) => combatSoundsRef.current?.play(sound),
      onPlaceMemory: (id, memory) => {
        placesProgressRef.current[id] = memory;
        placeSaveThrottleRef.current?.request();
      },
      initialStamina: initialStaminaSave,
      initialPlaces,
      // The intro is NEW GAME's: held back for the title screen, and for a load's resume,
      // which goes straight to the saved place. Only START OVER's reload boards it at once.
      deferOpeningRide: !straightToIntroRef.current,
      // The title opens on Djurgården. The intro's own page starts where its bus leaves, but
      // a room rides no bus, and everyone in it starts at the one place. A load's resume
      // is on its way somewhere else, from the origin.
      startPlace: AT_HOME && !resumeAtBootRef.current && (!straightToIntroRef.current || multiplayerSessionRef.current)
        ? START_PLACE : undefined,
    });
    runtimeRef.current = runtime;
    runtime.setEnterButton(enterButtonRef.current);
    runtime.setExitBusButton(exitBusButtonRef.current);
    runtime.setTalkButton(talkButtonRef.current);
    runtime.setPlaceTags(placeTagsRef.current);
    runtime.setPhonePickupAvailable(!hasPhoneRef.current);
    performanceBridge?.setRuntime(runtime);
    runtime.setRenderOptions(startupRenderOptionsRef.current);
    runtime.setCameraMode(startupSettingsRef.current.cameraMode);
    // Applied at startup alongside the mode, not left to the effect above: that effect
    // fires on mount too, but the runtime has to open on the framing the player saved
    // rather than on the defaults for a frame.
    runtime.setCameraSettings(startupSettingsRef.current.camera);
    // Before the scene mounts, so the saved body is the first one loaded rather than a
    // boxman swapped out a moment later.
    runtime.setCharacter(startupSettingsRef.current.character);
    runtime.setSource(startupSourceRef.current);
    runtime.setMultiplayer(multiplayerSessionRef.current);
    return () => {
      performanceBridge?.dispose();
      runtime.dispose();
      runtimeRef.current = null;
    };
  }, [recordStoryFlags, updateSettings, initialStaminaSave, initialPlaces, initialInventory, announceOpeningHold, announceMultiplayer, receiveChat]);

  useEffect(() => {
    multiplayerSessionRef.current = multiplayerSession;
    runtimeRef.current?.setMultiplayer(multiplayerSession);
    // The address bar carries the room, so it is the invite link and a reload rejoins.
    const href = withRoom(window.location.href, multiplayerSession?.room ?? null);
    if (href !== window.location.href) window.history.replaceState(window.history.state, '', href);
  }, [multiplayerSession]);

  // After the runtime is made, so its first run reaches it; never outside dev mode.
  useEffect(() => { runtimeRef.current?.setSystemLog(devMode && verboseSystemLog); }, [devMode, verboseSystemLog]);

  /** Whether the startup lines below have gone to the dev log: once, whenever dev mode is
   * first on, rather than again every time it is switched back on. */
  const startupLoggedRef = useRef(false);
  useEffect(() => {
    if (!devMode) return;
    if (!startupLoggedRef.current) {
      startupLoggedRef.current = true;
      pushLog('info', 'load', `settings restored (camera ${startupSettingsRef.current.cameraMode})`);
      pushLog('info', 'load', `render options restored (quality ${startupRenderOptionsRef.current.quality})`);
      pushLog('info', 'load', `story engine restored (${initialStoryEngine.questLog.length} beats unlocked)`);
    }
    return installConsoleCapture();
  }, [devMode, initialStoryEngine]);

  /**
   * Persisted at most every 400ms rather than on every change: when the sky is cycling,
   * timeOfDay is rewritten five times a second, and each of those would otherwise be a
   * synchronous localStorage write. Throttled, not debounced: a debounce restarted by every
   * clock step never fired at all once cycling became the default, and nothing reached
   * storage until the page was left.
   */
  const saveTimerRef = useRef<number | null>(null);
  useEffect(() => {
    settingsRef.current = settings;
    if (saveTimerRef.current !== null) return;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      if (resettingRef.current) return;
      saveUserSettings(localStorage, settingsRef.current);
    }, 400);
  }, [settings]);
  // Forgets the timer as well as clearing it: StrictMode's dev double-mount runs this
  // between its two mounts, and a stale id left here read as a save forever pending.
  useEffect(() => () => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
  }, []);

  // ...but a change made inside that window still has to survive leaving the page, which
  // is exactly when the pending write would otherwise be cancelled and lost.
  useEffect(() => {
    const flush = () => {
      if (resettingRef.current) return;
      saveUserSettings(localStorage, settingsRef.current);
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);
  // The stamina save's throttle, and its flush: a pickup inside the throttle's window has
  // to survive leaving the page as well.
  useEffect(() => {
    const throttle = createSaveThrottle(() => {
      // The same guard as the settings: a write landing between the reset's deletion and
      // the reload would put the save straight back.
      if (resettingRef.current || !AT_HOME) return;
      const progress = staminaProgressRef.current;
      saveStaminaSave(localStorage, staminaScope, { max: progress.max, collected: [...progress.collected] });
    });
    staminaSaveThrottleRef.current = throttle;
    const flush = () => throttle.flush();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      if (staminaSaveThrottleRef.current === throttle) staminaSaveThrottleRef.current = null;
    };
  }, [staminaScope]);
  // The inventory's, the same way, and away from home too.
  useEffect(() => {
    const throttle = createSaveThrottle(() => {
      if (resettingRef.current) return;
      saveInventory(localStorage, inventoryProgressRef.current);
    });
    inventorySaveThrottleRef.current = throttle;
    const flush = () => throttle.flush();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      if (inventorySaveThrottleRef.current === throttle) inventorySaveThrottleRef.current = null;
    };
  }, []);
  // The place save's, the same way.
  useEffect(() => {
    const throttle = createSaveThrottle(() => {
      if (resettingRef.current || !AT_HOME) return;
      savePlaceSave(localStorage, placeScope, placesProgressRef.current);
    });
    placeSaveThrottleRef.current = throttle;
    const flush = () => throttle.flush();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      if (placeSaveThrottleRef.current === throttle) placeSaveThrottleRef.current = null;
    };
  }, [placeScope]);

  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const confirmReset = useCallback(() => {
    resettingRef.current = true;
    const { failed } = resetTerminalVelocityStorage(localStorage);
    if (failed.length > 0) {
      // Persistence is best-effort elsewhere in this app; surfacing a failed deletion
      // here is the one place the backlog asks for it to be reported rather than
      // silently swallowed, since the reset would otherwise look like it worked.
      window.alert(`Could not reset: ${failed.join(', ')}`);
      resettingRef.current = false;
      return;
    }
    window.location.reload();
  }, []);
  /** Whether anything was saved for NEW GAME to erase, read once from what the session
   * loaded: a pickup or a beat in this session is not yet worth starting over from, since
   * the start screen is gone by the time either can happen. */
  const [hasSavedProgress] = useState(() =>
    initialStoryEngine.runtime.flags.size > 0
    || initialStoryEngine.questLog.length > 0
    || storedStaminaSave.collected.length > 0
    // Anything carried but the crowbar every game starts with. Not whether the key exists:
    // the first frame writes the crowbar back for every player, who has nothing to erase.
    || JSON.stringify(initialInventory) !== JSON.stringify(newGameInventory()));
  /** NEW GAME: the progress goes and the page reloads onto a fresh film, under the same
   * guard as the full reset so a throttled write cannot put the save straight back. */
  const startNewGame = useCallback(() => {
    resettingRef.current = true;
    const { failed } = resetTerminalVelocityProgress(localStorage);
    if (failed.length > 0) {
      window.alert(`Could not start a new game: ${failed.join(', ')}`);
      resettingRef.current = false;
      return;
    }
    markStraightToIntro(sessionStorage);
    window.location.reload();
  }, []);

  /** The game as it is now, for a slot or the autosave, or null before there is a runtime.
   * The story and stamina are the same state their running saves write; the place is
   * wherever the player is, aboard anything or not. */
  const snapshotGame = useCallback((): SavedGame | null => {
    const runtime = runtimeRef.current;
    if (!runtime) return null;
    // Away from home the running collection is the session's own, in another frame; the
    // slot keeps home's as it stands, the same as the running save does.
    const progress = AT_HOME ? staminaProgressRef.current : loadStaminaSave(localStorage, staminaScope);
    const game: SavedGame = {
      savedAt: Date.now(),
      area,
      place: runtime.getPlayerLngLat(),
      timeOfDay: settingsRef.current.timeOfDay,
      story: serializeStoryEngine(storyEngineRef.current),
      stamina: { max: progress.max, collected: [...progress.collected], ...staminaScope },
      places: { origin: placeScope.origin, places: AT_HOME ? { ...placesProgressRef.current } : loadPlaceSave(localStorage, placeScope) },
      // As the runtime last reported it, not as last written: the write is throttled.
      inventory: inventoryProgressRef.current,
    };
    return game;
  }, [area, staminaScope, placeScope]);
  /** Saves the game as it is now into a slot. */
  const saveGame = useCallback((slot: number) => {
    const game = snapshotGame();
    if (!game) return false;
    if (!writeSaveSlot(localStorage, staminaScope, slot, game)) {
      window.alert('Could not save: the browser refused to store it.');
      return false;
    }
    setSaveSlots(loadSaveSlots(localStorage, staminaScope));
    return true;
  }, [snapshotGame, staminaScope]);
  /** Loads a save: it becomes the running progress and the page reloads onto it, under the
   * reset's guard so a throttled write of the game being left cannot overwrite it, nor the
   * autosave on leaving the page overwrite the autosave being loaded. */
  const loadSavedGame = useCallback((game: SavedGame) => {
    resettingRef.current = true;
    if (!prepareLoad(localStorage, staminaScope, game)) {
      window.alert('Could not load: the browser refused to store the save.');
      resettingRef.current = false;
      return;
    }
    window.location.reload();
  }, [staminaScope]);
  const loadGame = useCallback((slot: number) => {
    const game = saveSlots[slot];
    if (game) loadSavedGame(game);
  }, [saveSlots, loadSavedGame]);
  const loadAutosaveGame = useCallback(() => {
    if (autosave) loadSavedGame(autosave);
  }, [autosave, loadSavedGame]);
  /** Read by the autosave's timer and page listeners, which outlive a render: the snapshot
   * closes over the area name, and restarting the timer on every new area would put the
   * next autosave off for as long as the player kept crossing districts. */
  const snapshotGameRef = useRef(snapshotGame);
  useEffect(() => { snapshotGameRef.current = snapshotGame; }, [snapshotGame]);
  /** Playing, as the autosave means it: past the title, with the world up, the opening
   * film let go and a load's resume done. Before that the place is the title's backdrop,
   * the bus's seat or the spawn a resume is about to move the player off, and a save of it
   * would put the player somewhere they never stood. */
  const autosaving = !titleOpen && !resume && worldShown && !openingHeld;
  useEffect(() => {
    if (!autosaving) return;
    const save = (show: boolean) => {
      if (resettingRef.current) return;
      const game = snapshotGameRef.current();
      // A refused write keeps showing the last autosave that was written, which is still
      // the one a load would get.
      if (game && writeAutosave(localStorage, game) && show) setAutosave(game);
    };
    const timer = window.setInterval(() => save(true), AUTOSAVE_INTERVAL_MS);
    // A hidden tab is the last moment a mobile browser promises, since it may be killed
    // there without a pagehide; as the page goes, there is no menu left to show it in.
    const onHidden = () => { if (document.visibilityState === 'hidden') save(true); };
    const onPageHide = () => save(false);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [autosaving]);
  useEffect(() => { clearResume(localStorage); }, []);
  /** A load's resume, once the first world is up: to the saved place, on foot, with no
   * intro (the ride is held back, see deferOpeningRide). Retried for a moment, since the
   * world can be shown a frame before the player stands in it. A far jump's resume names
   * the vehicle it was made in, parked and boarded once the player is down, as MAP's
   * starts do. */
  useEffect(() => {
    if (!worldShown || !resume) return;
    let tries = 0;
    let timer: number | null = null;
    const attempt = () => {
      timer = null;
      const runtime = runtimeRef.current;
      if (runtime?.teleportTo(resume.place.lng, resume.place.lat)) {
        if (resume.vehicle) void runtime.boardNewVehicle(resume.vehicle);
        setResume(null);
        return;
      }
      tries += 1;
      if (tries < RESUME_TRIES) timer = window.setTimeout(attempt, RESUME_RETRY_MS);
      // Out of tries the player stays at the start, on foot, which is still a game.
      else setResume(null);
    };
    attempt();
    return () => { if (timer !== null) window.clearTimeout(timer); };
  }, [worldShown, resume]);

  /** What makes this session's days and weather its own, and how many days it has run. */
  const [skySeed] = useState(() => Math.floor(Math.random() * 0x1_0000_0000));
  const skyDayRef = useRef(0);
  const skyHourRef = useRef(timeOfDay);
  const weather = settings.weather;
  useEffect(() => {
    runtimeRef.current?.setWeather({ choice: weather, seed: skySeed, day: skyDayRef.current });
  }, [weather, skySeed]);
  useEffect(() => {
    // The running clock wraps at midnight and says nothing of it. A slider dragged from
    // evening to morning stops the clock, so it stays in its day.
    if (settingsRef.current.autoTimeOfDay && skyHourRef.current - timeOfDay > 12) {
      skyDayRef.current += 1;
      runtimeRef.current?.setWeather({ choice: settingsRef.current.weather, seed: skySeed, day: skyDayRef.current });
    }
    skyHourRef.current = timeOfDay;
    runtimeRef.current?.setTimeOfDay(timeOfDay);
  }, [timeOfDay, skySeed]);
  useEffect(() => { runtimeRef.current?.setCameraMode(cameraMode); }, [cameraMode]);
  useEffect(() => { runtimeRef.current?.setCameraSettings(camera); }, [camera]);
  useEffect(() => { runtimeRef.current?.setBlobControlScheme(blobControlScheme); }, [blobControlScheme]);
  useEffect(() => { runtimeRef.current?.setCharacter(settings.character); }, [settings.character]);
  const chooseCharacter = useCallback((character: CharacterId) => updateSettings({ character }), [updateSettings]);
  useEffect(() => { runtimeRef.current?.setEnemies(settings.enemies); }, [settings.enemies]);
  const toggleEnemies = useCallback(() => {
    setSettings((current) => ({ ...current, enemies: !current.enemies }));
  }, []);

  /**
   * Steps the clock rather than animating it per frame: a half-second step is at most a
   * minute of sky (see timeOfDayPace), far below what reads as a jump, and it keeps the
   * whole HUD from re-rendering, and the sun's shadows from being drawn again, sixty times
   * a second.
   */
  useEffect(() => {
    if (!settings.autoTimeOfDay || !worldShown) return;
    const stepMs = 500;
    const timer = window.setInterval(
      () => setSettings((current) => ({
        ...current,
        timeOfDay: advanceTimeOfDay(
          current.timeOfDay, stepMs / 1000, weather === 'changing' ? dayCharacter(skySeed, skyDayRef.current).pace : undefined,
        ),
      })),
      stepMs,
    );
    return () => window.clearInterval(timer);
  }, [settings.autoTimeOfDay, worldShown, weather, skySeed]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (isTextEntryTarget(event.target) || isShortcutChord(event)) return;
      if (event.repeat) return;
      const key = event.key.toLowerCase();
      if (key === 'p' && devMode) updateSettings({ showDevPerf: !showDevPerfRef.current });
      if (key === 'z') toggleAll();
      if (key === 'o') {
        setInspectorEnabled((enabled) => !enabled);
      }
      if (event.key === 'Escape') {
        setInspectorEnabled(false);
        setPhoneOpen(false);
        return;
      }
      if (key === 'b') {
        if (modeRef.current === 'bus') {
          // No setMode here: stopBusRide brings the bus in and sets the player down,
          // which fires onMode — the single path that updates the mirror, for both
          // an early exit and a natural arrival.
          runtimeRef.current?.stopBusRide();
          return;
        }
        toggleOverlay('bus');
      }
      // Get in or out of the car. A no-op in the bus, or on foot out of range — the
      // runtime owns that test and answers by (not) firing onMode.
      // Skipped in freecam: there is no body there to get in or out with, only a camera
      // detached from it.
      if (key === 'e' && cameraModeRef.current !== 'freecam') runtimeRef.current?.toggleVehicle();
      // G swaps between the pill and the blob character, in place. A no-op outside
      // foot/blob (the runtime owns that test, same as E does for the car).
      if (key === 'g') runtimeRef.current?.toggleBlobForm();
      // V swaps the blob's own input scheme between this project's usual direct WASD
      // mapping and blobby's camera-relative click-to-move (see playerInput.ts's
      // BlobControlScheme). Persisted like the camera mode; only meaningful in blob
      // mode, but harmless to press anywhere else.
      if (key === 'v' && modeRef.current === 'blob') toggleBlobControlSchemeRef.current();
      // C walks the whole camera list in order rather than flipping between freecam and
      // whatever you were in before — every view is now reachable from the keyboard, and
      // freecam is simply the last stop on the way round. C is this and nothing else:
      // the held keys are playerInput's keyboardToInput, and crouch moved off C to X
      // because sharing it stepped the camera on every crouch.
      if (key === 'c') chooseCameraRef.current(nextCameraMode(cameraModeRef.current));
      // N opens the vehicle spawn menu, gta11's vehicles and the car.
      if (key === 'n') toggleOverlay('vehicles');
      // I is the inventory, in any mode: a drink can be had on the bus.
      if (key === 'i') toggleOverlay('inventory');
      // M is the radio's switch, comma and period its dial.
      if (key === 'm') toggleRadio();
      if (key === ',') turnRadioDial(-1);
      if (key === '.') turnRadioDial(1);
      // The phone. T opens and closes it; F works the torch whether or not it is open,
      // because fumbling a menu open to find a light is exactly what you do not want to
      // be doing on an unlit street.
      if (key === 't' && hasPhoneRef.current) setPhoneOpen((open) => !open);
      if (key === 'f' && hasPhoneRef.current) setFlashlight((on) => !on);
      // 1, 2, 3: crowbar, pistol, shotgun, or put away the one in hand. On foot only, which
      // also keeps them off the driver's 1 and 2 (DriverDialogue), asked aboard the bus.
      if ((key === '1' || key === '2' || key === '3') && modeRef.current === 'foot') {
        runtimeRef.current?.selectWeapon(WEAPON_ORDER[Number(key) - 1]);
      }
      // L: switches the active vehicle's headlights off or on.
      if (key === 'l') runtimeRef.current?.toggleHeadlights();
      // U: auto drive / autopilot destination picker when in a controllable vehicle, or
      // disengage immediately when already active.
      if (key === 'u') {
        if (autoDriveRef.current) {
          runtimeRef.current?.stopAutoDrive();
          return;
        }
        const currentMode = modeRef.current;
        if (currentMode === 'car' || currentMode === 'horse' || currentMode === 'vehicle') {
          setBusStart(runtimeRef.current?.getPlayerLngLat() ?? WORLD_ORIGIN);
          toggleOverlay('autodrive');
        }
      }
      // K: enemies on or off, as the setting does; saved with it.
      if (key === 'k') setSettings((current) => ({ ...current, enemies: !current.enemies }));
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [devMode, toggleAll, toggleOverlay, toggleRadio, turnRadioDial, updateSettings]);

  useEffect(() => { cameraModeRef.current = cameraMode; }, [cameraMode]);
  useEffect(() => { blobControlSchemeRef.current = blobControlScheme; }, [blobControlScheme]);
  useEffect(() => { showDevPerfRef.current = showDevPerf; }, [showDevPerf]);
  useEffect(() => {
    runtimeRef.current?.setInspectorEnabled(inspectorEnabled);
  }, [inspectorEnabled]);
  useEffect(() => {
    if (activeOverlay !== 'inventory') return;
    const here = runtimeRef.current?.getPlayerLngLat();
    if (here) setPlayerLngLat(here);
  }, [activeOverlay]);
  useEffect(() => {
    // The title screen too: nothing holds the player behind it now the intro waits for
    // NEW GAME, and a key meant for the menu walked them off the kerb.
    runtimeRef.current?.setInputPaused(activeOverlay !== null || (titleOpen && !resume));
  }, [activeOverlay, titleOpen, resume]);

  const updateRenderOptions = (next: RenderOptions) => {
    setRenderOptions(next);
    saveRenderOptions(localStorage, next);
    runtimeRef.current?.setRenderOptions(next);
  };

  // The runtime call happens in the effect that watches settings.cameraMode, so this is
  // only the state change — and the same path serves the panel, the C key and touch.
  const chooseCamera = useCallback(
    (next: CameraMode) => updateSettings({ cameraMode: next }),
    [updateSettings],
  );
  useEffect(() => { chooseCameraRef.current = chooseCamera; }, [chooseCamera]);
  /** The wake-up, from the WAKE UP button or X: chase, picked the way the camera panel picks
   * it, which is what ends the film's hold (openingCinematic.ts). The rider then gets up
   * by themselves some seconds after the camera has come in (openingSeat.ts). */
  const wakeUp = useCallback(() => chooseCamera(OPENING_RELEASE_CAMERA), [chooseCamera]);

  /** NEW GAME with nothing to erase: the bus intro, which nothing else plays. It leaves from
   * Nacka and the title's world is Djurgården's, so the page reloads into it. Not for a room,
   * which has no intro and starts where the title is, nor back on the title from the
   * intro's own TITLE SCREEN, where the film is already holding: back to it. */
  const startIntro = useCallback(() => {
    if (!openingHeldRef.current && !multiplayerSessionRef.current && markStraightToIntro(sessionStorage)) {
      window.location.reload();
      return;
    }
    if (!(openingHeldRef.current || runtimeRef.current?.startOpeningRide())) return;
    setTitleOpen(false);
    beginNewGame();
  }, [beginNewGame]);

  /**
   * A jump to a place too far from WORLD_ORIGIN for this page's frame to hold it
   * (worldOrigin.ts): the place is left as a resume, at the hour it is now and with the
   * vehicle to arrive in, and the page reloads to play from an origin there. The story is
   * saved as it changes and the settings and stamina flush on pagehide, so nothing but the
   * world in memory is left behind. False, having done nothing, when storage refuses it.
   */
  const jumpFar = useCallback((place: LngLat, vehicle: GtaVehicleKind | null): boolean => {
    const resume = {
      place: { lng: place.lng, lat: place.lat },
      timeOfDay: settingsRef.current.timeOfDay,
      ...(vehicle ? { vehicle } : {}),
    };
    if (!writeResume(localStorage, resume)) {
      window.alert('Could not go there: the browser refused to store where to.');
      return false;
    }
    window.location.reload();
    return true;
  }, []);

  /**
   * MAP's start: at `place` (or where the player already is, the start, for null), on foot,
   * at the wheel or in the air, with no intro. From the title the player is on foot at the
   * start; from the intro's TITLE SCREEN they are on the bus, which is left first.
   */
  const startAt = useCallback((place: { lng: number; lat: number } | null, startMode: StartMode): boolean => {
    const runtime = runtimeRef.current;
    if (!runtime) return false;
    const vehicle = START_MODE_VEHICLE[startMode];
    // Too far for this page's frame: the next page starts there, and the bus behind the
    // title goes with this one.
    if (place && isFarFrom(WORLD_ORIGIN, place)) return jumpFar(place, vehicle);
    // While the film holds, a refusal to leave the bus means stay aboard.
    if (openingHeldRef.current && !runtime.leaveOpeningRide()) return false;
    setTitleOpen(false);
    // Teleported on foot, before any vehicle is parked, so the vehicle is parked there and
    // not left behind at the kerb the player stood at.
    if (place) runtime.teleportTo(place.lng, place.lat);
    if (vehicle) void runtime.boardNewVehicle(vehicle);
    return true;
  }, [jumpFar]);

  /**
   * MULTIPLAYER's road trip: joins `room` (a new code for null) and starts on foot at the
   * start, with no intro and no sedan spawned. Everyone starts at the same spot, so a room is
   * together from the first frame. The room's code is the invite.
   */
  const startRoadTrip = useCallback((room: string | null, name: string) => {
    const code = room ?? randomRoomCode();
    if (!startAt(null, 'foot')) return;
    setPlayerName(name);
    writePlayerName(localStorage, name);
    setMultiplayerRoom(code);
    notify(room ? `ROAD TRIP ${code.toUpperCase()}` : `ROAD TRIP ${code.toUpperCase()}: SHARE THE LINK FROM THE MENU`);
  }, [notify, startAt]);

  // Swaps the blob's input scheme between this project's usual direct WASD mapping and
  // blobby's camera-relative drag-to-move (see playerInput.ts's BlobControlScheme).
  // Persisted like the camera mode, and — like chooseCamera above — one path shared by
  // the V key and the touch button, so the two can never disagree about what a toggle
  // means.
  const toggleBlobControlScheme = useCallback(
    () => updateSettings({ blobControlScheme: blobControlSchemeRef.current === 'blobby' ? 'direct' : 'blobby' }),
    [updateSettings],
  );
  useEffect(() => { toggleBlobControlSchemeRef.current = toggleBlobControlScheme; }, [toggleBlobControlScheme]);

  const toggleInspector = useCallback(() => setInspectorEnabled((enabled) => !enabled), []);
  const cycleCamera = useCallback(
    () => chooseCamera(nextCameraMode(cameraModeRef.current)),
    [chooseCamera],
  );
  /** Dev mode from the settings: remembered, and live at once, with nothing rebuilt for it.
   * The switch lives in the settings panel, so the dev tools dialog it would take away
   * cannot be open at the same time. */
  const toggleDevMode = useCallback(() => {
    const next = !devMode;
    setDevModeEnabled(next);
    setDevMode(next);
    updateSettings({ devMode: next });
  }, [devMode, updateSettings]);
  const handleBusAction = useCallback((trigger?: HTMLElement | null) => {
    if (modeRef.current === "bus") {
      runtimeRef.current?.stopBusRide();
      if (isDevModeEnabled()) pushLog('info', 'bus', 'ride stopped');
    } else {
      // Snapshot where the player is at the moment the planner opens, so the pin
      // it starts from is a fixed point rather than one that drifts on re-render.
      setBusStart(runtimeRef.current?.getPlayerLngLat() ?? WORLD_ORIGIN);
      openOverlay("bus", trigger);
    }
  }, [openOverlay]);
  const handleAutoDriveAction = useCallback((trigger?: HTMLElement | null) => {
    if (autoDriveRef.current) {
      runtimeRef.current?.stopAutoDrive();
      return;
    }
    const currentMode = modeRef.current;
    if (currentMode === 'car' || currentMode === 'horse' || currentMode === 'vehicle') {
      setBusStart(runtimeRef.current?.getPlayerLngLat() ?? WORLD_ORIGIN);
      openOverlay('autodrive', trigger);
    }
  }, [openOverlay]);
  const openMap = useCallback((trigger?: HTMLElement | null) => {
    setMapFriends(runtimeRef.current?.getMultiplayerPeers() ?? []);
    setMapStart(runtimeRef.current?.getPlayerLngLat() ?? WORLD_ORIGIN);
    openOverlay('map', trigger);
  }, [openOverlay]);

  const hintShown = !!hint && (visibility.context || !ZEN_HIDDEN_HINTS.has(hint));
  const hintPrompt = hint ? readHintPrompt(hint) : null;
  /** A hint's button does what its key does: E reaches the runtime as the key would, and B
   * is the bus action, from anywhere aboard. */
  const pressHintKey = useCallback((key: string) => {
    if (key === 'B') handleBusAction();
    else if (key === 'E' && cameraModeRef.current !== 'freecam') runtimeRef.current?.toggleVehicle();
  }, [handleBusAction]);

  const answerDriver = useCallback((choice: DriverChoice) => {
    recordStoryFlags([choice === 'yes' ? 'opening:told-driver-yes' : 'opening:told-driver-no']);
    if (isDevModeEnabled()) pushLog('info', 'bus', `told the driver ${choice}`);
  }, [recordStoryFlags]);
  // Run once "ok" has been said, not at the answer: the driver acknowledges before the bus
  // does anything. "yes" is B, by B's own path: the bus pulls in where it can stop, opens
  // its door and lets the rider off.
  const finishDriverDialogue = useCallback((choice: DriverChoice | null) => {
    runtimeRef.current?.closeDriverDialogue();
    if (choice === 'yes') runtimeRef.current?.stopBusRide();
  }, []);

  /**
   * The runtime answers a request to move the player or bring the car only yes or no. The
   * one reason that is the player's to fix, being aboard the bus, App knows from its own
   * mirror of the mode, which the runtime keeps exact (the ride holds the player for
   * precisely the stretch the mode reads 'bus').
   */
  const refuse = useCallback((action: 'move' | 'random' | 'car' | 'vehicle' | 'horse') => {
    if (modeRef.current === 'bus') notify('GET OFF THE BUS FIRST');
    else if (action === 'horse' && modeRef.current === 'horse') notify('ALREADY ON THE HORSE');
    else if (action === 'horse' && status.phase === 'ready') notify('THE HORSE CANNOT COME HERE NOW');
    else if (action === 'vehicle' && status.phase === 'ready') notify('THAT VEHICLE WOULD NOT LOAD');
    else if (action === 'car' && modeRef.current === 'car') notify('ALREADY IN THE CAR');
    else if (action === 'random' && status.phase === 'ready') notify('NO OPEN PLACE IN REACH');
    else notify('THE WORLD IS STILL LOADING');
  }, [notify, status.phase]);
  /** The multiplayer menu's GO TO: beside a player in the room, by the map's own rules. A
   * place too far for this page's frame reloads onto it; the room follows through the URL. */
  const goToPlayer = useCallback((id: string) => {
    const target = runtimeRef.current?.getMultiplayerPeers().find((peer) => peer.id === id);
    if (!target) {
      notify('THEY ARE NOT SHOWING ON THE MAP YET');
      return;
    }
    if (modeRef.current === 'bus') refuse('move');
    else if (isFarFrom(WORLD_ORIGIN, target)) {
      if (jumpFar(target, modeRef.current === 'vehicle' ? vehicleKind : null)) return;
    } else if (!runtimeRef.current?.teleportTo(target.lng, target.lat)) refuse('move');
    else notify(`WENT TO ${target.name.toUpperCase()}`);
    closeOverlay();
  }, [closeOverlay, jumpFar, notify, refuse, vehicleKind]);
  const spawnCar = useCallback(() => {
    const runtime = runtimeRef.current;
    if (runtime && !runtime.spawnCar()) refuse('car');
  }, [refuse]);
  const clearVehicles = useCallback(() => {
    const removed = runtimeRef.current?.clearVehicles() ?? 0;
    closeOverlay();
    notify(removed ? `${removed} VEHICLE${removed === 1 ? '' : 'S'} REMOVED` : 'NOTHING TO REMOVE');
  }, [closeOverlay, notify]);
  const spawnVehicle = useCallback((kind: GtaVehicleKind, modelIndex?: number) => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    closeOverlay();
    void runtime.spawnVehicle(kind, modelIndex).then((spawned) => {
      if (!spawned) refuse('vehicle');
      else if (isDevModeEnabled()) pushLog('info', 'vehicles', `${GTA_VEHICLES[kind].label} spawned`);
    });
  }, [closeOverlay, refuse]);
  const summonHorse = useCallback(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    closeOverlay();
    void runtime.summonHorse().then((summoned) => {
      if (!summoned) refuse('horse');
    });
  }, [closeOverlay, refuse]);
  const spawnRandomPlace = useCallback(() => {
    const runtime = runtimeRef.current;
    if (runtime && !runtime.spawnRandomPlace()) refuse('random');
  }, [refuse]);
  /** The legend's chips press the same paths as their keys, so a click and a key press
   * can never mean different things. */
  const legendActions = useMemo(() => ({
    onInteract: () => {
      if (cameraModeRef.current !== 'freecam') runtimeRef.current?.toggleVehicle();
    },
    onBus: () => handleBusAction(),
    onCamera: cycleCamera,
    onSpawn: () => toggleOverlay('vehicles'),
    onBlobForm: () => runtimeRef.current?.toggleBlobForm(),
    onBlobScheme: toggleBlobControlScheme,
    onHideHud: toggleAll,
    onEnemies: toggleEnemies,
    onInventory: () => toggleOverlay('inventory'),
    onHeadlights: () => runtimeRef.current?.toggleHeadlights(),
    onAutoDrive: () => handleAutoDriveAction(),
    onRadio: toggleRadio,
  }), [cycleCamera, handleAutoDriveAction, handleBusAction, toggleAll, toggleBlobControlScheme, toggleOverlay, toggleEnemies, toggleRadio]);

  /** The title screen (or its map, or its settings) is what the player is looking at. */
  const onTitle = titleOpen && !resume;

  return (
    <main className={cameraMode === 'cinematic' ? 'terminalvelocity-shell is-cinematic' : 'terminalvelocity-shell'}>
      <div
        ref={hostRef}
        data-testid="three-world"
        className="three-world"
        onPointerMove={(event) => {
          // A finger on the view is looking round, not pointing: there the middle is read.
          // Kept with the inspector away too, so it opens on what the mouse is already on.
          if (event.pointerType !== 'touch') {
            runtimeRef.current?.setInspectorPointer(event.clientX, event.clientY);
            setInspectorPointed(true);
          }
          if (mode === 'blob' && event.buttons !== 0) {
            runtimeRef.current?.setBlobPointer(event.clientX, event.clientY);
          }
          // gta11 with pointer lock off: drag the view to look around.
          const drag = lookDragRef.current;
          if (drag && drag.id === event.pointerId) {
            runtimeRef.current?.addLookDelta(event.clientX - drag.x, event.clientY - drag.y);
            drag.x = event.clientX;
            drag.y = event.clientY;
          }
        }}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          // Where the press began: lookDragRef's own point follows the drag.
          inspectPressRef.current = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
          // The blob is moved by dragging the view, so for it a drag is not a look.
          if (mode === 'blob') {
            runtimeRef.current?.setBlobPointer(event.clientX, event.clientY);
            return;
          }
          // On foot the left button is the trigger as well as the look drag: held, it fires
          // with whatever is in hand while the drag aims. The runtime ignores it unarmed.
          // With the inspector out a click is a question, never a shot.
          if (mode === 'foot' && event.button === 0 && !inspectorEnabled) runtimeRef.current?.setTrigger(true);
          lookDragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onPointerUp={(event) => {
          const pressed = inspectPressRef.current;
          if (inspectorEnabled && pressed && isTap(pressed, event)) runtimeRef.current?.holdInspection(event.clientX, event.clientY);
          inspectPressRef.current = null;
          lookDragRef.current = null;
          runtimeRef.current?.releaseBlobPointer();
          runtimeRef.current?.setTrigger(false);
        }}
        onPointerCancel={() => {
          lookDragRef.current = null;
          runtimeRef.current?.releaseBlobPointer();
          runtimeRef.current?.setTrigger(false);
        }}
        onLostPointerCapture={() => {
          lookDragRef.current = null;
          runtimeRef.current?.releaseBlobPointer();
          runtimeRef.current?.setTrigger(false);
        }}
        onContextMenu={(event) => event.preventDefault()}
      />
      {/* Always mounted, so the bars slide out again when the mode changes rather than
          vanishing; directly after the canvas, so every HUD element paints over them. */}
      <div
        className={openingHeld || openingLeaving ? 'cinematic-letterbox is-opening' : 'cinematic-letterbox'}
        data-testid="cinematic-letterbox"
        aria-hidden="true"
      />
      {/* The opening comes up out of black: the veil is opaque under the loading curtain and
          lifts, slowly, once the first world is revealed. The mood darkens the film at its
          edges for as long as it holds, and lifts with the hand-over to the cabin. Both are
          always mounted, so each fades rather than vanishing; neither takes a pointer. */}
      <div
        className={worldShown || onTitle || status.groundShown ? 'opening-veil is-lifted' : 'opening-veil'}
        data-testid="opening-veil"
        aria-hidden="true"
      />
      <div
        className={`new-game-veil is-${newGameVeil}`}
        data-testid="new-game-veil"
        aria-hidden="true"
        onTransitionEnd={() => setNewGameVeil((current) => (current === 'fading' ? 'idle' : current))}
      />
      <div
        className={!worldShown || openingHeld ? 'opening-mood' : 'opening-mood is-lifted'}
        data-testid="opening-mood"
        aria-hidden="true"
      />
      {/* Fullscreen, in the top-left corner from the first frame of the loading screen
          onwards and never moved: above the curtain, so it can be pressed while the world
          loads, and faint until pointed at. Before the readout in the DOM, so the readout
          can step aside for it in CSS. A click on it is the user gesture the Fullscreen
          API insists on. */}
      {fullscreenSupported ? (
        <button
          type="button"
          className="corner-button corner-fullscreen"
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
          aria-pressed={isFullscreen}
          title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          onClick={(event) => {
            event.currentTarget.blur();
            toggleFullscreen();
          }}
        >
          <Icon name={isFullscreen ? 'fullscreen-exit' : 'fullscreen'} size={18} />
        </button>
      ) : null}
      {visibility.status ? <HudReadout speed={speed} fps={fps} qualityScale={qualityScale} status={status} /> : null}
      {/* Not gated on HUD visibility, which boots hidden: on a phone, where the frame rate is
          most in doubt, nobody would find it. Its own switch turns it off. */}
      {!visibility.status && settings.showFrameRate && !onTitle && worldShown ? (
        <div className="hud-readout" aria-label="Frame rate"><FrameRate fps={fps} qualityScale={qualityScale} /></div>
      ) : null}
      <div className="sr-only" aria-live="polite">{status.message}</div>
      {/* The title screen is the app's first sight, with no loading screen in front of it
          (WorldLoading's quiet curtain): it says the city is still loading itself. */}
      <WorldLoading status={status} quiet={onTitle} onRetry={() => runtimeRef.current?.retryWorldLoad()} />
      {/* A dark ground under the title and its map, over the canvas: dark until the world's
          own ground is in, then sheer, so the city is seen building itself up behind the menu
          and stays there, dimmed, once it has. */}
      <div
        className={`title-backdrop${onTitle ? '' : ' is-gone'}${status.groundShown || worldShown || status.phase === 'ready' ? ' is-sheer' : ''}${activeOverlay ? ' is-under-panel' : ''}`}
        data-testid="title-backdrop"
        aria-hidden="true"
      />
      {visibility.actions ? (
        <HudActions
          inspectorEnabled={inspectorEnabled}
          onWorld={(trigger) => openOverlay('world', trigger)}
          devMode={devMode}
          onDev={(trigger) => openOverlay('dev', trigger)}
          onMap={openMap}
          onBus={handleBusAction}
          onInspector={() => setInspectorEnabled((enabled) => !enabled)}
          onRandomPlace={spawnRandomPlace}
          onSpawnVehicle={(trigger) => toggleOverlay('vehicles', trigger)}
          hasPhone={hasPhone}
          phoneOpen={phoneOpen}
          phoneUnread={unreadCount(inbox)}
          onPhone={() => setPhoneOpen((open) => !open)}
        />
      ) : null}

      {/* Over the opening film there is the WAKE UP prompt below (or X, unadvertised) and the
          dim fullscreen symbol in the top left, there for whoever wants it and easy to ignore.
          Fullscreen is its own choice rather than a side effect of starting: taking the
          screen unasked surprised people on a desktop. The top-right corner holds the game
          menu, which waits for the film to be over. */}
      <div className="corner-buttons">
        {openingHeld || onTitle ? null : (
          <>
            <button
              type="button"
              className="corner-button corner-inventory"
              aria-label="Inventory"
              aria-expanded={activeOverlay === 'inventory'}
              aria-keyshortcuts="I"
              title="Inventory (I)"
              onClick={(event) => toggleOverlay('inventory', event.currentTarget)}
            >
              <Icon name="backpack" size={19} />
            </button>
            <button
              ref={menuButtonRef}
              type="button"
              className="corner-button corner-menu"
              aria-label="Menu"
              aria-expanded={activeOverlay === 'hud'}
              title="Menu"
              onClick={(event) => toggleOverlay('hud', event.currentTarget)}
            >
              <Icon name={activeOverlay === 'hud' ? 'close' : 'menu'} size={20} />
              {hasPhone && unreadCount(inbox) > 0 && activeOverlay !== 'hud' ? <span className="corner-dot" aria-hidden="true" /> : null}
            </button>
          </>
        )}
      </div>
      {onTitle && activeOverlay !== 'world' && !titleMapOpen ? (
        <TitleScreen
          ready={openingHeld || worldShown}
          // A new game that reloads has no use for the world behind the title.
          newGameReady={openingHeld || worldShown || hasSavedProgress || !multiplayerRoom}
          onNewGame={hasSavedProgress ? startNewGame : startIntro}
          saveSlots={saveSlots}
          onLoadGame={loadGame}
          autosave={autosave}
          onLoadAutosave={loadAutosaveGame}
          onPickOnMap={() => setTitleMapOpen(true)}
          onSettings={(trigger) => openOverlay('world', trigger)}
          onRoadTrip={startRoadTrip}
          playerName={playerName}
          inviteRoom={roomFromSearch(window.location.search)}
        />
      ) : null}

      {/* WAKE UP, over the opening film once the title is gone: a PS2 prompt in the look of the
          driver's dialogue box, coming up a few seconds in so the film is seen first. Pressing
          it (or X) hands the camera over to the rider, slowly; they get up by themselves a few
          seconds after it has arrived. */}
      {openingHeld && !titleOpen && !resume ? (
        <div className="ps2-prompt wake-up" role="group" aria-label="Wake up">
          <button
            type="button"
            className="ps2-prompt-button"
            aria-keyshortcuts="X"
            onClick={(event) => {
              event.currentTarget.blur();
              wakeUp();
            }}
          >
            <span className="ps2-prompt-cursor" aria-hidden="true">{'\u25B8'}</span>
            <span>WAKE UP</span>
            <kbd aria-hidden="true">X</kbd>
          </button>
        </div>
      ) : null}

      {/* Floated over the car or horse in reach by the runtime itself, which shows, hides,
          labels and places it every frame (setEnterButton); it writes the word into the
          [data-floating-label] span and leaves the symbol and the key alone. Shown in zen
          mode too: it is the one way to get in without knowing E. Blurred after the click
          so Space or Enter afterwards does not press it again from off screen. */}
      <button
        ref={enterButtonRef}
        type="button"
        className="vehicle-enter floating-action"
        aria-keyshortcuts="E"
        hidden
        onClick={(event) => {
          event.currentTarget.blur();
          runtimeRef.current?.toggleVehicle();
        }}
      >
        <Icon name="door-in" size={16} />
        <span data-floating-label="">ENTER</span>
        <kbd aria-hidden="true">E</kbd>
      </button>
      {/* Floated on the bus door by the runtime while the rider stands near it
          (busExit.ts), the same way as ENTER and in the same colour, since it is the same
          kind of thing: the one press that takes you through the door in front of you. E
          does it from the keyboard there, and B from anywhere in the bus. */}
      <button
        ref={exitBusButtonRef}
        type="button"
        className="bus-exit floating-action"
        aria-keyshortcuts="E"
        hidden
        onClick={(event) => {
          event.currentTarget.blur();
          handleBusAction();
        }}
      >
        <Icon name="door-out" size={16} />
        <span data-floating-label="">GET OFF</span>
        <kbd aria-hidden="true">E</kbd>
      </button>
      {/* Floated over the bus driver by the runtime while the rider is close enough to talk
          (busDriver.ts), the same way as GET OFF on the door: aboard, the touch controls
          carry no action buttons, so what can be done is a button on the thing it is done
          to. Its key is E, which talks there. */}
      <button
        ref={talkButtonRef}
        type="button"
        className="bus-talk floating-action"
        aria-keyshortcuts="E"
        hidden
        onClick={(event) => {
          event.currentTarget.blur();
          runtimeRef.current?.toggleVehicle();
        }}
      >
        <Icon name="talk" size={16} />
        <span data-floating-label="">TALK</span>
        <kbd aria-hidden="true">E</kbd>
      </button>

      {/* The hint as the runtime words it, announced whole either way. Drawn as text only
          when it says what is happening; a key to press is the button below instead, and a
          press a floating button already offers is not drawn twice (hintPrompt.ts). */}
      <div className={hintShown && hintPrompt?.kind === 'status' ? 'action-hint' : 'sr-only'} aria-live="polite">
        {hint ?? ''}
      </div>
      {hintShown && hintPrompt?.kind === 'press' ? (
        <button
          type="button"
          className="action-hint action-prompt"
          aria-keyshortcuts={hintPrompt.key}
          onClick={(event) => {
            event.currentTarget.blur();
            pressHintKey(hintPrompt.key);
          }}
        >
          <kbd aria-hidden="true">{hintPrompt.key}</kbd>
          <span>{hintPrompt.label}</span>
        </button>
      ) : null}

      {visibility.controls ? (
        <ControlLegend
          mode={mode}
          cameraMode={cameraMode}
          vehicleKind={vehicleKind}
          blobControlScheme={blobControlScheme}
          footInteract={FOOT_INTERACT_LABEL}
          actions={legendActions}
          weapon={combat?.weapon ?? null}
          enemiesOn={settings.enemies}
          headlightsOn={headlightsOn}
          autoDriveOn={autoDriveOn}
          radioStation={radioOn ? RADIO_STATIONS[settings.radioStation].name : null}
        />
      ) : null}

      {visibility.context && <HudAnnounce area={area} />}
      <HudPlaceTags ref={placeTagsRef} shown={visibility.context && showNearby} />
      {/* Not gated either: a line is said in answer to the player's own press (E · LISTEN,
          E · SEARCH THE SHELVES), and in zen mode, the default, the press answered nothing. */}
      <HudSpeech speech={speech} />

      {/* Not gated on HUD visibility: the player asked for this conversation, and hiding
          the HUD is about chrome, not about what is happening. */}
      {driverDialogueOpen ? <DriverDialogue onChoose={answerDriver} onFinish={finishDriverDialogue} /> : null}

      {/* Not gated on HUD visibility either, which boots hidden: a player curled up and
          going up a wall has to see how much climb is left. It shows only while it says
          something (see StaminaHud). */}
      <StaminaHud reading={stamina} pickup={pickup} />
      {/* Shown only while there is a fight (see CombatHud); not gated on HUD visibility for
          the stamina meter's reason. */}
      <CombatHud reading={combat} />

      {/* An answer to something the player just pressed, so not gated on HUD visibility. */}
      <HudNotice notice={notice} />

      {/* The arrival is deliberately not gated on HUD visibility: it is the message
          itself, briefly, and hiding the HUD is about chrome rather than about events.
          It is suppressed while the phone is open, where you are already reading it. */}
      <PhoneToast message={hasPhone && !phoneOpen && settings.showSmsToast ? arrival : null} />
      <Phone
        open={phoneOpen}
        inbox={inbox}
        notes={questLog}
        flashlight={flashlight}
        timeOfDay={timeOfDay}
        position={playerAt}
        onClose={() => setPhoneOpen(false)}
        onToggleFlashlight={() => setFlashlight((on) => !on)}
        onRead={(id) => setInbox((current) => markRead(current, id))}
        onSend={handleSendPreset}
      />

      {visibility.status ? (
        <TimeOfDayBar
          hours={timeOfDay}
          auto={settings.autoTimeOfDay}
          onChange={(next) => updateSettings({ timeOfDay: next, autoTimeOfDay: false })}
          onToggleAuto={() => updateSettings({ autoTimeOfDay: !settings.autoTimeOfDay })}
        />
      ) : null}

      {activeOverlay === 'world' && (
        <section ref={worldDialogRef} className="world-panel" role="dialog" aria-modal="true" aria-label="World settings panel">
          <div className="panel-heading">
            <div><small>SETTINGS</small><h2>World &amp; camera</h2></div>
            <button onClick={closeOverlay} aria-label="Close world settings"><Icon name="close" size={18} /></button>
          </div>
          <p className="setting-legend">
            <span><ImpactBars impact="low" />small</span>
            <span><ImpactBars impact="medium" />medium</span>
            <span><ImpactBars impact="high" />large</span>
            <small>How much a setting affects the speed of the game. Press the symbol beside one to read more. The figures come from a test computer, so your device will differ.</small>
          </p>
          <h3 className="render-section-title"><Icon name="camera" size={12} />Camera</h3>
          <SettingRow info="cameraMode" label="Camera mode">
            <div className="camera-switch" role="group" aria-label="Camera mode">
              {CAMERA_MODES.map((value) => (
                <button
                  key={value}
                  aria-pressed={cameraMode === value}
                  onClick={() => chooseCamera(value)}
                >
                  {CAMERA_LABELS[value]}
                </button>
              ))}
            </div>
          </SettingRow>
          <div className="render-options">
            {/* One dial per row, each a transform on whichever body rig is active — see
                cameraSettings.ts for why these are relative rather than absolute metres.
                Each input spreads its own bounds, so a slider cannot offer a value
                normalizeCameraSettings would clamp away. */}
            <SettingRow info="cameraDistance" label="Distance">
              <label className="render-slider">
                <span>Distance</span>
                <input
                  type="range"
                  aria-label="Camera distance"
                  {...CAMERA_SETTING_BOUNDS.distance}
                  value={camera.distance}
                  onChange={(event) => updateCamera({ distance: Number(event.target.value) })}
                />
                <output>{camera.distance.toFixed(2)}x</output>
              </label>
            </SettingRow>
            <SettingRow info="cameraPitch" label="Pitch">
              <label className="render-slider">
                <span>Pitch</span>
                <input
                  type="range"
                  aria-label="Camera pitch"
                  {...CAMERA_SETTING_BOUNDS.pitch}
                  value={camera.pitch}
                  onChange={(event) => updateCamera({ pitch: Number(event.target.value) })}
                />
                <output>{camera.pitch > 0 ? `+${camera.pitch}` : camera.pitch}&deg;</output>
              </label>
            </SettingRow>
            <SettingRow info="cameraResponse" label="Response">
              <label className="render-slider">
                <span>Response</span>
                <input
                  type="range"
                  aria-label="Camera responsiveness"
                  {...CAMERA_SETTING_BOUNDS.responsiveness}
                  value={camera.responsiveness}
                  onChange={(event) => updateCamera({ responsiveness: Number(event.target.value) })}
                />
                <output>{Math.round(camera.responsiveness * 100)}%</output>
              </label>
            </SettingRow>
            <SettingRow info="cameraFov" label="Field of view">
              <label className="render-slider">
                <span>Field of view</span>
                <input
                  type="range"
                  aria-label="Camera field of view"
                  {...CAMERA_SETTING_BOUNDS.fov}
                  value={camera.fov}
                  onChange={(event) => updateCamera({ fov: Number(event.target.value) })}
                />
                <output>{camera.fov}&deg;</output>
              </label>
            </SettingRow>
            <SettingRow info="cameraSpeedEffects" label="Speed effects">
              <label className="render-slider">
                <span>Speed effects</span>
                <input
                  type="range"
                  aria-label="Camera speed effects"
                  {...CAMERA_SETTING_BOUNDS.speedEffects}
                  value={camera.speedEffects}
                  onChange={(event) => updateCamera({ speedEffects: Number(event.target.value) })}
                />
                <output>{Math.round(camera.speedEffects * 100)}%</output>
              </label>
            </SettingRow>
            <div className="render-option">
              <span>Camera defaults</span>
              <button
                type="button"
                aria-label="Reset camera settings"
                disabled={cameraIsDefault}
                onClick={() => updateCamera(DEFAULT_CAMERA_SETTINGS)}
              >
                Reset
              </button>
            </div>
          </div>
          <h3 className="render-section-title"><Icon name="sun" size={12} />Sky</h3>
          <SettingRow info="autoTimeOfDay" label="Cycle time of day">
            <div className="render-option">
              <span>Cycle time of day</span>
              <button
                role="switch"
                aria-label="Cycle time of day automatically"
                aria-checked={settings.autoTimeOfDay}
                onClick={() => updateSettings({ autoTimeOfDay: !settings.autoTimeOfDay })}
              >
                {settings.autoTimeOfDay ? 'On' : 'Off'}
              </button>
            </div>
          </SettingRow>
          <ChoiceRow info="weather" label="Weather" hint="changing makes every day different" choices={WEATHER_LABELS} columns={4} value={weather} onPick={(next) => updateSettings({ weather: next })} />
          <SettingRow info="timeOfDay" label="Time of day">
            <div className="render-option">
              <span>Time of day</span>
              <span className="time-of-day-readout">{formatClock(timeOfDay)}</span>
            </div>
          </SettingRow>
          <h3 className="render-section-title"><Icon name="pin" size={12} />On screen</h3>
          <SettingRow info="showNearby" label="Nearby areas and POIs">
            <div className="render-option">
              <span>Nearby areas &amp; POIs</span>
              <button role="switch" aria-label="Show nearby information" aria-checked={showNearby} onClick={() => updateSettings({ showNearby: !showNearby })}>{showNearby ? 'On' : 'Off'}</button>
            </div>
          </SettingRow>
          <SettingRow info="showFrameRate" label="Frame rate">
            <div className="render-option">
              <span>Frame rate</span>
              <button role="switch" aria-label="Show frame rate" aria-checked={settings.showFrameRate} onClick={() => updateSettings({ showFrameRate: !settings.showFrameRate })}>{settings.showFrameRate ? 'On' : 'Off'}</button>
            </div>
          </SettingRow>
          <SettingRow info="showSmsToast" label="SMS and message toasts">
            <div className="render-option">
              <span>SMS &amp; message toasts</span>
              <button role="switch" aria-label="Show SMS and message toasts" aria-checked={settings.showSmsToast} onClick={() => updateSettings({ showSmsToast: !settings.showSmsToast })}>{settings.showSmsToast ? 'On' : 'Off'}</button>
            </div>
          </SettingRow>
          <h3 className="render-section-title"><Icon name="gauge" size={12} />Quality</h3>
          <SettingRow info="autoQuality" label="Automatic quality">
            <div className="render-option auto-quality">
              <span>Automatic quality<small>lowers the detail below while the game runs slowly, and raises it again</small></span>
              <button
                role="switch"
                aria-label="Automatic quality"
                aria-checked={renderOptions.autoQuality}
                onClick={() => updateRenderOptions({ ...renderOptions, autoQuality: !renderOptions.autoQuality })}
              >
                {renderOptions.autoQuality ? 'On' : 'Off'}
              </button>
            </div>
          </SettingRow>
          {/* A tier is a preset: pressing one sets every option below it, and changing one
              afterwards shows Custom, which is a state rather than a button to press. */}
          <SettingRow info="quality" label="Render quality">
            <div className="quality-switch" role="group" aria-label="Render quality">
              {QUALITIES.map(({ value, label }) => (
                <button key={value} aria-pressed={renderOptions.quality === value && matchesQualityPreset(renderOptions)}
                  onClick={() => updateRenderOptions(applyQualityPreset(renderOptions, value))}>
                  {label}
                </button>
              ))}
              <button type="button" disabled aria-pressed={!matchesQualityPreset(renderOptions)}>Custom</button>
            </div>
          </SettingRow>
          <div className="render-options">
            {QUALITY_OPTIONS.map(({ key, label }) => (
              <SettingRow info={key} label={label} key={key}>
                <div className="render-option">
                  <span>{label}</span>
                  <button
                    role="switch"
                    aria-label={label}
                    aria-checked={renderOptions[key]}
                    onClick={() => updateRenderOptions({ ...renderOptions, [key]: !renderOptions[key] })}
                  >
                    {renderOptions[key] ? 'On' : 'Off'}
                  </button>
                </div>
              </SettingRow>
            ))}
          </div>
          <h3 className="render-section-title"><Icon name="gauge" size={12} />Graphics</h3>
          <GraphicsOptions renderOptions={renderOptions} onUpdate={updateRenderOptions} />
          <h3 className="render-section-title"><Icon name="camera" size={12} />Look</h3>
          <LookOptions renderOptions={renderOptions} onUpdate={updateRenderOptions} />
          <h3 className="render-section-title"><Icon name="map" size={12} />World</h3>
          <WorldOptions renderOptions={renderOptions} onUpdate={updateRenderOptions} />
          <h3 className="render-section-title"><Icon name="settings" size={12} />Game</h3>
          <SettingRow info="soundEffects" label="Sound effects">
            <div className="render-option">
              <span>Sound effects</span>
              <button
                role="switch"
                aria-label="Sound effects"
                aria-checked={settings.soundEffects}
                onClick={() => updateSettings({ soundEffects: !settings.soundEffects })}
              >
                {settings.soundEffects ? 'On' : 'Off'}
              </button>
            </div>
          </SettingRow>
          <SettingRow info="enemies" label="Enemies">
            <div className="render-option">
              <span>Enemies</span>
              <button role="switch" aria-label="Enemies" aria-checked={settings.enemies} onClick={toggleEnemies}>
                {settings.enemies ? 'On' : 'Off'}
              </button>
            </div>
          </SettingRow>
          <SettingRow info="devMode" label="Developer mode">
            <div className="render-option">
              <span>Developer mode</span>
              <button
                role="switch"
                aria-label="Developer mode"
                aria-checked={devMode}
                onClick={toggleDevMode}
              >
                {devMode ? 'On' : 'Off'}
              </button>
            </div>
          </SettingRow>
          <div className="render-option">
            <span>Reset all settings and restart</span>
            <button type="button" aria-label="Reset all settings and restart" onClick={() => setResetConfirmOpen(true)}>
              Reset
            </button>
          </div>
          {devMode ? (
            <dl className="pipeline-list">
              <div><dt>Map stack</dt><dd>MapLibre / OSM, Mapterhorn elevation</dd></div>
              <div><dt>World state</dt><dd>{status.phase}</dd></div>
              <div><dt>Active source</dt><dd>{source}</dd></div>
            </dl>
          ) : null}
          <p className="world-panel-credit">
            Live OpenStreetMap data via MapLibre vector tiles, decoded into one local world
            that Three.js renders. Ground elevation © Mapterhorn and its sources
            (mapterhorn.com/attribution).
          </p>
        </section>
      )}

      {devMode && activeOverlay === 'dev' && (
        <DevToolsPanel
          renderOptions={renderOptions}
          onUpdateRenderOptions={updateRenderOptions}
          showDevPerf={showDevPerf}
          showDevLog={showDevLog}
          showDevState={showDevState}
          verboseSystemLog={verboseSystemLog}
          onUpdateSettings={updateSettings}
          onSpawnModel={(model) => (
            runtimeRef.current
              ? runtimeRef.current.spawnModel(model)
              : Promise.reject(new Error('world not ready'))
          )}
          onClearSpawnedModels={() => runtimeRef.current?.clearSpawnedModels() ?? 0}
          onTipLastSpawnedModel={() => runtimeRef.current?.tipLastSpawnedModel() ?? null}
          onClose={closeOverlay}
          panelRef={devDialogRef}
        />
      )}

      {devMode && showDevPerf && (
        <DevPerfPanel runtimeRef={runtimeRef} onClose={() => updateSettings({ showDevPerf: false })} />
      )}

      {devMode && showDevLog && (
        <DevGameLogPanel onClose={() => updateSettings({ showDevLog: false })} />
      )}

      {devMode && showDevState && (
        <DevStatePanel
          questLog={questLog}
          storyFlags={storyFlags}
          onClose={() => updateSettings({ showDevState: false })}
        />
      )}

      {resetConfirmOpen && (
        <ResetConfirmDialog onConfirm={confirmReset} onCancel={() => setResetConfirmOpen(false)} />
      )}

      {speedTestOpen ? <SpeedTest runtimeRef={runtimeRef} onClose={() => setSpeedTestOpen(false)} /> : null}

      {activeOverlay === 'inventory' && (
        <InventoryPanel
          inventory={inventory ?? initialInventory}
          drawn={combat?.weapon ?? null}
          inspectorEnabled={inspectorEnabled}
          lngLat={playerLngLat}
          area={area}
          phoneUnread={unreadCount(inbox)}
          onUse={(slot) => runtimeRef.current?.useItem(slot)}
          onDrop={(slot) => runtimeRef.current?.dropItem(slot)}
          onPhone={() => {
            closeOverlay();
            setPhoneOpen(true);
          }}
          onToggleInspector={toggleInspector}
          onClose={closeOverlay}
        />
      )}

      {activeOverlay === 'vehicles' && (
        <VehicleSpawnMenu
          onSpawnCar={() => {
            closeOverlay();
            spawnCar();
          }}
          onSpawnHorse={summonHorse}
          onSpawnVehicle={spawnVehicle}
          onClear={clearVehicles}
          onClose={closeOverlay}
        />
      )}

      {titleMapOpen && titleOpen ? (
        <Suspense fallback={null}>
          <OverMap
            initialLng={STOCKHOLM_CENTER.lng}
            initialLat={STOCKHOLM_CENTER.lat}
            initialZoom={STOCKHOLM_MAP_ZOOM}
            showMarker={false}
            choice={{
              label: 'Start as',
              options: START_MODES,
              value: titleMapMode,
              onChange: (id) => setTitleMapMode(id as StartMode),
            }}
            onSelect={(lng, lat) => {
              // Stays open when the start is refused (the bus will not be left yet).
              if (startAt({ lng, lat }, titleMapMode)) setTitleMapOpen(false);
            }}
            onClose={() => setTitleMapOpen(false)}
          />
        </Suspense>
      ) : null}

      {activeOverlay === 'map' && (
        <Suspense fallback={null}>
          <OverMap
            initialLng={mapStart.lng}
            initialLat={mapStart.lat}
            friends={mapFriends}
            onSelect={(lng, lat) => {
              const runtime = runtimeRef.current;
              if (isFarFrom(WORLD_ORIGIN, { lng, lat })) {
                // The ride holds the player exactly while the mode reads 'bus' (refuse's
                // own reasoning), and a reload would end it as surely as a teleport.
                if (modeRef.current === 'bus') refuse('move');
                else if (jumpFar({ lng, lat }, modeRef.current === 'vehicle' ? vehicleKind : null)) return;
              } else if (runtime && !runtime.teleportTo(lng, lat)) refuse('move');
              else if (isDevModeEnabled()) pushLog('info', 'teleport', `${lng.toFixed(4)}, ${lat.toFixed(4)}`);
              closeOverlay();
            }}
            onClose={closeOverlay}
          />
        </Suspense>
      )}

      {/* Not gated on the HUD's regions: switching the inspector on is asking for it, and
          from the menu in zen mode it used to switch on and show nothing. */}
      {inspectorEnabled && (
        <WorldInspectorPanel
          hit={inspectionHit}
          touchMode={typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches}
          aimed={!inspectorPointed}
          onRelease={() => runtimeRef.current?.releaseInspection()}
          onClose={() => setInspectorEnabled(false)}
        />
      )}

      {activeOverlay === 'bus' && (
        <Suspense fallback={null}>
          <BusOverMap
            // Where the player is, not where the world starts: the planner pins its
            // start there and centers on it. Read once at open — BusOverMap captures
            // it, so driving on with the overlay up cannot move the pin.
            initialLng={busStart.lng}
            initialLat={busStart.lat}
            onGo={(path: LocalPoint[], signalStops) => {
              // Only mirror the ride state when the runtime confirms it began — a
              // start it rejected would otherwise leave the HUD stuck in "EXIT BUS"
              // with no way back, since stopBusRide no-ops when nothing is riding.
              // Nothing to mirror here: the runtime announces the new mode and the
              // seat camera through onMode/onCameraMode, and a failed start it rejects
              // announces neither — so a failed start leaves the HUD exactly as it was.
              runtimeRef.current?.startBusRide(path, signalStops);
              if (isDevModeEnabled()) pushLog('info', 'bus', 'ride requested');
              closeOverlay();
            }}
            onClose={closeOverlay}
          />
        </Suspense>
      )}

      {activeOverlay === 'autodrive' && (
        <Suspense fallback={null}>
          <BusOverMap
            initialLng={busStart.lng}
            initialLat={busStart.lat}
            mode={mode === 'vehicle' && (vehicleKind === 'helicopter' || vehicleKind === 'airplane') ? 'fly' : 'drive'}
            onGo={(path: LocalPoint[], signalStops) => {
              runtimeRef.current?.startAutoDrive(path, signalStops);
              if (isDevModeEnabled()) pushLog('info', 'autodrive', 'route requested');
              closeOverlay();
            }}
            onClose={closeOverlay}
          />
        </Suspense>
      )}

      {activeOverlay === 'hud' ? (
        <GameMenu
          visibility={visibility}
          onRegion={setRegion}
          radio={{
            on: radioOn,
            station: settings.radioStation,
            volume: settings.radioVolume,
            title: radioTitle,
            onPower: setRadioOn,
            onStation: (radioStation: RadioStationId) => updateSettings({ radioStation }),
            onVolume: (radioVolume) => updateSettings({ radioVolume }),
            onNextTrack: () => radioRef.current?.nextTrack(),
          }}
          mode={mode}
          cameraMode={cameraMode}
          onCamera={chooseCamera}
          // Each of these opens its own overlay in the menu's place; focus goes back to the
          // menu button when it closes, the one thing still on screen to return to.
          onMap={() => openMap(menuButtonRef.current)}
          onBus={() => {
            // Aboard, it gets off rather than opening the planner.
            if (mode === 'bus') closeOverlay();
            handleBusAction(menuButtonRef.current);
          }}
          onAutoDrive={mode === 'car' || mode === 'horse' || mode === 'vehicle' ? () => {
            // Stopping leaves nothing to show, so the menu goes with it; starting opens the
            // planner in the menu's place.
            if (autoDriveOn) closeOverlay();
            handleAutoDriveAction(menuButtonRef.current);
          } : undefined}
          autoDriveOn={autoDriveOn}
          flying={mode === 'vehicle' && (vehicleKind === 'helicopter' || vehicleKind === 'airplane')}
          onRandomPlace={() => { closeOverlay(); spawnRandomPlace(); }}
          onSpawnCar={() => { closeOverlay(); spawnCar(); }}
          onSpawnVehicle={spawnVehicle}
          onSpawnHorse={summonHorse}
          onOpenGarage={() => toggleOverlay('vehicles')}
          onClearVehicles={clearVehicles}
          onToggleBlobForm={() => { closeOverlay(); runtimeRef.current?.toggleBlobForm(); }}
          blobControlScheme={blobControlScheme}
          onToggleBlobControlScheme={toggleBlobControlScheme}
          character={settings.character}
          onCharacter={chooseCharacter}
          inspectorEnabled={inspectorEnabled}
          onInspector={() => setInspectorEnabled((enabled) => !enabled)}
          onPhone={hasPhone ? () => { closeOverlay(); setPhoneOpen((open) => !open); } : undefined}
          onInventory={() => openOverlay('inventory')}
          phoneUnread={unreadCount(inbox)}
          saveSlots={saveSlots}
          onSaveGame={saveGame}
          onLoadGame={loadGame}
          autosave={autosave}
          onLoadAutosave={loadAutosaveGame}
          onSettings={() => openOverlay('world', menuButtonRef.current)}
          onSpeedTest={() => { closeOverlay(); setSpeedTestOpen(true); }}
          onDevTools={devMode ? () => openOverlay('dev', menuButtonRef.current) : undefined}
          onRestart={() => window.location.reload()}
          onClose={closeOverlay}
          multiplayer={{
            room: multiplayerRoom,
            status: multiplayerStatus,
            name: playerName,
            onJoin: (room, name) => {
              setPlayerName(name);
              writePlayerName(localStorage, name);
              setMultiplayerRoom(room);
            },
            onCreate: (name) => {
              setPlayerName(name);
              writePlayerName(localStorage, name);
              setMultiplayerRoom(randomRoomCode());
            },
            onLeave: () => {
              setMultiplayerRoom(null);
              setChatLog([]);
            },
            chat: chatLog,
            onSendChat: (text) => {
              const sent = runtimeRef.current?.sendChat(text) ?? false;
              if (sent) setChatLog((log) => [...log.slice(-49), { id: 'self', name: playerName || 'You', text: text.trim(), at: Date.now() }]);
              return sent;
            },
            onGoTo: goToPlayer,
            onCopyLink: async () => {
              try {
                await navigator.clipboard.writeText(withRoom(window.location.href, multiplayerRoom));
                return true;
              } catch {
                return false;
              }
            },
          }}
        />
      ) : null}

      {visibility.controls && !openingHeld && !onTitle ? (
        <TouchControls
          mode={mode}
          cameraMode={cameraMode}
          vehicleKind={vehicleKind}
          onInput={(state) => runtimeRef.current?.setInputSourceState('touch', state)}
          onLook={(dx, dy) => runtimeRef.current?.addLookDelta(dx, dy)}
          onRelease={releaseInput}
          onInteract={() => runtimeRef.current?.toggleVehicle()}
          interact={hint?.startsWith(INTERACT_HINT_PREFIX) ? hint.slice(INTERACT_HINT_PREFIX.length) : null}
          onToggleBlobForm={() => runtimeRef.current?.toggleBlobForm()}
          blobControlScheme={blobControlScheme}
          onTap={inspectorEnabled ? (x, y) => runtimeRef.current?.holdInspection(x, y) : undefined}
          weapon={combat?.weapon ?? null}
          onCycleWeapon={() => runtimeRef.current?.cycleWeapon()}
          headlightsOn={headlightsOn}
          onToggleHeadlights={() => runtimeRef.current?.toggleHeadlights()}
          autoDriveOn={autoDriveOn}
          onAutoDrive={() => handleAutoDriveAction()}
        />
      ) : null}

    </main>
  );
}
