import * as THREE from 'three';

import { CLOUD_HEIGHT, CLOUD_TILE, COVER_SOFTNESS, CURVATURE, FAIR_COVER_EDGE, cloudDrift, cloudEdge, getCloudTexture } from './clouds';
import { DEPTH_BIAS, withLogDepthBias } from './depthBias';
import { CLOUD_SHADOW_UNIFORMS, cloudShadowPars } from './cloudShadow';
import type { SceneLighting } from './shaderLighting';
import { getGrassNormalMap } from './grassTexture';
import { sceneLighting } from './timeOfDay';
import { RAIN_RINGS_GLSL, WET_UNIFORMS } from './wetness';

const GRASS_LIKE_KINDS = new Set([
  'park', 'garden', 'grass', 'grassland', 'meadow', 'recreation_ground', 'allotments',
  'pitch', 'village_green', 'dog_park', 'playground', 'golf_course', 'cemetery',
  'grave_yard', 'heath',
]);

let waterNormalMap: THREE.DataTexture | null = null;

function getWaterNormalMap(): THREE.DataTexture {
  if (waterNormalMap) return waterNormalMap;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let z = 0; z < size; z += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = (z * size + x) * 4;
      const wave = Math.sin(x * 0.45 + z * 0.17) * 18 + Math.sin(z * 0.6 - x * 0.12) * 10;
      data[index] = 128 + wave;
      data[index + 1] = 128 - wave * 0.65;
      data[index + 2] = 255;
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  // Repeats per world unit, not per polygon: water surfaces come from a ShapeGeometry
  // whose UVs are the shape's own coordinates in meters. See grassTexture's TILE_REPEAT
  // for the same trap — 18 meant 18 wave tiles per meter, which is noise, not water.
  texture.repeat.set(WATER_TILE_REPEAT, WATER_TILE_REPEAT);
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = worldTextureAnisotropy;
  texture.needsUpdate = true;
  waterNormalMap = texture;
  return texture;
}

/** One wave tile per 12m of open water. */
const WATER_TILE_REPEAT = 1 / 12;

/**
 * Ground and water detail maps are viewed almost entirely at grazing angles here — a
 * lawn or a lake stretching to the horizon is the normal case, not the exception —
 * where mipmaps alone over-blur and anisotropic filtering is what keeps them readable.
 * The supported maximum is a renderer capability and these modules never see the
 * renderer, so the runtime pushes it in once at startup.
 */
let worldTextureAnisotropy = 1;

export function setWorldTextureAnisotropy(anisotropy: number): void {
  worldTextureAnisotropy = Math.max(1, Math.floor(anisotropy));
  for (const texture of [waterNormalMap, getGrassNormalMap()]) {
    if (!texture) continue;
    texture.anisotropy = worldTextureAnisotropy;
    texture.needsUpdate = true;
  }
}

/**
 * The clock every water and foam material animates from, hung on the material's own
 * `userData` so one write reaches the shader without the caller having to know what kind
 * of material it got. Nothing here accumulates: `seconds` is the same monotonic world
 * clock `ThreeWorld.setAnimationTime` hands the traffic signals, so a dropped frame, a
 * pause or a rebuild changes nothing about what the water shows.
 */
const WATER_TIME_KEY = 'waterTime';

function withWaterClock<T extends THREE.Material>(material: T): T {
  material.userData[WATER_TIME_KEY] = { value: 0 };
  return material;
}

/** Advances a material made here, and ignores anything else — so a caller can hand it
 * every material in a group without first sorting out which ones animate. */
export function setWaterAnimationTime(material: THREE.Material, seconds: number): void {
  const sky = material.userData[WATER_SKY_KEY] as WaterSkyUniforms | undefined;
  if (sky) cloudDrift(seconds, sky.uWaterCloudDrift.value);
  const clock = material.userData[WATER_TIME_KEY] as { value: number } | undefined;
  if (clock) clock.value = seconds;
}

/**
 * Two normal-map samples scrolling in different directions at different scales, summed.
 *
 * One scrolling layer reads as a *sheet sliding sideways*, which is worse than a still
 * one — the eye locks onto the single direction immediately. Two layers moving against
 * each other never repeat within the time anyone looks at them, which is the whole of why
 * this is the standard cheap-water trick. Both are the same texture and the same fetch
 * count as a bump map, so the cost is one extra tap per water fragment.
 *
 * Replaces the whole `normal_fragment_maps` include rather than editing inside it: at
 * `onBeforeCompile` the includes are still unresolved, so the include directive is the
 * only thing there is to hook. With no normal map (the non-cinematic tier) the define is
 * absent and this compiles away to nothing, exactly as the stock include would.
 */
const WATER_NORMAL_CHUNK = `
  float waterRuffle = 0.5;
  float waterSplash = 0.0;
#ifdef USE_NORMALMAP_TANGENTSPACE
  // Where the wind is on the water and where it is not: long streaks along it, moving slowly
  // with it. One sheet of the same ripple from shore to shore was what made a bay a floor.
  vec2 waterWind = vec2( dot( vWaterWorld, vec2( 0.832, -0.555 ) ), dot( vWaterWorld, vec2( 0.555, 0.832 ) ) );
  waterRuffle = smoothstep( 0.36, 0.64, texture2D( uWaterCloudMap, waterWind * vec2( ${(1 / 2600).toFixed(6)}, ${(1 / 900).toFixed(6)} ) - vec2( uWaterTime * 0.0004, 0.0 ) ).r );
  vec2 waterDriftA = vec2( uWaterTime * 0.013, uWaterTime * 0.008 );
  vec2 waterDriftB = vec2( uWaterTime * -0.009, uWaterTime * 0.016 );
  vec3 waterN = texture2D( normalMap, vNormalMapUv + waterDriftA ).xyz * 2.0 - 1.0;
  waterN += texture2D( normalMap, vNormalMapUv * 1.7 + waterDriftB ).xyz * 2.0 - 1.0;
  vec3 mapN = normalize( waterN );
  mapN.xy *= normalScale * mix( 0.5, 1.5, waterRuffle );
  normal = normalize( tbn * mapN );
  // Rings where the drops land, near the eye; further out what is left of them is a rougher
  // sheet, or the bay would lie calm past a line.
  if ( uRainfall > 0.0 ) {
    waterRuffle = mix( waterRuffle, 1.0, 0.6 * uRainfall );
    float waterRingNear = uWetPlain > 0.5 ? 0.0 : 1.0 - smoothstep( 16.0, 45.0, length( vViewPosition ) );
    if ( waterRingNear > 0.0 ) {
      vec3 waterRings = rainRings( vWaterWorld, 0.8 ) * waterRingNear;
      normal = normalize( normal + ( viewMatrix * vec4( waterRings.x, 0.0, waterRings.y, 0.0 ) ).xyz * 0.45 );
      waterSplash = waterRings.z;
    }
  }
#endif
`;

/**
 * The sky every water material reflects, hung on the material's `userData` the same way
 * as its clock, so the per-build material is the only thing a lighting update has to
 * reach.
 */
const WATER_SKY_KEY = 'waterSky';

interface WaterSkyUniforms {
  uWaterHorizon: { value: THREE.Color };
  uWaterZenith: { value: THREE.Color };
  /** A cloud's colour on the water, between its lit side and its shade. */
  uWaterCloud: { value: THREE.Color };
  uWaterCloudDrift: { value: THREE.Vector4 };
  /** The dome's uCloudEdge: how much of the sky the weather has closed. */
  uWaterCloudEdge: { value: number };
}

type LevelLight = Pick<SceneLighting, 'sunDirection' | 'sunColor' | 'sunIntensity' | 'skyColor' | 'ambientIntensity'>;

/** What the key light and the sky throw on a level surface. */
function levelIrradiance(light: LevelLight): THREE.Color {
  return light.skyColor.clone().multiplyScalar(light.ambientIntensity)
    .add(light.sunColor.clone().multiplyScalar(light.sunIntensity * Math.max(light.sunDirection.y, 0)));
}

/** The light the foam's and the shallows' colours were picked under. */
const NOON_IRRADIANCE = levelIrradiance(sceneLighting(12));

/** Marks the shore's unlit materials, which setWaterSky lights through their colour. */
const SHORE_LIT_KEY = 'shoreLit';

/**
 * Lights the foam or the shallows by the hour. Both are MeshBasicMaterials, which no light
 * reaches: left at their noon colours they were the brightest thing in a night bay, a white
 * outline round every shore. One tint for the whole material does it, since both lie level
 * and take the same sun and sky everywhere; never over 1, so noon is as it was authored.
 */
function lightShore(material: THREE.MeshBasicMaterial, light: LevelLight): void {
  const { r, g, b } = levelIrradiance(light);
  material.color.setRGB(
    Math.min(1, r / NOON_IRRADIANCE.r),
    Math.min(1, g / NOON_IRRADIANCE.g),
    Math.min(1, b / NOON_IRRADIANCE.b),
  );
}

/** Copies the hour's sky into a water material made here, lights a shore one by it, and
 * ignores anything else: the same contract as setWaterAnimationTime, so a caller can hand
 * it every water-layer material. */
export function setWaterSky(material: THREE.Material, sky: Pick<SceneLighting, 'horizonColor' | 'zenithColor' | 'nightFactor' | 'cloudCover'> & LevelLight): void {
  if (material.userData[SHORE_LIT_KEY]) lightShore(material as THREE.MeshBasicMaterial, sky);
  const uniforms = material.userData[WATER_SKY_KEY] as WaterSkyUniforms | undefined;
  if (!uniforms) return;
  uniforms.uWaterHorizon.value.copy(sky.horizonColor);
  uniforms.uWaterZenith.value.copy(sky.zenithColor);
  uniforms.uWaterCloudEdge.value = sky.cloudCover === undefined ? FAIR_COVER_EDGE : cloudEdge(sky.cloudCover);
  uniforms.uWaterCloud.value.copy(sky.horizonColor).multiplyScalar(0.72)
    .add(sky.zenithColor.clone().multiplyScalar(0.2))
    .add(sky.sunColor.clone().multiplyScalar(sky.sunIntensity * THREE.MathUtils.lerp(0.15, 0.05, sky.nightFactor)));
}

/**
 * How much of the reflected sky replaces the water's own lit colour at a grazing view.
 *
 * Real water is nearly transparent looking straight down and nearly a mirror looking
 * along it; without that split a lake is one flat blue slab whichever way you face. This
 * used to be a fixed daylight blue mixed into the albedo, which the scene's lights then
 * lit like paint: a night bay glowed pale under a black sky and a sunset never reached the
 * water. It is now the sky the dome is drawing, added as light, so far water converges on
 * the horizon colour at every hour — the same colour the fog fades the shore into.
 * Short of 1 so the body colour still shows through at the most grazing angles.
 *
 * The sun's and the moon's glints are not added here: both are the scene's real
 * DirectionalLight (see keyLight in timeOfDay.ts), whose specular highlight the scrolling
 * normal map already breaks into a glitter path. A second, shader-made glint would double
 * it.
 */
const WATER_SKY_REFLECTANCE = 0.9;

/**
 * Schlick's Fresnel for water, and the sky the reflected ray sees, computed per fragment
 * from the scrolling normal so the reflection ripples with the waves. Applied to the
 * diffuse and emissive light only: the direct specular already carries its own Fresnel,
 * and mixing it away here would erase the sun's glitter path at exactly the grazing
 * angles a sunset is seen at.
 */
const WATER_REFLECTION_CHUNK = `
  vec3 waterToEye = normalize( vViewPosition );
  vec3 waterReflected = transformDirectionByInverseViewMatrix( reflect( -waterToEye, normal ), viewMatrix );
  float waterFresnel = 0.02 + 0.98 * pow( 1.0 - saturate( dot( normal, waterToEye ) ), 5.0 );
  // Ruffled water is made of slopes, which look higher up the sky than a calm sheet does.
  vec3 waterSky = mix( uWaterHorizon, uWaterZenith, smoothstep( 0.0, 0.6, waterReflected.y + ( waterRuffle - 0.5 ) * 0.28 ) );
#ifdef USE_NORMALMAP_TANGENTSPACE
  // The dome's clouds (clouds.ts), from its broad noise alone: ripples would break up more.
  float waterCloudRise = max( waterReflected.y, 0.0 ) + ${CURVATURE.toFixed(3)};
  vec2 waterCloudAt = ( cameraPosition.xz + waterReflected.xz * ( ${CLOUD_HEIGHT.toFixed(1)} / waterCloudRise ) ) * ${(1 / CLOUD_TILE).toFixed(7)};
  float waterCloud = textureLod( uWaterCloudMap, waterCloudAt - uWaterCloudDrift.xy, 1.5 + max( 0.0, log2( 0.12 / ( waterCloudRise * waterCloudRise ) ) ) ).r;
  waterCloud = smoothstep( uWaterCloudEdge - 0.02, uWaterCloudEdge + ${COVER_SOFTNESS.toFixed(3)}, waterCloud ) * smoothstep( 0.025, 0.16, waterReflected.y );
  waterSky = mix( waterSky, uWaterCloud, waterCloud * 0.85 );
#endif
  outgoingLight = mix( totalDiffuse + totalEmissiveRadiance, waterSky, waterFresnel * ${WATER_SKY_REFLECTANCE.toFixed(2)} )
    + ( uWaterHorizon * waterSplash * 0.35 )
    + totalSpecular;
  #include <opaque_fragment>
`;

export function createWaterMaterial(cinematicMaterials: boolean): THREE.MeshStandardMaterial {
  // The polygonOffset below is inert under this scene's logarithmic depth buffer; the
  // bias applied after construction is what keeps a lake sheet off the ground plane a
  // few centimetres beneath it. See depthBias.ts.
  const material = new THREE.MeshStandardMaterial({
    color: 0x2d7186,
    roughness: 0.18,
    metalness: 0.18,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    // Each pixel of water drawn once, by whichever sheet gets there first. The map overlaps
    // polygons of one stretch of water (a strait over the bay it opens into), and seen from
    // above, at 77% opacity, a second sheet over the first was a darker patch with a hard
    // edge. The sheets are flat and all but level with each other, so two overlap on screen
    // only where they overlap on the map. The stencil is WORLD_RENDERER_PARAMS'.
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
    normalMap: cinematicMaterials ? getWaterNormalMap() : null,
    ...(cinematicMaterials ? { normalScale: new THREE.Vector2(0.18, 0.18) } : {}),
  });
  withWaterClock(material);
  const clock = material.userData[WATER_TIME_KEY] as { value: number };
  // A daylight sky until the first lighting update, so a material that renders before
  // one still reads as water.
  const sky: WaterSkyUniforms = {
    uWaterHorizon: { value: new THREE.Color(0x91aeb7) },
    uWaterZenith: { value: new THREE.Color(0x2f7fb8) },
    uWaterCloud: { value: new THREE.Color(0xc4ccd2) },
    uWaterCloudDrift: { value: cloudDrift(0, new THREE.Vector4()) },
    uWaterCloudEdge: { value: FAIR_COVER_EDGE },
  };
  material.userData[WATER_SKY_KEY] = sky;
  // Not applyLogDepthBias: that helper *assigns* onBeforeCompile, and this material needs
  // the bias and the water shader in the same hook. The bias itself is the same one, from
  // the same place.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = clock;
    shader.uniforms.uWaterHorizon = sky.uWaterHorizon;
    shader.uniforms.uWaterZenith = sky.uWaterZenith;
    shader.uniforms.uWaterCloud = sky.uWaterCloud;
    shader.uniforms.uWaterCloudDrift = sky.uWaterCloudDrift;
    shader.uniforms.uWaterCloudEdge = sky.uWaterCloudEdge;
    shader.uniforms.uRainfall = WET_UNIFORMS.uRainfall;
    shader.uniforms.uRainClock = WET_UNIFORMS.uRainClock;
    shader.uniforms.uWetPlain = WET_UNIFORMS.uWetPlain;
    Object.assign(shader.uniforms, CLOUD_SHADOW_UNIFORMS);
    shader.uniforms.uWaterCloudMap = { value: getCloudTexture() };
    shader.vertexShader = withLogDepthBias(shader.vertexShader, DEPTH_BIAS.surface)
      .replace('void main() {', 'varying float vWaterFacing;\nvarying vec2 vWaterWorld;\nvoid main() {')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec3 waterWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        vWaterWorld = waterWorld.xz;
        vWaterFacing = abs( normalize( cameraPosition - waterWorld ).y );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        'uniform float uWaterTime;\nuniform vec3 uWaterHorizon;\nuniform vec3 uWaterZenith;\nuniform vec3 uWaterCloud;\nuniform vec4 uWaterCloudDrift;\nuniform float uWaterCloudEdge;\nuniform sampler2D uWaterCloudMap;\nvarying float vWaterFacing;\nvarying vec2 vWaterWorld;\nuniform float uWetPlain;\n' + `${RAIN_RINGS_GLSL}${cloudShadowPars('vec3( vWaterWorld.x, 0.0, vWaterWorld.y )')}\nvoid main() {`,
      )
      .replace('#include <normal_fragment_maps>', WATER_NORMAL_CHUNK)
      // Opacity still follows the view angle per vertex, which is only defensible because
      // water here is always a horizontal sheet (see the flat-world note in
      // README/AGENTS): over a flat polygon the quantity interpolates exactly.
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float waterGrazing = 1.0 - clamp( vWaterFacing, 0.0, 1.0 );
        diffuseColor.a *= mix( 0.86, 1.0, waterGrazing * waterGrazing );`,
      )
      .replace('#include <opaque_fragment>', WATER_REFLECTION_CHUNK);
  };
  // Two MeshStandardMaterials differing only in what onBeforeCompile did to them share a
  // compiled program otherwise, and whichever compiled first would decide for both — the
  // same trap applyLogDepthBias documents.
  material.customProgramCacheKey = () => `water:${DEPTH_BIAS.surface}`;
  return material;
}

/**
 * The shallows wash: the pale bottom-colour band that runs in from every shore.
 *
 * Deliberately *not* animated, unlike the water and the foam either side of it. It stands
 * in for the lake bed, and a bed does not move — giving it the same wash the foam has
 * would turn a shelving beach into a second ring of surf. It also means one fewer uniform
 * write per frame, and no shader patch at all: only its tint follows the hour (lightShore).
 *
 * Its geometry carries a four-component colour (`buildShallowsGeometry`), which is what
 * lets the band fade to fully transparent at its inner edge instead of to another colour;
 * three.js switches the shader onto its alpha path off the attribute's itemSize.
 */
export function createShallowsMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // Flat, so one side is all there is to see. Without it three draws a transparent
    // double-sided mesh twice, looking its program up afresh for each side.
    forceSinglePass: true,
  });
  material.userData[SHORE_LIT_KEY] = true;
  return material;
}

/** How far the foam wash travels along a shoreline per second, and how tightly the bands
 * are spaced along it — slow and long, so it reads as swell arriving rather than as a
 * texture scrolling. */
const FOAM_WASH_SPEED = 0.85;
const FOAM_WASH_WAVELENGTH = 11;

/**
 * The foam band's material: one per build, shared by every shoreline in it.
 *
 * The band's vertex colours already fade foam-white at the true shoreline to the water's
 * own tint at the inner edge (see `buildShorelineGeometry`). What is added here is the
 * only thing that made a still band read as painted-on rather than wet: its opacity
 * travels along the shore, so the foam washes in and out in slow bands instead of ringing
 * every lake with a constant white outline.
 */
export function createShorelineFoamMaterial(): THREE.MeshBasicMaterial {
  const material = withWaterClock(new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true, // As the shallows.
  }));
  material.userData[SHORE_LIT_KEY] = true;
  const clock = material.userData[WATER_TIME_KEY] as { value: number };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = clock;
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'varying vec3 vFoamWorld;\nvoid main() {')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vFoamWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', 'uniform float uWaterTime;\nvarying vec3 vFoamWorld;\nvoid main() {')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float foamPhase = ( vFoamWorld.x + vFoamWorld.z ) / ${FOAM_WASH_WAVELENGTH.toFixed(1)} - uWaterTime * ${FOAM_WASH_SPEED.toFixed(2)};
        diffuseColor.a *= mix( 0.35, 1.0, 0.5 + 0.5 * sin( foamPhase ) );`,
      );
  };
  material.customProgramCacheKey = () => 'shorelineFoam';
  return material;
}

/**
 * Whether the large, slowly shaded ground surfaces dither their output. A lawn or a
 * residential blanket running into the fog is a smooth gradient across a third of the
 * frame, and at night it is a gradient between near-blacks that 8-bit output draws as
 * contour bands. The sky dome dithers for the same reason, so the two meet without one
 * of them banding.
 */
export const GROUND_DITHERING = true;

/** The material the ground, the landuse and the pavements are drawn with. */
export type GroundSurfaceMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;

/**
 * A ground surface's material: physically based, or Lambert under `simpleLighting`
 * (EffectiveRenderQuality). Lambert takes the same colour, vertex colours, normal map and
 * dithering and lights them with the same lights; it has no roughness or metalness, which
 * on these surfaces only ever set a near-invisible specular sheen. Its fragment shader has
 * the chunks the lamp pools, the paving and the ground's own patches hook into.
 */
export function groundSurfaceMaterial(parameters: THREE.MeshStandardMaterialParameters, simpleLighting: boolean): GroundSurfaceMaterial {
  if (!simpleLighting) return new THREE.MeshStandardMaterial(parameters);
  const lambert: Record<string, unknown> = { ...parameters };
  delete lambert.roughness;
  delete lambert.metalness;
  return new THREE.MeshLambertMaterial(lambert as THREE.MeshLambertMaterialParameters);
}

export function landuseMaterialOptions(kind: string, retro = false): THREE.MeshStandardMaterialParameters {
  // Not under the PS2 look: a 448-line frame cannot show the blades, and the map is
  // fetched with full anisotropy across most of the ground.
  const grassLike = GRASS_LIKE_KINDS.has(kind) && !retro;
  return {
    roughness: 1,
    dithering: GROUND_DITHERING,
    normalMap: grassLike ? getGrassNormalMap() : null,
    ...(grassLike
      ? { normalScale: new THREE.Vector2(kind === 'pitch' ? 0.25 : 0.35, kind === 'pitch' ? 0.25 : 0.35) }
      : {}),
  };
}
