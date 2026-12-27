import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rootMock = vi.hoisted(() => {
  const render = vi.fn();
  return { render, createRoot: vi.fn(() => ({ render, unmount: vi.fn() })) };
});

vi.mock('react-dom/client', () => ({ createRoot: rootMock.createRoot }));

import { createTerminalVelocityRuntime, groundGridFor, resolveWorldData, snapshotCacheKey, worldCacheKey } from '@/game/terminalVelocityRuntime';
import { COARSE_ELEVATION_CELL_SIZE, ELEVATION_CELL_SIZE } from '@/world/terrain/elevation';
import { resetAreaManifestCache } from '@/world/providers/areaManifestCache';
import { START_LOCATION } from '@/game/config';
import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';

type SceneReady = (api: {
  applySource: ReturnType<typeof vi.fn>;
  applyRenderOptions: ReturnType<typeof vi.fn>;
  applyTimeOfDay: ReturnType<typeof vi.fn>;
  applyTeleport: ReturnType<typeof vi.fn>;
  applySpawnRandomPlace: ReturnType<typeof vi.fn>;
  applyStartBusRide: ReturnType<typeof vi.fn>;
  applyStopBusRide: ReturnType<typeof vi.fn>;
  applyToggleVehicle: ReturnType<typeof vi.fn>;
  applyCloseDriverDialogue: ReturnType<typeof vi.fn>;
  retryWorldLoad: ReturnType<typeof vi.fn>;
  startPerformanceCapture: ReturnType<typeof vi.fn>;
  snapshotPerformanceCapture: ReturnType<typeof vi.fn>;
  stopPerformanceCapture: ReturnType<typeof vi.fn>;
  setPerfVisible: ReturnType<typeof vi.fn>;
}) => void;

function createSceneApi() {
  return {
    applySource: vi.fn(), applyRenderOptions: vi.fn(), applyTimeOfDay: vi.fn(),
    applyTeleport: vi.fn(), applySpawnRandomPlace: vi.fn(() => false),
    applyStartBusRide: vi.fn(), applyStopBusRide: vi.fn(), applyToggleVehicle: vi.fn(), applyCloseDriverDialogue: vi.fn(),
    retryWorldLoad: vi.fn(), startPerformanceCapture: vi.fn(), snapshotPerformanceCapture: vi.fn(),
    stopPerformanceCapture: vi.fn(), setPerfVisible: vi.fn(),
  };
}

function renderedSceneReady(): SceneReady {
  const element = rootMock.render.mock.calls.at(-1)?.[0] as { props: { onReady: SceneReady } } | undefined;
  if (!element) throw new Error('TerminalVelocityScene was not rendered');
  return element.props.onReady;
}

function createRuntime() {
  return createTerminalVelocityRuntime({
    host: document.createElement('div'),
    onStatus: vi.fn(), onSpeed: vi.fn(), onFps: vi.fn(), onArea: vi.fn(),
    onMode: vi.fn(), onCameraMode: vi.fn(), onHint: vi.fn(), onSpeech: vi.fn(), onDriverDialogue: vi.fn(),
    onStamina: vi.fn(), onPickup: vi.fn(), onVehicleKind: vi.fn(), onOpeningHold: vi.fn(), onWakeUpKey: vi.fn(), onPhoneFound: vi.fn(), onGpsFound: vi.fn(),
    onInspection: vi.fn(), onCombat: vi.fn(), onCombatSound: vi.fn(), onRainSound: vi.fn(), onInventory: vi.fn(), onFuel: vi.fn(),
  });
}

describe('loadWorld area manifest', () => {
  beforeEach(() => {
    resetAreaManifestCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips the tile provider on a manifest hit for the starting area', async () => {
    // roads + buildings must clear loadWorld's insufficient-data guard (> 8 combined).
    const areaData = {
      source: 'maplibre',
      roads: Array.from({ length: 9 }, () => ({})),
      buildings: [],
      water: [],
      parks: [],
      labels: [],
      objects: [],
    };
    const cacheKey = worldCacheKey('maplibre', START_LOCATION);
    const manifest = {
      generatedAt: '2026-08-05T00:00:00.000Z',
      entries: [{ key: cacheKey, origin: START_LOCATION, file: 'nacka.json' }],
    };
    const fetchMock = vi.fn(async (input: string) => {
      if (input === '/worldcache/areas/manifest.json') {
        return { ok: true, json: async () => manifest } as Response;
      }
      if (input === '/worldcache/areas/nacka.json') {
        return { ok: true, json: async () => areaData } as Response;
      }
      throw new Error(`Unexpected fetch during a manifest hit: ${input}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const data = await resolveWorldData(cacheKey, START_LOCATION, new AbortController().signal, undefined);

    expect(data).toEqual(areaData);
    expect(fetchMock).toHaveBeenCalledWith('/worldcache/areas/manifest.json', expect.anything());
    expect(fetchMock).not.toHaveBeenCalledWith(expect.stringContaining('tiles.openfreemap.org'), expect.anything());
  });
});

describe('the ground a snapshot is loaded with', () => {
  const withHills = (elevation: number) => ({
    ...DEFAULT_RENDER_OPTIONS,
    terrain: { ...DEFAULT_RENDER_OPTIONS.terrain, elevation },
  });

  it('never files a snapshot under the key a load on other ground reads', () => {
    const key = worldCacheKey('maplibre', START_LOCATION);
    expect(snapshotCacheKey(key, ELEVATION_CELL_SIZE)).toBe(key);
    const keys = [null, ELEVATION_CELL_SIZE, COARSE_ELEVATION_CELL_SIZE].map((cell) => snapshotCacheKey(key, cell));
    expect(new Set(keys).size).toBe(3);
    const nestedKeys = [
      null,
      groundGridFor({ ...withHills(1), groundDetail: 'low' }),
      groundGridFor({ ...withHills(1), groundDetail: 'coarse' }),
      groundGridFor({ ...withHills(1), groundDetail: 'fine' }),
      groundGridFor({ ...withHills(1), groundDetail: 'ultra' }),
      groundGridFor({ ...withHills(1), groundDetail: 'low', terrain: { ...withHills(1).terrain, heights: 'osm' } }),
    ].map((spec) => snapshotCacheKey(key, spec));
    expect(new Set(nestedKeys).size).toBe(6);
    expect(snapshotCacheKey(key, groundGridFor({ ...withHills(1), groundDetail: 'low' }))).toBe(`${key}:ground64`);
  });
});

describe('runtime performance capture readiness', () => {
  beforeEach(() => {
    rootMock.render.mockClear();
    rootMock.createRoot.mockClear();
  });

  it('replays an immediate capture start through createTerminalVelocityRuntime once the scene API is ready', async () => {
    const runtime = createRuntime();
    runtime.startPerformanceCapture();

    await Promise.resolve();
    const api = createSceneApi();
    renderedSceneReady()(api);

    expect(api.startPerformanceCapture).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('hands closeDriverDialogue to the scene, and does nothing before there is one', async () => {
    const runtime = createRuntime();
    runtime.closeDriverDialogue();

    await Promise.resolve();
    const api = createSceneApi();
    renderedSceneReady()(api);
    expect(api.applyCloseDriverDialogue).not.toHaveBeenCalled();
    runtime.closeDriverDialogue();
    expect(api.applyCloseDriverDialogue).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('hands the scene every callback it was given, the stamina ones included', async () => {
    const onStamina = vi.fn();
    const onPickup = vi.fn();
    const onCombat = vi.fn();
    const onInventory = vi.fn();
    const runtime = createTerminalVelocityRuntime({
      host: document.createElement('div'),
      onStatus: vi.fn(), onSpeed: vi.fn(), onFps: vi.fn(), onArea: vi.fn(),
      onMode: vi.fn(), onCameraMode: vi.fn(), onHint: vi.fn(), onSpeech: vi.fn(), onDriverDialogue: vi.fn(),
      onStamina, onPickup, onVehicleKind: vi.fn(), onOpeningHold: vi.fn(), onWakeUpKey: vi.fn(), onPhoneFound: vi.fn(), onGpsFound: vi.fn(),
      onInspection: vi.fn(), onCombat, onCombatSound: vi.fn(), onRainSound: vi.fn(), onInventory, onFuel: vi.fn(),
    });
    await Promise.resolve();
    const element = rootMock.render.mock.calls.at(-1)?.[0] as { props: { callbacks: Record<string, unknown> } };
    expect(element.props.callbacks.onStamina).toBe(onStamina);
    expect(element.props.callbacks.onPickup).toBe(onPickup);
    expect(element.props.callbacks.onCombat).toBe(onCombat);
    expect(element.props.callbacks.onInventory).toBe(onInventory);
    runtime.dispose();
  });

  it('keeps what the inventory is asked to do for the scene, in order', async () => {
    const runtime = createRuntime();
    runtime.useItem(3);
    runtime.dropItem(0);
    await Promise.resolve();
    const element = rootMock.render.mock.calls.at(-1)?.[0] as {
      props: { control: { inventoryRequests: unknown[]; initialInventory: unknown } };
    };
    expect(element.props.control.inventoryRequests).toEqual([{ action: 'use', slot: 3 }, { action: 'drop', slot: 0 }]);
    expect(element.props.control.initialInventory).toBeNull();
    runtime.dispose();
  });

  it('keeps NEW GAME pressed before the scene is up for its first load, once, with nothing of the save', async () => {
    const runtime = createTerminalVelocityRuntime({
      host: document.createElement('div'),
      onStatus: vi.fn(), onSpeed: vi.fn(), onFps: vi.fn(), onArea: vi.fn(),
      onMode: vi.fn(), onCameraMode: vi.fn(), onHint: vi.fn(), onSpeech: vi.fn(), onDriverDialogue: vi.fn(),
      onStamina: vi.fn(), onPickup: vi.fn(), onVehicleKind: vi.fn(), onOpeningHold: vi.fn(), onWakeUpKey: vi.fn(), onPhoneFound: vi.fn(), onGpsFound: vi.fn(),
      onInspection: vi.fn(), onCombat: vi.fn(), onCombatSound: vi.fn(), onRainSound: vi.fn(), onInventory: vi.fn(), onFuel: vi.fn(),
      initialStamina: { max: 150, collected: [3] }, initialPlaces: {}, initialInventory: Array(12).fill(null),
    });
    runtime.resetProgress();
    expect(runtime.startOpeningRide()).toBe(true);
    expect(runtime.startOpeningRide()).toBe(false);
    await Promise.resolve();
    const element = rootMock.render.mock.calls.at(-1)?.[0] as { props: { control: Record<string, unknown> } };
    expect(element.props.control).toMatchObject({
      openingRideAsked: true, initialStamina: null, initialPlaces: null, initialInventory: null,
    });
    runtime.dispose();
  });

  it('hands the scene the inventory to start from', async () => {
    const initialInventory = [{ item: 'crowbar' as const, count: 1 }, ...Array(11).fill(null)];
    const runtime = createTerminalVelocityRuntime({
      host: document.createElement('div'),
      onStatus: vi.fn(), onSpeed: vi.fn(), onFps: vi.fn(), onArea: vi.fn(),
      onMode: vi.fn(), onCameraMode: vi.fn(), onHint: vi.fn(), onSpeech: vi.fn(), onDriverDialogue: vi.fn(),
      onStamina: vi.fn(), onPickup: vi.fn(), onVehicleKind: vi.fn(), onOpeningHold: vi.fn(), onWakeUpKey: vi.fn(), onPhoneFound: vi.fn(), onGpsFound: vi.fn(),
      onInspection: vi.fn(), onCombat: vi.fn(), onCombatSound: vi.fn(), onRainSound: vi.fn(), onInventory: vi.fn(), onFuel: vi.fn(), initialInventory,
    });
    await Promise.resolve();
    const element = rootMock.render.mock.calls.at(-1)?.[0] as { props: { control: { initialInventory: unknown } } };
    expect(element.props.control.initialInventory).toBe(initialInventory);
    runtime.dispose();
  });

  it('keeps weapon changes, the trigger and the enemies switch for the scene, and pausing lets go of the trigger', async () => {
    const runtime = createRuntime();
    runtime.selectWeapon('pistol');
    runtime.cycleWeapon();
    runtime.setTrigger(true);
    runtime.setEnemies(true);
    await Promise.resolve();
    const element = rootMock.render.mock.calls.at(-1)?.[0] as {
      props: { control: { weaponRequests: unknown[]; trigger: boolean; enemies: boolean } };
    };
    expect(element.props.control.weaponRequests).toEqual(['pistol', 'cycle']);
    expect(element.props.control.trigger).toBe(true);
    expect(element.props.control.enemies).toBe(true);
    runtime.setInputPaused(true);
    expect(element.props.control.trigger).toBe(false);
    runtime.dispose();
  });

  it('hands the scene the saved stamina to start from, and none when there is none', async () => {
    const initialStamina = { max: 150, collected: [3, 7] };
    const base = {
      host: document.createElement('div'),
      onStatus: vi.fn(), onSpeed: vi.fn(), onFps: vi.fn(), onArea: vi.fn(),
      onMode: vi.fn(), onCameraMode: vi.fn(), onHint: vi.fn(), onSpeech: vi.fn(), onDriverDialogue: vi.fn(),
      onStamina: vi.fn(), onPickup: vi.fn(), onVehicleKind: vi.fn(), onOpeningHold: vi.fn(), onWakeUpKey: vi.fn(), onPhoneFound: vi.fn(), onGpsFound: vi.fn(),
      onInspection: vi.fn(), onCombat: vi.fn(), onCombatSound: vi.fn(), onRainSound: vi.fn(), onInventory: vi.fn(), onFuel: vi.fn(),
    };
    const saved = createTerminalVelocityRuntime({ ...base, initialStamina });
    await Promise.resolve();
    const element = rootMock.render.mock.calls.at(-1)?.[0] as { props: { control: { initialStamina: unknown } } };
    expect(element.props.control.initialStamina).toBe(initialStamina);
    saved.dispose();
    await Promise.resolve();

    const fresh = createTerminalVelocityRuntime(base);
    await Promise.resolve();
    const freshElement = rootMock.render.mock.calls.at(-1)?.[0] as { props: { control: { initialStamina: unknown } } };
    expect(freshElement.props.control.initialStamina).toBeNull();
    fresh.dispose();
  });

  it('clears a pending capture start when stopped before the scene API is ready', async () => {
    const runtime = createRuntime();
    runtime.startPerformanceCapture();
    expect(runtime.stopPerformanceCapture()).toBeNull();

    await Promise.resolve();
    const api = createSceneApi();
    renderedSceneReady()(api);

    expect(api.startPerformanceCapture).not.toHaveBeenCalled();
    runtime.dispose();
  });
});
