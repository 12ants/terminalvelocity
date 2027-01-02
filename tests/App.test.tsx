import { act, fireEvent, render as renderPage, screen, waitFor, within } from '@testing-library/react';
import type { CombatReading } from '@/game/combat/combatSystem';
import type { FuelReading } from '@/game/vehicles/fuel';
import type { CombatSound } from '@/game/audio/combatSounds';
import { INVENTORY_SLOTS, newGameInventory, type Inventory } from '@/game/inventory/inventory';
import { INVENTORY_SAVE_STORAGE_KEY, loadInventory, saveInventory } from '@/game/inventory/inventorySave';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '@/App';
import { isDevModeEnabled } from '@/game/devMode';
import { clearLog } from '@/game/gameLogger';
import { createTerminalVelocityRuntime } from '@/game/terminalVelocityRuntime';
import { BALL, PLAYER_FORMS } from '@/game/gameplayConfig';
import { START_LOCATION, START_PLACE } from '@/game/config';
import maplibregl from 'maplibre-gl';
import { loadUserSettings, USER_SETTINGS_STORAGE_KEY } from '@/game/userSettings';
import { DEFAULT_RENDER_OPTIONS, QUALITY_PRESETS, RENDER_OPTIONS_STORAGE_KEY, SIGHT_BOUNDS, SLIDER_BOUNDS } from '@/world/render/renderOptions';
import {
  loadStaminaSave, saveStaminaSave, STAMINA_SAVE_INTERVAL_MS, STAMINA_SAVE_STORAGE_KEY, staminaSaveScope,
} from '@/game/player/staminaSave';
import {
  loadSaveSlots, readResume, RESUME_STORAGE_KEY, writeSaveSlot, type SavedGame,
} from '@/game/saveGame';
import { prepareSpeedTestRun } from '@/game/speedTestRun';
import { STORY_ENGINE_STORAGE_KEY } from '@/story/storyEngine';
import type { MultiplayerStatus } from '@/game/multiplayer/multiplayerClient';

type PlayerMode = 'unplaced' | 'bus' | 'foot' | 'vehicle';
type CameraMode = 'chase' | 'cinematic' | 'freecam';

// Captures what App passed to createTerminalVelocityRuntime, so a test can drive the callbacks
// the way the real runtime does — notably onMode, which the runtime fires on its own
// when a bus reaches the end of its path.
const captured: {
  onOpeningReady?: () => void;
  startPlace?: { lng: number; lat: number };
  onStatus?: (status: {
    source: 'maplibre';
    phase: 'loading' | 'ready' | 'error';
    mode: 'initial' | 'streaming';
    progress: number;
    message: string;
    retryable: boolean;
  }) => void;
  onMode?: (mode: PlayerMode) => void;
  onCameraMode?: (mode: CameraMode) => void;
  onHint?: (hint: string | null) => void;
  onSpeech?: (line: string | null) => void;
  onDriverDialogue?: (open: boolean, errand?: boolean) => void;
  onStamina?: (reading: { current: number; max: number; balled: boolean; climbing: boolean }) => void;
  onPickup?: (pickup: { max: number; grew: boolean; key: number }) => void;
  onPhoneFound?: () => void;
  onGpsFound?: () => void;
  onVehicleKind?: (kind: 'traffic' | 'helicopter' | 'airplane' | null) => void;
  onHeadlights?: (on: boolean) => void;
  onAutoDrive?: (active: boolean) => void;
  onOpeningHold?: (holding: boolean) => void;
  onWakeUpKey?: () => void;
  onCombat?: (reading: CombatReading) => void;
  onCombatSound?: (sound: CombatSound) => void;
  onInventory?: (inventory: Inventory) => void;
  onFuel?: (reading: FuelReading | null) => void;
  onMultiplayer?: (status: MultiplayerStatus | null) => void;
  onChat?: (message: { id: string; name: string; text: string; at: number }) => void;
  initialInventory?: Inventory;
  initialStamina?: { max: number; collected: readonly number[] };
  onArea?: (area: string) => void;
  onFps?: (fps: number, qualityScale: number) => void;
  onSpeed?: (speed: number) => void;
} = {};

const runtime = {
  setSource: vi.fn(),
  setRenderOptions: vi.fn(),
  setCameraMode: vi.fn(),
  setCameraSettings: vi.fn(),
  setTimeOfDay: vi.fn(),
  setWeather: vi.fn(),
  setBlobControlScheme: vi.fn(),
  setCharacter: vi.fn(),
  startPerformanceCapture: vi.fn(),
  snapshotPerformanceCapture: vi.fn(() => null),
  stopPerformanceCapture: vi.fn(() => null),
  getSpeed: () => 0,
  getPlayerLngLat: vi.fn(() => ({ lng: 18.0985, lat: 59.3210 })),
  getPlayerHeading: vi.fn(() => 0),
  teleportTo: vi.fn(() => true),
  spawnRandomPlace: vi.fn(() => true),
  // The real runtime announces the mode and the seat camera itself rather than
  // returning them; App has no other way to learn either, so the mock must too.
  startBusRide: vi.fn(() => {
    captured.onCameraMode?.('cinematic');
    captured.onMode?.('bus');
  }),
  // A stop request brakes the bus, which ends any conversation with the driver, and then
  // sets the player down on foot, switching the camera to chase on the way. Collapsed to
  // one synchronous step here.
  stopBusRide: vi.fn(() => {
    captured.onDriverDialogue?.(false);
    captured.onCameraMode?.('chase');
    captured.onMode?.('foot');
  }),
  startAutoDrive: vi.fn(() => {
    captured.onAutoDrive?.(true);
    return true;
  }),
  stopAutoDrive: vi.fn(() => {
    captured.onAutoDrive?.(false);
  }),
  // Off the opening bus at once, onto chase, as the real one announces it.
  leaveOpeningRide: vi.fn(() => {
    captured.onOpeningHold?.(false);
    captured.onCameraMode?.('chase');
    captured.onMode?.('foot');
    return true;
  }),
  // NEW GAME's intro: the real one boards the ride and announces the hold once its route is
  // in, which a test does with holdFilm.
  startOpeningRide: vi.fn(() => {
    captured.onOpeningReady?.();
    return true;
  }),
  resetProgress: vi.fn(),
  boardNewVehicle: vi.fn(async () => true),
  toggleVehicle: vi.fn(),
  setEnterButton: vi.fn(),
  setExitBusButton: vi.fn(),
  setTalkButton: vi.fn(),
  setPlaceTags: vi.fn(),
  setLookFor: vi.fn(),
  setPhonePickupAvailable: vi.fn(),
  setGpsPickupAvailable: vi.fn(),
  setGps: vi.fn(),
  setGpsRoute: vi.fn(),
  setGpsSpan: vi.fn(),
  setFlashlight: vi.fn(),
  // The runtime announces the close rather than leaving App to assume it.
  hearDriverErrand: vi.fn(),
  closeDriverDialogue: vi.fn(() => captured.onDriverDialogue?.(false)),
  spawnVehicle: vi.fn(async () => true),
  clearVehicles: vi.fn(() => 2),
  addLookDelta: vi.fn(),
  selectWeapon: vi.fn(),
  cycleWeapon: vi.fn(),
  toggleScope: vi.fn(),
  setTrigger: vi.fn(),
  setEnemies: vi.fn(),
  setHorde: vi.fn(),
  toggleHeadlights: vi.fn(),
  setMultiplayer: vi.fn(),
  sendChat: vi.fn(() => true),
  getMultiplayerPeers: vi.fn(() => []),
  useItem: vi.fn(),
  dropItem: vi.fn(),
  storeItem: vi.fn(),
  takeStored: vi.fn(),
  makeRecipe: vi.fn(),
  leaveCabinStation: vi.fn(),
  toggleBlobForm: vi.fn(),
  setBlobPointer: vi.fn(),
  releaseBlobPointer: vi.fn(),
  setInspectorEnabled: vi.fn(),
  setInspectorPointer: vi.fn(),
  holdInspection: vi.fn(),
  releaseInspection: vi.fn(),
  retryWorldLoad: vi.fn(),
  setInputSourceState: vi.fn(),
  releaseInputSource: vi.fn(),
  setInputPaused: vi.fn(),
  setTitleShown: vi.fn(),
  setSystemLog: vi.fn(),
  dispose: vi.fn(),
};

const combatSounds = { play: vi.fn(), setEnabled: vi.fn(), unlock: vi.fn(), dispose: vi.fn() };

vi.mock('@/game/audio/combatSounds', () => ({ createCombatSounds: () => combatSounds }));

vi.mock('@/game/terminalVelocityRuntime', () => ({
  createTerminalVelocityRuntime: vi.fn((options: {
    onMode: (mode: PlayerMode) => void;
    onCameraMode: (mode: CameraMode) => void;
    onHint: (hint: string | null) => void;
    onSpeech: (line: string | null) => void;
    onDriverDialogue: (open: boolean, errand?: boolean) => void;
    onStamina: NonNullable<typeof captured.onStamina>;
    onPickup: NonNullable<typeof captured.onPickup>;
    onPhoneFound: NonNullable<typeof captured.onPhoneFound>;
    onGpsFound: NonNullable<typeof captured.onGpsFound>;
    onVehicleKind: NonNullable<typeof captured.onVehicleKind>;
    onHeadlights?: typeof captured.onHeadlights;
    onAutoDrive?: typeof captured.onAutoDrive;
    onOpeningHold: NonNullable<typeof captured.onOpeningHold>;
    onWakeUpKey: NonNullable<typeof captured.onWakeUpKey>;
    onCombat: NonNullable<typeof captured.onCombat>;
    onCombatSound: NonNullable<typeof captured.onCombatSound>;
    onInventory: NonNullable<typeof captured.onInventory>;
    onFuel: NonNullable<typeof captured.onFuel>;
    onMultiplayer?: (status: MultiplayerStatus | null) => void;
    onChat?: typeof captured.onChat;
    initialInventory?: Inventory;
    initialStamina?: { max: number; collected: readonly number[] };
    onOpeningReady?: () => void;
    startPlace?: { lng: number; lat: number };
    onStatus: NonNullable<typeof captured.onStatus>;
    onArea: NonNullable<typeof captured.onArea>;
    onFps: NonNullable<typeof captured.onFps>;
    onSpeed: NonNullable<typeof captured.onSpeed>;
  }) => {
    captured.onOpeningReady = options.onOpeningReady;
    captured.startPlace = options.startPlace;
    captured.onStatus = options.onStatus;
    captured.onMode = options.onMode;
    captured.onCameraMode = options.onCameraMode;
    captured.onHint = options.onHint;
    captured.onSpeech = options.onSpeech;
    captured.onDriverDialogue = options.onDriverDialogue;
    captured.onStamina = options.onStamina;
    captured.onPickup = options.onPickup;
    captured.onPhoneFound = options.onPhoneFound;
    captured.onGpsFound = options.onGpsFound;
    captured.onVehicleKind = options.onVehicleKind;
    captured.onHeadlights = options.onHeadlights;
    captured.onAutoDrive = options.onAutoDrive;
    captured.onOpeningHold = options.onOpeningHold;
    captured.onWakeUpKey = options.onWakeUpKey;
    captured.onCombat = options.onCombat;
    captured.onCombatSound = options.onCombatSound;
    captured.onInventory = options.onInventory;
    captured.onFuel = options.onFuel;
    captured.onMultiplayer = options.onMultiplayer;
    captured.onChat = options.onChat;
    captured.initialInventory = options.initialInventory;
    captured.initialStamina = options.initialStamina;
    captured.onArea = options.onArea;
    captured.onFps = options.onFps;
    captured.onSpeed = options.onSpeed;
    return runtime;
  }),
}));

// The route resolver hits the Overpass API over the network; the ride tests only
// care that a resolved route reaches App's onGo handler.
const ROUTE_PATH = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 60 }];
vi.mock('@/game/vehicles/busCorridor', () => ({
  resolveBusRoute: vi.fn(async () => ({
    ok: true as const,
    path: ROUTE_PATH,
    lengthMeters: 100,
    etaSeconds: 30,
    signalStops: [],
  })),
  resolveGuideRoute: vi.fn(async () => ({ ok: true as const, path: ROUTE_PATH, lengthMeters: 100 })),
}));

// jsdom has no WebGL context, so the real maplibre-gl Map constructor (used by
// the OverMap overlay this file exercises) would throw; stub it like OverMap.test.tsx does.
// Registered map event handlers, so a test can drive BusOverMap's start/destination
// picks without a real map to click on.
// Keyed by registration kind as well as event name, so a once('load') cannot
// silently replace an on('load') registered by the same component.
const mapHandlers: Record<string, (event: unknown) => void> = {};

vi.mock('maplibre-gl', () => {
  const marker = {
    setLngLat: vi.fn(function () { return marker; }),
    addTo: vi.fn(function () { return marker; }),
    remove: vi.fn(),
  };
  const map = {
    on: vi.fn((event: string, handler: (event: unknown) => void) => { mapHandlers[`on:${event}`] = handler; }),
    off: vi.fn((event: string) => { delete mapHandlers[`on:${event}`]; }),
    once: vi.fn((event: string, handler: (event: unknown) => void) => { mapHandlers[`once:${event}`] = handler; }),
    setLayoutProperty: vi.fn(),
    load: vi.fn(),
    resize: vi.fn(),
    remove: vi.fn(),
    isStyleLoaded: vi.fn(() => false),
    getLayer: vi.fn(() => undefined),
    getSource: vi.fn(() => undefined),
    addLayer: vi.fn(),
    addSource: vi.fn(),
    removeLayer: vi.fn(),
    removeSource: vi.fn(),
  };
  return {
    default: {
      Map: vi.fn(function () { return map; }),
      Marker: vi.fn(function () { return marker; }),
    },
  };
});

/** Opens the bus picker, picks a start and a destination, and confirms the resolved
 * route — the full player path into the riding state. */
async function startRide() {
  fireEvent.keyDown(window, { key: 'b' });
  expect(await screen.findByText('BUS LINE')).toBeInTheDocument();
  await act(async () => { mapHandlers['on:click']({ lngLat: { lng: 18.09, lat: 59.32 } }); });
  await act(async () => { mapHandlers['on:click']({ lngLat: { lng: 18.11, lat: 59.33 } }); });
  fireEvent.click(await screen.findByRole('button', { name: 'Go' }));
}

/** One of the game menu's buttons, with the menu opened first if it is not. */
function menuButton(name: string | RegExp) {
  if (!screen.queryByRole('navigation', { name: 'Game menu' })) fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
  return within(screen.getByRole('navigation', { name: 'Game menu' })).getByRole('button', { name });
}

/** Opens the settings from the menu, at one of their tabs. */
function openSettings(tab: 'Game' | 'Screen' | 'Camera' | 'Graphics' | 'Look' | 'World') {
  fireEvent.click(menuButton('Settings'));
  openTab(tab);
}

function openTab(tab: string) {
  fireEvent.click(within(screen.getByRole('group', { name: 'Settings sections' })).getByRole('button', { name: tab }));
}

/** Opens the world settings panel and returns its camera-mode buttons. */
function cameraButtons(): HTMLButtonElement[] {
  const group = screen.getByRole('group', { name: 'Camera mode' });
  return within(group).getAllByRole('button') as HTMLButtonElement[];
}

/** A key the way a browser sends one: to whatever has focus, through the window. The
 * driver's dialogue stops its own keys in the window's capture phase, which a key sent
 * to the window itself would go round. */
function pressKey(key: string) {
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
}

/** Aboard a bus at the head of the aisle, with the driver's question up, the way the
 * runtime gets there: the talk prompt, then E answered with onDriverDialogue. */
function talkToDriver() {
  act(() => {
    captured.onMode?.('bus');
    captured.onHint?.('E · TALK TO DRIVER');
  });
  pressKey('e');
  expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
  act(() => { captured.onDriverDialogue?.(true); });
  return screen.getByRole('dialog', { name: 'Driver' });
}

/** Brings up the whole HUD, for a test that needs the key legend. */
function revealHud() {
  fireEvent.keyDown(window, { key: 'z' });
}

/** The line saying why the player's last request was refused, if one is up. */
function hudNotice() {
  return document.querySelector('.hud-notice');
}

/** The first world finished loading and the curtain lifted, as the runtime reports it. */
function showWorld() {
  act(() => {
    captured.onStatus?.({
      source: 'maplibre', phase: 'ready', mode: 'initial', progress: 1, message: 'Ready', retryable: false,
    });
  });
}

/** Whether `render` stops at the title screen (showTitle). By default the tests start past
 * it, NEW GAME pressed: most of them are about the game. */
let atTitle = false;
function showTitle() {
  atTitle = true;
}

/** NEW GAME, with the character it offers. */
function startNewGame() {
  fireEvent.click(screen.getByRole('button', { name: 'New game' }));
  fireEvent.click(screen.getByRole('button', { name: 'Start game' }));
}

function render(page: Parameters<typeof renderPage>[0]) {
  const app = renderPage(page);
  if (atTitle) return app;
  // NEW GAME would erase what a test has saved to be loaded: past the title as a film that
  // ends behind it leaves it.
  const saved = [STAMINA_SAVE_STORAGE_KEY, INVENTORY_SAVE_STORAGE_KEY, STORY_ENGINE_STORAGE_KEY].some((key) => localStorage.getItem(key));
  const newGame = screen.queryByRole('button', { name: 'New game' });
  if (newGame && !saved) startNewGame();
  else if (newGame) act(() => { captured.onOpeningHold?.(true); captured.onOpeningHold?.(false); });
  return app;
}

/** The opening film holding, as the runtime announces it once the ride has boarded. */
function holdFilm() {
  act(() => {
    captured.onCameraMode?.('cinematic');
    captured.onOpeningHold?.(true);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  atTitle = false;
  // The game log is module-level too: one test's lines would otherwise be the next's.
  clearLog();
  // The handler registry is module-level like the mocks, so it has to be reset too —
  // otherwise a test can drive a previous test's unmounted map instance.
  for (const key of Object.keys(mapHandlers)) delete mapHandlers[key];
});

describe('App', () => {
  it('installs the capture bridge only for its opt-in query and removes it on unmount', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?perfCapture=1');
    try {
      const app = render(<App />);
      expect(window.__TERMINALVELOCITY_PERFORMANCE__).toBeDefined();
      app.unmount();
      expect(window.__TERMINALVELOCITY_PERFORMANCE__).toBeUndefined();
    } finally {
      window.history.replaceState({}, '', previousUrl);
      delete window.__TERMINALVELOCITY_PERFORMANCE__;
    }
  });

  it('boots with the speed and clock up, and Z reveals and hides the HUD', () => {
    render(<App />);
    const legend = () => document.querySelector('.control-hint');
    expect(screen.getByLabelText('Status')).toBeInTheDocument();
    expect(screen.getByLabelText('Time of day')).toBeInTheDocument();
    expect(legend()).toBeNull();
    fireEvent.keyDown(window, { key: 'z' });
    expect(screen.getByLabelText('Status')).toBeInTheDocument();
    expect(legend()).not.toBeNull();
    fireEvent.keyDown(window, { key: 'z' });
    expect(screen.queryByLabelText('Status')).not.toBeInTheDocument();
    expect(legend()).toBeNull();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
  });

  it('keeps the speed, the clock and the street name off the title and the film', () => {
    showTitle();
    render(<App />);
    act(() => { captured.onArea?.('Skeppsbron'); });
    const nothing = () => {
      expect(screen.queryByLabelText('Status')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Time of day')).not.toBeInTheDocument();
      expect(screen.queryByText('Skeppsbron')).not.toBeInTheDocument();
    };
    nothing();
    holdFilm();
    nothing();
  });

  it('opens on the title screen on Djurgården with NEW GAME first, which boards the intro in the world behind it', () => {
    showTitle();
    render(<App />);
    expect(captured.startPlace).toEqual(START_PLACE);
    showWorld();
    const title = screen.getByRole('navigation', { name: 'Title' });
    const shown = within(title).getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    expect(shown).toEqual(['New game', 'Load game', 'Map', 'Multiplayer', 'Settings']);
    // No bus, no film, until NEW GAME asks the runtime for them.
    expect(runtime.startOpeningRide).not.toHaveBeenCalled();
    startNewGame();
    expect(runtime.startOpeningRide).toHaveBeenCalledTimes(1);
    // The one runtime, with the one world in it.
    expect(createTerminalVelocityRuntime).toHaveBeenCalledTimes(1);
    expect(runtime.dispose).not.toHaveBeenCalled();
    // Nothing saved, nothing to forget.
    expect(runtime.resetProgress).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
    // The film comes up once the ride has boarded, with nothing over it to press.
    holdFilm();
    expect(screen.queryByRole('button', { name: 'Wake up' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'How to play' })).not.toBeInTheDocument();
  });

  it('stays black after NEW GAME until the bus is boarded, however long that takes', () => {
    vi.useFakeTimers();
    try {
      showTitle();
      render(<App />);
      showWorld();
      runtime.startOpeningRide.mockReturnValueOnce(true);
      startNewGame();
      const veil = screen.getByTestId('opening-veil');
      expect(veil).not.toHaveClass('is-lifted');
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(veil).not.toHaveClass('is-lifted');
      act(() => { captured.onOpeningReady?.(); });
      expect(veil).toHaveClass('is-lifted');
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes NEW GAME before the world is up, and stays on the title when the runtime refuses', () => {
    showTitle();
    render(<App />);
    runtime.startOpeningRide.mockReturnValueOnce(false);
    startNewGame();
    fireEvent.click(screen.getByRole('button', { name: 'Start game' }));
    expect(runtime.startOpeningRide).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('navigation', { name: 'Choose your character' })).not.toBeInTheDocument();
  });

  it('starts a new game by itself for a link to one, with no title before it', () => {
    showTitle();
    runtime.startOpeningRide.mockReturnValueOnce(true);
    render(<App newGame />);
    expect(runtime.startOpeningRide).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
    showWorld();
    expect(screen.getByTestId('opening-veil')).not.toHaveClass('is-lifted');
    act(() => { captured.onOpeningReady?.(); });
    expect(screen.getByTestId('opening-veil')).toHaveClass('is-lifted');
  });

  it('asks who to be before a new game, and starts as the one chosen', () => {
    showTitle();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    const picker = screen.getByRole('navigation', { name: 'Choose your character' });
    expect(within(picker).getByRole('button', { name: 'Maja' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(picker).getByRole('button', { name: 'Signe' }));
    expect(runtime.setCharacter).toHaveBeenLastCalledWith('signe');
    expect(runtime.startOpeningRide).not.toHaveBeenCalled();
    fireEvent.click(within(picker).getByRole('button', { name: 'Start game' }));
    expect(runtime.startOpeningRide).toHaveBeenCalledTimes(1);
    expect(runtime.setCharacter).toHaveBeenLastCalledWith('signe');
  });

  it('goes back from the characters with nothing started', () => {
    showTitle();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'New game' }));
    fireEvent.click(screen.getByRole('button', { name: 'Amir' }));
    expect(runtime.setCharacter).toHaveBeenLastCalledWith('amir');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('navigation', { name: 'Title' })).toBeInTheDocument();
    expect(runtime.startOpeningRide).not.toHaveBeenCalled();
  });

  it('holds the view still behind the title screen, and lets it go with NEW GAME', () => {
    showTitle();
    render(<App />);
    expect(runtime.setTitleShown).toHaveBeenLastCalledWith(true);
    startNewGame();
    expect(runtime.setTitleShown).toHaveBeenLastCalledWith(false);
  });

  it('pauses the player behind the title screen', () => {
    showTitle();
    render(<App />);
    holdFilm();
    expect(runtime.setInputPaused).toHaveBeenLastCalledWith(true);
    startNewGame();
    expect(runtime.setInputPaused).toHaveBeenLastCalledWith(false);
  });

  it('keeps the gas gauge off the title screen and the loading world', () => {
    const tank = { percent: 100, low: false, empty: false, cans: 0, room: false };
    showTitle();
    const title = render(<App />);
    act(() => captured.onFuel?.(tank));
    expect(screen.queryByRole('meter', { name: 'Gas' })).not.toBeInTheDocument();
    showWorld();
    expect(screen.queryByRole('meter', { name: 'Gas' })).not.toBeInTheDocument();
    title.unmount();

    atTitle = false;
    render(<App />);
    act(() => captured.onFuel?.(tank));
    expect(screen.queryByRole('meter', { name: 'Gas' })).not.toBeInTheDocument();
    showWorld();
    expect(screen.getByRole('meter', { name: 'Gas' })).toBeInTheDocument();
  });

  it('closes the title screen when X ends the film behind it', () => {
    showTitle();
    render(<App />);
    holdFilm();
    act(() => { captured.onOpeningHold?.(false); });
    expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
  });

  it('opens the settings from the title screen, and comes back to it', () => {
    showTitle();
    render(<App />);
    holdFilm();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('dialog', { name: 'World settings panel' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close world settings' }));
    expect(screen.getByRole('navigation', { name: 'Title' })).toBeInTheDocument();
  });

  it('shows WAKE UP over the bus intro, and wakes the rider only when it is pressed', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      holdFilm();
      expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument();
      // The prompt and the fullscreen symbol where fullscreen exists, and nothing else.
      const shown = screen.queryAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent);
      for (const name of shown) expect(['Enter fullscreen', '\u25B8WAKE UPX']).toContain(name);
      // Nobody wakes by themselves, however long the film holds.
      const cameraCalls = runtime.setCameraMode.mock.calls.length;
      act(() => { vi.advanceTimersByTime(120_000); });
      expect(runtime.setCameraMode).toHaveBeenCalledTimes(cameraCalls);
      fireEvent.click(screen.getByRole('button', { name: /wake up/i }));
      // Picks chase the way the camera panel does, which is what ends the hold.
      expect(runtime.setCameraMode).toHaveBeenLastCalledWith('chase');
      expect(runtime.leaveOpeningRide).not.toHaveBeenCalled();
      // The runtime announces the release; the prompt goes and the HUD button is back.
      act(() => { captured.onOpeningHold?.(false); });
      expect(screen.queryByRole('button', { name: /wake up/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('wakes the rider on X exactly as the button does, and not before the button is up', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      holdFilm();
      act(() => { captured.onWakeUpKey?.(); });
      expect(runtime.setCameraMode).not.toHaveBeenLastCalledWith('chase');
      act(() => { vi.advanceTimersByTime(12_000); });
      act(() => { captured.onWakeUpKey?.(); });
      expect(runtime.setCameraMode).toHaveBeenLastCalledWith('chase');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps WAKE UP back while the title is up, and brings it with the film once NEW GAME is pressed', () => {
    vi.useFakeTimers();
    try {
      showTitle();
      render(<App />);
      showWorld();
      // The film holding behind the title screen offers nothing.
      holdFilm();
      act(() => { vi.advanceTimersByTime(12_000); });
      expect(screen.queryByRole('button', { name: /wake up/i })).not.toBeInTheDocument();
      startNewGame();
      act(() => { vi.advanceTimersByTime(12_000); });
      expect(screen.getByRole('button', { name: /wake up/i })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens with no loading screen, and a plain ground behind the title instead of the world', () => {
    showTitle();
    render(<App />);
    // Still loading: the title is up with its note, and the curtain draws nothing.
    expect(document.querySelector('.world-curtain.is-quiet')).not.toBeNull();
    expect(document.querySelector('.loading-verse')).toBeNull();
    expect(screen.queryByRole('status', { name: 'Loading world' })).not.toBeInTheDocument();
    expect(screen.getByTestId('title-backdrop')).not.toHaveClass('is-gone');
    expect(screen.getByTestId('opening-veil')).toHaveClass('is-lifted');
    showWorld();
    holdFilm();
    expect(document.querySelector('.world-curtain')).toBeNull();
    expect(screen.getByTestId('title-backdrop')).not.toHaveClass('is-gone');
    startNewGame();
    expect(screen.getByTestId('title-backdrop')).toHaveClass('is-gone');
  });

  it('opens the map straight from MAP, centred on Stockholm, with nothing marked on it', async () => {
    showTitle();
    render(<App />);
    showWorld();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(vi.mocked(maplibregl.Map)).toHaveBeenCalled());
    const options = vi.mocked(maplibregl.Map).mock.calls.at(-1)?.[0] as unknown as { center: [number, number]; zoom: number };
    expect(options.center[0]).toBeCloseTo(18.0686, 3);
    expect(options.center[1]).toBeCloseTo(59.3293, 3);
    expect(options.zoom).toBeLessThan(13);
    // Where the player stands is not a place on the title's map.
    const marker = vi.mocked(maplibregl.Marker).mock.results.at(-1)?.value as { addTo: ReturnType<typeof vi.fn> };
    expect(marker.addTo).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: 'Map' })).not.toBeInTheDocument();
  });

  it.each([
    ['Walk', null],
    ['Drive', 'traffic'],
    ['Fly', 'helicopter'],
  ] as const)('%s starts at a place picked from the map, with no intro', async (name, vehicle) => {
    showTitle();
    render(<App />);
    showWorld();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Start as' })).getByRole('button', { name: name.toUpperCase() }));
    act(() => { fireEvent.click(within(dialog).getByRole('button', { name: 'Gamla Stan' })); });
    expect(runtime.startOpeningRide).not.toHaveBeenCalled();
    expect(runtime.leaveOpeningRide).not.toHaveBeenCalled();
    expect(runtime.teleportTo).toHaveBeenCalledWith(18.0717, 59.3257);
    if (vehicle) {
      expect(runtime.boardNewVehicle).toHaveBeenCalledWith(vehicle);
      // Moved first, so the vehicle is parked where the player is going to be.
      expect(runtime.teleportTo.mock.invocationCallOrder[0]).toBeLessThan(runtime.boardNewVehicle.mock.invocationCallOrder[0]);
    } else {
      expect(runtime.boardNewVehicle).not.toHaveBeenCalled();
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
  });

  it('waits for the world before MAP can be taken, and not for NEW GAME, which loads its own', () => {
    showTitle();
    render(<App />);
    expect(screen.getByRole('button', { name: 'New game' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Map' })).toBeDisabled();
    showWorld();
    expect(screen.getByRole('button', { name: 'Map' })).toBeEnabled();
  });

  it('starts anywhere picked on the map', async () => {
    showTitle();
    render(<App />);
    showWorld();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    await screen.findByRole('dialog');
    await act(async () => { mapHandlers['on:click']({ lngLat: { lng: 18.09, lat: 59.32 } }); });
    expect(runtime.teleportTo).toHaveBeenCalledWith(18.09, 59.32);
    expect(runtime.startOpeningRide).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
  });

  it('comes back to the title from the map without starting anything', async () => {
    showTitle();
    render(<App />);
    showWorld();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Close map' }));
    expect(screen.getByRole('navigation', { name: 'Title' })).toBeInTheDocument();
    expect(runtime.teleportTo).not.toHaveBeenCalled();
  });

  it('leaves the intro\'s bus for a MAP start, and boards nothing when the runtime refuses', async () => {
    showTitle();
    render(<App />);
    showWorld();
    // A film holding behind the title, as one does when the ride boards before the title
    // is left: a MAP start leaves its bus first.
    holdFilm();
    fireEvent.click(screen.getByRole('button', { name: 'Map' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(within(dialog).getByRole('group', { name: 'Start as' })).getByRole('button', { name: 'DRIVE' }));
    runtime.leaveOpeningRide.mockReturnValueOnce(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sickla' }));
    expect(runtime.leaveOpeningRide).toHaveBeenCalledTimes(1);
    expect(runtime.boardNewVehicle).not.toHaveBeenCalled();
    // Still on the map to try again.
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sickla' }));
    expect(runtime.leaveOpeningRide).toHaveBeenCalledTimes(2);
    expect(runtime.boardNewVehicle).toHaveBeenCalledWith('traffic');
  });

  it('erases saved progress on NEW GAME without asking, and erases only the progress', () => {
    saveStaminaSave(localStorage, staminaSaveScope(START_LOCATION), { max: 175, collected: [4, 9] });
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ showSmsToast: true }));
    showTitle();
    render(<App />);
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    startNewGame();
    expect(screen.queryByRole('navigation', { name: 'New game' })).not.toBeInTheDocument();
    expect(localStorage.getItem(STAMINA_SAVE_STORAGE_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(USER_SETTINGS_STORAGE_KEY) ?? '{}').showSmsToast).toBe(true);
    // Forgotten by the page that goes on too, before its bus is boarded.
    expect(runtime.resetProgress).toHaveBeenCalledTimes(1);
    expect(runtime.startOpeningRide).toHaveBeenCalledTimes(1);
  });

  it('saves the game from the menu: where the player is, the clock, the story and the stamina', () => {
    saveStaminaSave(localStorage, staminaSaveScope(START_LOCATION), { max: 175, collected: [4, 9] });
    render(<App />);
    act(() => { captured.onArea?.('Sickla'); });
    fireEvent.click(menuButton('Save & load'));
    expect(screen.getByRole('button', { name: 'Load slot 2' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save to slot 2' }));
    expect(screen.getByText('Saved just now')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load slot 2' })).toBeEnabled();

    const slot = loadSaveSlots(localStorage, staminaSaveScope(START_LOCATION))[1];
    expect(slot?.inventory).toEqual(newGameInventory());
    expect(slot).toMatchObject({
      area: 'Sickla',
      place: { lng: 18.0985, lat: 59.3210 },
      stamina: { max: 175, collected: [4, 9] },
    });
    expect(slot?.story).toEqual({ flags: ['opening:boarded'], fired: [], questLog: [] });
  });

  it('loads a slot from the start screen: its progress becomes the running one, with a place to resume at', () => {
    const scope = staminaSaveScope(START_LOCATION);
    const saved: SavedGame = {
      savedAt: Date.now(),
      area: 'Gamla Stan',
      place: { lng: 18.0717, lat: 59.3257 },
      timeOfDay: 21.25,
      story: { flags: ['opening:left-bus'], fired: [], questLog: [] },
      stamina: { max: 200, collected: [7], ...scope },
      places: { origin: scope.origin, places: {} },
      inventory: [{ item: 'crowbar', count: 1 }, ...Array(11).fill(null)],
      rvStore: Array(24).fill(null),
    };
    writeSaveSlot(localStorage, scope, 0, saved);
    showTitle();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Load game' }));
    const list = screen.getByRole('navigation', { name: 'Load game' });
    expect(within(list).queryByRole('button', { name: 'Save to slot 1' })).not.toBeInTheDocument();
    fireEvent.click(within(list).getByRole('button', { name: 'Load slot 1' }));
    expect(JSON.parse(localStorage.getItem(STORY_ENGINE_STORAGE_KEY) ?? '{}').flags).toEqual(['opening:left-bus']);
    expect(loadStaminaSave(localStorage, scope)).toEqual({ max: 200, collected: [7] });
    expect(readResume(localStorage)).toEqual({ place: saved.place, timeOfDay: 21.25 });
  });

  it('offers LOAD GAME but cannot open it with every slot empty', () => {
    showTitle();
    render(<App />);
    showWorld();
    expect(screen.getByRole('button', { name: 'Load game' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Load game' })).toHaveTextContent('no saved games yet');
  });

  it('goes on leading a loaded game to the tower, in the world as well as on the bar', () => {
    localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify({ place: { lng: 18.0717, lat: 59.3257 }, timeOfDay: 12 }));
    localStorage.setItem(STORY_ENGINE_STORAGE_KEY, JSON.stringify({ flags: ['errand:buy-gps'], fired: [], questLog: [] }));
    runtime.setLookFor.mockClear();
    showTitle();
    render(<App />);
    expect(screen.getByRole('group', { name: 'Looking for' })).toHaveTextContent('Kaknästornet');
    // The targets are set before there is a runtime, which has to be told of them.
    expect(runtime.setLookFor).toHaveBeenLastCalledWith(expect.objectContaining({ pickedId: 'story:kaknastornet' }));
  });

  it('resumes a load past the start screen, at the saved place and clock, once', () => {
    localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify({ place: { lng: 18.0717, lat: 59.3257 }, timeOfDay: 21.25 }));
    // A load skips the title screen as well as the intro.
    showTitle();
    render(<App />);
    expect(localStorage.getItem(RESUME_STORAGE_KEY)).toBeNull();
    expect(runtime.setTimeOfDay).toHaveBeenCalledWith(21.25);
    // No intro, and the player goes to the saved place once the world is up.
    // The first world is the saved place's own, not one at the origin to be thrown away.
    expect(captured.startPlace).toEqual({ lng: 18.0717, lat: 59.3257 });
    expect(runtime.teleportTo).not.toHaveBeenCalled();
    showWorld();
    expect(runtime.leaveOpeningRide).not.toHaveBeenCalled();
    expect(runtime.startOpeningRide).not.toHaveBeenCalled();
    expect(runtime.teleportTo).toHaveBeenCalledTimes(1);
    expect(runtime.teleportTo).toHaveBeenCalledWith(18.0717, 59.3257);
    expect(screen.queryByRole('navigation', { name: 'How to play' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
  });

  it('plays the automatic speed test on settings of its own, and saves nothing of it', () => {
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ cameraMode: 'cinematic', weather: 'rain', timeOfDay: 20 }));
    const settingsBefore = localStorage.getItem(USER_SETTINGS_STORAGE_KEY);
    const back = { place: { lng: 18.0717, lat: 59.3257 }, timeOfDay: 20 };
    expect(prepareSpeedTestRun(sessionStorage, localStorage, back)).toBe(true);
    const app = render(<App />);
    expect(runtime.setCameraMode).toHaveBeenLastCalledWith('chase');
    expect(runtime.setInputPaused).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('status', { name: 'Automatic speed test' })).toHaveTextContent('1/3');
    fireEvent(window, new Event('pagehide'));
    app.unmount();
    expect(localStorage.getItem(USER_SETTINGS_STORAGE_KEY)).toBe(settingsBefore);
    expect(localStorage.getItem('terminalvelocity.autosave.v1')).toBeNull();
    // The next load of the page is an ordinary one.
    render(<App />);
    expect(screen.queryByRole('status', { name: 'Automatic speed test' })).not.toBeInTheDocument();
  });

  it('opens on black, lifts it once the world is shown, and keeps the film dark until the wake-up', () => {
    render(<App />);
    const veil = screen.getByTestId('opening-veil');
    const mood = screen.getByTestId('opening-mood');
    // Behind the loading curtain: black, and the mood already down.
    expect(veil).not.toHaveClass('is-lifted');
    expect(mood).not.toHaveClass('is-lifted');
    showWorld();
    act(() => {
      captured.onCameraMode?.('cinematic');
      captured.onOpeningHold?.(true);
    });
    expect(veil).toHaveClass('is-lifted');
    // Darker at the edges for as long as the film holds...
    expect(mood).not.toHaveClass('is-lifted');
    act(() => { captured.onOpeningHold?.(false); });
    // ...and lifted with the hand-over to the cabin.
    expect(mood).toHaveClass('is-lifted');
    // Neither stands between a click and the view.
    expect(veil).toHaveAttribute('aria-hidden', 'true');
    expect(mood).toHaveAttribute('aria-hidden', 'true');
  });

  it('lifts the mood with the world when there is no film to hold', () => {
    render(<App />);
    showWorld();
    expect(screen.getByTestId('opening-veil')).toHaveClass('is-lifted');
    expect(screen.getByTestId('opening-mood')).toHaveClass('is-lifted');
  });

  it('opens every button there is under the menu button, in place of the ones on screen', () => {
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ quickMenu: ['radio'], revision: 4 }));
    render(<App />);
    showWorld();
    act(() => { captured.onMode?.('foot'); });
    const button = screen.getByRole('button', { name: 'Menu' });
    const quick = () => screen.queryByRole('group', { name: 'Quick menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(within(quick()!).getAllByRole('button').map((entry) => entry.getAttribute('aria-label'))).toEqual(['Radio']);
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(quick()).toBeNull();
    const menu = () => screen.queryByRole('navigation', { name: 'Game menu' });
    expect(within(menu()!).getAllByRole('button').map((entry) => entry.getAttribute('aria-label'))).toEqual([
      'Objectives', 'Map', 'Look for', 'Bus route', 'Random place', 'Travel to my location', 'Vehicles', 'Character', 'Inventory', 'Change camera, Chase',
      'Zombie horde', 'Weather & time', 'Radio', 'Inspect world', 'Multiplayer', 'Save & load', 'Settings', 'Dev tools',
    ]);
    // The camera can be pressed on through its modes; what is done once takes the menu away.
    fireEvent.click(menuButton(/^Change camera/));
    expect(runtime.setCameraMode).toHaveBeenLastCalledWith('cinematic');
    expect(menu()).toBeInTheDocument();
    fireEvent.click(menuButton('Random place'));
    expect(runtime.spawnRandomPlace).toHaveBeenCalledTimes(1);
    expect(menu()).not.toBeInTheDocument();
    expect(quick()).toBeInTheDocument();
  });

  it('opens a button\'s panel in the menu\'s place, and gives the focus back to the menu button', () => {
    render(<App />);
    showWorld();
    for (const [button, panel] of [
      ['Character', 'Character'], ['Multiplayer', 'Multiplayer'], ['Save & load', 'Save & load'],
      ['Radio', 'Radio'], ['Inventory', 'Inventory'], ['Vehicles', 'Spawn a vehicle'],
    ]) {
      fireEvent.click(menuButton(button));
      expect(screen.queryByRole('navigation', { name: 'Game menu' })).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: panel })).toBeInTheDocument();
      pressKey('Escape');
      expect(screen.queryByRole('dialog', { name: panel })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Menu' })).toHaveFocus();
    }
  });

  it('names what the bus and auto drive buttons would do now', () => {
    render(<App />);
    act(() => { captured.onMode?.('bus'); });
    fireEvent.click(menuButton('Bus route, Get off'));
    expect(runtime.stopBusRide).toHaveBeenCalledTimes(1);
    act(() => { captured.onMode?.('foot'); });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('button', { name: /^Auto drive/ })).not.toBeInTheDocument();
    act(() => {
      captured.onVehicleKind?.('helicopter');
      captured.onMode?.('vehicle');
    });
    expect(menuButton('Auto drive, Autopilot')).toHaveAttribute('aria-pressed', 'false');
    act(() => { captured.onAutoDrive?.(true); });
    expect(menuButton('Auto drive, Stop')).toHaveAttribute('aria-pressed', 'true');
  });

  it('has restarting and the speed tests in the settings, the tests not on the title', () => {
    const { unmount } = render(<App />);
    openSettings('Game');
    expect(screen.getByRole('button', { name: 'Restart the game' })).toBeInTheDocument();
    openTab('Graphics');
    expect(screen.getByRole('button', { name: 'Start the automatic speed test' })).toBeInTheDocument();
    unmount();
    showTitle();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    openTab('Graphics');
    expect(screen.queryByRole('button', { name: /speed test/ })).not.toBeInTheDocument();
  });

  it('switches what is on screen from the settings', () => {
    render(<App />);
    openSettings('Screen');
    const status = screen.getByRole('switch', { name: 'Speed & clock' });
    expect(status).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Places & speech' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Show nearby information' })).not.toBeChecked();
    fireEvent.click(status);
    expect(screen.queryByLabelText('Status')).not.toBeInTheDocument();
  });

  it('plays on under a menu, which a press on the view closes and a drag or a control does not', () => {
    render(<App />);
    showWorld();
    act(() => { captured.onMode?.('foot'); });
    const view = screen.getByTestId('three-world');
    const press = (target: Element, dragTo = 100) => {
      fireEvent.pointerDown(target, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
      fireEvent.pointerMove(target, { pointerId: 1, buttons: 1, clientX: dragTo, clientY: 100 });
      fireEvent.pointerUp(target, { pointerId: 1, clientX: dragTo, clientY: 100 });
    };
    const menu = () => screen.queryByRole('navigation', { name: 'Game menu' });
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(runtime.setInputPaused).toHaveBeenLastCalledWith(false);

    runtime.addLookDelta.mockClear();
    press(view, 160);
    expect(runtime.addLookDelta).toHaveBeenCalled();
    expect(menu()).toBeInTheDocument();
    press(within(menu()!).getByRole('button', { name: 'Map' }));
    expect(menu()).toBeInTheDocument();

    // The click that closes a menu does not also fire what is in hand.
    runtime.setTrigger.mockClear();
    press(view);
    expect(menu()).not.toBeInTheDocument();
    expect(runtime.setTrigger).not.toHaveBeenCalledWith(true);
    press(view);
    expect(runtime.setTrigger).toHaveBeenCalledWith(true);
  });

  it('closes one thing per Escape, and opens the menu when there is nothing to close', () => {
    render(<App />);
    revealHud();
    openSettings('Game');
    fireEvent.click(screen.getByRole('button', { name: 'Reset all settings and restart' }));
    pressKey('Escape');
    expect(screen.queryByRole('dialog', { name: 'Reset all settings' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'World settings panel' })).toBeInTheDocument();
    pressKey('Escape');
    expect(screen.queryByRole('dialog', { name: 'World settings panel' })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Game menu' })).not.toBeInTheDocument();
    pressKey('Escape');
    expect(screen.getByRole('navigation', { name: 'Game menu' })).toBeInTheDocument();
    pressKey('Escape');
    expect(screen.queryByRole('navigation', { name: 'Game menu' })).not.toBeInTheDocument();
  });

  it('keeps fullscreen in the corner after the film too', () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document.documentElement, 'requestFullscreen', { value: requestFullscreen, configurable: true });
    try {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Enter fullscreen' }));
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
    }
  });

  it('keeps one overlay open, pauses input, and restores focus on Escape', () => {
    render(<App />);
    revealHud();
    fireEvent.click(menuButton('Map'));
    fireEvent.keyDown(window, { key: 'o' });
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(true);
    expect(runtime.setInputPaused).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Teleport anywhere' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveFocus();
    expect(runtime.setInputPaused).toHaveBeenLastCalledWith(false);
    // One press, one thing: the inspector under the map takes another.
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(false);
  });

  it('renders the Three.js stage', () => {
    render(<App />);
    expect(screen.getByTestId('three-world')).toBeInTheDocument();
  });

  it('applies quality and surface choices from the world panel', () => {
    // Surface toggles are a developer control and only render behind ?dev=1.
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?dev=1');
    try {
      render(<App />);
      revealHud();
      openSettings('Graphics');
      fireEvent.click(screen.getByRole('button', { name: 'Performance' }));
      fireEvent.click(screen.getByRole('button', { name: 'Close world settings' }));
      fireEvent.click(menuButton('Dev tools'));
      fireEvent.click(screen.getByRole('switch', { name: 'Render water' }));

      expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
        quality: 'performance',
        water: false,
      }));
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  it('exposes and persists every effective rendering control', () => {
    render(<App />);
    revealHud();
    openSettings('Graphics');

    for (const label of ['Cinematic materials', 'Street lights', 'Facade details', 'Grass']) {
      fireEvent.click(screen.getByRole('switch', { name: label }));
    }
    // Their places taken by Shadows and Resolution.
    for (const gone of ['High-quality shadows', 'Dynamic resolution']) {
      expect(screen.queryByRole('switch', { name: gone })).not.toBeInTheDocument();
    }

    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
      // Balanced, the default, has them on.
      cinematicMaterials: false,
      streetLights: false,
      facadeDetails: false,
      grass: false,
    }));
  });

  it('shapes the grass with sliders that are gone with it, puts them back, and leaves the tier as it was', () => {
    render(<App />);
    revealHud();
    openSettings('Graphics');
    const slider = screen.getByRole('slider', { name: 'Grass size' });
    // The middle is the grass as it was made; the ends are the ends.
    expect(slider).toHaveValue('100');
    const reset = screen.getByRole('button', { name: 'Reset grass settings' });
    expect(reset).toBeDisabled();
    fireEvent.change(slider, { target: { value: '200' } });
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({ grass: true, grassSize: SLIDER_BOUNDS.grassSize.max }));
    fireEvent.change(screen.getByRole('slider', { name: 'Wind' }), { target: { value: '0' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Density' }), { target: { value: '200' } });
    fireEvent.change(screen.getByRole('slider', { name: 'Height' }), { target: { value: '0' } });
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
      grassWind: 0, grassDensity: SLIDER_BOUNDS.grassDensity.max, grassHeight: SLIDER_BOUNDS.grassHeight.min,
    }));
    expect(within(screen.getByRole('group', { name: 'Render quality' })).getByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem('terminalvelocity:render-options')!).grassSize).toBe(SLIDER_BOUNDS.grassSize.max);
    fireEvent.click(reset);
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(DEFAULT_RENDER_OPTIONS);
    fireEvent.click(within(screen.getByRole('group', { name: 'Grass around' })).getByRole('button', { name: 'Camera' }));
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({ grassOrigin: 'camera' }));
    fireEvent.change(screen.getByRole('slider', { name: 'Area' }), { target: { value: '200' } });
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({ grassArea: SLIDER_BOUNDS.grassArea.max, grassOrigin: 'camera' }));

    fireEvent.click(screen.getByRole('switch', { name: 'Grass' }));
    expect(screen.queryByRole('slider', { name: 'Wind' })).not.toBeInTheDocument();
  });

  it('sets every graphics option, shows the tier as Custom once one is changed, and a tier puts them all back', () => {
    render(<App />);
    revealHud();
    openSettings('Graphics');
    const quality = screen.getByRole('group', { name: 'Render quality' });
    const pressed = (name: string) => within(quality).getByRole('button', { name }).getAttribute('aria-pressed');
    expect(pressed('Balanced')).toBe('true');
    expect(pressed('Custom')).toBe('false');
    const pick = (group: string, choice: string) => fireEvent.click(
      within(screen.getByRole('group', { name: group })).getByRole('button', { name: choice }),
    );
    // Shadow detail is only there while there are shadows to draw.
    pick('Shadows', 'Off');
    expect(screen.queryByRole('group', { name: 'Shadow detail' })).not.toBeInTheDocument();
    pick('Shadows', 'Live');
    pick('Shadow detail', 'High');
    pick('Lamp light', 'Low');
    pick('Lighting', 'Full');
    const slide = (name: string, position: string) => fireEvent.change(screen.getByRole('slider', { name }), { target: { value: position } });
    slide('Draw distance', '200');
    slide('Haze', '0');
    slide('Detail distance', '200');
    pick('Full facades', 'Near');
    pick('Distant buildings', 'Simple');
    pick('Ground detail', 'Fine');
    pick('Props', 'Dense');
    slide('Resolution', '50');
    const chosen = {
      quality: 'balanced', shadows: 'live', shadowResolution: 'high', lampLight: 'low', lighting: 'full',
      sightMeters: SIGHT_BOUNDS.max, haze: 0, detailScale: SLIDER_BOUNDS.detailScale.max, facadeDistance: 'near', distantBuildings: 'simple',
      groundDetail: 'fine', streetFurniture: true, propDensity: 'dense', resolution: 0.55,
    };
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining(chosen));
    expect(JSON.parse(localStorage.getItem(RENDER_OPTIONS_STORAGE_KEY) ?? '{}')).toMatchObject(chosen);
    expect(pressed('Balanced')).toBe('false');
    expect(pressed('Custom')).toBe('true');

    pick('Props', 'None');
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({ streetFurniture: false }));

    fireEvent.click(within(quality).getByRole('button', { name: 'Performance' }));
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
      quality: 'performance', ...QUALITY_PRESETS.performance,
    }));
    expect(pressed('Performance')).toBe('true');
    expect(pressed('Custom')).toBe('false');
  });

  it('sets what the world is generated from in the settings panel, and keeps it', () => {
    render(<App />);
    revealHud();
    openSettings('World');
    const pick = (group: string, choice: string) => fireEvent.click(
      within(screen.getByRole('group', { name: group })).getByRole('button', { name: choice }),
    );
    expect(within(screen.getByRole('group', { name: 'Buildings' })).getByRole('button', { name: 'All' }))
      .toHaveAttribute('aria-pressed', 'true');
    pick('Buildings', '50%');
    pick('Building height', 'Taller');
    pick('Roads', 'Main');
    pick('Road width', 'Narrow');
    pick('Trees', 'Lush');
    pick('Tunnels', 'On');

    const world = { buildings: 0.5, buildingHeight: 1.5, roads: 'main', roadWidth: 0.85, trees: 1.6, cycleways: false, tunnels: true };
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({ world }));
    // The street furniture is a graphics option now (Props), not the world's.
    expect(screen.queryByRole('switch', { name: 'Street furniture' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Roads' })).getByRole('button', { name: 'Main' }))
      .toHaveAttribute('aria-pressed', 'true');
    expect(JSON.parse(localStorage.getItem(RENDER_OPTIONS_STORAGE_KEY) ?? '{}').world).toEqual(world);
  });

  it('keeps SMS toasts off by default and shows them once enabled', async () => {
    render(<App />);
    revealHud();
    act(() => { captured.onArea?.('Ryssbergen'); });

    // Simulate a message arrival the way the SMS ticker would: drive the phone
    // open/close path is out of scope here, so this test only proves the switch's
    // wiring — that App reads showSmsToast rather than always rendering the toast.
    openSettings('Screen');
    const toggle = screen.getByRole('switch', { name: 'Show SMS and message toasts' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  it('tunes the terrain relief from the world panel and keeps it', () => {
    // Terrain sliders are a developer control (see game/devMode.ts) and only render
    // behind the ?dev=1 gate.
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?dev=1');
    try {
      render(<App />);
      revealHud();
      fireEvent.click(menuButton('Dev tools'));

      // Off by default since 2026-11-29: on first, to tune.
      fireEvent.click(screen.getByRole('switch', { name: 'Landuse elevation' }));
      fireEvent.change(screen.getByRole('slider', { name: 'Terrain height' }), { target: { value: '3' } });
      expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
        terrain: expect.objectContaining({ enabled: true, scale: 3 }),
      }));

      fireEvent.change(screen.getByRole('slider', { name: 'Terrain edge slope' }), { target: { value: '12' } });
      expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
        terrain: expect.objectContaining({ scale: 3, slope: 12 }),
      }));

      // The toggle keeps the tuning rather than resetting it, so switching the relief back
      // on returns to the world the player had set up.
      fireEvent.click(screen.getByRole('switch', { name: 'Landuse elevation' }));
      expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
        terrain: { enabled: false, scale: 3, slope: 12, reach: 'all', elevation: 1, heights: 'survey' },
      }));
      expect(JSON.parse(localStorage.getItem('terminalvelocity:render-options') ?? '{}').terrain)
        .toEqual({ enabled: false, scale: 3, slope: 12, reach: 'all', elevation: 1, heights: 'survey' });
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  it('sets the height differences from the player\'s own world settings', () => {
    render(<App />);
    revealHud();
    openSettings('World');
    const relief = screen.getByRole('group', { name: 'Height differences' });
    // Off by default, over the real ground.
    expect(within(relief).getByRole('button', { name: 'Flat' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('group', { name: 'Hills' })).getByRole('button', { name: 'Real' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(relief).getByRole('button', { name: 'Hilly' }));
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
      terrain: expect.objectContaining({ enabled: true, scale: 3 }),
    }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Rising ground' })).getByRole('button', { name: 'Wild' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Slopes' })).getByRole('button', { name: 'Gentle' }));
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
      terrain: { enabled: true, scale: 3, slope: 12, reach: 'nature', elevation: 1, heights: 'survey' },
    }));
    // Flat switches the relief off and hides what only matters while it is on.
    fireEvent.click(within(relief).getByRole('button', { name: 'Flat' }));
    expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({
      terrain: expect.objectContaining({ enabled: false, scale: 3 }),
    }));
    expect(screen.queryByRole('group', { name: 'Slopes' })).not.toBeInTheDocument();
  });

  it('raises the hills from the survey or only from the heights tagged in OpenStreetMap', () => {
    render(<App />);
    revealHud();
    openSettings('World');
    const hills = screen.getByRole('group', { name: 'Hills' });
    for (const [name, terrain] of [
      ['OSM peaks', { elevation: 1, heights: 'osm' }], ['Real', { elevation: 1, heights: 'survey' }], ['Flat', { elevation: 0 }],
    ] as const) {
      fireEvent.click(within(hills).getByRole('button', { name }));
      expect(runtime.setRenderOptions).toHaveBeenLastCalledWith(expect.objectContaining({ terrain: expect.objectContaining(terrain) }));
      expect(within(hills).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
    }
  });

  it('keeps the developer surface out of a normal load until its button is pressed', () => {
    render(<App />);
    // The 'p' shortcut is the developer surface's own control, and does nothing without
    // the gate: a player who never opens it sees no behavior change at all.
    fireEvent.keyDown(window, { key: 'p' });
    expect(screen.queryByRole('region', { name: 'Performance monitor' })).not.toBeInTheDocument();
    expect(isDevModeEnabled()).toBe(false);
    fireEvent.click(menuButton('Dev tools'));
    expect(screen.getByRole('dialog', { name: 'Developer tools panel' })).toBeInTheDocument();
    expect(isDevModeEnabled()).toBe(true);
    // Dev mode outlives the panel.
    pressKey('Escape');
    expect(screen.queryByRole('dialog', { name: 'Developer tools panel' })).not.toBeInTheDocument();
    expect(isDevModeEnabled()).toBe(true);
  });

  it('shows the developer surface behind ?dev=1', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?dev=1');
    try {
      render(<App />);
      revealHud();
      fireEvent.click(menuButton('Dev tools'));

      expect(screen.getByRole('switch', { name: 'Physics wireframe' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Performance monitor' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Game log' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Game state' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Render water' })).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'p' });
      expect(screen.getByRole('region', { name: 'Performance monitor' })).toBeInTheDocument();
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  it('switches dev mode from the settings, at once and remembered, without rebuilding the runtime', () => {
    render(<App />);
    revealHud();
    fireEvent.click(menuButton('Settings'));
    const toggle = screen.getByRole('switch', { name: 'Developer mode' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    // The settings save on a delay, and leaving the page is what flushes one still pending.
    const saved = () => {
      fireEvent(window, new Event('pagehide'));
      return JSON.parse(localStorage.getItem('terminalvelocity:user-settings')!).devMode;
    };
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(isDevModeEnabled()).toBe(true);
    expect(saved()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close world settings' }));
    fireEvent.click(menuButton('Dev tools'));
    fireEvent.click(screen.getByRole('switch', { name: 'Game log' }));
    act(() => { captured.onMode?.('foot'); });
    expect(screen.getByText(/now foot/)).toBeInTheDocument();

    // Off again: the developer surface goes, its log with it, and the runtime that was
    // there all along is the one still there.
    fireEvent.click(menuButton('Settings'));
    fireEvent.click(screen.getByRole('switch', { name: 'Developer mode' }));
    expect(isDevModeEnabled()).toBe(false);
    expect(saved()).toBe(false);
    expect(screen.queryByRole('switch', { name: 'Game log' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Game log' })).not.toBeInTheDocument();
    expect(vi.mocked(createTerminalVelocityRuntime)).toHaveBeenCalledTimes(1);
  });

  it('opens in dev mode next time when it was left on', () => {
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
    render(<App />);
    revealHud();
    expect(isDevModeEnabled()).toBe(true);
    fireEvent.click(menuButton('Settings'));
    expect(screen.getByRole('switch', { name: 'Developer mode' })).toHaveAttribute('aria-checked', 'true');
  });

  it('logs runtime events to the dev game log when devMode is on', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?dev=1');
    try {
      render(<App />);
      revealHud();
      fireEvent.click(menuButton('Dev tools'));
      fireEvent.click(screen.getByRole('switch', { name: 'Game log' }));

      act(() => { captured.onMode?.('foot'); });

      expect(screen.getByText(/now foot/)).toBeInTheDocument();
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  it('shows story state in the dev state panel', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?dev=1');
    try {
      render(<App />);
      revealHud();
      fireEvent.click(menuButton('Dev tools'));
      fireEvent.click(screen.getByRole('switch', { name: 'Game state' }));

      const panel = screen.getByRole('region', { name: 'Game state' });
      expect(within(panel).getByText('Story flags (0)')).toBeInTheDocument();
      expect(within(panel).getByText('No beats unlocked yet.')).toBeInTheDocument();
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  it('renders blocking initial progress, compact streaming progress, and retryable errors', () => {
    render(<App />);

    act(() => captured.onStatus?.({
      source: 'maplibre',
      phase: 'loading',
      mode: 'initial',
      progress: 0.55,
      message: 'Provider data fetched',
      retryable: false,
    }));
    expect(screen.getByRole('status', { name: 'Loading world' })).toHaveAttribute('aria-valuenow', '55');

    act(() => captured.onStatus?.({
      source: 'maplibre',
      phase: 'loading',
      mode: 'streaming',
      progress: 0.7,
      message: 'Building streamed world',
      retryable: false,
    }));
    expect(screen.queryByRole('status', { name: 'Loading world' })).not.toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Streaming world' })).not.toBeInTheDocument();

    act(() => captured.onStatus?.({
      source: 'maplibre',
      phase: 'error',
      mode: 'streaming',
      progress: 0.7,
      message: 'Tile source unavailable',
      retryable: true,
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Retry world load' }));
    expect(runtime.retryWorldLoad).toHaveBeenCalledTimes(1);
  });

  it('opens and closes the overmap overlay', async () => {
    render(<App />);
    revealHud();
    fireEvent.click(menuButton('Map'));
    expect(await screen.findByText('📍 Teleport anywhere')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close map' }));
    expect(screen.queryByText('📍 Teleport anywhere')).not.toBeInTheDocument();
  });

  it('teleports the car when a preset location is selected', async () => {
    render(<App />);
    revealHud();
    fireEvent.click(menuButton('Map'));
    fireEvent.click(await screen.findByText('Gamla Stan'));
    expect(runtime.teleportTo).toHaveBeenCalledWith(18.0717, 59.3257);
  });

  it('says why a vehicle, a random place or the map did nothing while riding the bus', async () => {
    render(<App />);
    showWorld();
    revealHud();
    act(() => { captured.onMode?.('bus'); });
    runtime.spawnVehicle.mockResolvedValueOnce(false);
    fireEvent.click(menuButton('Vehicles'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Spawn a vehicle' })).getByRole('button', { name: 'Spawn 90s saloon' }));
    await act(async () => {});
    expect(hudNotice()).toHaveTextContent('GET OFF THE BUS FIRST');

    runtime.spawnRandomPlace.mockReturnValueOnce(false);
    fireEvent.click(menuButton('Random place'));
    expect(hudNotice()).toHaveTextContent('GET OFF THE BUS FIRST');

    runtime.teleportTo.mockReturnValueOnce(false);
    fireEvent.click(menuButton('Map'));
    fireEvent.click(await screen.findByText('Gamla Stan'));
    expect(hudNotice()).toHaveTextContent('GET OFF THE BUS FIRST');
  });

  it('travels to where the player really is, and says why when it cannot', async () => {
    let answer: (ok: PositionCallback, no: PositionErrorCallback) => void = () => {};
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, {
      geolocation: { getCurrentPosition: (ok: PositionCallback, no: PositionErrorCallback) => answer(ok, no) },
    }));
    try {
      render(<App />);
      showWorld();
      revealHud();
      act(() => { captured.onMode?.('foot'); });
      runtime.teleportTo.mockClear();
      const at = (longitude: number, latitude: number) => (ok: PositionCallback) => ok({ coords: { longitude, latitude } } as GeolocationPosition);
      answer = at(18.0717, 59.3257);
      fireEvent.click(menuButton('Travel to my location'));
      await waitFor(() => expect(hudNotice()).toHaveTextContent('WENT TO YOUR LOCATION'));
      expect(runtime.teleportTo).toHaveBeenCalledExactlyOnceWith(18.0717, 59.3257);
      answer = (_ok, no) => no({ code: 1 } as GeolocationPositionError);
      fireEvent.click(menuButton('Travel to my location'));
      await waitFor(() => expect(hudNotice()).toHaveTextContent('ALLOW LOCATION'));
      // Too far for this page's frame: left for the page after it.
      answer = at(2.3212, 48.8656);
      fireEvent.click(menuButton('Travel to my location'));
      await waitFor(() => expect(readResume(localStorage)?.place).toEqual({ lng: 2.3212, lat: 48.8656 }));
      expect(runtime.teleportTo).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('says so when no open place could be found, and lets the notice go', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      showWorld();
      revealHud();
      act(() => { captured.onMode?.('foot'); });
      runtime.spawnRandomPlace.mockReturnValueOnce(false);
      fireEvent.click(menuButton('Random place'));
      expect(hudNotice()).toHaveTextContent('NO OPEN PLACE IN REACH');
      act(() => { vi.advanceTimersByTime(3_000); });
      expect(hudNotice()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('spawns a gta11 vehicle from the HUD\'s vehicle menu, and closes the menu', async () => {
    render(<App />);
    showWorld();
    revealHud();
    fireEvent.click(menuButton('Vehicles'));
    const menu = screen.getByRole('dialog', { name: 'Spawn a vehicle' });
    fireEvent.click(within(menu).getByRole('button', { name: 'Spawn Helicopter' }));
    expect(runtime.spawnVehicle).toHaveBeenCalledWith('helicopter', undefined);
    expect(screen.queryByRole('dialog', { name: 'Spawn a vehicle' })).not.toBeInTheDocument();
    await act(async () => {});
    expect(hudNotice()).toBeNull();
  });

  it('opens the vehicle menu on N, spawns a car from it, and clears the spawned ones', () => {
    render(<App />);
    showWorld();
    fireEvent.keyDown(window, { key: 'n' });
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Spawn a vehicle' })).getByRole('button', { name: 'Spawn 90s saloon' }));
    expect(runtime.spawnVehicle).toHaveBeenCalledWith('traffic', expect.any(Number));
    fireEvent.keyDown(window, { key: 'n' });
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Spawn a vehicle' })).getByRole('button', { name: 'Remove spawned vehicles' }));
    expect(runtime.clearVehicles).toHaveBeenCalledTimes(1);
    expect(hudNotice()).toHaveTextContent('2 VEHICLES REMOVED');
  });

  it('says so when a vehicle would not spawn', async () => {
    render(<App />);
    showWorld();
    runtime.spawnVehicle.mockResolvedValueOnce(false);
    fireEvent.keyDown(window, { key: 'n' });
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Spawn a vehicle' })).getByRole('button', { name: 'Spawn Airplane' }));
    await act(async () => {});
    expect(hudNotice()).toHaveTextContent('THAT VEHICLE WOULD NOT LOAD');
  });

  it('aims the view with a drag over the world, as gta11 does with pointer lock off', () => {
    render(<App />);
    act(() => { captured.onMode?.('foot'); });
    const view = screen.getByTestId('three-world');
    fireEvent.pointerDown(view, { pointerId: 3, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(view, { pointerId: 3, clientX: 130, clientY: 90 });
    expect(runtime.addLookDelta).toHaveBeenLastCalledWith(30, -10);
    fireEvent.pointerUp(view, { pointerId: 3 });
    fireEvent.pointerMove(view, { pointerId: 3, clientX: 200, clientY: 90 });
    expect(runtime.addLookDelta).toHaveBeenCalledTimes(1);
  });

  it('opens the inventory with I, lists what the runtime reports, and uses and drops through it', () => {
    render(<App />);
    act(() => { captured.onMode?.('foot'); });
    act(() => { captured.onInventory?.([{ item: 'crowbar', count: 1 }, { item: 'cola', count: 2 }, ...Array(10).fill(null)]); });
    fireEvent.keyDown(window, { key: 'i' });
    const panel = screen.getByRole('dialog', { name: 'Inventory' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Slot 2: COLA, 2' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Use' }));
    expect(runtime.useItem).toHaveBeenLastCalledWith(1);
    fireEvent.click(within(panel).getByRole('button', { name: 'Drop' }));
    expect(runtime.dropItem).toHaveBeenLastCalledWith(1);
    fireEvent.keyDown(window, { key: 'i' });
    expect(screen.queryByRole('dialog', { name: 'Inventory' })).toBeNull();
  });

  it('opens the inventory from the menu, pulls out the phone, shows GPS coordinates, and toggles building info', () => {
    render(<App />);
    act(() => { captured.onArea?.('Sickla'); });
    fireEvent.click(menuButton('Inventory'));
    const panel = screen.getByRole('dialog', { name: 'Inventory' });
    const gps = within(panel).getByRole('region', { name: 'GPS reader' });
    expect(gps).toHaveTextContent('Sickla');
    expect(gps).toHaveTextContent('59.32100° N');
    expect(gps).toHaveTextContent('18.09850° E');

    fireEvent.click(within(panel).getByRole('switch', { name: 'Building info' }));
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('complementary', { name: 'Rendered world inspector' })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole('button', { name: 'Pull out phone' }));
    expect(screen.queryByRole('dialog', { name: 'Inventory' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Mobile phone' })).toBeInTheDocument();
  });

  it('puts a quick button on screen from the settings, works it, and remembers it', () => {
    render(<App />);
    act(() => { captured.onMode?.('foot'); });
    openSettings('Screen');
    // Its name is not given away before it is found.
    expect(screen.queryByRole('switch', { name: 'Flashlight button' })).not.toBeInTheDocument();
    for (const name of ['Headlights', 'Inspect world']) {
      fireEvent.click(screen.getByRole('switch', { name: `${name} button` }));
    }
    const quick = () => within(screen.getByRole('group', { name: 'Quick menu' }));
    // Nothing to light on foot.
    expect(quick().getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Objectives', 'Inspect world']);
    fireEvent.click(quick().getByRole('button', { name: 'Inspect world' }));
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(true);
    act(() => { captured.onMode?.('vehicle'); });
    fireEvent.click(quick().getByRole('button', { name: 'Headlights' }));
    expect(runtime.toggleHeadlights).toHaveBeenCalledTimes(1);

    fireEvent(window, new Event('pagehide'));
    expect(loadUserSettings(localStorage).quickMenu).toEqual(['objectives', 'inspect', 'headlights']);
  });

  it('starts the runtime from the saved inventory, and saves what it reports', () => {
    vi.useFakeTimers();
    try {
      const saved: Inventory = [{ item: 'crowbar', count: 1 }, { item: 'pistol', count: 1 }, ...Array(INVENTORY_SLOTS - 2).fill(null)];
      saveInventory(localStorage, saved);
      render(<App />);
      expect(captured.initialInventory).toEqual(saved);
      const next: Inventory = [{ item: 'crowbar', count: 1 }, null, { item: 'water', count: 1 }, ...Array(INVENTORY_SLOTS - 3).fill(null)];
      act(() => { captured.onInventory?.(next); });
      act(() => { vi.advanceTimersByTime(STAMINA_SAVE_INTERVAL_MS); });
      expect(loadInventory(localStorage)).toEqual(next);
      // One inside the interval is flushed when the page goes.
      const last: Inventory = [null, null, { item: 'water', count: 1 }, ...Array(INVENTORY_SLOTS - 3).fill(null)];
      act(() => { captured.onInventory?.(last); });
      act(() => { window.dispatchEvent(new Event('pagehide')); });
      expect(loadInventory(localStorage)).toEqual(last);
    } finally {
      vi.useRealTimers();
    }
  });

  it('erases a carried inventory on NEW GAME, even with nothing else saved', () => {
    // Only the inventory: a player who started from the map, searched a station and came
    // back has no story or stamina for the start screen to see.
    saveInventory(localStorage, [{ item: 'crowbar', count: 1 }, { item: 'pistol', count: 1 }, ...Array(INVENTORY_SLOTS - 2).fill(null)]);
    showTitle();
    render(<App />);
    startNewGame();
    expect(localStorage.getItem(INVENTORY_SAVE_STORAGE_KEY)).toBeNull();
    expect(runtime.resetProgress).toHaveBeenCalledTimes(1);
    // Nor written back as the page goes.
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(loadInventory(localStorage)).toEqual(newGameInventory());
  });

  it('counts what a new game starts with as nothing to erase', () => {
    saveInventory(localStorage, newGameInventory());
    showTitle();
    render(<App />);
    startNewGame();
    // The save as it was, not erased.
    expect(runtime.resetProgress).not.toHaveBeenCalled();
    expect(localStorage.getItem(INVENTORY_SAVE_STORAGE_KEY)).not.toBeNull();
  });

  it('plays what the fight makes heard, unlocked by a press, and not once switched off', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'q' });
    expect(combatSounds.unlock).toHaveBeenCalled();
    act(() => { captured.onCombatSound?.('pistol'); });
    expect(combatSounds.play).toHaveBeenLastCalledWith('pistol');
    expect(combatSounds.setEnabled).toHaveBeenLastCalledWith(true);
    revealHud();
    fireEvent.click(menuButton('Settings'));
    fireEvent.click(screen.getByRole('switch', { name: 'Sound effects' }));
    expect(combatSounds.setEnabled).toHaveBeenLastCalledWith(false);
  });

  it('pulls the trigger with the left button on foot, and lets go with it', () => {
    render(<App />);
    act(() => { captured.onMode?.('foot'); });
    const view = screen.getByTestId('three-world');
    fireEvent.pointerDown(view, { pointerId: 4, button: 0, clientX: 100, clientY: 100 });
    expect(runtime.setTrigger).toHaveBeenLastCalledWith(true);
    fireEvent.pointerUp(view, { pointerId: 4 });
    expect(runtime.setTrigger).toHaveBeenLastCalledWith(false);
    runtime.setTrigger.mockClear();
    fireEvent.pointerDown(view, { pointerId: 5, button: 2, clientX: 100, clientY: 100 });
    expect(runtime.setTrigger).not.toHaveBeenCalledWith(true);
  });

  it('draws a weapon with each of 1 to 8 on foot only, and switches enemies with K', () => {
    render(<App />);
    expect(runtime.setEnemies).toHaveBeenLastCalledWith(false);
    act(() => { captured.onMode?.('bus'); });
    fireEvent.keyDown(window, { key: '1' });
    expect(runtime.selectWeapon).not.toHaveBeenCalled();
    act(() => { captured.onMode?.('foot'); });
    fireEvent.keyDown(window, { key: '1' });
    fireEvent.keyDown(window, { key: '3' });
    fireEvent.keyDown(window, { key: '5' });
    fireEvent.keyDown(window, { key: '8' });
    fireEvent.keyDown(window, { key: '9' });
    expect(runtime.selectWeapon.mock.calls).toEqual([['crowbar'], ['shotgun'], ['sniper'], ['chainsaw']]);
    fireEvent.keyDown(window, { key: 'k' });
    expect(runtime.setEnemies).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: 'k' });
    expect(runtime.setEnemies).toHaveBeenLastCalledWith(false);
  });

  it('calls the zombie horde and sends it off with its button, and starts without it', () => {
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ quickMenu: ['horde'], revision: 4 }));
    render(<App />);
    act(() => { captured.onMode?.('foot'); });
    expect(runtime.setHorde).toHaveBeenLastCalledWith(false);
    fireEvent.click(screen.getByRole('button', { name: 'Zombie horde' }));
    expect(runtime.setHorde).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Zombie horde, End horde' }));
    expect(runtime.setHorde).toHaveBeenLastCalledWith(false);
  });

  it('looks through the scope with Q or the right button, on foot only', () => {
    render(<App />);
    act(() => { captured.onMode?.('vehicle'); });
    fireEvent.keyDown(window, { key: 'q' });
    expect(runtime.toggleScope).not.toHaveBeenCalled();
    act(() => { captured.onMode?.('foot'); });
    fireEvent.keyDown(window, { key: 'q' });
    expect(runtime.toggleScope).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(screen.getByTestId('three-world'), { pointerId: 5, button: 2, clientX: 100, clientY: 100 });
    expect(runtime.toggleScope).toHaveBeenCalledTimes(2);
  });

  it('shows health and the weapon only while there is a fight', () => {
    render(<App />);
    const reading: CombatReading = {
      weapon: null, hp: 100, maxHp: 100, enemiesOn: false, hordeOn: false, enemies: 0, kills: 0, destroyed: 0, ammo: null, scoped: false,
    };
    act(() => { captured.onCombat?.(reading); });
    expect(screen.queryByRole('meter', { name: 'Health' })).toBeNull();
    act(() => { captured.onCombat?.({ ...reading, weapon: 'pistol' }); });
    expect(screen.getByRole('meter', { name: 'Health' })).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('PISTOL')).toBeInTheDocument();
    act(() => { captured.onCombat?.({ ...reading, enemiesOn: true, hp: 40, kills: 3 }); });
    expect(screen.getByRole('meter', { name: 'Health' })).toHaveAttribute('aria-valuenow', '40');
    expect(screen.getByText('KILLS 3')).toBeInTheDocument();
  });

  it('names the helicopter\'s controls while flying one', () => {
    render(<App />);
    revealHud();
    act(() => {
      captured.onVehicleKind?.('helicopter');
      captured.onMode?.('vehicle');
    });
    const legend = document.querySelector('.control-hint') as HTMLElement;
    expect(within(legend).getByText('DASH')).toBeInTheDocument();
    expect(within(legend).getByText('GET OUT')).toBeInTheDocument();
    // And the touch buttons follow it: JUMP is the climb.
    expect(screen.getByRole('button', { name: 'Ascend', hidden: true })).toBeInTheDocument();
  });

  it('keeps actions out of the settings panel, which holds settings only', () => {
    render(<App />);
    revealHud();
    fireEvent.click(menuButton('Settings'));
    const panel = screen.getByRole('dialog', { name: 'World settings panel' });
    expect(within(panel).queryByRole('button', { name: 'Spawn a car' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Spawn at random open place' })).not.toBeInTheDocument();
  });

  it('presses the legend\'s action keys as their keys would', () => {
    render(<App />);
    revealHud();
    act(() => { captured.onMode?.('foot'); });
    const legend = document.querySelector('.control-hint') as HTMLElement;
    fireEvent.click(within(legend).getByRole('button', { name: /ENTER CAR/ }));
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
    fireEvent.click(within(legend).getByRole('button', { name: /CAMERA/ }));
    expect(runtime.setCameraMode).toHaveBeenLastCalledWith('cinematic');
    fireEvent.click(within(legend).getByRole('button', { name: /SPAWN VEHICLE/ }));
    expect(screen.getByRole('dialog', { name: 'Spawn a vehicle' })).toBeInTheDocument();
    // A held key is a label, not a button: a click cannot hold W down.
    expect(within(legend).queryByRole('button', { name: /WALK/ })).not.toBeInTheDocument();
    expect(within(legend).getByText('WALK')).toBeInTheDocument();
  });

  it('toggles the rendered-world inspector with O without opening the map', () => {
    render(<App />);
    revealHud();
    fireEvent.keyDown(window, { key: 'o' });
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('complementary', { name: 'Rendered world inspector' })).toBeInTheDocument();
    expect(screen.queryByText('📍 Teleport anywhere')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(false);
  });

  it('holds on to what is clicked with the inspector out, and neither fires nor holds on a drag', () => {
    render(<App />);
    revealHud();
    fireEvent.keyDown(window, { key: 'o' });
    const view = screen.getByTestId('three-world');
    runtime.setTrigger.mockClear();
    fireEvent.pointerDown(view, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(view, { pointerId: 1, clientX: 180, clientY: 100 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 180, clientY: 100 });
    expect(runtime.holdInspection).not.toHaveBeenCalled();
    fireEvent.pointerDown(view, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(view, { pointerId: 1, clientX: 103, clientY: 100 });
    expect(runtime.holdInspection).toHaveBeenCalledWith(103, 100);
    expect(runtime.setTrigger).not.toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close inspector' }));
    expect(runtime.setInspectorEnabled).toHaveBeenLastCalledWith(false);
  });

  it('toggles the performance monitor with P behind the developer gate', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?dev=1');
    try {
      render(<App />);
      fireEvent.keyDown(window, { key: 'p' });
      expect(screen.getByRole('region', { name: 'Performance monitor' })).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'p' });
      expect(screen.queryByRole('region', { name: 'Performance monitor' })).not.toBeInTheDocument();
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  it('opens the bus picker on B and closes it again on B', async () => {
    render(<App />);

    fireEvent.keyDown(window, { key: 'b' });
    expect(await screen.findByText('BUS LINE')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'b' });
    expect(screen.queryByText('BUS LINE')).not.toBeInTheDocument();
  });

  it('enters the riding state once a resolved route is confirmed', async () => {
    render(<App />);
    revealHud();
    await startRide();

    expect(runtime.startBusRide).toHaveBeenCalledWith(ROUTE_PATH, []);
    expect(screen.queryByText('BUS LINE')).not.toBeInTheDocument();
    expect(screen.getByText('GET OFF', { selector: '.control-hint span' })).toBeInTheDocument();
    expect(screen.queryByText('DRIVE')).not.toBeInTheDocument();

    openSettings('Camera');
    // The ride starts on whichever shot the runtime picked, and the camera stays switchable.
    for (const button of cameraButtons()) expect(button).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Cinematic' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sets the player down on foot instead of reopening the picker when B is pressed while riding', async () => {
    render(<App />);
    revealHud();
    await startRide();

    fireEvent.keyDown(window, { key: 'b' });

    expect(runtime.stopBusRide).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('BUS LINE')).not.toBeInTheDocument();
    // The stop must actually leave the riding state, not just call the runtime —
    // and it lands on foot, not back behind the wheel.
    expect(screen.getByText('WALK')).toBeInTheDocument();
    expect(screen.queryByText('GET OFF', { selector: '.control-hint span' })).not.toBeInTheDocument();
    expect(screen.queryByText('DRIVE')).not.toBeInTheDocument();
  });

  it('stays in the driving state when the runtime rejects the ride start', async () => {
    // A rejected start announces neither a mode nor a camera, exactly as the real
    // runtime's early return does.
    runtime.startBusRide.mockImplementationOnce(() => {});
    render(<App />);
    revealHud();
    await startRide();

    expect(runtime.startBusRide).toHaveBeenCalledWith(ROUTE_PATH, []);
    expect(screen.getByText('DRIVE')).toBeInTheDocument();
    expect(screen.queryByText('GET OFF', { selector: '.control-hint span' })).not.toBeInTheDocument();

    openSettings('Camera');
    for (const button of cameraButtons()) expect(button).toBeEnabled();
  });

  it('follows the runtime onto foot when it ends the ride by itself', async () => {
    render(<App />);
    revealHud();
    await startRide();

    // What arrival at the end of the path does from inside useFrame.
    act(() => { captured.onCameraMode?.('chase'); captured.onMode?.('foot'); });

    expect(screen.getByText('WALK')).toBeInTheDocument();
    expect(screen.queryByText('GET OFF', { selector: '.control-hint span' })).not.toBeInTheDocument();
    openSettings('Camera');
    expect(screen.getByRole('button', { name: 'Chase' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('has no phone until it is picked up on Sergels torg, and keeps it after a reload', () => {
    const first = render(<App />);
    expect(runtime.setPhonePickupAvailable).toHaveBeenLastCalledWith(true);
    menuButton('Map');
    expect(screen.queryByRole('button', { name: /^Phone/ })).not.toBeInTheDocument();
    // T does nothing without one.
    fireEvent.keyDown(window, { key: 't' });
    expect(screen.queryByRole('dialog', { name: /phone/i })).not.toBeInTheDocument();

    act(() => { captured.onPhoneFound?.(); });
    expect(menuButton(/^Phone/)).toBeInTheDocument();
    expect(runtime.setPhonePickupAvailable).toHaveBeenLastCalledWith(false);
    first.unmount();

    // Saved with the story: it does not go back on the plaza.
    runtime.setPhonePickupAvailable.mockClear();
    render(<App />);
    expect(menuButton(/^Phone/)).toBeInTheDocument();
    expect(runtime.setPhonePickupAvailable).not.toHaveBeenCalledWith(true);
  });

  it('leads to the GPS from Objectives, and has the GPS to guide with once it is found', async () => {
    const first = render(<App />);
    expect(runtime.setGpsPickupAvailable).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: 'y' });
    expect(screen.queryByRole('dialog', { name: 'GPS' })).not.toBeInTheDocument();
    act(() => { captured.onDriverDialogue?.(true, true); });
    fireEvent.keyDown(window, { key: 'Enter' });
    act(() => { captured.onDriverDialogue?.(false); });

    // Its button is on screen from the first, with how many are still open.
    expect(within(screen.getByRole('group', { name: 'Quick menu' })).getByRole('button', { name: 'Objectives, 1 open' })).toHaveTextContent('1');

    // The finder is on from the driver's word; off and on again from the list.
    fireEvent.keyDown(window, { key: 'h' });
    fireEvent.click(screen.getByRole('button', { name: /^Stop showing the way/ }));
    expect(screen.queryByRole('group', { name: 'Looking for' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Show the way/ }));
    expect(screen.queryByRole('dialog', { name: 'Objectives' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Looking for' })).getByText('Kaknästornet')).toBeInTheDocument();

    // The one canvas is the world's until there is a GPS to draw.
    expect(document.querySelector('.hud-gps')).toBeNull();
    act(() => { captured.onGpsFound?.(); });
    const device = screen.getByRole('button', { name: 'Open GPS' });
    expect(screen.getByRole('button', { name: 'Objectives' })).toHaveTextContent('');
    expect(runtime.setGps).toHaveBeenLastCalledWith(device);
    expect(runtime.setGpsPickupAvailable).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole('group', { name: 'Looking for' })).not.toBeInTheDocument();

    fireEvent.click(device);
    const panel = within(screen.getByRole('dialog', { name: 'GPS' }));
    fireEvent.click(panel.getByRole('button', { name: 'Far' }));
    expect(runtime.setGpsSpan).toHaveBeenLastCalledWith('far');
    fireEvent.click(panel.getByRole('switch', { name: 'Map on screen' }));
    expect(device).not.toBeInTheDocument();
    expect(runtime.setGps).toHaveBeenLastCalledWith(null);
    fireEvent.click(panel.getByRole('button', { name: 'Choose on the map' }));
    const map = await screen.findByRole('dialog', { name: 'Guide me to' });
    fireEvent.click(within(map).getByRole('button', { name: /Sergels Torg/ }));
    expect(within(screen.getByRole('group', { name: 'Looking for' })).getByText('Sergels Torg')).toBeInTheDocument();
    first.unmount();

    // Kept with the story and the settings.
    render(<App />);
    expect(menuButton(/^GPS/)).toBeInTheDocument();
    expect(runtime.setGpsSpan).toHaveBeenLastCalledWith('far');
  });

  it('hands the runtime an ENTER button that gets in when clicked', () => {
    render(<App />);
    const button = runtime.setEnterButton.mock.lastCall?.[0] as HTMLButtonElement | undefined;
    expect(button).toBeInstanceOf(HTMLButtonElement);
    // Hidden until the runtime finds a vehicle in reach and places it over it.
    expect(button!.hidden).toBe(true);
    button!.hidden = false;
    runtime.toggleVehicle.mockClear();
    fireEvent.click(button!);
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
  });

  it('hands the runtime a TALK button for the driver that presses what E presses', () => {
    render(<App />);
    act(() => { captured.onMode?.('bus'); });
    const button = runtime.setTalkButton.mock.lastCall?.[0] as HTMLButtonElement | undefined;
    expect(button).toBeInstanceOf(HTMLButtonElement);
    expect(button!.hidden).toBe(true);
    button!.hidden = false;
    runtime.toggleVehicle.mockClear();
    fireEvent.click(button!);
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
  });

  it('hands the runtime a GET OFF button that stops the ride when clicked', () => {
    render(<App />);
    act(() => { captured.onMode?.('bus'); });
    const button = runtime.setExitBusButton.mock.lastCall?.[0] as HTMLButtonElement | undefined;
    expect(button).toBeInstanceOf(HTMLButtonElement);
    // Hidden until the runtime finds the rider at the door and places it on it.
    expect(button!.hidden).toBe(true);
    button!.hidden = false;
    runtime.stopBusRide.mockClear();
    fireEvent.click(button!);
    expect(runtime.stopBusRide).toHaveBeenCalledTimes(1);
  });

  describe('the radio', () => {
    const power = () => screen.getByRole('switch', { name: /^Radio/ });
    const station = (name: RegExp) => screen.getByRole('button', { name });

    it('is on in a new game, at the piano, through every mode until the player turns it off', () => {
      localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ radioStation: 'puls' }));
      render(<App />);
      fireEvent.click(menuButton('Radio'));
      expect(power()).toBeChecked();
      expect(station(/^88\.8/)).toHaveAttribute('aria-pressed', 'true');
      act(() => { captured.onMode?.('foot'); });
      expect(power()).toBeChecked();
      fireEvent.click(power());
      expect(power()).not.toBeChecked();
      act(() => { captured.onMode?.('bus'); });
      expect(power()).not.toBeChecked();
      pressKey('m');
      expect(power()).toBeChecked();
    });

    it('is off after a load, unless it was on in the page the load was made from', () => {
      sessionStorage.clear();
      const resume = JSON.stringify({ place: { lng: 18.07, lat: 59.32 }, timeOfDay: 12 });
      localStorage.setItem('terminalvelocity.resume.v1', resume);
      const first = render(<App />);
      fireEvent.click(menuButton('Radio'));
      expect(power()).not.toBeChecked();
      fireEvent.click(power());
      first.unmount();
      localStorage.setItem('terminalvelocity.resume.v1', resume);
      render(<App />);
      fireEvent.click(menuButton('Radio'));
      expect(power()).toBeChecked();
    });

    it('opens a small menu of its own from its button on the screen, which plays the station picked', () => {
      sessionStorage.clear();
      localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ quickMenu: ['radio'], revision: 4 }));
      localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place: { lng: 18.07, lat: 59.32 }, timeOfDay: 12 }));
      render(<App />);
      const button = within(screen.getByRole('group', { name: 'Quick menu' })).getByRole('button', { name: 'Radio' });
      fireEvent.click(button);
      const menu = screen.getByRole('dialog', { name: 'Radio' });
      expect(power()).not.toBeChecked();
      expect(button).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(within(menu).getByRole('button', { name: /Puls/ }));
      expect(power()).toBeChecked();
      expect(within(menu).getByRole('button', { name: /Puls/ })).toHaveAttribute('aria-pressed', 'true');
      // Pressed again it closes the menu and leaves the radio playing.
      fireEvent.click(button);
      expect(screen.queryByRole('dialog', { name: 'Radio' })).toBeNull();
      expect(button).toHaveAttribute('aria-pressed', 'true');
    });

    it('changes station with comma and period while it is on, and remembers where the dial was left', () => {
      render(<App />);
      fireEvent.click(menuButton('Radio'));
      pressKey('.');
      expect(station(/^93\.4/)).toHaveAttribute('aria-pressed', 'true');
      pressKey(',');
      pressKey(',');
      expect(station(/^104\.7/)).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(power());
      pressKey('.');
      fireEvent.click(power());
      expect(station(/^104\.7/)).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('opens the letterbox slowly only on the way out of the opening film', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      const letterbox = screen.getByTestId('cinematic-letterbox');
      expect(letterbox).not.toHaveClass('is-opening');
      act(() => { captured.onOpeningHold?.(true); });
      expect(letterbox).toHaveClass('is-opening');
      act(() => { captured.onOpeningHold?.(false); });
      expect(letterbox).toHaveClass('is-opening');
      act(() => { vi.advanceTimersByTime(12_000); });
      expect(letterbox).not.toHaveClass('is-opening');
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes the page fullscreen from the start screen\'s symbol, and only from there', () => {
    const requestFullscreen = vi.fn(() => Promise.resolve());
    Object.defineProperty(document.documentElement, 'requestFullscreen', { value: requestFullscreen, configurable: true });
    try {
      render(<App />);
      act(() => {
        captured.onCameraMode?.('cinematic');
        captured.onOpeningHold?.(true);
      });
      const fullscreen = screen.getByRole('button', { name: 'Enter fullscreen' });
      // A symbol, with no word beside it.
      expect(fullscreen).toHaveTextContent('');
      fireEvent.click(fullscreen);
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      // Still on the film: fullscreen is not starting.
      expect(runtime.setCameraMode).not.toHaveBeenLastCalledWith('chase');
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
    }
  });

  it('keeps fullscreen in the top-left corner from the loading screen on', () => {
    Object.defineProperty(document.documentElement, 'requestFullscreen', { value: vi.fn(() => Promise.resolve()), configurable: true });
    try {
      render(<App />);
      act(() => captured.onStatus?.({
        source: 'maplibre', phase: 'loading', mode: 'initial', progress: 0.2, message: 'Fetching', retryable: false,
      }));
      expect(screen.getByRole('status', { name: 'Loading world' })).toBeInTheDocument();
      const during = screen.getByRole('button', { name: 'Enter fullscreen' });
      // Its own corner, not the menu's cluster on the right.
      expect(during).toHaveClass('corner-fullscreen');
      expect(during.closest('.corner-buttons')).toBeNull();
      // Through the film and into play, the same button in the same place.
      act(() => {
        captured.onStatus?.({ source: 'maplibre', phase: 'ready', mode: 'initial', progress: 1, message: 'Ready', retryable: false });
        captured.onCameraMode?.('cinematic');
        captured.onOpeningHold?.(true);
      });
      expect(screen.getByRole('button', { name: 'Enter fullscreen' })).toBe(during);
      act(() => { captured.onOpeningHold?.(false); });
      expect(screen.getByRole('button', { name: 'Enter fullscreen' })).toBe(during);
    } finally {
      delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
    }
  });

  it('shows and clears the runtime\'s transient hint', async () => {
    render(<App />);

    act(() => { captured.onHint?.('PULLING IN…'); });
    expect(screen.getByText('PULLING IN…')).toHaveClass('action-hint');

    act(() => { captured.onHint?.(null); });
    expect(screen.queryByText('PULLING IN…')).not.toBeInTheDocument();
  });

  it('draws a key to press as a button with its key, which does what the key does', () => {
    render(<App />);
    for (const [prompt, label] of [['E · LISTEN', 'LISTEN'], ['E · DISMOUNT', 'DISMOUNT']]) {
      act(() => { captured.onHint?.(prompt); });
      // Announced whole, not drawn as a line to read.
      expect(screen.getByText(prompt)).toHaveClass('sr-only');
      const button = screen.getByRole('button', { name: label });
      expect(button).toHaveAttribute('aria-keyshortcuts', 'E');
      expect(within(button).getByText('E')).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole('button', { name: 'DISMOUNT' }));
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
  });

  it('draws no prompt where a floating button on the thing already offers the press', () => {
    render(<App />);
    for (const prompt of ['E · ENTER CAR', 'E · ENTER SEDAN', 'E · MOUNT HORSE', 'E · GET OFF', 'E · TALK TO DRIVER']) {
      act(() => { captured.onHint?.(prompt); });
      expect(screen.getByText(prompt)).toHaveClass('sr-only');
      expect(document.querySelector('.action-prompt')).toBeNull();
    }
  });

  it('shows prompts and warnings without the key legend, but not the riding legend that stays up all ride', () => {
    render(<App />);
    for (const prompt of ['SWIM FOR SHORE', 'PULLING IN…']) {
      act(() => { captured.onHint?.(prompt); });
      expect(screen.getByText(prompt)).toHaveClass('action-hint');
    }
    for (const label of ['LISTEN']) {
      act(() => { captured.onHint?.(`E · ${label}`); });
      expect(screen.getByRole('button', { name: label })).toHaveClass('action-hint');
    }
    act(() => {
      captured.onMode?.('bus');
      captured.onHint?.('PRESS B TO GET OFF');
    });
    expect(screen.getByText('PRESS B TO GET OFF')).toHaveClass('sr-only');
    expect(screen.queryByRole('button', { name: 'GET OFF' })).not.toBeInTheDocument();
    // With the legend up, it shows with it: as B, which gets off.
    revealHud();
    const getOff = screen.getByRole('button', { name: 'GET OFF' });
    expect(getOff).toHaveAttribute('aria-keyshortcuts', 'B');
    fireEvent.click(getOff);
    expect(runtime.stopBusRide).toHaveBeenCalledTimes(1);
  });

  it('offers no horse on foot while there is none in the world', () => {
    render(<App />);
    revealHud();
    act(() => { captured.onMode?.('foot'); });
    expect(screen.getByText('ENTER CAR')).toBeInTheDocument();
    expect(screen.queryByText(/MOUNT HORSE/)).not.toBeInTheDocument();
  });

  it('shows a line somebody said, and shows it again when they repeat themselves', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      revealHud();

      act(() => { captured.onSpeech?.('Do not show us the phone.'); });
      expect(screen.getByText('Do not show us the phone.')).toBeInTheDocument();

      // A speaker's lines wrap, so the same sentence twice running is two events. The
      // hold timer having expired on the first must not swallow the second.
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(screen.queryByText('Do not show us the phone.')).not.toBeInTheDocument();
      act(() => { captured.onSpeech?.('Do not show us the phone.'); });
      expect(screen.getByText('Do not show us the phone.')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the runtime to get in or out of the car on E, but not in freecam', () => {
    render(<App />);

    fireEvent.keyDown(window, { key: 'e' });
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);

    // Getting into a car you have detached the camera from is meaningless, so E does
    // nothing in freecam. Two presses of C from chase reach it.
    for (let press = 0; press < 2; press += 1) fireEvent.keyDown(window, { key: 'c' });
    expect(runtime.setCameraMode).toHaveBeenLastCalledWith('freecam');
    fireEvent.keyDown(window, { key: 'e' });
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
  });

  it('opens the driver\'s question when the runtime says so, even with the HUD hidden', () => {
    render(<App />);
    const dialog = talkToDriver();
    expect(within(dialog).getByText('are you sure you want to get off here?')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'yes' })).toHaveFocus();
  });

  it('pulls in and lets the rider off once the driver has said ok to yes', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      revealHud();
      talkToDriver();
      pressKey('y');
      expect(screen.getByText('ok')).toBeInTheDocument();
      // Acknowledged first; the bus does nothing until "ok" has had its time.
      expect(runtime.stopBusRide).not.toHaveBeenCalled();

      act(() => { vi.advanceTimersByTime(2_000); });
      expect(runtime.closeDriverDialogue).toHaveBeenCalledTimes(1);
      expect(runtime.stopBusRide).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog', { name: 'Driver' })).not.toBeInTheDocument();
      expect(screen.getByText('WALK')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('closes on no and rides on, and the E that moves on from ok does not ask again', () => {
    render(<App />);
    revealHud();
    talkToDriver();
    pressKey('n');
    pressKey('e');

    expect(runtime.closeDriverDialogue).toHaveBeenCalledTimes(1);
    expect(runtime.stopBusRide).not.toHaveBeenCalled();
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Driver' })).not.toBeInTheDocument();
    expect(screen.getByText('GET OFF', { selector: '.control-hint span' })).toBeInTheDocument();
  });

  it('sends the player to Kaknästornet from the opening ride, and shows the way there', () => {
    render(<App />);
    act(() => { captured.onMode?.('bus'); captured.onDriverDialogue?.(true, true); });
    expect(screen.queryByRole('group', { name: 'Looking for' })).not.toBeInTheDocument();
    pressKey('Enter');
    expect(runtime.hearDriverErrand).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole('group', { name: 'Looking for' })).getByText('Kaknästornet')).toBeInTheDocument();
    expect(runtime.setLookFor).toHaveBeenLastCalledWith(expect.objectContaining({ pickedId: 'story:kaknastornet' }));
    const saved = JSON.parse(localStorage.getItem('terminalvelocity.story.v1')!) as { flags: string[]; questLog: { beatId: string }[] };
    expect(saved.flags).toContain('errand:buy-gps');
    expect(saved.questLog.map((entry) => entry.beatId)).toContain('driver-errand');
  });

  it('closes with nothing done on Escape at the question', () => {
    render(<App />);
    talkToDriver();
    pressKey('Escape');
    expect(runtime.closeDriverDialogue).toHaveBeenCalledTimes(1);
    expect(runtime.stopBusRide).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Driver' })).not.toBeInTheDocument();
  });

  it('gets off once on B while the driver is talking, and the stop ends the conversation', () => {
    render(<App />);
    talkToDriver();
    pressKey('b');
    expect(runtime.stopBusRide).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: 'Driver' })).not.toBeInTheDocument();
    expect(runtime.closeDriverDialogue).not.toHaveBeenCalled();
  });

  it('records leaving the bus, which the bonfire beat waits on', () => {
    render(<App />);
    const saved = () => (JSON.parse(localStorage.getItem('terminalvelocity.story.v1') ?? '{"flags":[]}') as { flags: string[] }).flags;
    act(() => { captured.onMode?.('foot'); });
    expect(saved()).not.toContain('opening:left-bus');
    act(() => { captured.onMode?.('bus'); });
    act(() => { captured.onMode?.('foot'); });
    expect(saved()).toContain('opening:left-bus');
  });

  it('records the talk and the answer in the saved story', () => {
    render(<App />);
    talkToDriver();
    const saved = () => (JSON.parse(localStorage.getItem('terminalvelocity.story.v1') ?? '{"flags":[]}') as { flags: string[] }).flags;
    expect(saved()).toContain('opening:asked-driver');
    pressKey('n');
    expect(saved()).toContain('opening:told-driver-no');
    expect(saved()).not.toContain('opening:told-driver-yes');
  });

  it('gives touch no TALK button aboard: the floating one on the driver carries it', () => {
    render(<App />);
    revealHud();
    act(() => {
      captured.onMode?.('bus');
      captured.onHint?.('E · TALK TO DRIVER');
    });
    expect(screen.queryByRole('button', { name: 'Talk to driver', hidden: true })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'TALK TO DRIVER' })).not.toBeInTheDocument();
  });

  it('shows the stamina meter with the HUD hidden while the ball is out, and hides it full and uncurled', () => {
    render(<App />);
    // Booted in zen mode.
    act(() => { captured.onStamina?.({ current: 100, max: 100, balled: false, climbing: false }); });
    expect(screen.queryByRole('meter', { name: 'Stamina' })).not.toBeInTheDocument();
    act(() => { captured.onStamina?.({ current: 100, max: 100, balled: true, climbing: false }); });
    expect(screen.getByRole('meter', { name: 'Stamina' })).toHaveAttribute('aria-valuenow', '100');
    act(() => { captured.onStamina?.({ current: 45, max: 100, balled: true, climbing: true }); });
    expect(screen.getByRole('meter', { name: 'Stamina' })).toHaveAttribute('aria-valuenow', '45');
    act(() => { captured.onStamina?.({ current: 100, max: 100, balled: false, climbing: false }); });
    expect(screen.queryByRole('meter', { name: 'Stamina' })).not.toBeInTheDocument();
  });

  it('announces an item picked up, with the HUD hidden, and a second one that says the same', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      act(() => { captured.onPickup?.({ max: 125, grew: true, key: 11 }); });
      expect(screen.getByText('STAMINA UP · MAX 125')).toBeInTheDocument();
      act(() => { captured.onPickup?.({ max: 250, grew: false, key: 12 }); });
      act(() => { vi.advanceTimersByTime(5_000); });
      expect(screen.queryByText('STAMINA REFILLED')).not.toBeInTheDocument();
      // At the cap every item says the same thing, and each is still news.
      act(() => { captured.onPickup?.({ max: 250, grew: false, key: 13 }); });
      expect(screen.getByText('STAMINA REFILLED')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts the runtime from the saved stamina, and from the defaults with none saved', () => {
    const first = render(<App />);
    expect(captured.initialStamina).toEqual({ max: BALL.stamina.base, collected: [] });
    first.unmount();

    saveStaminaSave(localStorage, staminaSaveScope(START_LOCATION), { max: 175, collected: [4, 9] });
    render(<App />);
    expect(captured.initialStamina).toEqual({ max: 175, collected: [4, 9] });
  });

  it('starts from the defaults when the stamina save is corrupt', () => {
    localStorage.setItem(STAMINA_SAVE_STORAGE_KEY, '{"origin":');
    render(<App />);
    expect(captured.initialStamina).toEqual({ max: BALL.stamina.base, collected: [] });
  });

  it('saves pickups after the throttle interval, once for several, and on leaving the page', () => {
    vi.useFakeTimers();
    try {
      saveStaminaSave(localStorage, staminaSaveScope(START_LOCATION), { max: 125, collected: [4] });
      render(<App />);
      act(() => { captured.onPickup?.({ max: 150, grew: true, key: 21 }); });
      act(() => { captured.onPickup?.({ max: 175, grew: true, key: 22 }); });
      // Not on the pickup itself.
      expect(loadStaminaSave(localStorage, staminaSaveScope(START_LOCATION))).toEqual({ max: 125, collected: [4] });
      // The setup's fallback storage (no jsdom Storage on some Node versions) owns setItem
      // itself, so a prototype spy would see no calls there.
      const setItem = vi.spyOn(localStorage instanceof Storage ? Storage.prototype : localStorage, 'setItem');
      act(() => { vi.advanceTimersByTime(STAMINA_SAVE_INTERVAL_MS); });
      expect(setItem.mock.calls.filter(([key]) => key === STAMINA_SAVE_STORAGE_KEY)).toHaveLength(1);
      setItem.mockRestore();
      expect(loadStaminaSave(localStorage, staminaSaveScope(START_LOCATION))).toEqual({ max: 175, collected: [4, 21, 22] });

      // One inside the interval is flushed when the page goes.
      act(() => { captured.onPickup?.({ max: 200, grew: true, key: 23 }); });
      act(() => { window.dispatchEvent(new Event('pagehide')); });
      expect(loadStaminaSave(localStorage, staminaSaveScope(START_LOCATION))).toEqual({ max: 200, collected: [4, 21, 22, 23] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not write the stamina save back after Reset clears it', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      revealHud();
      act(() => { captured.onPickup?.({ max: 125, grew: true, key: 5 }); });
      fireEvent.click(menuButton('Settings'));
      fireEvent.click(screen.getByRole('button', { name: 'Reset all settings and restart' }));
      // jsdom has no navigation; the reload is the one thing this cannot let happen.
      const reload = vi.fn();
      const location = window.location;
      Object.defineProperty(window, 'location', { configurable: true, value: { ...location, reload } });
      try {
        fireEvent.click(screen.getByRole('button', { name: 'Reset and restart' }));
        expect(reload).toHaveBeenCalledTimes(1);
        // The page is still running until the reload lands, and an item can be picked up
        // in a frame of it.
        act(() => { captured.onPickup?.({ max: 150, grew: true, key: 6 }); });
        act(() => { vi.advanceTimersByTime(STAMINA_SAVE_INTERVAL_MS * 2); });
        act(() => { window.dispatchEvent(new Event('pagehide')); });
        expect(localStorage.getItem(STAMINA_SAVE_STORAGE_KEY)).toBeNull();
      } finally {
        Object.defineProperty(window, 'location', { configurable: true, value: location });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it.skipIf(!PLAYER_FORMS.ball)('names X as the ball on foot, and gives touch a BALL button that holds crouch', () => {
    render(<App />);
    revealHud();
    act(() => { captured.onMode?.('foot'); });
    expect(screen.getByText('BALL', { selector: '.control-hint span' })).toBeInTheDocument();
    expect(screen.queryByText('CROUCH', { selector: '.control-hint span' })).not.toBeInTheDocument();
    const ball = screen.getByRole('button', { name: 'Ball', hidden: true });
    fireEvent.pointerDown(ball, { pointerId: 3 });
    expect(runtime.setInputSourceState).toHaveBeenLastCalledWith('touch', { crouch: true });
    fireEvent.pointerUp(ball, { pointerId: 3 });
    expect(runtime.setInputSourceState).toHaveBeenLastCalledWith('touch', { crouch: false });
  });

  it('leaves the camera alone when X is pressed to crouch', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'x' });
    expect(runtime.setCameraMode).not.toHaveBeenCalledWith('cinematic');
    fireEvent.keyDown(window, { key: 'c' });
    expect(runtime.setCameraMode).toHaveBeenLastCalledWith('cinematic');
  });

  it('leaves browser shortcuts to the browser: Ctrl+C copies, Ctrl+F finds, Cmd+Z undoes', () => {
    render(<App />);
    act(() => { captured.onPhoneFound?.(); });
    fireEvent.keyDown(window, { key: 'c', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    fireEvent.keyDown(window, { key: 'e', altKey: true });
    expect(runtime.setCameraMode).not.toHaveBeenCalledWith('cinematic');
    expect(runtime.setFlashlight).not.toHaveBeenCalledWith(true);
    expect(runtime.toggleVehicle).not.toHaveBeenCalled();
    expect(document.querySelector('.control-hint')).toBeNull();
  });

  it('still reads shortcuts after the time slider was dragged, which leaves it focused', () => {
    render(<App />);
    revealHud();
    const slider = screen.getByLabelText('Time of day');
    slider.focus();
    fireEvent.change(slider, { target: { value: '6' } });
    pressKey('e');
    pressKey('c');
    expect(runtime.toggleVehicle).toHaveBeenCalledTimes(1);
    expect(runtime.setCameraMode).toHaveBeenLastCalledWith('cinematic');
  });

  it('cycles every camera mode in order with C, wrapping back to the start', () => {
    render(<App />);
    // Starts in chase, so C should walk the rest of the list and come back to it.
    for (const expected of ['cinematic', 'freecam', 'chase']) {
      fireEvent.keyDown(window, { key: 'c' });
      expect(runtime.setCameraMode).toHaveBeenLastCalledWith(expected);
    }
  });

  it('letterboxes the view only while the cinematic camera is on', () => {
    const { container } = render(<App />);
    const shell = container.querySelector('main')!;
    expect(screen.getByTestId('cinematic-letterbox')).toBeInTheDocument();
    expect(shell).not.toHaveClass('is-cinematic');
    fireEvent.keyDown(window, { key: 'c' });
    expect(shell).toHaveClass('is-cinematic');
    fireEvent.keyDown(window, { key: 'c' });
    expect(shell).not.toHaveClass('is-cinematic');
  });

  it('keeps cycling from whichever mode the runtime put the camera in', async () => {
    render(<App />);
    revealHud();
    await startRide();

    // Boarding a bus can hand the camera to cinematic, which is the runtime's own
    // decision — C continues from there rather than from whatever the HUD last asked for.
    fireEvent.keyDown(window, { key: 'c' });
    expect(runtime.setCameraMode).toHaveBeenLastCalledWith('freecam');
    openSettings('Camera');
    expect(screen.getByRole('button', { name: 'Freecam' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('gives the runtime empty place tags, shown with the HUD and the nearby setting', () => {
    render(<App />);
    const tags = runtime.setPlaceTags.mock.lastCall?.[0] as HTMLElement;
    expect(tags.querySelectorAll('[data-place-tag]')).toHaveLength(3);
    expect(tags.hidden).toBe(true);
    openSettings('Screen');
    fireEvent.click(screen.getByRole('switch', { name: 'Show nearby information' }));
    expect(tags.hidden).toBe(false);
    fireEvent.click(screen.getByRole('switch', { name: 'Places & speech' }));
    expect(tags.hidden).toBe(true);
  });

  it('opens the search for places with J, and closes it with J', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'j' });
    expect(screen.getByRole('dialog', { name: 'Look for' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'j' });
    expect(screen.queryByRole('dialog', { name: 'Look for' })).not.toBeInTheDocument();
  });

  it('lets each announcement go rather than parking it over the world', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      revealHud();
      act(() => { captured.onArea?.('Skeppsbron'); });
      expect(screen.getByText('Skeppsbron')).toBeInTheDocument();

      act(() => { vi.advanceTimersByTime(5000); });
      expect(screen.queryByText('Skeppsbron')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows speed, frame rate and the load-state dot as one line of text', () => {
    render(<App />);
    revealHud();
    act(() => {
      captured.onSpeed?.(42.4);
      captured.onFps?.(58.6, 1);
    });

    expect(screen.getByLabelText('42 kilometers per hour')).toBeInTheDocument();
    expect(screen.getByLabelText('59 frames per second')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /World (loading|ready|error)/ })).toBeInTheDocument();
    // The separate bottom-left status line that repeated the same state in words is gone.
    expect(screen.queryByText(/LIVE ·/)).not.toBeInTheDocument();
  });

  it('shows the frame rate with the HUD up or hidden, with the quality once lowered, until switched off', () => {
    render(<App />);
    showWorld();
    act(() => { captured.onFps?.(58.6, 1); });
    expect(screen.getByLabelText('59 frames per second')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Automatic quality at/)).not.toBeInTheDocument();
    act(() => { captured.onFps?.(41, 0.7); });
    expect(screen.getByLabelText('Automatic quality at 70 percent')).toBeInTheDocument();

    expect(screen.getAllByLabelText(/frames per second/)).toHaveLength(1);
    fireEvent.keyDown(window, { key: 'z' });
    fireEvent.keyDown(window, { key: 'z' });
    expect(screen.queryByLabelText('Status')).not.toBeInTheDocument();
    expect(screen.getAllByLabelText(/frames per second/)).toHaveLength(1);
    openSettings('Screen');
    fireEvent.click(screen.getByRole('switch', { name: 'Show frame rate' }));
    expect(screen.queryByLabelText(/frames per second/)).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'z' });
    expect(screen.getByLabelText('Status')).toBeInTheDocument();
    expect(screen.queryByLabelText(/frames per second/)).not.toBeInTheDocument();
  });

  it('lowers only a slow game by itself, and another automatic quality is saved and handed to the runtime', () => {
    render(<App />);
    showWorld();
    revealHud();
    openSettings('Graphics');
    const auto = within(screen.getByRole('group', { name: 'Automatic quality' }));
    expect(auto.getByRole('button', { name: 'When slow' })).toHaveAttribute('aria-pressed', 'true');
    for (const [name, value] of [['On', 'on'], ['Off', 'off']]) {
      fireEvent.click(auto.getByRole('button', { name }));
      expect(auto.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true');
      expect(JSON.parse(localStorage.getItem('terminalvelocity:render-options')!).autoQuality).toBe(value);
    }
  });

  it('drives time of day from the main screen and can cycle it on its own', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      showWorld();
      revealHud();
      const slider = screen.getByLabelText('Time of day');
      fireEvent.change(slider, { target: { value: '6' } });
      expect(runtime.setTimeOfDay).toHaveBeenLastCalledWith(6);

      fireEvent.click(screen.getByRole('switch', { name: 'Cycle time of day' }));
      act(() => { vi.advanceTimersByTime(1000); });
      const [advanced] = runtime.setTimeOfDay.mock.calls.at(-1) ?? [];
      expect(advanced).toBeGreaterThan(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens weather and time from the clock and from the menu, and sets the weather there', () => {
    render(<App />);
    showWorld();
    revealHud();
    const clock = screen.getByRole('button', { name: /^Weather & time, / });
    fireEvent.click(clock);
    const panel = screen.getByRole('dialog', { name: 'Weather & time' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Rain' }));
    expect(runtime.setWeather).toHaveBeenLastCalledWith(expect.objectContaining({ choice: 'rain' }));
    fireEvent.click(clock);
    expect(screen.queryByRole('dialog', { name: 'Weather & time' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Weather & time' }));
    expect(screen.getByRole('dialog', { name: 'Weather & time' })).toBeInTheDocument();
  });

  it('holds the clock at midnight behind the loading curtain, and starts it with the world', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      act(() => { vi.advanceTimersByTime(5_000); });
      expect(runtime.setTimeOfDay.mock.calls.every(([hours]) => hours === 0 || hours === 1 / 60)).toBe(true);

      showWorld();
      act(() => { vi.advanceTimersByTime(1_000); });
      const [advanced] = runtime.setTimeOfDay.mock.calls.at(-1) ?? [];
      expect(advanced).toBeGreaterThan(0);

      // A stream later on is not the curtain: the clock keeps going through it.
      act(() => {
        captured.onStatus?.({
          source: 'maplibre', phase: 'loading', mode: 'streaming', progress: 0.5, message: 'Streaming', retryable: false,
        });
      });
      act(() => { vi.advanceTimersByTime(1_000); });
      const [later] = runtime.setTimeOfDay.mock.calls.at(-1) ?? [];
      expect(later).toBeGreaterThan(advanced as number);
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves a change while the clock is cycling, without waiting for the page to close', () => {
    vi.useFakeTimers();
    try {
      render(<App />);
      showWorld();
      revealHud();
      // Cycling (the default) rewrites the clock every 200ms. A save that waited for the
      // settings to sit still for 400ms never happened at all.
      fireEvent.keyDown(window, { key: 'c' });
      act(() => { vi.advanceTimersByTime(1_000); });
      const saved = JSON.parse(localStorage.getItem('terminalvelocity:user-settings') ?? '{}') as { cameraMode?: string };
      expect(saved.cameraMode).toBe('cinematic');
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores the camera and cycle choices on the next session, but starts it at midnight', () => {
    const first = render(<App />);
    revealHud();
    fireEvent.keyDown(window, { key: 'c' });
    // Dragging the clock also stops the cycle, which is on by default.
    fireEvent.change(screen.getByLabelText('Time of day'), { target: { value: '3.5' } });
    first.unmount();

    runtime.setCameraMode.mockClear();
    runtime.setTimeOfDay.mockClear();
    render(<App />);
    revealHud();

    // Applied to the runtime on startup, not merely remembered in the HUD.
    expect(runtime.setCameraMode).toHaveBeenCalledWith('cinematic');
    expect(runtime.setTimeOfDay).toHaveBeenCalledWith(0);
    expect(runtime.setTimeOfDay).not.toHaveBeenCalledWith(3.5);
    expect(screen.getByRole('switch', { name: 'Cycle time of day' }))
      .toHaveAttribute('aria-checked', 'false');
  });

  it('drives the camera dials into the runtime and remembers them across a session', () => {
    const first = render(<App />);
    revealHud();
    openSettings('Camera');

    fireEvent.change(screen.getByLabelText('Camera distance'), { target: { value: '1.6' } });
    fireEvent.change(screen.getByLabelText('Camera field of view'), { target: { value: '70' } });
    expect(runtime.setCameraSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ distance: 1.6, fov: 70 }),
    );
    first.unmount();

    runtime.setCameraSettings.mockClear();
    render(<App />);
    // Applied on startup rather than only remembered in the HUD, so the world opens on
    // the framing the player left it at.
    expect(runtime.setCameraSettings).toHaveBeenCalledWith(
      expect.objectContaining({ distance: 1.6, fov: 70 }),
    );
  });

  it('puts the walker in the body the player saved, from the start', () => {
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ character: 'elias' }));
    render(<App />);
    // Before the scene loads a body, not after: otherwise the default one is loaded only to be
    // swapped straight out.
    expect(runtime.setCharacter).toHaveBeenCalledWith('elias');
  });

  it('offers a reset that is disabled until a dial has actually been moved', () => {
    render(<App />);
    revealHud();
    openSettings('Camera');

    const reset = screen.getByRole('button', { name: 'Reset camera settings' });
    expect(reset).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Camera pitch'), { target: { value: '18' } });
    expect(reset).toBeEnabled();
    fireEvent.click(reset);
    expect(reset).toBeDisabled();
    expect(runtime.setCameraSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ pitch: 0 }),
    );
  });

  it('routes touch actions through the runtime input API', () => {
    render(<App />);
    revealHud();
    const boost = screen.getByRole('button', { name: 'Boost', hidden: true });
    fireEvent.pointerDown(boost, { pointerId: 7 });
    expect(runtime.setInputSourceState).toHaveBeenCalledWith('touch', { boost: true });
    fireEvent.pointerCancel(boost, { pointerId: 7 });
    expect(runtime.setInputSourceState).toHaveBeenLastCalledWith('touch', { boost: false });
    fireEvent(document, new Event('visibilitychange'));
    expect(runtime.releaseInputSource).toHaveBeenCalledWith('touch');
  });

  describe('going far from Stockholm', () => {
    const PARIS = { lng: 2.3522, lat: 48.8566 };

    /** Runs `body` with window.location.reload stubbed, which jsdom cannot do, and hands it
     * the stub. */
    function withReload(body: (reload: ReturnType<typeof vi.fn>) => void | Promise<void>) {
      const reload = vi.fn();
      const location = window.location;
      Object.defineProperty(window, 'location', { configurable: true, value: { ...location, reload } });
      return Promise.resolve(body(reload)).finally(() => {
        Object.defineProperty(window, 'location', { configurable: true, value: location });
      });
    }

    it('starts from the title at a place far away by reloading onto it, in the vehicle picked', async () => {
      showTitle();
      render(<App />);
      showWorld();
      fireEvent.click(screen.getByRole('button', { name: 'Map' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(within(dialog).getByRole('group', { name: 'Start as' })).getByRole('button', { name: 'FLY' }));
      await withReload(async (reload) => {
        await act(async () => { mapHandlers['on:click']({ lngLat: PARIS }); });
        expect(reload).toHaveBeenCalledTimes(1);
      });
      // Nothing is moved in this page's frame, which cannot hold Paris.
      expect(runtime.teleportTo).not.toHaveBeenCalled();
      expect(runtime.boardNewVehicle).not.toHaveBeenCalled();
      expect(readResume(localStorage)).toMatchObject({ place: PARIS, vehicle: 'helicopter' });
    });

    it('jumps far from the map in play by reloading, in the vehicle the player is in, at the same hour', async () => {
      render(<App />);
      showWorld();
      revealHud();
      act(() => {
        captured.onMode?.('vehicle');
        captured.onVehicleKind?.('traffic');
      });
      fireEvent.click(menuButton('Map'));
      await screen.findByRole('dialog');
      await withReload(async (reload) => {
        await act(async () => { mapHandlers['on:click']({ lngLat: PARIS }); });
        expect(reload).toHaveBeenCalledTimes(1);
      });
      expect(runtime.teleportTo).not.toHaveBeenCalled();
      const settings = JSON.parse(localStorage.getItem(USER_SETTINGS_STORAGE_KEY) ?? '{}') as { timeOfDay?: number };
      const resume = readResume(localStorage);
      expect(resume).toMatchObject({ place: PARIS, vehicle: 'traffic' });
      if (settings.timeOfDay !== undefined) expect(resume?.timeOfDay).toBe(settings.timeOfDay);
    });

    it('arrives on foot from a far jump made on foot', async () => {
      render(<App />);
      showWorld();
      revealHud();
      act(() => { captured.onMode?.('foot'); });
      fireEvent.click(menuButton('Map'));
      await screen.findByRole('dialog');
      await withReload(async () => {
        await act(async () => { mapHandlers['on:click']({ lngLat: PARIS }); });
      });
      expect(readResume(localStorage)).toEqual({ place: PARIS, timeOfDay: expect.any(Number) });
    });

    it('says why a far jump did nothing while riding the bus', async () => {
      render(<App />);
      showWorld();
      revealHud();
      act(() => { captured.onMode?.('bus'); });
      fireEvent.click(menuButton('Map'));
      await screen.findByRole('dialog');
      await withReload(async (reload) => {
        await act(async () => { mapHandlers['on:click']({ lngLat: PARIS }); });
        expect(reload).not.toHaveBeenCalled();
      });
      expect(readResume(localStorage)).toBeNull();
      expect(hudNotice()).toHaveTextContent('GET OFF THE BUS FIRST');
    });

    it('still teleports within Stockholm without a reload', async () => {
      render(<App />);
      showWorld();
      revealHud();
      fireEvent.click(menuButton('Map'));
      await screen.findByRole('dialog');
      await withReload(async (reload) => {
        await act(async () => { mapHandlers['on:click']({ lngLat: { lng: 17.95, lat: 59.40 } }); });
        expect(reload).not.toHaveBeenCalled();
      });
      expect(runtime.teleportTo).toHaveBeenCalledWith(17.95, 59.40);
    });

    it('opens the map in play where the player is, not where the game began', async () => {
      runtime.getPlayerLngLat.mockReturnValue(PARIS);
      try {
        render(<App />);
        showWorld();
        revealHud();
        fireEvent.click(menuButton('Map'));
        await screen.findByRole('dialog');
        await waitFor(() => expect(vi.mocked(maplibregl.Map)).toHaveBeenCalled());
        const options = vi.mocked(maplibregl.Map).mock.calls.at(-1)?.[0] as unknown as { center: [number, number] };
        expect(options.center).toEqual([PARIS.lng, PARIS.lat]);
      } finally {
        runtime.getPlayerLngLat.mockReturnValue({ lng: 18.0985, lat: 59.3210 });
      }
    });

    it('arrives from a far jump in the vehicle it was made in, parked where the player stands', () => {
      localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify({ place: PARIS, timeOfDay: 9, vehicle: 'helicopter' }));
      showTitle();
      render(<App />);
      expect(screen.queryByRole('navigation', { name: 'Title' })).not.toBeInTheDocument();
      showWorld();
      expect(runtime.teleportTo).toHaveBeenCalledWith(PARIS.lng, PARIS.lat);
      expect(runtime.boardNewVehicle).toHaveBeenCalledWith('helicopter');
      expect(runtime.teleportTo.mock.invocationCallOrder[0]).toBeLessThan(runtime.boardNewVehicle.mock.invocationCallOrder[0]);
    });
  });
});

describe('App multiplayer', () => {
  it('joins the room a ?room= link names, and announces who comes and goes', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?room=Abc-1');
    try {
      render(<App />);
      expect(runtime.setMultiplayer).toHaveBeenLastCalledWith(expect.objectContaining({ room: 'abc-1', name: 'Guest', cluster: 'eu', authEndpoint: '/api/realtime/auth' }));
      const status = (peers: MultiplayerStatus['peers']): MultiplayerStatus => ({ connection: 'connected', room: 'abc-1', peers, error: null });
      // Who was already there is not news.
      act(() => captured.onMultiplayer?.(status([{ id: 'u1', name: 'Bo' }])));
      expect(hudNotice()).toBeNull();
      act(() => captured.onMultiplayer?.(status([{ id: 'u1', name: 'Bo' }, { id: 'u2', name: 'Cy' }])));
      expect(hudNotice()).toHaveTextContent('Cy joined');
      act(() => captured.onMultiplayer?.(status([{ id: 'u2', name: 'Cy' }])));
      expect(hudNotice()).toHaveTextContent('Bo left');
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  // A road trip puts its room in the address bar, which the next test would read as an invite.
  afterEach(() => window.history.replaceState({}, '', '/'));

  it('starts a road trip from the title: a new room, on foot with no car', async () => {
    showTitle();
    render(<App />);
    showWorld();
    fireEvent.click(screen.getByRole('button', { name: 'Multiplayer' }));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Host road trip' }));
    await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Multiplayer' })).not.toBeInTheDocument());
    expect(runtime.boardNewVehicle).not.toHaveBeenCalled();
    const session = runtime.setMultiplayer.mock.calls.at(-1)?.[0] as { room: string; name: string };
    expect(session.name).toBe('Ada');
    expect(session.room).toMatch(/^[a-z0-9]{6}$/);
    expect(hudNotice()).toHaveTextContent(`ROAD TRIP ${session.room.toUpperCase()}`);
  });

  it('joins the room whose code was typed, and waits for a valid one', async () => {
    showTitle();
    render(<App />);
    showWorld();
    fireEvent.click(screen.getByRole('button', { name: 'Multiplayer' }));
    expect(screen.getByRole('button', { name: 'Join road trip' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'Pals-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join road trip' }));
    await waitFor(() => expect(runtime.setMultiplayer).toHaveBeenLastCalledWith(expect.objectContaining({ room: 'pals-1' })));
    expect(runtime.boardNewVehicle).not.toHaveBeenCalled();
  });

  it('shows what the room says as a notice', () => {
    const previousUrl = window.location.href;
    window.history.replaceState({}, '', '?room=abc-1');
    try {
      render(<App />);
      act(() => captured.onChat?.({ id: 'u1', name: 'Bo', text: 'turn left at the bridge', at: 1 }));
      expect(hudNotice()).toHaveTextContent('Bo: turn left at the bridge');
    } finally {
      window.history.replaceState({}, '', previousUrl);
    }
  });

  it('stays out of multiplayer without a room', () => {
    render(<App />);
    expect(runtime.setMultiplayer).toHaveBeenLastCalledWith(null);
  });

  it('shows Space as HANDBRAKE and toggles headlights from L, the legend chip, and touch', () => {
    render(<App />);
    revealHud();
    act(() => {
      captured.onVehicleKind?.('traffic');
      captured.onMode?.('vehicle');
    });
    const legend = document.querySelector('.control-hint') as HTMLElement;
    expect(within(legend).getByText('HANDBRAKE')).toBeInTheDocument();
    const lightsChip = within(legend).getByRole('button', { name: /LIGHTS · ON/ });
    fireEvent.click(lightsChip);
    expect(runtime.toggleHeadlights).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'l' });
    expect(runtime.toggleHeadlights).toHaveBeenCalledTimes(2);

    act(() => captured.onHeadlights?.(false));
    expect(within(legend).getByRole('button', { name: /LIGHTS · OFF/ })).toBeInTheDocument();
    const touchLights = screen.getByRole('button', { name: 'Turn headlights on', hidden: true });
    fireEvent.click(touchLights);
    expect(runtime.toggleHeadlights).toHaveBeenCalledTimes(3);
  });

  it('toggles auto drive from U and the legend chip for controllable vehicles', async () => {
    render(<App />);
    revealHud();
    act(() => {
      captured.onVehicleKind?.('helicopter');
      captured.onMode?.('vehicle');
    });
    const legend = document.querySelector('.control-hint') as HTMLElement;
    expect(within(legend).getByRole('button', { name: /AUTO/ })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'u' });
    expect(await screen.findByRole('dialog', { name: 'Autopilot planner' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    act(() => captured.onAutoDrive?.(true));
    expect(within(legend).getByRole('button', { name: /AUTO · ON/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'u' });
    expect(runtime.stopAutoDrive).toHaveBeenCalledTimes(1);
    expect(within(legend).getByRole('button', { name: /AUTO$/ })).toBeInTheDocument();
  });
});
