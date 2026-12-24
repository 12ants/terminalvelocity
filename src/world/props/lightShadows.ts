/**
 * Shadows in the street lamps' and lit boards' light, for whatever the player is.
 *
 * Those lights are pools baked into the lamp light map (lampLightMap.ts), not real lights,
 * and the scene's shaders never sample a real light's shadow map, so a shadow-casting
 * light per lamp would cost every lit fragment in the scene a light and still draw
 * nothing. What a shadow does to a pool is take light out of it along a line pointing away
 * from the lamp, so that is what is drawn: a soft dark decal on the ground, projected from
 * the light's height by similar triangles, as strong as the pool is at that spot. It never
 * darkens more light than there is to lose, and it is nothing at all by day, when the sun's
 * own shadow map does the job.
 *
 * Only the few strongest lights near the one caster are drawn (MAX_LIGHT_SHADOWS decals),
 * because a lamp every 45 m puts several in reach of anyone and each is a draw.
 */
import * as THREE from 'three';

import { LAMP_POOL_SHAPE, lampPoolFalloff, lampStrike, NO_SIGN_SPILL_RADIUS } from './lampLightMap';
import { lampLensPosition, type LampPlacement } from './streetLights';
import { LAMP_HALO_RENDER_ORDER } from './lampHalos';
import { NO_SIGN_LIGHT_HEIGHT, type NoSignPlacement } from './noSigns';
import { withGroundSurfacePull } from '@/world/render/depthBias';
import { SIGNAL_THROW_LENGTH, signalLightAim, signalLightPosition, type TrafficSignal } from '@/world/roads/trafficLights';

export const MAX_LIGHT_SHADOWS = 3;
/** A light this low would throw a shadow to infinity; past this it just ends. */
const MAX_SHADOW_LENGTH = 7;
/** A shadow starts at the feet, so a light directly overhead has none to speak of. */
const MIN_LIGHT_DISTANCE = 0.6;
/** Lift off the ground: above a road's blended surface, below a shoe. */
const SHADOW_LIFT = 0.05;
/** Darkest a shadow takes its pool, at the pool's centre. */
const SHADOW_DENSITY = 0.8;

/** One light that can be shaded: a point in the air over a pool on the ground. */
export interface LightShadowSource {
  /** Stable prop id matching the lamp or board that casts this light. */
  id?: string;
  /** Where the light is. */
  x: number;
  z: number;
  /** Height of the light itself, absolute. */
  lightY: number;
  /** Centre and reach of the pool it bakes, which sets how strong its shadows are. */
  poolX: number;
  poolZ: number;
  radius: number;
  /** How much light there is to take away, against a street lamp's 1. */
  strength?: number;
}

/** Whatever stands in the light and should throw a shadow of it. */
export interface LightShadowCaster {
  x: number;
  z: number;
  /** Height of the ground at its feet. */
  y: number;
  /** Half its width, metres. */
  radius: number;
  height: number;
}

export interface LightShadow {
  /** Unit direction on the ground, away from the light. */
  dirX: number;
  dirZ: number;
  length: number;
  width: number;
  /** 0..1 of the light that the caster takes away right here. */
  strength: number;
}

/** A street lamp's light: its lens, over the pool it throws toward the lane. */
export function lampShadowSources(lamps: readonly LampPlacement[]): LightShadowSource[] {
  return lamps.map((lamp) => {
    const lens = lampLensPosition(lamp);
    return {
      ...(lamp.id ? { id: lamp.id } : {}),
      x: lens.x,
      z: lens.z,
      lightY: lens.y,
      poolX: lamp.x + Math.sin(lamp.facing) * LAMP_POOL_SHAPE[lamp.style].reach,
      poolZ: lamp.z + Math.cos(lamp.facing) * LAMP_POOL_SHAPE[lamp.style].reach,
      radius: LAMP_POOL_SHAPE[lamp.style].along,
    };
  });
}

/** A lit board shines both ways from the middle of its face. */
export function signShadowSources(signs: readonly NoSignPlacement[]): LightShadowSource[] {
  return signs.map((sign) => ({
    ...(sign.id ? { id: sign.id } : {}),
    x: sign.x,
    z: sign.z,
    lightY: (sign.y ?? 0) + NO_SIGN_LIGHT_HEIGHT,
    poolX: sign.x,
    poolZ: sign.z,
    radius: NO_SIGN_SPILL_RADIUS,
  }));
}

/** A signal head's light is a lens's, not a lamp's: its shadow is a lighter one, over
 * the throw it casts down the lane. */
const SIGNAL_SHADOW_STRENGTH = 0.45;

/** A traffic signal head's light: the middle of its face, over its throw. */
export function trafficSignalShadowSources(signals: readonly TrafficSignal[]): LightShadowSource[] {
  return signals.map((signal) => {
    const from = signalLightPosition(signal);
    const aim = signalLightAim(signal);
    return {
      ...(signal.id ? { id: signal.id } : {}),
      x: from.x,
      z: from.z,
      lightY: from.y,
      poolX: aim.x,
      poolZ: aim.z,
      radius: SIGNAL_THROW_LENGTH / 2,
      strength: SIGNAL_SHADOW_STRENGTH,
    };
  });
}

/**
 * The shadow `caster` throws on the ground by `source`: straight away from the light, its
 * length d·h / (H − h) for a light of height H, clamped. Null outside the pool, or
 * standing right under the light.
 */
export function lightShadow(source: LightShadowSource, caster: LightShadowCaster): LightShadow | null {
  const strength = lampPoolFalloff(Math.hypot(caster.x - source.poolX, caster.z - source.poolZ), source.radius)
    * (source.strength ?? 1);
  if (strength <= 0) return null;
  const dx = caster.x - source.x;
  const dz = caster.z - source.z;
  const distance = Math.hypot(dx, dz);
  if (distance < MIN_LIGHT_DISTANCE) return null;
  const clearance = Math.max(source.lightY - caster.y - caster.height, 0.35);
  const length = Math.min(MAX_SHADOW_LENGTH, (distance * caster.height) / clearance);
  return { dirX: dx / distance, dirZ: dz / distance, length, width: caster.radius * 2, strength };
}

const VERTEX_SHADER = `
  varying vec2 vShadowUv;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vShadowUv = uv;
    #include <begin_vertex>
    #include <project_vertex>
    #include <logdepthbuf_vertex>
  }
`;

/** A soft capsule that widens and thins out away from the feet: umbra near them,
 * penumbra spreading as the shadow lengthens. */
const FRAGMENT_SHADER = `
  uniform float uStrength;

  varying vec2 vShadowUv;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    float along = vShadowUv.x;
    float across = abs(vShadowUv.y - 0.5) * 2.0;
    float soft = mix(0.35, 1.0, along);
    float body = 1.0 - smoothstep(1.0 - soft, 1.0, across);
    float fade = (1.0 - smoothstep(0.55, 1.0, along)) * smoothstep(0.0, 0.04, along);
    gl_FragColor = vec4(0.0, 0.0, 0.0, body * fade * uStrength);

    #include <logdepthbuf_fragment>
  }
`;

export interface LightShadowBatch {
  group: THREE.Group;
  /** `nightFactor` (0..1): the lights are on, and so shadows, at the lamps' own strike. */
  setNight(nightFactor: number): void;
  /** Where the one thing that throws shadows stands now, or null for nothing. Cheap every
   * frame: it scans the lights once and draws the strongest few. */
  setCaster(caster: LightShadowCaster | null): void;
  /** Stops a knocked-over lamp or board from casting fallback shadow decals. */
  setDisabled(id: string): void;
}

export function createLightShadows(sources: readonly LightShadowSource[]): LightShadowBatch {
  const group = new THREE.Group();
  group.name = 'world:light-shadows';
  if (!sources.length) return { group, setNight: () => {}, setCaster: () => {}, setDisabled: () => {} };

  // The unit quad runs 0..1 along +x from the caster's feet and lies on the ground, so a
  // decal is placed, turned and stretched like any other mesh.
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0.5, 0, 0);
  const decals = Array.from({ length: MAX_LIGHT_SHADOWS }, (_, index) => {
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: withGroundSurfacePull(FRAGMENT_SHADER),
      uniforms: { uStrength: { value: 0 } },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `world:light-shadows:${index}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    // After the roads, which blend and write no depth: see LAMP_HALO_RENDER_ORDER.
    mesh.renderOrder = LAMP_HALO_RENDER_ORDER + 1;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  });

  let strike = 0;
  let caster: LightShadowCaster | null = null;
  const disabled = new Set<string>();
  const apply = () => {
    const found: LightShadow[] = [];
    if (caster && strike > 0.02) {
      for (const source of sources) {
        if (source.id && disabled.has(source.id)) continue;
        if (Math.abs(source.poolX - caster.x) > source.radius || Math.abs(source.poolZ - caster.z) > source.radius) continue;
        const shadow = lightShadow(source, caster);
        if (shadow) found.push(shadow);
      }
      found.sort((a, b) => b.strength - a.strength);
    }
    decals.forEach((mesh, index) => {
      const shadow = found[index];
      mesh.visible = !!shadow && !!caster;
      if (!shadow || !caster) return;
      mesh.position.set(caster.x, caster.y + SHADOW_LIFT, caster.z);
      mesh.rotation.set(0, Math.atan2(-shadow.dirZ, shadow.dirX), 0);
      mesh.scale.set(shadow.length, 1, shadow.width * 1.6);
      (mesh.material as THREE.ShaderMaterial).uniforms.uStrength.value = shadow.strength * SHADOW_DENSITY * strike;
    });
  };

  return {
    group,
    setNight(nightFactor) {
      strike = lampStrike(nightFactor);
      apply();
    },
    setCaster(next) {
      caster = next;
      apply();
    },
    setDisabled(id) {
      if (disabled.has(id)) return;
      disabled.add(id);
      apply();
    },
  };
}
