/**
 * The glow around a lit lamp head, as one instanced draw for every lamp in a build.
 *
 * A lamp's lens is a 16cm sphere: about thirteen pixels at thirty meters and four at a
 * hundred, and there is no bloom pass to spread it. Tone mapped like any other surface,
 * it read as a pale dot on a stick — the street was lit, but nothing in the frame looked
 * like a light. A real lamp seen at night is mostly the halo the eye and the air put
 * around it, so that is what this draws: a soft camera-facing disc at every lens, added
 * onto the frame, sized in meters close up and held to a minimum size on screen far off,
 * so a row of lamps still reads as a row of lights down a long straight road.
 *
 * Cheap on purpose (software WebGL runs the e2e suite, at 22:00): one quad per lamp, a
 * couple of exponentials per fragment, no depth write, and nothing at all by day, when
 * the batch is hidden.
 */
import * as THREE from 'three';

import { LAST_ROAD_RENDER_ORDER } from '@/world/roads/roadStyle';
import { GLSL_LIGHT_FLICKER } from '@/world/render/lightFlicker';
import { LIGHT_FADE_SECONDS } from './lampLightMap';

/** World radius of a halo, in meters: a glow a couple of lens widths across, in a faint
 * bloom that is gone by here. */
export const LAMP_HALO_RADIUS = 1.6;
/**
 * Smallest radius a halo shrinks to on screen, as a fraction of the viewport's half
 * height — about five pixels on a 1080p screen, the core of it three. Past the distance where LAMP_HALO_RADIUS
 * would be smaller than this, the halo stops shrinking: a distant lamp stays a point of
 * light instead of dissolving into the dark at exactly the range a driver looks down.
 */
export const LAMP_HALO_MIN_SCREEN = 0.0098;
/** Meters from the camera over which a halo fades in. Walking under a lamp would
 * otherwise put a screen-filling glow over the frame. */
const NEAR_FADE = [3, 9] as const;
/** How far toward the camera the disc is drawn from the lens centre. Drawn through the
 * centre, the near half of the lens sphere hid the halo's own core. */
const LENS_CLEARANCE = 0.3;
/**
 * Where every halo batch draws in the transparent pass: straight after the last road.
 *
 * The road ribbons blend too, at full alpha, and write no depth, so a road drawn after a
 * halo, even one far behind it, passed the depth test against the ground and painted
 * asphalt over the light. From above the lamp heads (the cinematic crane, a chase
 * dialled high) the ground behind a halo is often a road, and nearly always is behind an arm
 * lamp's, which hangs over the lane. Decks come last of the roads and do write depth, so
 * drawn first a deck still hides a halo under it, and leaves its own lamps' halos above
 * it alone. The water (2-4) and the glass and flames left at 0 still draw before a halo;
 * only the inspection highlight comes after (worldInspector.ts).
 */
export const LAMP_HALO_RENDER_ORDER = LAST_ROAD_RENDER_ORDER + 1;

/** Before any clock: a light that is up already. */
const LONG_AGO = -1e6;

const glslFloat = (value: number) => value.toFixed(4);

const HALO_VERTEX_SHADER = `
  attribute float aLit;
  attribute vec2 aFlicker;
  attribute float aSince;
  uniform float uTime;
  uniform float uRadius;
  uniform float uMinScreen;
  varying vec2 vHaloUv;
  varying float vHaloFade;
  varying float vFogDepth;
  varying float vLit;
  varying float vFlicker;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${GLSL_LIGHT_FLICKER}

  void main() {
    // Brighter by and by from when its lamp came in, and not dissolved in with the post: a
    // light of a few pixels dithers into a flicker.
    vLit = aLit * smoothstep(0.0, ${glslFloat(LIGHT_FADE_SECONDS)}, uTime - aSince);
    vFlicker = lightFlicker(uTime, aFlicker.x, aFlicker.y);
    // Only the instance's position is used: the disc always faces the camera, whatever
    // the post's yaw — or its tilt, once a knocked lamp is falling. Because scale is ignored
    // here, a knocked-over lamp turns off via aLit rather than zeroing its matrix.
    if (vLit <= 0.001) {
      vHaloUv = vec2(0.0);
      vHaloFade = 0.0;
      vFogDepth = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    // Not "distance": that names a built-in, and some GLSL ES compilers refuse to let a
    // local hide one, which would leave every lamp without its halo on those drivers.
    float viewDistance = max(-mvPosition.z, 0.001);
    float radius = max(uRadius, uMinScreen * viewDistance / projectionMatrix[1][1]);
    mvPosition.z += ${glslFloat(LENS_CLEARANCE)};
    mvPosition.xy += position.xy * 2.0 * radius;
    vHaloUv = position.xy * 2.0;
    vHaloFade = smoothstep(${glslFloat(NEAR_FADE[0])}, ${glslFloat(NEAR_FADE[1])}, viewDistance);
    vFogDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

const HALO_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uNight;
  uniform float uTime;
  uniform float fogDensity;
  uniform vec3 fogColor;
  varying vec2 vHaloUv;
  varying float vHaloFade;
  varying float vFogDepth;
  varying float vLit;
  varying float vFlicker;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    float r2 = dot(vHaloUv, vHaloUv);
    // A tight hot core in a soft skirt in a wide faint bloom, the shape scattering gives a
    // light seen through night air; the last factor takes it to exactly zero at the quad's
    // edge so the square never shows.
    float glow = (exp(-r2 * 3.5) * 0.1 + exp(-r2 * 19.0) * 0.42 + exp(-r2 * 126.0)) * max(1.0 - r2, 0.0);
    float flicker = vFlicker;
    // Fog takes energy away with distance instead of mixing toward the fog colour, as
    // the neon signs do: blending an additive glow toward fog would make a far lamp shine
    // brighter through the haze, and its cut-off at the lamps' reach would show.
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(uColor * (glow * uNight * vHaloFade * transmit * vLit * flicker), 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * One halo material per batch, disposed with it. `color` is the light's colour in linear
 * light; it may run past 1, the way the lens does, so the core reaches white once tone
 * mapped while the skirt keeps the lamp's hue.
 */
export function createLampHaloMaterial(color: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: HALO_VERTEX_SHADER,
    fragmentShader: HALO_FRAGMENT_SHADER,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uColor: { value: color.clone() },
      uNight: { value: 0 },
      uTime: { value: 0 },
      uRadius: { value: LAMP_HALO_RADIUS },
      uMinScreen: { value: LAMP_HALO_MIN_SCREEN },
    }]),
    // `fog: true` keeps fogDensity current from the scene each frame; the shader applies
    // it its own way (see transmit). The fog uniforms are merged in because a plain
    // ShaderMaterial declares nothing else, and refreshing an undeclared one throws.
    fog: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    // Light adds onto whatever is behind it and occludes nothing: writing depth would
    // punch every halo's square out of the next halo behind it.
    depthWrite: false,
    depthTest: true,
  });
}

/** A quad per lamp, written by the caller alongside the lens it surrounds. */
export function createLampHaloMesh(
  count: number,
  color: THREE.Color,
  flickerData?: Float32Array,
): THREE.InstancedMesh {
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(count).fill(1), 1));
  geometry.setAttribute('aFlicker', new THREE.InstancedBufferAttribute(flickerData ?? new Float32Array(count * 2), 2));
  geometry.setAttribute('aSince', new THREE.InstancedBufferAttribute(new Float32Array(count).fill(LONG_AGO), 1));
  const mesh = new THREE.InstancedMesh(geometry, createLampHaloMaterial(color), count);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  // The quad is resized in the vertex shader, so its geometric bounds say nothing about
  // where it draws; and a batch spans the whole lit area, so a frustum test could only
  // ever pass anyway.
  mesh.frustumCulled = false;
  mesh.renderOrder = LAMP_HALO_RENDER_ORDER;
  // Light is not a thing to click on: the inspector should hit the post, never a disc
  // that is invisible half the day.
  mesh.raycast = () => {};
  mesh.visible = false;
  return mesh;
}

/** Has each halo come up from the time its lamp arrives, on the batch's clock. */
export function setLampHaloArrivals(mesh: THREE.InstancedMesh, times: readonly number[]): void {
  const since = mesh.geometry.getAttribute('aSince') as THREE.InstancedBufferAttribute;
  // Infinity is no number to hand a shader.
  times.forEach((time, index) => since.setX(index, Math.max(LONG_AGO, time)));
  since.needsUpdate = true;
}

/** Switches one halo instance on or off without disturbing its instanceMatrix. */
export function setLampHaloInstanceLit(mesh: THREE.InstancedMesh, index: number, lit: boolean): void {
  const attribute = mesh.geometry.getAttribute('aLit') as THREE.InstancedBufferAttribute | undefined;
  if (!attribute || index < 0 || index >= attribute.count) return;
  const value = lit ? 1 : 0;
  if (attribute.getX(index) === value) return;
  attribute.setX(index, value);
  attribute.addUpdateRange(index, 1);
  attribute.needsUpdate = true;
}

/** Drives a halo batch from the lamps' strike level (lampStrike in lampLightMap.ts): no
 * draw at all while they are off. */
export function setLampHaloLevel(mesh: THREE.InstancedMesh, level: number): void {
  const material = mesh.material as THREE.ShaderMaterial;
  material.uniforms.uNight.value = level;
  mesh.visible = level > 0;
}

/** Advances the flicker clock for every halo in the batch. */
export function setLampHaloTime(mesh: THREE.InstancedMesh, timeSeconds: number): void {
  const material = mesh.material as THREE.ShaderMaterial;
  material.uniforms.uTime.value = timeSeconds;
}
