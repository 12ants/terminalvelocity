import { describe, expect, it } from 'vitest';
import {
  FACADE_FRAGMENT_SHADER,
  FACADE_SUN_RESPONSE,
  FACADE_VERTEX_SHADER,
  MIN_GROUND_FLOOR_HEIGHT,
  facadeNoiseValue,
  getFacadeFamily,
  getFacadeProfile,
  getOrCreateFacadeMaterial,
  gradeFacadeColour,
  resolveFacadeProfile,
  WINDOW_GROUND_CLEARANCE,
  windowNoiseKey,
} from '@/world/buildings/buildingFacade';
import { FACADE_PIGMENTS, FALU_RED } from '@/world/buildings/facadePalette';
import { SHOPFRONT_METRICS } from '@/world/buildings/facadeOrnament';
import { createSceneLightingUniforms, SCENE_LIGHTING_PARS_GLSL } from '@/world/render/shaderLighting';
import { getOrCreateRoadMaterial } from '@/world/roads/roadStyle';
import * as THREE from 'three';

describe('getFacadeProfile', () => {
  it('quantizes arbitrary properties into the five stable batch families', () => {
    expect(getFacadeFamily(null)).toBe('residential');
    expect(getFacadeFamily({ type: 'retail' })).toBe('commercial');
    expect(getFacadeFamily({ class: 'warehouse' })).toBe('industrial');
    expect(getFacadeFamily({ type: 'unmapped-use', height: 70 })).toBe('office');
    expect(getFacadeFamily({ type: 'unmapped-use', height: 20 })).toBe('residential');
  });

  it('should return default residential profile for empty properties', () => {
    const profile = getFacadeProfile(null);
    expect(profile.firstFloorHeight).toBe(4.0);
    expect(profile.sidePadding).toBe(1.2);
    expect(profile.wallColor).toBe('#2b2e3a');
    expect(profile.windowColor).toBe('#ffeaad');
  });

  it('should parse building type and return residential profile for unknown types', () => {
    const profile = getFacadeProfile({ type: 'something_else' });
    expect(profile.firstFloorHeight).toBe(4.0);
    expect(profile.wallColor).toBe('#2b2e3a');
  });

  it('should return office profile for office type or tall buildings', () => {
    const officeProfile = getFacadeProfile({ type: 'office' });
    expect(officeProfile.firstFloorHeight).toBe(5.0);
    expect(officeProfile.wallColor).toBe('#1f2530');
    expect(officeProfile.windowColor).toBe('#e0f2fe');

    const tallProfile = getFacadeProfile({ height: 60 });
    expect(tallProfile.firstFloorHeight).toBe(5.0);
    expect(tallProfile.wallColor).toBe('#1f2530');
  });

  it('should return commercial profile for retail/commercial type', () => {
    const commProfile = getFacadeProfile({ type: 'commercial' });
    expect(commProfile.firstFloorHeight).toBe(5.5);
    expect(commProfile.wallColor).toBe('#3f3939');

    const retailProfile = getFacadeProfile({ class: 'retail' });
    expect(retailProfile.firstFloorHeight).toBe(5.5);
  });

  it('should return industrial profile for industrial type', () => {
    const indProfile = getFacadeProfile({ type: 'industrial' });
    expect(indProfile.firstFloorHeight).toBe(6.0);
    expect(indProfile.wallColor).toBe('#4a3f35');
    expect(indProfile.litRatio).toBe(0.2);
  });

  it('classifies shop/store-tagged buildings as the store family ahead of the broader commercial match', () => {
    for (const shop of ['bakery', 'convenience', 'supermarket']) {
      expect(getFacadeFamily({ shop })).toBe('store');
    }
    expect(getFacadeFamily({ type: 'boutique' })).toBe('store');
    // 'retail'/'hotel'/'museum' still resolve to plain commercial, unaffected by store.
    expect(getFacadeFamily({ type: 'retail' })).toBe('commercial');
  });

  it('never spawns a random store without an identity, keeping ad-hoc lookups deterministic', () => {
    expect(getFacadeFamily({ building: 'yes', height: 12 })).toBe('residential');
    expect(getFacadeFamily(null)).toBe('residential');
  });

  it('occasionally spawns stores for generic, untagged, low/mid-rise buildings — never for explicitly tagged or tall ones', () => {
    const families = Array.from({ length: 500 }, (_, index) =>
      getFacadeFamily({ building: 'yes', height: 12 }, `generic-${index}`));
    expect(families).toContain('store');
    expect(families.every(family => family === 'store' || family === 'residential')).toBe(true);

    // Explicitly tagged apartments never roll into a store, regardless of identity.
    const tagged = Array.from({ length: 200 }, (_, index) =>
      getFacadeFamily({ type: 'apartments' }, `apartments-${index}`));
    expect(tagged.every(family => family === 'residential')).toBe(true);

    // Mid-rise buildings above the store spawn cutoff (but below the office height
    // threshold) don't get ground-floor shops either.
    const midRise = Array.from({ length: 200 }, (_, index) =>
      getFacadeFamily({ building: 'yes', height: 35 }, `mid-rise-${index}`));
    expect(midRise.every(family => family === 'residential')).toBe(true);
  });

  it('gives the store family a shop in its ground storey and flats over it', () => {
    const profile = getFacadeProfile({ shop: 'bakery' });
    expect(profile.groundFloor).toBe('shopfront');
    // Where no storey count explains the height, the grid of flats starts over a whole
    // shop storey, so no row of it reaches down into the shop or its door.
    expect(profile.firstFloorHeight).toBeGreaterThanOrEqual(MIN_GROUND_FLOOR_HEIGHT);
    expect(profile.firstFloorHeight).toBeGreaterThan(SHOPFRONT_METRICS.pavilionStorey);
    expect(getFacadeProfile({ type: 'apartments' }).groundFloor).toBeUndefined();
  });

  it('treats any shop tag as a shop, whatever it sells', () => {
    // Matching the tag's value against a word list left shop=clothes and
    // shop=hairdresser with no shopfront at all.
    for (const shop of ['clothes', 'hairdresser', 'florist', 'books']) {
      expect(getFacadeFamily({ shop }), shop).toBe('store');
    }
    expect(getFacadeFamily({ shop: 'no' })).toBe('residential');
    expect(getFacadeFamily({ shop: 'vacant' })).toBe('residential');
  });

  it('resolves the exact same family a second time internally, so the profile always matches its own classification', () => {
    // A regression guard: resolveFacadeProfile must not classify a building as one
    // family (e.g. a randomly-rolled store) while building its FacadeProfile fields
    // from a *different* re-derived family (e.g. plain residential defaults).
    for (let index = 0; index < 100; index += 1) {
      const selection = resolveFacadeProfile({ building: 'yes', height: 12 }, {
        identity: `consistency-${index}`, areaId: 'area', areaKind: 'unknown', colorScheme: 'stockholm-dusk',
      });
      if (selection.family === 'store') {
        expect(selection.profile.groundFloor).toBe('shopfront');
        expect(selection.profile.firstFloorHeight).toBeGreaterThanOrEqual(MIN_GROUND_FLOOR_HEIGHT);
      } else {
        expect(selection.profile.groundFloor).toBeUndefined();
      }
    }
  });

  it('should safely handle malformed height properties', () => {
    const badHeightProfile = getFacadeProfile({ height: 'invalid-number' });
    expect(badHeightProfile.firstFloorHeight).toBe(4.0); // should fallback to residential (default height 12)
  });

  it('should create and cache THREE.ShaderMaterial', () => {
    const profile = getFacadeProfile(null);
    const materialsMap = new Map<string, THREE.ShaderMaterial>();
    const mat1 = getOrCreateFacadeMaterial('default', profile, materialsMap);
    expect(mat1).toBeInstanceOf(THREE.ShaderMaterial);
    // The cache key carries the shading mode (see getOrCreateFacadeMaterial), so the
    // default (smooth) material is stored under 'default:smooth'.
    expect(materialsMap.get('default:smooth')).toBe(mat1);

    const mat2 = getOrCreateFacadeMaterial('default', profile, materialsMap);
    expect(mat2).toBe(mat1); // should return cached instance
  });

  it('draws each wall once, on its outward face only', () => {
    const material = getOrCreateFacadeMaterial('outward', getFacadeProfile(null), new Map());

    // A wall quad's +z is its outward normal, so FrontSide is the windowed face and
    // nothing else. DoubleSide painted the same window grid, doors and lit panes on the
    // inside of every wall too — visible through any building whose far wall was in
    // view, and paid for twice on the scene's most expensive shader.
    expect(material.side).toBe(THREE.FrontSide);
    // Left at the default so Three casts a FrontSide material from its back faces,
    // which for a closed shell of zero-thickness walls starts the shadow at the far
    // wall instead of acneing across the lit one.
    expect(material.shadowSide).toBeNull();
  });

  it('uses ordinary scene depth because the query extrusion does not draw', () => {
    const profile = getFacadeProfile(null);
    const material = getOrCreateFacadeMaterial('unbiased', profile, new Map());

    expect(material.polygonOffset).toBe(false);
    expect(material.uniforms.uDepthNudge).toBeUndefined();
    expect(FACADE_VERTEX_SHADER).not.toContain('uDepthNudge');
  });

  it('applies the InstancedMesh transform to facade positions via the shared project chunk', () => {
    expect(FACADE_VERTEX_SHADER).toContain('#include <project_vertex>');
    expect(FACADE_VERTEX_SHADER).toContain('vec3 transformed = vec3(position)');
  });

  it('takes the wall normal from the instance basis rather than deriving it', () => {
    // One of the two footprint windings produces a mirrored (negative determinant)
    // instance basis, and a derived normal would point into the building for every
    // such wall — reading the basis column keeps outward meaning outward citywide.
    expect(FACADE_VERTEX_SHADER).toContain('normalize(mat3(instanceMatrix)[2])');
    expect(FACADE_VERTEX_SHADER).not.toContain('#include <defaultnormal_vertex>');
  });

  it('lights facades from the shared scene lighting rather than a fixed direction', () => {
    expect(FACADE_FRAGMENT_SHADER).not.toContain('uLightDir');
    expect(FACADE_FRAGMENT_SHADER).toContain('shadeSurfaceWith(albedo, vWorldNormal, shadowMask, vViewPosition, uSunResponse, nightShare)');
    expect(FACADE_FRAGMENT_SHADER).toContain('uniform vec3 uSunDirection');
  });

  it('receives the scene shadow instead of rendering permanently unshadowed', () => {
    expect(FACADE_VERTEX_SHADER).toContain('#include <shadowmap_pars_vertex>');
    expect(FACADE_VERTEX_SHADER).toContain('#include <shadowmap_vertex>');
    expect(FACADE_FRAGMENT_SHADER).toContain('#include <shadowmask_pars_fragment>');
    expect(FACADE_FRAGMENT_SHADER).toContain('getShadowMask()');

    const material = getOrCreateFacadeMaterial('shadowed', getFacadeProfile(null), new Map());
    // The shadow chunks read Three's light uniforms; both the flag and the merged
    // uniform block are required or the renderer crashes refreshing them. (The sampler
    // itself, directionalShadowMap, is bound straight onto the program by the renderer
    // and is deliberately absent from UniformsLib.lights.)
    expect(material.lights).toBe(true);
    expect(material.uniforms.directionalLightShadows).toBeDefined();
    expect(material.uniforms.directionalShadowMatrix).toBeDefined();
  });

  it('darkens the real ground line instead of relying on the shadow map alone', () => {
    // The shadow map's own normalBias pushes its sample point away from exactly the
    // corner where a wall meets the ground, which without this read as a bright line at
    // the base of every building — lighter than the wall above it. A fixed darkening at
    // the wall's real ground contact (vLocalPos.y == WALL_BASE_SINK, not the shader's
    // local y=0, which is WALL_BASE_SINK below the visible base) covers it regardless of
    // shadow-map precision.
    expect(FACADE_FRAGMENT_SHADER).toContain('float groundContact = 1.0 - smoothstep(0.0, 0.6, vLocalPos.y - 4.0)');
    expect(FACADE_FRAGMENT_SHADER).toContain('albedo *= 1.0 - groundContact * 0.3');
  });

  it('is tone mapped like every built-in material in the same frame', () => {
    expect(FACADE_FRAGMENT_SHADER).toContain('#include <tonemapping_fragment>');
    expect(FACADE_FRAGMENT_SHADER).toContain('#include <colorspace_fragment>');
  });

  it('scales lit windows and their glow with how dark it is outside', () => {
    // Windows used to be lit at a fixed ratio, so at noon a whole city block rendered
    // as a glowing yellow grid under a daylight sky.
    expect(FACADE_FRAGMENT_SHADER).toContain('uniform float uNightFactor');
    // Lit at all only in the one top-floor window facadeRecords chose for a building in
    // ten (LIT_WINDOW_BUILDING_SHARE): the city after dark is deserted.
    expect(FACADE_FRAGMENT_SHADER).toContain('abs(cellY - (rows - 1.0)) < 0.5');
    expect(FACADE_FRAGMENT_SHADER).not.toContain('litScale');
    expect(FACADE_FRAGMENT_SHADER).toContain('float glowScale = mix(0.12, 1.0, uNightFactor)');
  });

  it('antialiases window and frame edges against their own screen footprint', () => {
    // Hard rectangle boundaries repeating at roughly a meter alias into a shimmering
    // mess at any real driving distance without a derivative-width falloff.
    expect(FACADE_FRAGMENT_SHADER).toContain('float bandMask(');
    // Of the unwrapped wall coordinates: a wrapped (mod) value spikes at every seam.
    expect(FACADE_FRAGMENT_SHADER).toContain('float pixelX = fwidth(localX)');
    expect(FACADE_FRAGMENT_SHADER).toContain('float pixelY = fwidth(localY)');
    // Detail finer than a few centimetres fades to its average tone rather than alias.
    expect(FACADE_FRAGMENT_SHADER).toContain('float fine = 1.0 - smoothstep(');
  });

  it('carries variant metrics and color per instance so variants share a family batch', () => {
    expect(FACADE_VERTEX_SHADER).toContain('attribute vec4 aWindowMetrics');
    expect(FACADE_VERTEX_SHADER).toContain('attribute vec4 aFacadeParams');
    // .w carries the wall's ground line at its start.
    expect(FACADE_VERTEX_SHADER).toContain('attribute vec4 aFacadeColor');
    expect(FACADE_FRAGMENT_SHADER).not.toContain('uniform float uWindowWidth');
  });

  it('renders the per-instance door rectangle before evaluating windows', () => {
    expect(FACADE_VERTEX_SHADER).toContain('attribute vec4 aDoorRect');
    expect(FACADE_VERTEX_SHADER).toContain('attribute vec4 aDoorStyle');
    expect(FACADE_VERTEX_SHADER).toContain('attribute vec4 aFacadeParams');
    expect(FACADE_VERTEX_SHADER).toContain('vDoorRect = aDoorRect');
    expect(FACADE_FRAGMENT_SHADER).toContain('vDoorStyle');
  });

  it('blanks a whole window cell when it overlaps the door instead of only masking individual door pixels', () => {
    // A pixel-only mask (checking isDoor per-fragment with no cell-level check) lets
    // a door slice through the middle of a window module, leaving a jagged sliver of
    // frame/glass right at the doorway — this only reads as a clean gap if the whole
    // cell is dropped once any part of it overlaps the door rectangle.
    expect(FACADE_FRAGMENT_SHADER).toContain('cellOverlapsDoor');
    expect(FACADE_FRAGMENT_SHADER).toMatch(/&&\s*!cellOverlapsDoor\s*&&\s*!buried\)/);
  });

  it('leaves out a window whose sill the hill reaches, and only where there is a hill', () => {
    // The ground line rides in the two attributes' spare components, start and end.
    expect(FACADE_VERTEX_SHADER).toContain('attribute vec4 aDoorGlass');
    expect(FACADE_FRAGMENT_SHADER).toContain('float groundStart = vFacadeColor.w;');
    expect(FACADE_FRAGMENT_SHADER).toContain('float groundEnd = vDoorGlass.w;');
    // On flat ground the line is 0 and a low sill is drawn as it always was.
    expect(FACADE_FRAGMENT_SHADER).toMatch(/bool buried = cellGround > 0\.0 && cellBottom < cellGround \+ GROUND_CLEARANCE;/);
    expect(WINDOW_GROUND_CLEARANCE).toBe(0.3);
    expect(FACADE_FRAGMENT_SHADER).toContain('const float GROUND_CLEARANCE = 0.3');
  });

  it('keeps known building function authoritative under every area context', () => {
    for (const areaKind of ['historic', 'residential', 'commercial', 'industrial', 'mixed', 'unknown'] as const) {
      const selection = resolveFacadeProfile(
        { type: 'office', height: 18 },
        { identity: 'office-a', areaId: 'area-a', areaKind, colorScheme: 'stockholm-dusk' },
      );
      expect(selection.family).toBe('office');
    }
  });

  it('returns one of three stable dimension variants without multiplying material buckets', () => {
    const selections = Array.from({ length: 100 }, (_, index) => resolveFacadeProfile(
      { type: 'apartments' },
      { identity: `building-${index}`, areaId: 'vasastan', areaKind: 'residential', colorScheme: 'nordic-day' },
    ));
    expect(new Set(selections.map(value => value.variant))).toEqual(new Set([0, 1, 2]));
    expect(new Set(selections.map(value => value.profileKey))).toEqual(new Set([
      'residential:nordic-day',
    ]));
    expect(new Set(selections.map(value => value.profile.windowWidth)).size).toBe(3);
  });

  it.each([
    ['residential', { type: 'apartments' }],
    ['commercial', { type: 'retail' }],
    ['office', { type: 'office' }],
    ['industrial', { type: 'industrial' }],
  ] as const)('resolves all three repeatable, bounded %s variants', (family, properties) => {
    const selections = Array.from({ length: 200 }, (_, index) => resolveFacadeProfile(
      properties,
      {
        identity: `${family}-${index}`,
        areaId: 'area-a',
        areaKind: family === 'commercial' ? 'commercial' : 'historic',
        colorScheme: 'nordic-day',
      },
    ));
    const representatives = [0, 1, 2].map(variant => {
      const index = selections.findIndex(selection => selection.variant === variant);
      return { index, selection: selections[index] };
    });

    expect(representatives.map(({ selection }) => selection.variant)).toEqual([0, 1, 2]);
    expect(representatives.every(({ selection }) => selection.family === family)).toBe(true);
    for (const { index, selection } of representatives) {
      const repeated = resolveFacadeProfile(properties, {
        identity: `${family}-${index}`,
        areaId: 'area-a',
        areaKind: family === 'commercial' ? 'commercial' : 'historic',
        colorScheme: 'nordic-day',
      });
      expect(repeated).toEqual(selection);
      expect(selection.profile.wallColor).toMatch(/^#[0-9A-F]{6}$/);
      expect(selection.profile.windowColor).toMatch(/^#[0-9A-F]{6}$/);
      expect(selection.profile.doorColor).toMatch(/^#[0-9A-F]{6}$/);
      expect(selection.profile.windowWidth).toBeGreaterThan(0);
      expect(selection.profile.windowHeight).toBeGreaterThan(0);
      expect(selection.profile.litRatio).toBeGreaterThanOrEqual(0);
      expect(selection.profile.litRatio).toBeLessThanOrEqual(1);
    }
  });
});

describe('facade response to the sun', () => {
  it('drives facades harder with the direct sun than the surfaces around them', () => {
    // A building is the one thing here with large flat sides facing four directions at
    // once, and that is what should say where the sun is. At the shared response of 1 the
    // hemisphere ambient term put all four walls within a few percent of each other and a
    // block read as a flat cut-out at every hour.
    const material = getOrCreateFacadeMaterial('sun', getFacadeProfile(null), new Map());
    expect(material.uniforms.uSunResponse.value).toBe(FACADE_SUN_RESPONSE);
    expect(FACADE_SUN_RESPONSE).toBeGreaterThan(1);
  });

  it('boosts only the direct term, so a shaded wall keeps its ambient', () => {
    // Brighter where the light lands, not darker everywhere else.
    // shadeSurface is shadeSurfaceWith at the material's response.
    expect(SCENE_LIGHTING_PARS_GLSL).toContain('shadowMask * sunResponse');
    expect(SCENE_LIGHTING_PARS_GLSL).toContain('shadeSurfaceWith(albedo, worldNormal, shadowMask, viewPosition, uSunResponse, vec2(1.0))');
    expect(SCENE_LIGHTING_PARS_GLSL).not.toContain('ambient * sunResponse');
    expect(SCENE_LIGHTING_PARS_GLSL).not.toContain('ambient * uSunResponse');
  });

  it('leaves roads and anything matching the scene lights at the shared default', () => {
    expect(createSceneLightingUniforms().uSunResponse.value).toBe(1);
    const road = getOrCreateRoadMaterial('primary', new Map());
    expect(road.uniforms.uSunResponse.value).toBe(1);
  });
});

describe('lit window pattern', () => {
  /** Which windows of an 8 x 5 grid are lit at full night, as one string. */
  const litPattern = (sample: (cellX: number, cellY: number) => number, litRatio = 0.6) => {
    let pattern = '';
    for (let cellY = 0; cellY < 5; cellY += 1) {
      for (let cellX = 0; cellX < 8; cellX += 1) pattern += sample(cellX, cellY) <= litRatio ? '1' : '0';
    }
    return pattern;
  };
  const seeds = Array.from({ length: 100 }, (_, index) => ((index * 0.618_033_988_75) % 1));

  it('turns a wall seed into a whole-texel offset, spread across the whole texture', () => {
    const keys = Array.from({ length: 1000 }, (_, index) => windowNoiseKey(index / 1000 + 0.000_37));
    expect(keys.every(key => Number.isInteger(key) && key >= 0 && key <= 4095)).toBe(true);
    expect(new Set(keys).size).toBeGreaterThanOrEqual(900);
    expect(windowNoiseKey(1)).toBe(4095);
    expect(windowNoiseKey(Number.NaN)).toBe(0);
  });

  it('reads the same texels on the CPU twin as the texture the shader samples', () => {
    const material = getOrCreateFacadeMaterial('noise-twin', getFacadeProfile(null), new Map());
    const data = (material.uniforms.uNoise.value as THREE.DataTexture).image.data as Uint8Array;
    expect(facadeNoiseValue(0, 5, 3)).toBe(data[3 * 64 + 5] / 255);
    // Key 65 is one column and one row in, and both wrap at the texture edge.
    expect(facadeNoiseValue(65, 63, 63)).toBe(data[0] / 255);
  });

  it('gives different walls different lit windows instead of two patterns for the whole city', () => {
    const patterns = new Set(seeds.map(seed =>
      litPattern((cellX, cellY) => facadeNoiseValue(windowNoiseKey(seed), cellX, cellY))));
    expect(patterns.size).toBeGreaterThanOrEqual(50);

    // The old addressing added the raw 0..1 seed to the cell coordinate, which nearest
    // filtering floors straight back to the same column and at most one row up.
    const legacy = new Set(seeds.map(seed => litPattern((cellX, cellY) =>
      facadeNoiseValue(0, Math.floor(cellX + seed), Math.floor(cellY + seed * 1.37)))));
    expect(legacy.size).toBeLessThanOrEqual(2);
  });

  it('samples the noise at texel centres from a whole-texel key, and tints lit rooms', () => {
    expect(FACADE_FRAGMENT_SHADER).not.toContain('vFacadeParams.x * 1.37');
    expect(FACADE_FRAGMENT_SHADER).toContain('float noiseKey = floor(vFacadeParams.x + 0.5)');
    expect(FACADE_FRAGMENT_SHADER).toContain('+ 0.5;');
    expect(FACADE_FRAGMENT_SHADER).toContain('uniform float uWindowVariety');
    expect(FACADE_FRAGMENT_SHADER).toContain('vec3 paneColor = mix(darkGlass, litColor, lit)');
    expect(FACADE_FRAGMENT_SHADER).toContain('emissive += litColor * uWindowGlow');
  });

  it('lights a shopfront evenly while the flats over it vary room to room', () => {
    // A store's material lights its upper floors, which are homes like any other; the
    // display glass is lit by the shader's own constant, whatever material it is in.
    const home = getOrCreateFacadeMaterial('variety-home', getFacadeProfile({ type: 'apartments' }), new Map());
    const shop = getOrCreateFacadeMaterial('variety-shop', getFacadeProfile({ shop: 'bakery' }), new Map());
    expect(home.uniforms.uWindowVariety.value).toBe(1);
    expect(shop.uniforms.uWindowVariety.value).toBe(1);
    expect(FACADE_FRAGMENT_SHADER).toContain('const vec3 SHOP_LIGHT');
    expect(FACADE_FRAGMENT_SHADER).toMatch(/emissive \+= SHOP_LIGHT \* interior \* SHOP_GLOW/);
  });
});

describe('Stockholm wall colours', () => {
  const hsl = (hex: string) => new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  /** One 8-bit step, which re-encoding a graded colour as hex can round across. */
  const BYTE = 1 / 255;
  const residential = (identity: string, height: number, properties: Record<string, unknown> = {}) =>
    resolveFacadeProfile({ type: 'residential', height, ...properties }, {
      identity, areaId: 'nacka-world', areaKind: 'unknown', colorScheme: 'stockholm-dusk',
    });

  it('grades every CSS colour name into painted-wall bounds', () => {
    for (const name of [...Object.keys(THREE.Color.NAMES), ...Object.keys(FACADE_PIGMENTS)]) {
      const graded = gradeFacadeColour(name);
      expect(graded, name).toMatch(/^#[0-9A-F]{6}$/);
      const { s, l } = hsl(graded!);
      expect(s, name).toBeLessThanOrEqual(0.5 + 2 * BYTE);
      expect(l, name).toBeGreaterThanOrEqual(0.22 - BYTE);
      expect(l, name).toBeLessThanOrEqual(0.8 + BYTE);
    }
  });

  it('turns the garish primaries into the pigments a Stockholm wall is painted in', () => {
    expect(Math.abs(hsl(gradeFacadeColour('firebrick')!).h - hsl(FALU_RED).h)).toBeLessThan(0.02);
    expect(gradeFacadeColour('red')).toBe(FALU_RED);
    expect(hsl(gradeFacadeColour('yellow')!).s).toBeLessThan(0.55);
  });

  it('passes explicit hex through exactly, even outside the named bounds', () => {
    expect(gradeFacadeColour('#A05A44')).toBe('#A05A44');
    expect(gradeFacadeColour('a05a44')).toBe('#A05A44');
    expect(gradeFacadeColour('abc')).toBe('#AABBCC');
    expect(gradeFacadeColour('#ff00ff')).toBe('#FF00FF');
    expect(gradeFacadeColour('#ffffff')).toBe('#FFFFFF');
    expect(gradeFacadeColour('constructor')).toBeNull();
    expect(gradeFacadeColour('url(evil)')).toBeNull();
    // Hex is not jittered on its way to the wall either.
    expect(residential('hex-a', 12, { 'building:colour': '#a05a44' }).profile.wallColor).toBe('#A05A44');
    expect(residential('hex-b', 12, { 'building:colour': '#a05a44' }).profile.wallColor).toBe('#A05A44');
  });

  it('varies buildings the tiles call by one colour name without leaving that colour', () => {
    const whites = Array.from({ length: 40 }, (_, index) =>
      residential(`white-${index}`, 12, { 'building:colour': 'white' }).profile.wallColor);
    expect(new Set(whites).size).toBeGreaterThan(10);
    for (const white of whites) {
      expect(hsl(white).l).toBeGreaterThan(0.72);
      expect(hsl(white).s).toBeLessThan(0.3);
    }
  });

  it('paints about a third of unmapped houses falu red, and no tall block', () => {
    const nearest = (hex: string, candidates: string[]) => {
      const color = new THREE.Color(hex);
      return candidates.reduce((best, candidate) => {
        const distance = (other: string) => {
          const c = new THREE.Color(other);
          return (c.r - color.r) ** 2 + (c.g - color.g) ** 2 + (c.b - color.b) ** 2;
        };
        return distance(candidate) < distance(best) ? candidate : best;
      });
    };
    const houseSwatches = [FALU_RED, '#D4CFC2', '#E0D3B0', '#C8A35C', '#B4B8AE', '#A9B79F'];
    const houses = Array.from({ length: 2000 }, (_, index) => residential(`villa-${index}`, 5).profile.wallColor);
    const faluShare = houses.filter(color => nearest(color, houseSwatches) === FALU_RED).length / houses.length;
    expect(faluShare).toBeGreaterThan(0.3);
    expect(faluShare).toBeLessThan(0.4);

    const blocks = Array.from({ length: 300 }, (_, index) => residential(`block-${index}`, 19).profile.wallColor);
    // Falu red is at 0.35; brick at its darkest comes down to just under 0.4.
    expect(blocks.filter(color => Math.abs(hsl(color).h - hsl(FALU_RED).h) < 0.01 && hsl(color).l < 0.38)).toHaveLength(0);
    expect(new Set(blocks).size).toBeGreaterThan(250);
  });

  it('paints workplaces from a mix of their own, and leaves the other schemes their palette', () => {
    const offices = Array.from({ length: 60 }, (_, index) => resolveFacadeProfile({ type: 'office', height: 30 }, {
      identity: `office-${index}`, areaId: 'nacka-world', areaKind: 'unknown', colorScheme: 'stockholm-dusk',
    }).profile.wallColor);
    const warm = offices.filter(color => hsl(color).h < 0.2).length;
    expect(warm).toBeGreaterThan(10);
    expect(warm).toBeLessThan(50);
    const nordic = resolveFacadeProfile({ type: 'residential', height: 5 }, {
      identity: 'nordic', areaId: 'nacka-world', areaKind: 'unknown', colorScheme: 'nordic-day',
    });
    expect(hsl(nordic.profile.wallColor).s).toBeLessThan(0.2);
  });
});
