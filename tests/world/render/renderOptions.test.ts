import { describe, expect, it, vi } from 'vitest';

import {
  applyQualityPreset,
  budgetedPostPass,
  DEFAULT_RENDER_OPTIONS,
  groundCellSizeFor,
  groundGridSpecFor,
  matchesQualityPreset,
  onlyLiveOptionsChanged,
  QUALITY_PRESETS,
  RENDER_OPTIONS_REVISION,
  RENDER_OPTIONS_STORAGE_KEY,
  RENDER_QUALITY,
  RESOLUTION_BOUNDS,
  SIGHT_BOUNDS,
  SLIDER_BOUNDS,
  RETRO_BUILDING_DISTANCE,
  RETRO_SKYLINE_DISTANCE,
  loadRenderOptions,
  normalizeRenderOptions,
  fogDensityFor,
  resolveEffectiveRenderQuality,
  saveRenderOptions,
  shadowQualityFor,
} from '@/world/render/renderOptions';
import { shadowTexelSize } from '@/world/render/shadowSnap';
import { COARSE_ELEVATION_CELL_SIZE, COARSE_INNER_ELEVATION_CELL_SIZE, ELEVATION_CELL_SIZE, LOW_ELEVATION_CELL_SIZE } from '@/world/terrain/elevation';
import { DEFAULT_TERRAIN_SETTINGS } from '@/world/terrain/terrain';

/** A tier as pressing it sets the options. */
const tier = (quality: 'performance' | 'balanced' | 'high') => applyQualityPreset(DEFAULT_RENDER_OPTIONS, quality);

describe('render options', () => {
  it('normalizes valid fields and falls back invalid fields independently', () => {
    expect(normalizeRenderOptions({ quality: 'high', water: false, roads: 'no' })).toEqual({
      ...tier('high'),
      water: false,
    });
  });

  it('loads defaults from malformed storage and persists valid options', () => {
    expect(loadRenderOptions({ getItem: () => '{bad json' })).toEqual(DEFAULT_RENDER_OPTIONS);
    const setItem = vi.fn();
    const options = { ...DEFAULT_RENDER_OPTIONS, buildings: false };
    saveRenderOptions({ setItem }, options);
    expect(setItem).toHaveBeenCalledWith(RENDER_OPTIONS_STORAGE_KEY, JSON.stringify({ ...options, revision: RENDER_OPTIONS_REVISION }));
    expect(loadRenderOptions({ getItem: () => setItem.mock.calls[0][1] })).toEqual(options);
  });

  it('normalizes the world generation settings with the rest, defaults for a payload without them', () => {
    expect(normalizeRenderOptions({ quality: 'high' }).world).toEqual(DEFAULT_RENDER_OPTIONS.world);
    expect(normalizeRenderOptions({ world: { buildings: 0.25, roads: 'streets', trees: 7 } }).world).toEqual({
      ...DEFAULT_RENDER_OPTIONS.world, buildings: 0.25, roads: 'streets', trees: 2,
    });
  });

  it('reads the switches the graphics options took the place of into those options', () => {
    // Low-quality shadows were the small map, and a fixed resolution was the whole of it.
    const old = normalizeRenderOptions({ quality: 'balanced', cinematicMaterials: false, highQualityShadows: false, dynamicResolution: false });
    expect(old).toMatchObject({ cinematicMaterials: false, shadowResolution: 'low', resolution: 1, lighting: 'full' });
    expect(old).not.toHaveProperty('highQualityShadows');
    expect(old).not.toHaveProperty('dynamicResolution');
    // Before the tiers were presets, Performance ignored the cinematic switches stored on:
    // such a payload draws as it did. One written since says what it means.
    expect(normalizeRenderOptions({ quality: 'performance', cinematicMaterials: true, facadeDetails: true }))
      .toMatchObject({ cinematicMaterials: false, facadeDetails: false });
    expect(normalizeRenderOptions({ quality: 'performance', lighting: 'simple', cinematicMaterials: true }).cinematicMaterials).toBe(true);
  });

  it('fills what an old payload does not say from its tier', () => {
    expect(normalizeRenderOptions({ quality: 'high', water: false })).toMatchObject({
      ...QUALITY_PRESETS.high,
      streetLights: true,
      water: false,
    });
  });

  it('makes a tier a preset, and anything changed after it Custom', () => {
    for (const quality of ['performance', 'balanced', 'high'] as const) {
      const pressed = applyQualityPreset({ ...DEFAULT_RENDER_OPTIONS, lighting: 'full', shadows: 'live', retro: false }, quality);
      expect(pressed).toMatchObject({ quality, ...QUALITY_PRESETS[quality] });
      // Not the tier's: the look and the world stay as they were.
      expect(pressed.retro).toBe(false);
      expect(matchesQualityPreset(pressed)).toBe(true);
      expect(matchesQualityPreset({ ...pressed, drawDistance: pressed.drawDistance === 'far' ? 'near' : 'far' })).toBe(false);
      expect(matchesQualityPreset({ ...pressed, retro: true, streetLights: false })).toBe(true);
    }
    expect(matchesQualityPreset(DEFAULT_RENDER_OPTIONS)).toBe(true);
  });

  it('draws each graphics option as it says, whatever the tier under it', () => {
    const base = tier('performance');
    const at = (patch: Partial<typeof base>) => resolveEffectiveRenderQuality({ ...base, retro: false, ...patch }, 1);
    expect(at({ lampLight: 'off' }).lampLightTexel).toBe(0);
    expect(at({ lampLight: 'low' }).lampLightTexel).toBeGreaterThan(at({ lampLight: 'high' }).lampLightTexel);
    expect(at({ shadows: 'off' })).toMatchObject({ shadows: false, liveShadows: false });
    expect(at({ shadows: 'baked' })).toMatchObject({ shadows: true, liveShadows: false });
    expect(at({ shadows: 'live' })).toMatchObject({ shadows: true, liveShadows: true });
    expect(at({ shadowResolution: 'high' }).shadowTier).toBe('high');
    // The PS2 look draws the smallest map whatever is asked.
    expect(resolveEffectiveRenderQuality({ ...base, retro: true, shadowResolution: 'high' }, 1).shadowTier).toBe('performance');
    expect(at({ drawDistance: 'far' }).skylineDistance).toBe(RENDER_QUALITY.high.skylineDistance);
    expect(at({ detailDistance: 'far' }).buildingDistance).toBe(RENDER_QUALITY.high.buildingDistance);
    expect(at({ lighting: 'full' })).toMatchObject({ simpleLighting: false, surfacePatterns: true });
    expect(at({ lighting: 'simple' })).toMatchObject({ simpleLighting: true, surfacePatterns: true });
    expect(at({ groundPatterns: false }).surfacePatterns).toBe(false);
    expect(at({ propDensity: 'dense' }).propDensity).toBeGreaterThan(at({ propDensity: 'sparse' }).propDensity);
    // Full facades: a share of the detail distance at Near, then the PS2 look's sight, then all.
    const facades = (facadeDistance: 'near' | 'medium' | 'far') => at({ facadeDistance }).nearBuildingDistance;
    expect(facades('medium')).toBe(RETRO_SKYLINE_DISTANCE);
    expect(facades('near')).toBeLessThan(facades('medium'));
    expect(facades('far')).toBe(at({}).skylineDistance);
    expect(at({ distantBuildings: 'matched' }).matchedSkyline).toBe(true);
    expect(at({ distantBuildings: 'simple' }).matchedSkyline).toBe(false);
    // The resolution is never moved by the frame budget.
    expect(resolveEffectiveRenderQuality({ ...base, resolution: 0.5 }, 0.35).pixelRatioCap).toBe(RENDER_QUALITY.performance.pixelRatio * 0.5);
    expect(resolveEffectiveRenderQuality(base, 0.35)).toMatchObject({ pixelRatioCap: RENDER_QUALITY.performance.pixelRatio, retroLineScale: 1 });
    expect(normalizeRenderOptions({ resolution: 'dynamic' }).resolution).toBe(1);
    expect(normalizeRenderOptions({ resolution: 'huge', shadows: 'always', propDensity: 'dense' })).toMatchObject({
      resolution: 1, shadows: DEFAULT_RENDER_OPTIONS.shadows, propDensity: 'dense',
    });
  });

  it('cuts the ground on the grid the ground detail asks for, and none on the flat world', () => {
    const REAL = { ...DEFAULT_RENDER_OPTIONS.terrain, elevation: 1 };
    expect(groundCellSizeFor({ groundDetail: 'low', terrain: REAL })).toBe(LOW_ELEVATION_CELL_SIZE);
    // Low is the one grid, with no finer patch inside it.
    expect(groundGridSpecFor({ groundDetail: 'low', terrain: REAL })).toEqual({ outerCellSize: 64 });
    expect(groundCellSizeFor({ groundDetail: 'coarse', terrain: REAL })).toBe(COARSE_ELEVATION_CELL_SIZE);
    expect(groundCellSizeFor({ groundDetail: 'fine', terrain: REAL })).toBe(COARSE_INNER_ELEVATION_CELL_SIZE);
    expect(groundCellSizeFor({ groundDetail: 'ultra', terrain: REAL })).toBe(ELEVATION_CELL_SIZE);
    expect(groundCellSizeFor({ groundDetail: 'fine', terrain: { ...DEFAULT_RENDER_OPTIONS.terrain, elevation: 0 } })).toBeNull();
    // The tiers' presets: Performance and Balanced low, High ultra.
    for (const [tier, cell] of [['performance', LOW_ELEVATION_CELL_SIZE], ['balanced', LOW_ELEVATION_CELL_SIZE], ['high', ELEVATION_CELL_SIZE]] as const) {
      expect(groundCellSizeFor(applyQualityPreset({ ...DEFAULT_RENDER_OPTIONS, terrain: REAL }, tier))).toBe(cell);
    }
    expect(groundGridSpecFor({ groundDetail: 'coarse', terrain: REAL })).toMatchObject({
      outerCellSize: 32,
      innerCellSize: 16,
      innerZoom: 13,
    });
    expect(groundGridSpecFor({ groundDetail: 'fine', terrain: REAL })).toMatchObject({
      outerCellSize: 16,
      innerCellSize: 8,
      innerZoom: 13,
    });
    expect(groundGridSpecFor({ groundDetail: 'ultra', terrain: REAL })).toMatchObject({
      outerCellSize: 8,
      innerCellSize: 4,
      innerZoom: 14,
    });
    expect(groundGridSpecFor({ groundDetail: 'ultra', terrain: { ...DEFAULT_RENDER_OPTIONS.terrain, elevation: 0 } })).toBeNull();
    // The tagged heights on the outer grid alone, and never on Low's 64 m.
    expect(groundGridSpecFor({ groundDetail: 'low', terrain: { ...REAL, heights: 'osm' } })).toEqual({ outerCellSize: COARSE_ELEVATION_CELL_SIZE, tagged: true });
    expect(groundGridSpecFor({ groundDetail: 'coarse', terrain: { ...REAL, heights: 'osm' } })).toEqual({ outerCellSize: COARSE_ELEVATION_CELL_SIZE, tagged: true });
    expect(groundGridSpecFor({ groundDetail: 'coarse', terrain: { ...REAL, elevation: 0, heights: 'osm' } })).toBeNull();
  });

  it('defaults the hidden-roads debug override off and normalizes it like any other flag', () => {
    expect(DEFAULT_RENDER_OPTIONS.debugShowHiddenRoads).toBe(false);
    expect(normalizeRenderOptions({ debugShowHiddenRoads: true }).debugShowHiddenRoads).toBe(true);
    // Malformed input falls back to the default rather than propagating garbage.
    expect(normalizeRenderOptions({ debugShowHiddenRoads: 'yes' }).debugShowHiddenRoads).toBe(false);
  });

  it('derives one bounded effective configuration for every quality tier', () => {
    for (const quality of ['performance', 'balanced', 'high'] as const) {
      const effective = resolveEffectiveRenderQuality({
        ...DEFAULT_RENDER_OPTIONS,
        quality,
      }, 0.1);
      expect(effective.pixelRatioCap).toBeGreaterThan(0);
      expect(effective.facadeInstances).toBeGreaterThan(0);
      expect(effective.buildingDistance).toBeGreaterThan(0);
      expect(effective.streetLightInstances).toBeGreaterThanOrEqual(0);
    }

    const performance = resolveEffectiveRenderQuality(applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'performance'), 1);
    expect(performance).toMatchObject({
      shadows: false,
      secondaryDetails: false,
      cinematicMaterials: false,
      surfacePatterns: true,
      grassBlades: false,
    });
  });

  it('lays the surface patterns at every tier by default, whatever the frame budget, until switched off', () => {
    expect(DEFAULT_RENDER_OPTIONS.groundPatterns).toBe(true);
    for (const quality of ['performance', 'balanced', 'high'] as const) {
      for (const scale of [0, 1]) {
        expect(resolveEffectiveRenderQuality(tier(quality), scale).surfacePatterns).toBe(true);
        expect(resolveEffectiveRenderQuality({ ...tier(quality), groundPatterns: false }, scale).surfacePatterns).toBe(false);
      }
    }
    expect(normalizeRenderOptions({ groundPatterns: false }).groundPatterns).toBe(false);
    expect(normalizeRenderOptions({}).groundPatterns).toBe(true);
  });

  it('grows grass by default, nearer in at a low budget, and never at the performance tier', () => {
    expect(DEFAULT_RENDER_OPTIONS.grass).toBe(true);
    expect(resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, 1).grassBlades).toBe(true);
    expect(resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, grass: false }, 1).grassBlades).toBe(false);
    for (const quality of ['balanced', 'high'] as const) {
      for (const scale of [0, 1]) {
        expect(resolveEffectiveRenderQuality({ ...tier(quality), grass: true }, scale).grassBlades).toBe(true);
      }
    }
    expect(resolveEffectiveRenderQuality({ ...tier('performance'), grass: true }, 1).grassBlades).toBe(false);
    expect(resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, 1).grassReach).toBe(1);
    expect(resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, 0.9).grassReach).toBe(0.9);
    expect(resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, 0.35).grassReach).toBe(0.6);
    // The gusts in the meadow's own colour are High's alone.
    expect(resolveEffectiveRenderQuality(tier('balanced'), 1).meadowGusts).toBe(false);
    expect(resolveEffectiveRenderQuality(tier('high'), 1).meadowGusts).toBe(true);
    expect(resolveEffectiveRenderQuality({ ...tier('high'), grass: false }, 1).meadowGusts).toBe(false);
    expect(normalizeRenderOptions({ grass: false }).grass).toBe(false);
    expect(normalizeRenderOptions({ grass: 'yes' }).grass).toBe(true);
    // A payload from before the size could be set is the size it was.
    expect(normalizeRenderOptions({ grass: true }).grassSize).toBe(1);
    expect(normalizeRenderOptions({ grassSize: 1.7 }).grassSize).toBe(1.7);
    expect(normalizeRenderOptions({ grass: true })).toMatchObject({ grassArea: 1, grassWindSpeed: 1, grassOrigin: 'player' });
    expect(normalizeRenderOptions({ grassOrigin: 'camera', grassWind: 0.002 })).toMatchObject({ grassOrigin: 'camera', grassWind: 0.002 });
    expect(normalizeRenderOptions({ grassOrigin: 'moon' as never }).grassOrigin).toBe('player');
    expect(normalizeRenderOptions({ grassSize: 40 }).grassSize).toBe(SLIDER_BOUNDS.grassSize.max);
    expect(normalizeRenderOptions({ grassSize: 0 }).grassSize).toBe(SLIDER_BOUNDS.grassSize.min);
    expect(normalizeRenderOptions({ haze: 0, sightMeters: 9, resolution: 9 })).toMatchObject({
      haze: 0, sightMeters: SIGHT_BOUNDS.min, resolution: RESOLUTION_BOUNDS.max,
    });
    expect(normalizeRenderOptions({ sightMeters: null }).sightMeters).toBeNull();
    expect(normalizeRenderOptions({ grassSize: Number.NaN }).grassSize).toBe(1);
  });

  it('puts the grass sliders back once for whoever set them on the small grass, and leaves the switch', () => {
    const stored = (value: unknown) => ({ getItem: () => JSON.stringify(value) });
    const set = { ...DEFAULT_RENDER_OPTIONS, grass: false, grassArea: 2.5, grassHeight: 4, grassWind: 0.01, grassOrigin: 'camera', haze: 2 };
    expect(loadRenderOptions(stored({ ...set, revision: 15 }))).toEqual({ ...DEFAULT_RENDER_OPTIONS, grass: false, haze: 2 });
    expect(loadRenderOptions(stored({ ...set, revision: 16 }))).toMatchObject({ grass: false, grassArea: 2.5, grassHeight: 4, grassWind: 0.01, grassOrigin: 'camera' });
  });

  it('thins a haze stored at the old default once, and leaves one that was dragged somewhere', () => {
    const stored = (haze: number, revision: number) => loadRenderOptions({ getItem: () => JSON.stringify({ ...DEFAULT_RENDER_OPTIONS, haze, revision }) }).haze;
    expect(stored(1, 16)).toBe(DEFAULT_RENDER_OPTIONS.haze);
    expect(stored(0.6, 16)).toBe(0.6);
    expect(stored(1, 17)).toBe(1);
  });

  it('draws the ad boards well past the other props, and no farther than the city', () => {
    for (const quality of ['performance', 'balanced', 'high'] as const) {
      for (const detailScale of [0.3, 1, 5]) {
        const effective = resolveEffectiveRenderQuality({ ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, quality), detailScale }, 1);
        expect(effective.boardDistance).toBeLessThanOrEqual(effective.skylineDistance);
        expect(effective.boardDistance).toBeGreaterThanOrEqual(Math.min(effective.skylineDistance, effective.postDistance * 2));
      }
    }
    expect(resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, 1).boardDistance).toBe(300);
  });

  it('turns the grass on once for whoever stored their options while there was none', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    for (const revision of [undefined, 9, 13]) {
      expect(loadRenderOptions(stored({ ...DEFAULT_RENDER_OPTIONS, grass: false, revision })).grass).toBe(true);
    }
    expect(loadRenderOptions(stored({ ...DEFAULT_RENDER_OPTIONS, grass: false, revision: 14 })).grass).toBe(false);
  });

  it('applies user flags and clamps adaptive scale from 0.35 to 1', () => {
    const disabled = resolveEffectiveRenderQuality({
      ...tier('balanced'),
      cinematicMaterials: false,
      shadowResolution: 'low',
      streetLights: false,
      facadeDetails: false,
      resolution: 1,
    }, 2);
    const low = resolveEffectiveRenderQuality({ ...tier('balanced'), retro: false }, 0);

    expect(disabled).toMatchObject({
      cinematicMaterials: false,
      streetLightInstances: 0,
      secondaryDetails: false,
    });
    expect(disabled.pixelRatioCap).toBe(1.5);
    // How much of the city is drawn in full stays, or it would change before the player's eyes.
    expect(low.facadeInstances).toBe(RENDER_QUALITY.balanced.facadeInstances);
    // The distance stops at three quarters: below it the near buildings' edge came in to
    // a couple of blocks for little saved.
    expect(low.buildingDistance).toBe(Math.round(500 * 0.75));
    expect(low.nearBuildingDistance).toBe(RETRO_SKYLINE_DISTANCE);
    expect(low.secondaryDetails).toBe(false);
  });

  it('keeps the street lights and the skyline whatever the budget', () => {
    for (const retro of [false, true]) {
      const options = { ...DEFAULT_RENDER_OPTIONS, retro };
      const healthy = resolveEffectiveRenderQuality(options, 1);
      const struggling = resolveEffectiveRenderQuality(options, 0.35);
      expect(struggling.streetLightInstances).toBe(healthy.streetLightInstances);
      expect(struggling.skylineDistance).toBe(healthy.skylineDistance);
      expect(struggling.facadeInstances).toBe(healthy.facadeInstances);
      expect(struggling.nearBuildingDistance).toBe(healthy.nearBuildingDistance);
    }
  });

  it('reaches the skyline past the street detail, and the full facades no farther than it, at every tier', () => {
    for (const quality of ['performance', 'balanced', 'high'] as const) {
      for (const retro of [false, true]) {
        const effective = resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, quality, retro }, 1);
        expect(effective.nearBuildingDistance).toBeLessThanOrEqual(effective.skylineDistance);
        expect(effective.skylineDistance).toBeGreaterThan(effective.buildingDistance);
      }
    }
  });

  it('uses tighter and more detailed shadows at higher quality', () => {
    expect(shadowQualityFor('performance').mapSize).toBeLessThan(shadowQualityFor('balanced').mapSize);
    expect(shadowQualityFor('high').extent).toBeGreaterThan(shadowQualityFor('balanced').extent);
    expect(shadowQualityFor('high').normalBias).toBeLessThan(shadowQualityFor('performance').normalBias);
  });

  it('keeps the shadow penumbra roughly the same width in world meters at every tier', () => {
    // radius is in shadow-map texels, and a texel is a different number of meters at
    // every tier. Scaling radius with texel size is what stops a quality change from
    // also silently changing how soft every shadow in the scene looks.
    const penumbra = (quality: 'performance' | 'balanced' | 'high') => {
      const { radius, extent, mapSize } = shadowQualityFor(quality);
      return radius * shadowTexelSize(extent, mapSize);
    };
    const widths = (['performance', 'balanced', 'high'] as const).map(penumbra);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(0.1);
  });

  it('drops any tier to the cheapest shadow settings when high-quality shadows are off', () => {
    // The HUD exposes this toggle; before it resolved here it was read by nothing.
    for (const quality of ['performance', 'balanced', 'high'] as const) {
      expect(shadowQualityFor(quality, false)).toEqual(shadowQualityFor('performance'));
    }
    expect(shadowQualityFor('high', true)).not.toEqual(shadowQualityFor('performance'));
    // A smaller map keeps its reach, and its penumbra as wide in the world.
    const [whole, half] = [shadowQualityFor('performance'), shadowQualityFor('performance', true, 0.5)];
    expect(half).toMatchObject({ mapSize: whole.mapSize / 2, extent: whole.extent });
    expect(half.radius / half.mapSize).toBeCloseTo(whole.radius / whole.mapSize);
  });

  it('thins the fog as the skyline reaches further', () => {
    // The skyline is hard-cut at its distance and fog is the only thing hiding that cut,
    // so a tier that sees further has to get clearer air to see it through.
    const near = fogDensityFor(500);
    const far = fogDensityFor(1_200);
    expect(near).toBeGreaterThan(far);

    // Same opacity at whatever distance the cut lands on: 1 - exp(-(density * d)^2).
    const opacityAt = (distance: number) => 1 - Math.exp(-((fogDensityFor(distance) * distance) ** 2));
    expect(opacityAt(700)).toBeCloseTo(opacityAt(950), 2);
  });

  it('keeps the fog inside sane bounds however extreme the draw distance', () => {
    expect(fogDensityFor(10_000)).toBeGreaterThan(0);
    // A machine at the floor of the render budget must not end up fogged in at arm's
    // length, and a degenerate distance must not produce a NaN density.
    expect(fogDensityFor(1)).toBeLessThan(0.01);
    expect(Number.isFinite(fogDensityFor(0))).toBe(true);
    expect(Number.isFinite(fogDensityFor(-5))).toBe(true);
  });

  it('leaves the fog alone under the render budget: a struggling machine still sees the city', () => {
    for (const retro of [false, true]) {
      const options = { ...DEFAULT_RENDER_OPTIONS, retro };
      const healthy = resolveEffectiveRenderQuality(options, 1);
      const struggling = resolveEffectiveRenderQuality(options, 0.35);
      expect(struggling.buildingDistance).toBeLessThan(healthy.buildingDistance);
      expect(fogDensityFor(struggling.skylineDistance, retro)).toBe(fogDensityFor(healthy.skylineDistance, retro));
    }
  });

  it('draws the PS2 look shorter and foggier, on the smallest shadow map, and is on by default', () => {
    expect(DEFAULT_RENDER_OPTIONS.retro).toBe(true);
    for (const quality of ['performance', 'balanced', 'high'] as const) {
      const plain = resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, quality, retro: false }, 1);
      const retro = resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, quality, retro: true }, 1);
      expect(retro.retro).toBe(true);
      // Shadows stay on wherever the tier has them, on the smallest shadow map.
      expect(retro.shadows).toBe(plain.shadows);
      expect(retro.shadowTier).toBe('performance');
      expect(retro.buildingDistance).toBe(Math.min(plain.buildingDistance, RETRO_BUILDING_DISTANCE));
      expect(retro.skylineDistance).toBe(Math.max(retro.buildingDistance, Math.min(plain.skylineDistance, RETRO_SKYLINE_DISTANCE)));
      // Its fog is over 99% opaque at its own cut, where the plain look's is about 97%.
      const opacity = (density: number, distance: number) => 1 - Math.exp(-((density * distance) ** 2));
      expect(opacity(fogDensityFor(retro.skylineDistance, true), retro.skylineDistance)).toBeGreaterThan(0.99);
      expect(fogDensityFor(retro.skylineDistance, true)).toBeGreaterThan(fogDensityFor(plain.skylineDistance));
    }
    // A stored choice survives a reload, and an old save without the field gets the default.
    expect(normalizeRenderOptions({ ...DEFAULT_RENDER_OPTIONS, retro: false }).retro).toBe(false);
    expect(normalizeRenderOptions({ quality: 'high' }).retro).toBe(true);
  });
});

describe('street lamp budget', () => {
  it('caps street lamps per tier in ascending order for sparser lighting', () => {
    expect([RENDER_QUALITY.performance, RENDER_QUALITY.balanced, RENDER_QUALITY.high].map((tier) => tier.streetLightInstances))
      .toEqual([160, 320, 500]);
  });
});

describe('terrain settings', () => {
  it('ships on the real ground with the landuse relief off, which keeps its own settings for when it is on', () => {
    expect(DEFAULT_RENDER_OPTIONS.terrain.enabled).toBe(false);
    expect(DEFAULT_RENDER_OPTIONS.terrain.elevation).toBe(1);
    expect(DEFAULT_RENDER_OPTIONS.terrain).toEqual({ ...DEFAULT_TERRAIN_SETTINGS, enabled: false });
    expect(DEFAULT_TERRAIN_SETTINGS.scale).toBe(1);
    expect(DEFAULT_TERRAIN_SETTINGS.slope).toBeGreaterThan(0);
    // A payload that says nothing of it gets the player's default, not the relief's.
    expect(normalizeRenderOptions({}).terrain.enabled).toBe(false);
  });

  it('moves a relief stored while it was on by default to off, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    const reliefThen = { ...DEFAULT_RENDER_OPTIONS, terrain: { ...DEFAULT_TERRAIN_SETTINGS, scale: 3 } };
    for (const revision of [undefined, 1, 2]) {
      const moved = loadRenderOptions(stored({ ...reliefThen, revision }));
      expect(moved.terrain.enabled).toBe(false);
      // The rest of it is kept, for when it is turned on again.
      expect(moved.terrain.scale).toBe(3);
    }
    const setItem = vi.fn();
    saveRenderOptions({ setItem }, reliefThen);
    expect(loadRenderOptions({ getItem: () => setItem.mock.calls[0][1] }).terrain.enabled).toBe(true);
  });

  it('moves a Flat stored while Flat was the default onto the real ground, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    const hills = (elevation: number) => ({ ...DEFAULT_RENDER_OPTIONS, buildings: false, terrain: { ...DEFAULT_RENDER_OPTIONS.terrain, elevation } });
    for (const revision of [undefined, 1, 8]) {
      const moved = loadRenderOptions(stored({ ...hills(0), revision }));
      expect(moved.terrain.elevation).toBe(1);
      expect(moved.buildings).toBe(false);
      // Any other height was picked, and stays, as do the tagged ones.
      expect(loadRenderOptions(stored({ ...hills(2), revision })).terrain.elevation).toBe(2);
      const tagged = { ...hills(1), revision, terrain: { ...hills(1).terrain, heights: 'osm' } };
      expect(loadRenderOptions(stored(tagged)).terrain).toMatchObject({ elevation: 1, heights: 'osm' });
    }
    // Flat picked since is saved with the stamp, and stays Flat.
    const setItem = vi.fn();
    saveRenderOptions({ setItem }, hills(0));
    expect(loadRenderOptions({ getItem: () => setItem.mock.calls[0][1] }).terrain.elevation).toBe(0);
  });

  it('moves a Balanced stored while Balanced was the default onto the default of each day since, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    const balancedThen = { ...DEFAULT_RENDER_OPTIONS, quality: 'balanced', water: false };
    // Unstamped, and stamped by the build that stamped the Hills move: both before the switch
    // to Performance, which is itself before the switch back to Balanced (revision 5).
    for (const revision of [undefined, 1]) {
      const moved = loadRenderOptions(stored({ ...balancedThen, revision }));
      expect(moved.quality).toBe('balanced');
      expect(moved).toMatchObject(QUALITY_PRESETS.balanced);
      expect(moved.water).toBe(false);
    }
    // High was never the default, so it was picked, and stays.
    expect(loadRenderOptions(stored({ ...balancedThen, quality: 'high', revision: 1 })).quality).toBe('high');
    // Balanced picked since is saved with the new stamp, and stays Balanced.
    const setItem = vi.fn();
    saveRenderOptions({ setItem }, { ...DEFAULT_RENDER_OPTIONS, quality: 'balanced' });
    expect(loadRenderOptions({ getItem: () => setItem.mock.calls[0][1] }).quality).toBe('balanced');
    // A Flat stamped by the Hills move's build was chosen then, and the new stamp keeps it.
    expect(loadRenderOptions(stored({ ...balancedThen, revision: 9, terrain: { ...balancedThen.terrain, elevation: 0 } })).terrain.elevation).toBe(0);
  });

  it('moves an untouched Performance stored while it was the default onto Balanced, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    expect(DEFAULT_RENDER_OPTIONS.quality).toBe('balanced');
    expect(DEFAULT_RENDER_OPTIONS).toMatchObject({ lighting: 'full', shadows: 'baked', groundDetail: 'low' });
    const performanceThen = { ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'performance'), water: false };
    for (const revision of [undefined, 3, 4]) {
      const moved = loadRenderOptions(stored({ ...performanceThen, revision }));
      expect(moved).toMatchObject({ quality: 'balanced', lighting: 'full', shadows: 'baked', water: false });
    }
    // A Performance the player changed is theirs, and stays.
    expect(loadRenderOptions(stored({ ...performanceThen, shadows: 'live', revision: 4 })).quality).toBe('performance');
    // Performance picked since is saved with the new stamp, and stays.
    const setItem = vi.fn();
    saveRenderOptions({ setItem }, performanceThen);
    expect(loadRenderOptions({ getItem: () => setItem.mock.calls[0][1] }).quality).toBe('performance');
  });

  it('leaves the walking paths out for a payload stored while every way was laid, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    const then = { ...DEFAULT_RENDER_OPTIONS, world: { ...DEFAULT_RENDER_OPTIONS.world, roads: 'all' as const } };
    for (const revision of [undefined, 9]) {
      expect(loadRenderOptions(stored({ ...then, revision })).world.roads).toBe('streets');
    }
    expect(loadRenderOptions(stored({ ...then, revision: 10 })).world.roads).toBe('all');
    expect(loadRenderOptions(stored({ ...then, world: { ...then.world, roads: 'main' as const }, revision: 9 })).world.roads).toBe('main');
  });

  it('models the artworks simply by default, for a Balanced stored before as well, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    expect(DEFAULT_RENDER_OPTIONS.artworks).toBe('simple');
    const then = { ...DEFAULT_RENDER_OPTIONS, artworks: 'detailed' as const };
    expect(loadRenderOptions(stored({ ...then, revision: 12 })).artworks).toBe('simple');
    expect(loadRenderOptions(stored({ ...then, revision: 13 })).artworks).toBe('detailed');
    // Not a default of its day: picked, or High's own.
    expect(loadRenderOptions(stored({ ...then, artworks: 'intricate', revision: 12 })).artworks).toBe('intricate');
  });

  it('draws the small props nearest, then the lamps, then the trees', () => {
    const { furnitureDistance, postDistance, propDistance } = resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, 1);
    expect([furnitureDistance, postDistance, propDistance]).toEqual([60, 90, 120]);
    // Never past what the detail distance reaches, however little that is.
    const near = resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, detailDistance: 'near', facadeDistance: 'near' }, 0.35);
    expect(near.furnitureDistance).toBe(50);
    expect(near.furnitureDistance).toBeLessThanOrEqual(near.propDistance);
  });

  it('moves Performance facade defaults stored before revision 4 onto near and simple, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    // Live shadows make it a customised Performance, which revision 5 leaves on Performance.
    const oldPerformance = {
      ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'performance'), shadows: 'live' as const,
      facadeDistance: 'medium' as const, distantBuildings: 'matched' as const,
    };
    for (const revision of [undefined, 2, 3]) {
      const moved = loadRenderOptions(stored({ ...oldPerformance, revision }));
      expect(moved.facadeDistance).toBe('near');
      expect(moved.distantBuildings).toBe('simple');
    }
    // An explicit non-default choice on Performance stays.
    expect(loadRenderOptions(stored({ ...oldPerformance, facadeDistance: 'far', revision: 3 })).facadeDistance).toBe('far');
    // Balanced keeps medium and matched.
    const balanced = loadRenderOptions(stored({ ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'balanced'), revision: 3 }));
    expect(balanced).toMatchObject({ facadeDistance: 'medium', distantBuildings: 'matched' });
    // Saved under revision 4, medium and matched on Performance are deliberate choices and stay.
    const setItem = vi.fn();
    saveRenderOptions({ setItem }, oldPerformance);
    expect(loadRenderOptions({ getItem: () => setItem.mock.calls[0][1] })).toMatchObject({
      facadeDistance: 'medium', distantBuildings: 'matched',
    });
  });

  it('moves a tier stored on the Coarse ground while it was the tiers\' onto Low, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    for (const quality of ['performance', 'balanced'] as const) {
      const coarseThen = { ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, quality), groundDetail: 'coarse' as const };
      for (const revision of [undefined, 4, 5]) {
        const moved = loadRenderOptions(stored({ ...coarseThen, revision }));
        expect(moved.groundDetail).toBe('low');
        expect(moved.quality).toBe(quality === 'performance' && revision !== 5 ? 'balanced' : quality);
      }
      // A tier changed in anything else is the player's own, Coarse ground and all.
      expect(loadRenderOptions(stored({ ...coarseThen, shadows: 'live', revision: 5 })).groundDetail).toBe('coarse');
      // Coarse picked since is saved with the new stamp, and stays.
      const setItem = vi.fn();
      saveRenderOptions({ setItem }, coarseThen);
      expect(loadRenderOptions({ getItem: () => setItem.mock.calls[0][1] }).groundDetail).toBe('coarse');
    }
    // High's own ground is Ultra: a High on Coarse is a choice.
    const high = { ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'high'), groundDetail: 'coarse' as const, revision: 5 };
    expect(loadRenderOptions(stored(high)).groundDetail).toBe('coarse');
  });

  it('round-trips through storage', () => {
    const stored = JSON.stringify({ ...DEFAULT_RENDER_OPTIONS, terrain: { enabled: false, scale: 2, slope: 3, reach: 'green', elevation: 2, heights: 'survey' } });
    expect(normalizeRenderOptions(JSON.parse(stored)).terrain).toEqual({ enabled: false, scale: 2, slope: 3, reach: 'green', elevation: 2, heights: 'survey' });
  });

  it('repairs a stored value that is out of range or missing', () => {
    expect(normalizeRenderOptions({}).terrain).toEqual(DEFAULT_RENDER_OPTIONS.terrain);
    expect(normalizeRenderOptions({ terrain: { scale: 500 } }).terrain.scale).toBeLessThanOrEqual(8);
  });

  it('keeps the post effects off the tiers but Performance, and on by default', () => {
    expect(DEFAULT_RENDER_OPTIONS.postEffects).toMatchObject({ grade: 'neutral', bloom: true, filmGrain: true, chromaticAberration: true });
    const stored = normalizeRenderOptions({ quality: 'high', postEffects: { grade: 'noir', bloom: false } });
    expect(stored.postEffects).toMatchObject({ grade: 'noir', bloom: false, filmGrain: true, chromaticAberration: true });
    expect(applyQualityPreset(stored, 'balanced').postEffects).toEqual(stored.postEffects);
    expect(matchesQualityPreset({ ...applyQualityPreset(stored, 'high'), postEffects: { ...stored.postEffects, filmGrain: false } })).toBe(true);
  });

  it('sets antialiasing by tier, and reads a stored or missing one', () => {
    expect([tier('performance').antialias, tier('balanced').antialias, tier('high').antialias]).toEqual(['fxaa', 'fxaa', 'msaa4']);
    expect(DEFAULT_RENDER_OPTIONS.antialias).toBe('fxaa');
    expect(normalizeRenderOptions({ quality: 'balanced', antialias: 'msaa2' }).antialias).toBe('msaa2');
    // From before the option: the tier's, so the payload still matches its tier.
    const old = normalizeRenderOptions({ quality: 'performance', lighting: 'simple' });
    expect(old.antialias).toBe('fxaa');
    expect(normalizeRenderOptions({ quality: 'high', antialias: 'smaa' }).antialias).toBe('msaa4');
    expect(matchesQualityPreset({ ...tier('balanced'), antialias: 'off' })).toBe(false);
  });

  it('moves an untouched Balanced stored with MSAA 4x before revision 7 onto FXAA, once', () => {
    const stored = (payload: unknown) => ({ getItem: () => JSON.stringify(payload) });
    const balancedThen = { ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'balanced'), antialias: 'msaa4' as const };
    for (const revision of [5, 6]) {
      const moved = loadRenderOptions(stored({ ...balancedThen, revision }));
      expect(moved.quality).toBe('balanced');
      expect(moved.antialias).toBe('fxaa');
      expect(matchesQualityPreset(moved)).toBe(true);
    }
    // Chosen since, or on a Balanced changed in anything else, or on High: the player's own.
    expect(loadRenderOptions(stored({ ...balancedThen, revision: 7 })).antialias).toBe('msaa4');
    expect(loadRenderOptions(stored({ ...balancedThen, drawDistance: 'far', revision: 6 })).antialias).toBe('msaa4');
    expect(loadRenderOptions(stored({ ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'high'), revision: 6 })).antialias).toBe('msaa4');
  });

  it('lowers only a slow game by default, and keeps another choice once made', () => {
    expect(DEFAULT_RENDER_OPTIONS.autoQuality).toBe('slow');
    expect(normalizeRenderOptions({ quality: 'high' }).autoQuality).toBe('slow');
    expect(normalizeRenderOptions({ autoQuality: 'sometimes' }).autoQuality).toBe('slow');
    expect(normalizeRenderOptions({ autoQuality: 'off' }).autoQuality).toBe('off');
    // The switch it was: its off was what When slow is now.
    expect(normalizeRenderOptions({ autoQuality: false }).autoQuality).toBe('slow');
    const on = normalizeRenderOptions({ ...DEFAULT_RENDER_OPTIONS, autoQuality: true });
    expect(on.autoQuality).toBe('on');
    expect(applyQualityPreset(on, 'high').autoQuality).toBe('on');
    expect(matchesQualityPreset(on)).toBe(true);
  });

  it('keeps frames even by default, and leaves them be once told to', () => {
    expect(normalizeRenderOptions({ quality: 'high' }).steadyFrames).toBe(true);
    const off = normalizeRenderOptions({ ...DEFAULT_RENDER_OPTIONS, steadyFrames: false });
    expect(off.steadyFrames).toBe(false);
    expect(applyQualityPreset(off, 'high').steadyFrames).toBe(false);
    expect(matchesQualityPreset(off)).toBe(true);
  });

  it('turns on the post effects stored off before revision 12, their default then, and keeps the grade', () => {
    const load = (revision: number | undefined) => loadRenderOptions({
      getItem: () => JSON.stringify({
        ...DEFAULT_RENDER_OPTIONS,
        postEffects: { grade: 'noir', bloom: false, filmGrain: false, chromaticAberration: false },
        revision,
      }),
    }).postEffects;
    for (const revision of [undefined, 11]) {
      expect(load(revision)).toMatchObject({ grade: 'noir', bloom: true, filmGrain: true, chromaticAberration: true });
    }
    expect(load(12)).toMatchObject({ grade: 'noir', bloom: false, filmGrain: false, chromaticAberration: false });
  });

  it('reads automatic quality stored on before revision 11, its default then, as today\'s', () => {
    const load = (revision: number) => loadRenderOptions({
      getItem: () => JSON.stringify({ ...DEFAULT_RENDER_OPTIONS, autoQuality: true, revision }),
    });
    expect(load(10).autoQuality).toBe('slow');
    expect(load(11).autoQuality).toBe('on');
  });

  it('moves the shadows less often as the budget falls, and draws every PS2 line all the same', () => {
    const at = (scale: number) => resolveEffectiveRenderQuality(DEFAULT_RENDER_OPTIONS, scale);
    expect(at(1)).toMatchObject({ retroLineScale: 1, shadowRecentre: null });
    expect(at(0.55).shadowRecentre).toBeGreaterThan(0.75);
    expect(at(0.7).shadowMapScale).toBe(1);
    // No shine on rough surfaces under the PS2 look; their wear goes at the lowest quality.
    expect([at(1), at(0.35)].map(({ matteShading, plainShading }) => [matteShading, plainShading])).toEqual([[true, false], [true, true]]);
    expect(resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, retro: false }, 1).matteShading).toBe(false);
    expect(at(0.35).shadowMapScale).toBe(0.5);
    expect([at(1), at(0.7), at(0.35)].map(({ bakedNight, stillNight }) => [bakedNight, stillNight])).toEqual([[true, false], [true, false], [true, true]]);
    expect(resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, retro: false }, 1).bakedNight).toBe(false);
    // Nothing to fall back on, or shadows asked for live.
    expect(resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, lampLight: 'off' }, 0.35).bakedNight).toBe(false);
    expect(resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, shadows: 'live' }, 0.35).bakedNight).toBe(false);
    expect([0.7, 0.55, 0.35].map((scale) => at(scale).retroLineScale)).toEqual([1, 1, 1]);
  });

  it('goes without the passes of bloom and aberration on Performance, until they are asked for or it is left', () => {
    const performance = applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'performance');
    expect(performance.postEffects).toEqual({ ...DEFAULT_RENDER_OPTIONS.postEffects, bloom: false, chromaticAberration: false });
    expect(applyQualityPreset(performance, 'balanced').postEffects).toEqual(DEFAULT_RENDER_OPTIONS.postEffects);
    // Switched off on another tier, they stay off from there to the next.
    const without = { ...DEFAULT_RENDER_OPTIONS, postEffects: { ...DEFAULT_RENDER_OPTIONS.postEffects, bloom: false } };
    expect(applyQualityPreset(without, 'high').postEffects.bloom).toBe(false);
    const load = (options: object, revision: number) => loadRenderOptions({ getItem: () => JSON.stringify({ ...options, revision }) });
    const asked = { ...performance, postEffects: { ...performance.postEffects, bloom: true } };
    expect(load(asked, 14).postEffects.bloom).toBe(false);
    expect(load(asked, 15).postEffects.bloom).toBe(true);
  });

  it('gives up bloom and MSAA on a low budget without ever switching the post pass off', () => {
    const bloom = { ...DEFAULT_RENDER_OPTIONS.postEffects, filmGrain: false, chromaticAberration: false };
    expect(budgetedPostPass({ postEffects: bloom, antialias: 'msaa4' }, 0.85)).toEqual({ postEffects: bloom, antialias: 'msaa4' });
    expect(budgetedPostPass({ postEffects: bloom, antialias: 'msaa4' }, 0.7))
      .toEqual({ postEffects: { ...bloom, bloom: false }, antialias: 'fxaa' });
    // The aberration never goes: a phone sits at the lowest scale for good, and its slider did nothing.
    const both = { ...bloom, chromaticAberration: true };
    for (const scale of [1, 0.7, 0.5, 0.35]) {
      expect(budgetedPostPass({ postEffects: both, antialias: 'fxaa' }, scale).postEffects.chromaticAberration, `${scale}`).toBe(true);
    }
    expect(budgetedPostPass({ postEffects: both, antialias: 'off' }, 0.35).postEffects).toEqual({ ...both, bloom: false });
    // Bloom alone keeps the pass on, and a frame without the pass is other programs.
    expect(budgetedPostPass({ postEffects: bloom, antialias: 'off' }, 0.35)).toEqual({ postEffects: bloom, antialias: 'off' });
  });

  it('closes the haze where a sight of the player\'s own ends, however short or long, and thins it on top', () => {
    const at = (patch: object) => resolveEffectiveRenderQuality({ ...DEFAULT_RENDER_OPTIONS, ...patch }, 1);
    const usual = at({});
    expect(usual.fogDensity).toBeCloseTo(fogDensityFor(usual.skylineDistance, true) * DEFAULT_RENDER_OPTIONS.haze);
    // As much is left of a house at the edge of any sight.
    for (const sightMeters of [50, 150, 700, 1_300]) {
      const own = at({ sightMeters });
      expect(own.skylineDistance).toBe(sightMeters);
      expect(own.buildingDistance).toBeLessThanOrEqual(sightMeters);
      expect(own.fogDensity * sightMeters).toBeCloseTo(at({ sightMeters: 400 }).fogDensity * 400);
    }
    expect(at({ haze: 1 }).fogDensity).toBe(fogDensityFor(usual.skylineDistance, true));
    expect(at({ haze: 0 }).fogDensity).toBe(0);
    expect(at({ detailScale: 2 }).propDistance).toBe(usual.propDistance * 2);
    // Every other line of the PS2 look's, not only a lower cap it was under already.
    expect(at({ resolution: 0.5 }).retroLineScale).toBe(0.5);
  });

  it('knows a change that rebuilds nothing from one that does', () => {
    const is = (patch: object) => onlyLiveOptionsChanged({ ...DEFAULT_RENDER_OPTIONS, ...patch }, DEFAULT_RENDER_OPTIONS);
    expect(is({ haze: 2, sightMeters: 700, grassWind: 0, detailScale: 3, resolution: 0.3 })).toBe(true);
    expect(is({ postEffects: { ...DEFAULT_RENDER_OPTIONS.postEffects, brightness: 2 } })).toBe(true);
    expect(is({ haze: 2, trees: 1, lighting: 'simple' })).toBe(false);
    expect(is({ terrain: { ...DEFAULT_RENDER_OPTIONS.terrain } })).toBe(false);
  });
});
