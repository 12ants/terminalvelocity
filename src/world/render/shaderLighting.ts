/**
 * The one lighting contract every custom ShaderMaterial in this project shares.
 *
 * Facades (buildingFacade.ts), roads (roadStyle.ts) and the sky dome (sky.ts) render
 * through hand-written shaders, so Three's own light uniforms don't reach them the way
 * they reach a MeshStandardMaterial. Each of those shaders used to carry its own
 * hardcoded light direction, which meant a road and the ground it sits on were lit by
 * two different, permanently disagreeing suns — the city stayed identically lit at noon
 * and at midnight while the sky around it went dark.
 *
 * The uniform *declarations* live in the same GLSL string as the shading function, so a
 * shader that includes SCENE_LIGHTING_PARS_GLSL and a material built from
 * createSceneLightingUniforms() cannot drift apart on names or types.
 */
import * as THREE from 'three';

import {
  LAMP_COVERAGE_FADE,
  LAMP_FILL_FLOOR,
  LAMP_MAP_HEIGHT_RANGE,
  LAMP_MAP_RANGE,
  LAMP_MAP_TEXEL,
  LAMP_POOL_PEAK,
  lampStrike,
  type LampLightBinding,
} from '@/world/props/lampLightMap';
import { CLOUD_SHADOW_GLSL, CLOUD_SHADOW_UNIFORMS, cloudShadowPars } from './cloudShadow';
import { MATTE_SKY, MATTE_UNIFORMS } from './matteShading';
import { SHADOW_EDGE_FADE_WIDTH } from './shadowEdgeFade';
import { SPOT_FACING_GLSL } from './unlitLights';
import { noiseLatticeUniform } from './noiseLattice';
import { WET_DARKENING, WET_GLOSS, WET_PARS_GLSL, WET_SURFACE_GLSL, WET_UNIFORMS } from './wetness';

export interface SceneLighting {
  /** World-space direction from a surface toward the key light (normalized). That is
   * the moon at night, not the sun (see keyLight in timeOfDay.ts): the shaders must
   * follow whatever the scene's DirectionalLight is, or a road and its verge disagree. */
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  /** Hemisphere ambient looking up. */
  skyColor: THREE.Color;
  /** Hemisphere ambient looking down. */
  groundColor: THREE.Color;
  ambientIntensity: number;
  /** 0 in full daylight .. 1 in full night — drives how many windows read as lit. */
  nightFactor: number;
  /**
   * Stand-in for the street lighting this renderer deliberately does not simulate.
   *
   * The world is full of lamp posts, but their bulbs are emissive-looking
   * MeshBasicMaterial geometry, not real lights — hundreds of point lights would cost
   * every MeshStandardMaterial fragment in the scene under Three's forward lighting
   * model. Without something standing in for them, the physically correct answer for
   * asphalt at midnight is black, which is both true and unplayable in a driving game.
   * (The old shaders hid this behind a hardcoded 0.55 diffuse floor that never varied
   * with time of day at all.) This is a warm, view-independent fill that fades in
   * exactly as the sun sets, so the streets and the buildings lining them stay readable
   * and read as lit by the city rather than by a second sun.
   *
   * Where a build baked a lamp light map, the fill drops to LAMP_FILL_FLOOR of this and
   * the lamps' own pools carry the rest (see nightStreetLight below); everywhere else —
   * past the lamps' reach, or on a tier without the map — it is exactly this.
   */
  nightFill: THREE.Color;
  /** The sky at eye level — the fog colour too. Not a shading term for the shared
   * shaders: it is what a mirror-like surface (water) reflects at a grazing angle. */
  horizonColor: THREE.Color;
  /** The sky straight up, what that surface reflects looking down on it. */
  zenithColor: THREE.Color;
  /** How closed the sky is (Weather.cover), whose clouds water mirrors. Fair without. */
  cloudCover?: number;
}

/**
 * Bound wherever a build baked no lamp map, so the sampler always has a texture: one black
 * texel. Shared and never disposed — it belongs to no build. The rect beside it is all
 * zeros, which the shader reads as "no map": no fetch, no pools, and the flat fill left
 * exactly as it was.
 */
const NO_LAMP_MAP = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
NO_LAMP_MAP.colorSpace = THREE.NoColorSpace;
NO_LAMP_MAP.needsUpdate = true;

const ZERO_RECT = new THREE.Vector4(0, 0, 0, 0);

/** The three uniforms that read a baked lamp light map (lampLightMap.ts). */
export interface LampLightUniforms {
  [name: string]: THREE.IUniform;
  uLampMap: THREE.IUniform<THREE.Texture>;
  /** (centre x, centre z, 1 / extent, coverage radius) — see LampLightBinding. */
  uLampMapRect: THREE.IUniform<THREE.Vector4>;
  /** Peak light one pool adds, 0 by day: the lamps' strike curve times LAMP_POOL_PEAK. */
  uLampPoolIntensity: THREE.IUniform<number>;
}

export function createLampLightUniforms(): LampLightUniforms {
  return {
    uLampMap: { value: NO_LAMP_MAP },
    uLampMapRect: { value: new THREE.Vector4(0, 0, 0, 0) },
    uLampPoolIntensity: { value: 0 },
  };
}

/**
 * Note on `uSunResponse`: it is the one uniform here a material owns rather than the
 * frame. applySceneLighting deliberately never writes it, so a material can dial how
 * hard the direct sun term hits it and keep that setting across every lighting update.
 * Facades use it to read as strongly side-lit (see FACADE_SUN_RESPONSE); anything that
 * has to match the MeshStandardMaterials around it leaves it at 1.
 */
export function createSceneLightingUniforms(): Record<string, THREE.IUniform> {
  return {
    uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(0xfff0cf) },
    uSunIntensity: { value: 1 },
    uSkyColor: { value: new THREE.Color(0xd9f0ff) },
    uGroundColor: { value: new THREE.Color(0x49513e) },
    uAmbientIntensity: { value: 1 },
    uNightFactor: { value: 0 },
    uNightFill: { value: new THREE.Color(0, 0, 0) },
    uSunResponse: { value: 1 },
    ...createLampLightUniforms(),
  };
}

/**
 * Points a uniform set at a build's lamp map, or back at no map. A property of the build,
 * not of the hour, so it is separate from applySceneLighting: the facade materials outlive
 * every build and have to be re-pointed on each commit, and the build that baked the old
 * map disposes it.
 */
export function applyLampLight(
  uniforms: Record<string, THREE.IUniform> | undefined,
  binding: LampLightBinding | null,
): void {
  if (!uniforms?.uLampMap || !uniforms.uLampMapRect) return;
  uniforms.uLampMap.value = binding?.texture ?? NO_LAMP_MAP;
  (uniforms.uLampMapRect.value as THREE.Vector4).copy(binding?.rect ?? ZERO_RECT);
}

/** The pools follow the clock through the night factor alone, on the same strike curve
 * as the lenses, so a lamp and the light under it come on together. */
export function setLampPoolNight(uniforms: Record<string, THREE.IUniform> | undefined, nightFactor: number): void {
  if (uniforms?.uLampPoolIntensity) uniforms.uLampPoolIntensity.value = LAMP_POOL_PEAK * lampStrike(nightFactor);
}

/** Copies a lighting state into any material built from createSceneLightingUniforms().
 * Tolerates materials that predate the contract (missing uniforms are skipped) so a
 * stale material can never throw during a per-frame update. */
export function applySceneLighting(material: THREE.ShaderMaterial, lighting: SceneLighting): void {
  const uniforms = material.uniforms;
  if (!uniforms) return;
  (uniforms.uSunDirection?.value as THREE.Vector3 | undefined)?.copy(lighting.sunDirection);
  (uniforms.uSunColor?.value as THREE.Color | undefined)?.copy(lighting.sunColor);
  (uniforms.uSkyColor?.value as THREE.Color | undefined)?.copy(lighting.skyColor);
  (uniforms.uGroundColor?.value as THREE.Color | undefined)?.copy(lighting.groundColor);
  (uniforms.uNightFill?.value as THREE.Color | undefined)?.copy(lighting.nightFill);
  if (uniforms.uSunIntensity) uniforms.uSunIntensity.value = lighting.sunIntensity;
  if (uniforms.uAmbientIntensity) uniforms.uAmbientIntensity.value = lighting.ambientIntensity;
  if (uniforms.uNightFactor) uniforms.uNightFactor.value = lighting.nightFactor;
  setLampPoolNight(uniforms, lighting.nightFactor);
}

/** Meters above the surface a light lands on over which its pool fades off a wall. Set by
 * the 4.6m post: the wall above its head catches less and less, and a sixth storey
 * catches nothing a street lamp threw. One band serves every style, because a texel keeps
 * the height of that surface and not of the head that lit it, so beside a main road,
 * where the arm lamps hang their heads near 8m, the wall at the luminaire's own height
 * already gets only about half the pool. */
const LAMP_WALL_FADE = [4, 12] as const;
/** Meters *below* that surface over which the light is gone: the ground under a bridge
 * deck is not lit by the deck's lamps, though the map is flat and their pools cover it. A
 * verge post on a landuse mound stands about a metre over the road beside it, well inside
 * this. */
const LAMP_UNDER_FADE = [-4, -2] as const;

/**
 * Share of the flat night fill (SceneLighting.nightFill) a wall takes at its foot, and past
 * the storeys a street lamp reaches. The fill is set for asphalt, the darkest large surface
 * in the world, and walls are several times paler: at the full fill every facade stood
 * brighter at midnight than at noon, evenly up to the top of a tower, round windows that
 * were dark. A lamp hangs near 5m and throws its light down, so a wall catches it round the
 * first storeys and the sky's own light is all that is left above the fifth.
 */
export const WALL_FILL_FOOT = 0.15;
export const WALL_FILL_TOP = 0.02;
/** Metres over a wall's foot between which the one gives way to the other. */
export const WALL_FILL_FADE = [2, 18] as const;
/**
 * Share of the night sky's ambient a wall takes at full night. That ambient is lifted, like
 * the fill, to keep dark things readable (the ground, trees, vehicles: SKY_STOPS in
 * timeOfDay.ts), and on pale plaster alone it still drew a tower as though it were floodlit.
 */
export const WALL_NIGHT_SKY = 0.3;

const glslFloat = (value: number) => value.toFixed(4);

/**
 * Reading the baked lamp light map. Shared by SCENE_LIGHTING_PARS_GLSL (roads, facades)
 * and by the hook that brings the ground and landuse MeshStandardMaterials the same pools
 * (withLampPools), so a pool that spans a road and its verge is one pool.
 *
 * The world position is rebuilt from the camera-space one every caller already has, with
 * the view matrix's rotation: it is rigid, so its inverse is its transpose, and
 * vec4(v, 0.0) * viewMatrix multiplies by exactly that. That spares the facade and road
 * shaders a new varying each — and the facade's own world position only exists when
 * shadows compile it in.
 */
export const LAMP_LIGHT_PARS_GLSL = `
  uniform sampler2D uLampMap;
  uniform vec4 uLampMapRect;
  uniform float uLampPoolIntensity;

  vec3 lampWorldPosition(vec3 viewPosition) {
    return cameraPosition + (vec4(viewPosition, 0.0) * viewMatrix).xyz;
  }

  /** 1 where the map speaks for every street, 0 past the lamps' reach or with no map. */
  float lampCoverage(vec2 worldXZ) {
    float reach = uLampMapRect.w;
    return 1.0 - smoothstep(reach - ${glslFloat(LAMP_COVERAGE_FADE)}, reach, length(worldXZ - uLampMapRect.xy));
  }

  /** Light the lamps' pools add here, in the units of uNightFill. */
  vec3 lampPoolLight(vec3 worldPosition, vec3 worldNormal) {
    // By day, or with no map bound (the performance tier, lamps off), skip the fetch.
    if (uLampPoolIntensity <= 0.0 || uLampMapRect.z <= 0.0) return vec3(0.0);
    vec2 uv = (worldPosition.xz - uLampMapRect.xy) * uLampMapRect.z + 0.5;
    vec4 texel = texture2D(uLampMap, uv);
    float above = worldPosition.y - texel.a * ${glslFloat(LAMP_MAP_HEIGHT_RANGE)};
    float reach = smoothstep(${glslFloat(LAMP_UNDER_FADE[0])}, ${glslFloat(LAMP_UNDER_FADE[1])}, above)
      * (1.0 - smoothstep(${glslFloat(LAMP_WALL_FADE[0])}, ${glslFloat(LAMP_WALL_FADE[1])}, above));
    // The light comes from above: full on the ground, half on a wall, none on an
    // overhang's underside — the same split the hemisphere ambient makes.
    float facing = worldNormal.y * 0.5 + 0.5;
    return texel.rgb * (${glslFloat(LAMP_MAP_RANGE)} * uLampPoolIntensity * reach * facing);
  }
`;

/**
 * The same pools on a thing that stands in them: the player, a car, a tree, a roof. The map
 * has no direction, and light that is even all round reads as no light at all on a small
 * body, so the way to the lamp is taken from which way the pool gets brighter: the side
 * turned to it is lit and the far side is not.
 */
const LAMP_BODY_LIGHT_GLSL = `
  vec3 lampBodyLight(vec3 worldPosition, vec3 worldNormal) {
    if (uLampPoolIntensity <= 0.0 || uLampMapRect.z <= 0.0) return vec3(0.0);
    // Undoes lampPoolLight's own split between up and sideways.
    vec3 pool = lampPoolLight(worldPosition, vec3(0.0, 1.0, 0.0));
    if (pool.r + pool.g + pool.b <= 0.0) return vec3(0.0);
    vec2 uv = (worldPosition.xz - uLampMapRect.xy) * uLampMapRect.z + 0.5;
    float stride = ${glslFloat(LAMP_MAP_TEXEL)} * uLampMapRect.z;
    const vec3 each = vec3(1.0);
    vec2 rise = vec2(
      dot(texture2D(uLampMap, uv + vec2(stride, 0.0)).rgb - texture2D(uLampMap, uv - vec2(stride, 0.0)).rgb, each),
      dot(texture2D(uLampMap, uv + vec2(0.0, stride)).rgb - texture2D(uLampMap, uv - vec2(0.0, stride)).rgb, each));
    // Little rise, as right under a lamp: from straight above, no side favoured.
    vec2 toLamp = rise / (length(rise) + 0.05);
    return pool * clamp(0.4 + 0.45 * worldNormal.y + 0.45 * dot(worldNormal.xz, toLamp), 0.0, 1.0);
  }
`;

/**
 * How hard the pools hit the ground and landuse, relative to a road. The palette makes
 * every verge several times paler than the asphalt beside it, so the daytime map reads at
 * a glance; under one lamp that turned a pool that reads as light on the lane into a hot
 * spot on the grass. Not physics, a grade: the pool keeps its shape across the kerb and
 * loses the glare.
 */
export const LAMP_POOL_GROUND_RESPONSE = 0.5;

/** Added to a MeshStandardMaterial's or a MeshLambertMaterial's diffuse right after Three's
 * own lights, in the same Lambert normalisation, so a verge under a lamp takes the same pool
 * as the road beside it. Both name their surface `material` with a `diffuseColor`, and
 * vViewPosition is negated camera-space position in Three's own shaders. */
const LAMP_POOL_STANDARD_FRAGMENT = `
  reflectedLight.directDiffuse += lampPoolLight(
    lampWorldPosition(-vViewPosition),
    transformNormalByInverseViewMatrix(normal, viewMatrix)
  ) * BRDF_Lambert(material.diffuseColor) * ${glslFloat(LAMP_POOL_GROUND_RESPONSE)};
  if (wetness > 0.0) {
    // With the diffuse light: Lambert's surfaces have no other sum to add it to. In no shade,
    // as the sun's mask is long gone here; a street in shadow has no low sun to mirror.
    reflectedLight.directDiffuse += wetness * wetShine(wetPosition, wetNormal, normalize(cameraPosition - wetPosition), uWetGloss, puddle, 0.0);
  }
`;

/** Ahead of either material's own set-up, so the darker colour is the one it is lit with,
 * after whatever pattern was laid on it. */
const WET_COLOR_FRAGMENT = `
  float wetness = 0.0;
  float puddle = 0.0;
  vec3 wetPosition = vec3(0.0);
  vec3 wetNormal = vec3(0.0, 1.0, 0.0);
  if (uWetness > 0.0) {
    wetPosition = lampWorldPosition(-vViewPosition);
    wetNormal = transformNormalByInverseViewMatrix(normal, viewMatrix);
    // Rain runs off a kerb's face and a cutting's wall.
    wetness = smoothstep(0.5, 0.9, wetNormal.y);
    puddle = uWetGloss > 0.3 ? wetPuddle(wetPosition.xz) * wetness : 0.0;
    diffuseColor.rgb *= mix(1.0, wetTint(puddle), wetness);
  }
`;
const SURFACE_SETUP_HOOK = /#include <lights_(physical|lambert)_fragment>/;

/** Three's own materials know where they are only in camera space. */
const CLOUD_SHADOW_PARS = cloudShadowPars('lampWorldPosition( - vViewPosition )');

const STANDARD_PARS_HOOK = '#include <common>';
const STANDARD_LIGHTS_HOOK = '#include <lights_fragment_end>';

/** Where a material's lamp uniforms are kept, so they can be found without compiling it. */
export const LAMP_POOL_UNIFORMS_KEY = 'lampPoolUniforms';

/**
 * Gives a MeshStandardMaterial (ground, landuse) the lamps' pools. `uniforms` is one set
 * shared by every such material in the world, by reference, so re-pointing it at a new
 * build's map reaches every one of them at once — including materials of a staged build,
 * which render nothing until their build commits and the shared set is re-pointed anyway.
 *
 * `customProgramCacheKey` is not optional: every material through here shares one program
 * per parameter set instead of one per onBeforeCompile closure, and none of them shares a
 * program with an unhooked material.
 */
export function withLampPools<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(
  material: T, uniforms: LampLightUniforms, wetGloss: number = WET_GLOSS.soil,
): T {
  const own = { uWetGloss: { value: wetGloss } };
  material.onBeforeCompile = (shader) => {
    if (!shader.fragmentShader.includes(STANDARD_PARS_HOOK) || !shader.fragmentShader.includes(STANDARD_LIGHTS_HOOK)
      || !SURFACE_SETUP_HOOK.test(shader.fragmentShader)) {
      throw new Error('withLampPools needs a fragment shader with the common, material set-up and lights_fragment_end chunks');
    }
    Object.assign(shader.uniforms, uniforms, MATTE_UNIFORMS, WET_UNIFORMS, CLOUD_SHADOW_UNIFORMS, own, { uNoiseLattice: noiseLatticeUniform() });
    shader.fragmentShader = shader.fragmentShader
      .replace(STANDARD_PARS_HOOK, `${STANDARD_PARS_HOOK}\n${LAMP_LIGHT_PARS_GLSL}${CLOUD_SHADOW_PARS}${WET_PARS_GLSL}  uniform float uWetGloss;\n`)
      .replace(SURFACE_SETUP_HOOK, (chunk) => `${WET_COLOR_FRAGMENT}\n${chunk}`)
      .replace(STANDARD_LIGHTS_HOOK, `${STANDARD_LIGHTS_HOOK}\n${LAMP_POOL_STANDARD_FRAGMENT}`);
  };
  material.customProgramCacheKey = () => 'lampPools';
  material.userData[LAMP_POOL_UNIFORMS_KEY] = uniforms;
  return material;
}

const SUN_SHADOW_GLSL = `
    #if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
    if ( receiveShadow ) {
      vec4 shade = directionalShadowMatrix[ i ] * vec4( at + vec3( 0.0, directionalLightShadows[ i ].shadowNormalBias, 0.0 ), 1.0 );
      shade.xyz /= shade.w;
      vec2 edge = min( shade.xy, 1.0 - shade.xy );
      if ( min( edge.x, edge.y ) > 0.0 && shade.z <= 1.0 ) {
        // One tap of the four a filtered read takes, where a pixel's shadow takes twenty: what is
        // lit this way is a few pixels wide.
        sun *= mix( 1.0, texture( directionalShadowMap[ i ], vec3( shade.xy, shade.z + directionalLightShadows[ i ].shadowBias ) ),
          directionalLightShadows[ i ].shadowIntensity * smoothstep( 0.0, ${glslFloat(SHADOW_EDGE_FADE_WIDTH)}, min( edge.x, edge.y ) ) );
      }
    }
    #endif`;

/**
 * The light level ground takes, for a vertex shader: `groundLight(at, tint)`, what a matte
 * surface of colour `tint` facing straight up at `at` sends to the eye.
 *
 * For things too many and too small to be lit a pixel at a time, which stand on the ground and
 * have to match it (grass blades: nine tenths of what they cost a frame was lighting them as
 * the ground is, over again for every pixel and the three beside it that a thin triangle
 * shades). The same sums as withLampPools' on a matte surface (matteShading.ts): the sun with
 * its shadow map and the clouds, the headlights, the sky, the lamps' pools and the wet.
 *
 * Goes after three's shadowmap_pars_vertex. GROUND_LIGHT_UNIFORMS and a lamp set go with it.
 */
export const GROUND_LIGHT_VERTEX_GLSL = `
#include <lights_pars_begin>
#if defined( USE_SHADOWMAP ) && defined( SHADOWMAP_TYPE_PCF ) && NUM_DIR_LIGHT_SHADOWS > 0
  uniform sampler2DShadow directionalShadowMap[ NUM_DIR_LIGHT_SHADOWS ];
#endif
${LAMP_LIGHT_PARS_GLSL}${CLOUD_SHADOW_GLSL}${SPOT_FACING_GLSL}
  uniform float uWetness;

  vec3 groundLight( vec3 at, vec3 tint ) {
    vec3 up = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
    vec3 seen = ( viewMatrix * vec4( at, 1.0 ) ).xyz;
    vec3 direct = vec3( 0.0 );
    #if NUM_DIR_LIGHTS > 0
    vec3 sun;
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    sun = directionalLights[ i ].color * saturate( dot( up, directionalLights[ i ].direction ) ) * cloudSunlight( at );${SUN_SHADOW_GLSL}
    direct += sun;
    }
    #pragma unroll_loop_end
    #endif
    #if NUM_SPOT_LIGHTS > 0
    IncidentLight beam;
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_SPOT_LIGHTS; i ++ ) {
    if ( spotLights[ i ].color != vec3( 0.0 ) ) {
      getSpotLightInfo( spotLights[ i ], seen, beam );
      direct += beam.color * spotFacing( saturate( dot( up, beam.direction ) ) );
    }
    }
    #pragma unroll_loop_end
    #endif
    vec3 sky = getAmbientLightIrradiance( ambientLightColor );
    #if NUM_HEMI_LIGHTS > 0
    #pragma unroll_loop_start
    for ( int i = 0; i < NUM_HEMI_LIGHTS; i ++ ) {
    sky += getHemisphereLightIrradiance( hemisphereLights[ i ], up );
    }
    #pragma unroll_loop_end
    #endif
    vec3 soaked = tint * ( 1.0 - uWetness * ${glslFloat(WET_DARKENING)} );
    direct += lampPoolLight( at, vec3( 0.0, 1.0, 0.0 ) ) * ${glslFloat(LAMP_POOL_GROUND_RESPONSE)};
    return RECIPROCAL_PI * ( soaked * ( direct + sky ) + sky * ( ${glslFloat(MATTE_SKY.gloss)} + ${glslFloat(MATTE_SKY.diffuse)} * soaked ) );
  }
`;

/** What GROUND_LIGHT_VERTEX_GLSL reads besides three's lights and a lamp set. */
export const GROUND_LIGHT_UNIFORMS = { ...CLOUD_SHADOW_UNIFORMS, uWetness: WET_UNIFORMS.uWetness };

/** How hard the pools hit a body, on the ground's scale (LAMP_POOL_GROUND_RESPONSE). */
const LAMP_POOL_BODY_RESPONSE = 0.6;

/** What every plain lit material reads the lamps by. One set for the page, held by
 * reference: a car or the player outlives any world build, and the world points this at
 * each build's map. */
export const BODY_LAMP_UNIFORMS = createLampLightUniforms();

const RAINED_ON_KEY = 'rainedOn';
const RAIN_SHINE_KEY = 'rainShine';

/**
 * Has a roof's, a tree's or a car's material get wet. Asked for, not given to everything that
 * reads the lamps: most of what does stands indoors, or is a face or a hand. A uniform of the
 * material's own, so it is still the one program. Before the material is first drawn.
 * `shine` is how much of the sky the film on it mirrors, 0 for one that only darkens.
 */
export function rainedOn<T extends THREE.Material>(material: T, shine = 1): T {
  material.userData[RAINED_ON_KEY] = true;
  material.userData[RAIN_SHINE_KEY] = shine;
  return material;
}

function readBodyLampPools(
  this: THREE.Material, shader: { uniforms: Record<string, THREE.IUniform>; fragmentShader: string },
): void {
  Object.assign(shader.uniforms, BODY_LAMP_UNIFORMS, MATTE_UNIFORMS, WET_UNIFORMS, CLOUD_SHADOW_UNIFORMS, {
    uRainedOn: { value: this.userData[RAINED_ON_KEY] ? 1 : 0 },
    uRainShine: { value: this.userData[RAIN_SHINE_KEY] ?? 1 },
  });
  shader.fragmentShader = shader.fragmentShader
    .replace(STANDARD_PARS_HOOK, `${STANDARD_PARS_HOOK}\n${LAMP_LIGHT_PARS_GLSL}${CLOUD_SHADOW_PARS}${LAMP_BODY_LIGHT_GLSL}${WET_SURFACE_GLSL}  uniform float uRainedOn;\n  uniform float uRainShine;\n`)
    .replace(SURFACE_SETUP_HOOK, (chunk) => `
  bool rainWet = uWetness * uRainedOn > 0.0;
  if (rainWet) diffuseColor.rgb *= wetBodyTint(transformNormalByInverseViewMatrix(normal, viewMatrix));
${chunk}`)
    .replace(STANDARD_LIGHTS_HOOK, `${STANDARD_LIGHTS_HOOK}
  reflectedLight.directDiffuse += lampBodyLight(
    lampWorldPosition(-vViewPosition),
    transformNormalByInverseViewMatrix(normal, viewMatrix)
  ) * BRDF_Lambert(material.diffuseColor) * ${glslFloat(LAMP_POOL_BODY_RESPONSE)};
  if (rainWet && uRainShine > 0.0) {
    reflectedLight.directDiffuse += uRainShine * wetBodyShine(
      transformNormalByInverseViewMatrix(normal, viewMatrix),
      normalize(cameraPosition - lampWorldPosition(-vViewPosition)));
  }
`);
}

/**
 * Has every MeshStandardMaterial and MeshLambertMaterial read the lamps' pools unless it
 * says otherwise. On the prototype rather than material by material: the player, the
 * vehicles, props, roofs and loaded models are made in some thirty files, and each one
 * forgotten stood dark beside a lit wall. A material with an onBeforeCompile of its own
 * replaces this one, as withLampPools does, or chains it, as lodFade.ts does.
 */
export function installBodyLampPools(): void {
  for (const { prototype } of [THREE.MeshStandardMaterial, THREE.MeshLambertMaterial]) {
    prototype.onBeforeCompile = readBodyLampPools;
    prototype.customProgramCacheKey = () => 'bodyLampPools';
  }
}

/**
 * Uniform declarations plus `shadeSurface`, the shared surface-shading function.
 *
 * `shadowMask` is 1 in full light and 0 in full shadow — only the direct sun term is
 * masked, so a shadowed surface falls back to hemisphere ambient rather than to black.
 * Ambient is mixed by world-up so an upward-facing surface picks up sky color and a
 * downward-facing one picks up ground bounce, matching what the scene's real
 * HemisphereLight does for every MeshStandardMaterial in the same frame.
 */
export const SCENE_LIGHTING_PARS_GLSL = `
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform float uAmbientIntensity;
  uniform float uNightFactor;
  uniform vec3 uNightFill;
  uniform float uSunResponse;
${LAMP_LIGHT_PARS_GLSL}${SPOT_FACING_GLSL}
  /**
   * Street light at night: the flat fill, traded down to LAMP_FILL_FLOOR wherever a lamp
   * map speaks for the street, plus the lamps' own pools there. Gated on the night factor,
   * which is exactly zero whenever the fill and the pools are, so daytime fragments skip
   * the position rebuild and the fetch altogether.
   */
  vec3 nightStreetLight(vec3 viewPosition, vec3 normal, float fillShare) {
    if (uNightFactor <= 0.0) return uNightFill;
    vec3 worldPosition = lampWorldPosition(viewPosition);
    float covered = lampCoverage(worldPosition.xz);
    return uNightFill * fillShare * (1.0 - covered * ${glslFloat(1 - LAMP_FILL_FLOOR)}) + lampPoolLight(worldPosition, normal);
  }
  vec3 nightStreetLight(vec3 viewPosition, vec3 normal) {
    return nightStreetLight(viewPosition, normal, 1.0);
  }

  /** The shares of the sky's ambient (x) and of the flat fill (y) a wall takes, by metres
   * over its foot: see WALL_NIGHT_SKY and WALL_FILL_FOOT. By day the first is exactly 1 and
   * there is no fill to share. */
  vec2 wallNightShare(float height) {
    return vec2(
      mix(1.0, ${glslFloat(WALL_NIGHT_SKY)}, uNightFactor),
      mix(${glslFloat(WALL_FILL_FOOT)}, ${glslFloat(WALL_FILL_TOP)},
        smoothstep(${glslFloat(WALL_FILL_FADE[0])}, ${glslFloat(WALL_FILL_FADE[1])}, height)));
  }

  /**
   * Real THREE.SpotLight/PointLight objects in the scene — headlights, today; any other
   * dynamic light later. The lights_pars_begin chunk (which every caller of this chunk
   * already includes, for the sun's shadow map) declares spotLights[]/pointLights[] and
   * the getSpotLightInfo/getPointLightInfo helpers, but nothing was ever reading them:
   * this project's forward lighting is otherwise entirely the hand-rolled sun/ambient
   * terms above. Without this, a car's headlight cone lights every MeshStandardMaterial
   * it touches (its own body, another car) but sweeps invisibly across the road and walls.
   *
   * viewPosition is the fragment's camera-space position — the space Three uploads
   * light positions/directions in — so transformNormalByInverseViewMatrix (also from the
   * common chunk) brings each light's direction back to world space to compare against
   * worldNormal.
   */
  vec3 dynamicLightsContribution(vec3 worldNormal, vec3 viewPosition) {
    vec3 normal = normalize(worldNormal);
    vec3 result = vec3(0.0);
    IncidentLight light;
    #if NUM_POINT_LIGHTS > 0
      #pragma unroll_loop_start
      for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
        getPointLightInfo(pointLights[i], viewPosition, light);
        if (light.visible) {
          vec3 worldLightDir = transformNormalByInverseViewMatrix(light.direction, viewMatrix);
          result += light.color * max(dot(normal, worldLightDir), 0.0);
        }
      }
      #pragma unroll_loop_end
    #endif
    #if NUM_SPOT_LIGHTS > 0
      #pragma unroll_loop_start
      for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
        getSpotLightInfo(spotLights[i], viewPosition, light);
        if (light.visible) {
          vec3 worldLightDir = transformNormalByInverseViewMatrix(light.direction, viewMatrix);
          // The street lamps' real lights (lampLightRig.ts) cast shadows, and three
          // orders shadowed spot lights first, so the first NUM_SPOT_LIGHT_SHADOWS of
          // these are theirs and the headlights after them have none.
          #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS )
            light.color *= getShadow(
              spotShadowMap[ i ], spotLightShadows[ i ].shadowMapSize, spotLightShadows[ i ].shadowIntensity,
              spotLightShadows[ i ].shadowBias, spotLightShadows[ i ].shadowRadius, vSpotLightCoord[ i ]
            );
          #endif
          result += light.color * spotFacing(dot(normal, worldLightDir));
        }
      }
      #pragma unroll_loop_end
    #endif
    return result;
  }

  vec3 shadeSurfaceWith(vec3 albedo, vec3 worldNormal, float shadowMask, vec3 viewPosition, float sunResponse, vec2 nightShare);
  vec3 shadeSurface(vec3 albedo, vec3 worldNormal, float shadowMask, vec3 viewPosition) {
    return shadeSurfaceWith(albedo, worldNormal, shadowMask, viewPosition, uSunResponse, vec2(1.0));
  }
/** shadeSurface with the sun's response given per fragment rather than per material: the
 * skyline draws walls (side-lit, as the facades) and roofs (as the MeshStandardMaterial
 * roofs) in one draw. The night's shares as well: a wall takes less of its light than the
 * ground does (wallNightShare). */
  vec3 shadeSurfaceWith(vec3 albedo, vec3 worldNormal, float shadowMask, vec3 viewPosition, float sunResponse, vec2 nightShare) {
    vec3 normal = normalize(worldNormal);
    // uNightFill and the lamp pools stand in for street lighting (see
    // SceneLighting.nightFill and nightStreetLight) and are zero during the day.
    vec3 ambient = mix(uGroundColor, uSkyColor, normal.y * 0.5 + 0.5) * uAmbientIntensity * nightShare.x
      + nightStreetLight(viewPosition, normal, nightShare.y);
    float ndl = max(dot(normal, normalize(uSunDirection)), 0.0);
    // uSunResponse is per material, not per frame — see the note on it in
    // createSceneLightingUniforms. Roads and the ground leave it at 1 so they stay lit
    // exactly like every MeshStandardMaterial beside them. Reused for the dynamic term
    // too: a facade that reads as strongly side-lit by the sun should read the same way
    // when a headlight sweeps across it, not fall back to a flatter response.
    vec3 direct = uSunColor * uSunIntensity * ndl * shadowMask * sunResponse;
    vec3 dynamic = dynamicLightsContribution(normal, viewPosition) * sunResponse;
    // RECIPROCAL_PI is BRDF_Lambert's normalization, which every MeshStandardMaterial in
    // the scene applies to both its direct and indirect terms. A road and the ground it
    // sits on are lit by the same two lights at the same intensities, so dropping it
    // here would make the road render roughly pi times brighter than its own verge.
    return albedo * (ambient + direct + dynamic) * RECIPROCAL_PI;
  }

  /** Cell-shaded (toon) version of shadeSurface: quantizes the NdotL into discrete bands
   * for a stylized look. Uses 4 bands: shadow, dark, mid, bright. */
  vec3 shadeSurfaceCelWith(vec3 albedo, vec3 worldNormal, float shadowMask, vec3 viewPosition, float sunResponse, vec2 nightShare) {
    vec3 normal = normalize(worldNormal);
    vec3 ambient = mix(uGroundColor, uSkyColor, normal.y * 0.5 + 0.5) * uAmbientIntensity * nightShare.x
      + nightStreetLight(viewPosition, normal, nightShare.y);
    float ndl = max(dot(normal, normalize(uSunDirection)), 0.0);
    // Quantize NdotL into 4 bands for cel shading
    float ndlCel = step(0.2, ndl) + step(0.5, ndl) + step(0.8, ndl); // 0, 1, 2, or 3
    float ndlSmooth = ndlCel / 3.0;
    vec3 direct = uSunColor * uSunIntensity * ndlSmooth * shadowMask * sunResponse;
    vec3 dynamic = dynamicLightsContribution(normal, viewPosition) * sunResponse;
    return albedo * (ambient + direct + dynamic) * RECIPROCAL_PI;
  }

  vec3 shadeSurfaceCel(vec3 albedo, vec3 worldNormal, float shadowMask, vec3 viewPosition) {
    return shadeSurfaceCelWith(albedo, worldNormal, shadowMask, viewPosition, uSunResponse, vec2(1.0));
  }
`;
