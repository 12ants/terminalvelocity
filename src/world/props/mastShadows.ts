/**
 * The shadows the traffic lights' own masts lay under the street lamps round them.
 *
 * By day the sun's shadow map draws them. By night the lamps are pools baked into the lamp
 * light map (lampLightMap.ts), and the few real lights among them (lampLightRig.ts) shade
 * only what moves, so a mast in the middle of a lit crossing stood there as if nothing shone
 * on it. Neither a lamp nor a mast moves between two builds, so the shadow is known then: a
 * quad on the ground, away from the lamp, on which the shader works out the mast's outline by
 * similar triangles. One instanced draw for all of them, by night only, at every quality.
 *
 * What the player throws is lightShadows.ts's, which has a shape that moves.
 */
import * as THREE from 'three';

import { withGroundSurfacePull } from '@/world/render/depthBias';
import { SIGNAL_TOP, type TrafficSignal } from '@/world/roads/trafficLights';
import { LAMP_HALO_RENDER_ORDER } from './lampHalos';
import { lampPoolFalloff, lampStrike } from './lampLightMap';
import type { LightShadowSource } from './lightShadows';
import { GLSL_LIGHT_FLICKER, packFlickerAttributes, type FlickerSpec } from '@/world/render/lightFlicker';

/** The strongest lamps whose light one mast stands in: a third shadow is too faint to see. */
const SHADOWS_PER_MAST = 2;
/** A lamp lights a mast this weakly or less, and its shadow is not worth drawing. */
const LEAST_LIGHT = 0.04;
const MAX_LENGTH = 9;
const DENSITY = 0.62;
/** Clear of the island's kerb and the road's own surface. */
const LIFT = 0.03;
/** Room either side of the outline for its soft edge. */
const HALF_WIDTH = 0.62;

export interface MastShadowBatch {
  group: THREE.Group;
  setNight(nightFactor: number): void;
  /** The clock the lamps flicker by, and with them the shadows in their light. */
  setTime(timeSeconds: number): void;
  /** Takes away every shadow of a mast that is knocked over, or by a lamp that is. */
  setDisabled(id: string): void;
}

interface MastShadow {
  mast: string | undefined;
  lamp: string | undefined;
  x: number;
  y: number;
  z: number;
  /** Unit, away from the lamp. */
  dirX: number;
  dirZ: number;
  length: number;
  /** From the lamp to the mast on the ground, and the lamp's height over it. */
  distance: number;
  lampHeight: number;
  strength: number;
  /** The lamp's. */
  flicker: FlickerSpec | undefined;
}

/** The shadows of every mast, by the lamps that light it most. Pure. */
export function planMastShadows(signals: readonly TrafficSignal[], lamps: readonly LightShadowSource[]): MastShadow[] {
  const shadows: MastShadow[] = [];
  for (const signal of signals) {
    const foot = signal.y ?? 0;
    const own: MastShadow[] = [];
    for (const lamp of lamps) {
      if (Math.abs(lamp.poolX - signal.x) > lamp.radius || Math.abs(lamp.poolZ - signal.z) > lamp.radius) continue;
      const strength = lampPoolFalloff(Math.hypot(signal.x - lamp.poolX, signal.z - lamp.poolZ), lamp.radius);
      const distance = Math.hypot(signal.x - lamp.x, signal.z - lamp.z);
      const lampHeight = lamp.lightY - foot;
      if (strength < LEAST_LIGHT || distance < 0.5 || lampHeight < 1) continue;
      // Of the mast's top, or as far as it is drawn where the lamp hangs hardly higher.
      const over = lampHeight - SIGNAL_TOP;
      const length = over > 0.05 ? Math.min(MAX_LENGTH, (distance * SIGNAL_TOP) / over) : MAX_LENGTH;
      own.push({
        mast: signal.id, lamp: lamp.id, x: signal.x, y: foot, z: signal.z,
        dirX: (signal.x - lamp.x) / distance, dirZ: (signal.z - lamp.z) / distance,
        length, distance, lampHeight, strength, flicker: lamp.flicker,
      });
    }
    own.sort((a, b) => b.strength - a.strength);
    shadows.push(...own.slice(0, SHADOWS_PER_MAST));
  }
  return shadows;
}

const VERTEX_SHADER = `
  attribute vec4 aShadow;
  attribute vec2 aFlicker;
  uniform float uTime;
  varying vec2 vAt;
  varying vec4 vShadow;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${GLSL_LIGHT_FLICKER}

  void main() {
    // Along the shadow and across it, in metres. A shadow widens with the light's spread, and
    // so does the quad: a trapezoid, straight edged as its rays are.
    float length = aShadow.x;
    float spread = 1.0 + position.x * length / aShadow.y;
    vAt = vec2(position.x * length, position.z * ${(HALF_WIDTH * 2).toFixed(3)} * spread);
    vShadow = vec4(aShadow.xyz, aShadow.w * lightFlicker(uTime, aFlicker.x, aFlicker.y));
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position.x, 0.0, vAt.y, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

const FRAGMENT_SHADER = `
  uniform float uNight;
  varying vec2 vAt;
  varying vec4 vShadow;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    // The height on the mast whose shadow falls here, and how much wider it is by now.
    float spread = 1.0 + vAt.x / vShadow.y;
    float height = vShadow.z * vAt.x / (vShadow.y + vAt.x);
    float aside = abs(vAt.y) / spread;
    // The outline: the pole, the walk signals' housings and the wider boards over them.
    float soft = 0.025 + 0.05 * height;
    float pole = 1.0 - smoothstep(0.07, 0.07 + soft, aside);
    float walkHeads = (1.0 - smoothstep(0.24, 0.24 + soft, aside)) * smoothstep(1.85, 2.05, height);
    float boards = (1.0 - smoothstep(0.3, 0.3 + soft, aside)) * smoothstep(2.72, 2.85, height);
    float cover = max(pole, max(walkHeads, boards)) * (1.0 - smoothstep(4.05, 4.2, height));
    // Fainter as it goes, out of the lamp's pool and into the light of others.
    float fade = 1.0 - smoothstep(0.35, 1.0, vAt.x / vShadow.x);
    gl_FragColor = vec4(0.0, 0.0, 0.0, cover * fade * vShadow.w * uNight);

    #include <logdepthbuf_fragment>
  }
`;

export function createMastShadows(
  shadows: readonly MastShadow[],
  groundAt: (x: number, z: number) => number,
): MastShadowBatch {
  const group = new THREE.Group();
  group.name = 'world:mast-shadows';
  if (!shadows.length) return { group, setNight: () => {}, setTime: () => {}, setDisabled: () => {} };

  // Runs 0..1 along +x from the mast's foot and lies flat.
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0.5, 0, 0);
  const shape = new THREE.InstancedBufferAttribute(new Float32Array(shadows.length * 4), 4);
  geometry.setAttribute('aShadow', shape);
  geometry.setAttribute('aFlicker', new THREE.InstancedBufferAttribute(
    packFlickerAttributes(shadows.map(({ flicker }) => flicker ?? { seed: 0, tier: 0 })), 2,
  ));
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: withGroundSurfacePull(FRAGMENT_SHADER),
    uniforms: { uNight: { value: 0 }, uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, shadows.length);
  mesh.name = 'world:mast-shadows:quads';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  // After the roads, which blend and write no depth, and under the lights' glow.
  mesh.renderOrder = LAMP_HALO_RENDER_ORDER - 0.5;
  mesh.raycast = () => {};
  mesh.visible = false;

  const matrix = new THREE.Matrix4();
  const along = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const across = new THREE.Vector3();
  shadows.forEach((shadow, index) => {
    const { x, y, z, dirX, dirZ, length } = shadow;
    // Laid from the mast's foot to the ground at its far end, so a sloping street neither
    // buries it nor leaves it hanging.
    const end = groundAt(x + dirX * length, z + dirZ * length);
    along.set(dirX * length, end - y, dirZ * length);
    across.set(-dirZ, 0, dirX);
    matrix.makeBasis(along, up, across);
    matrix.setPosition(x, y + LIFT, z);
    mesh.setMatrixAt(index, matrix);
    shape.setXYZW(index, length, shadow.distance, shadow.lampHeight, shadow.strength * DENSITY);
  });
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);
  return {
    group,
    setNight(nightFactor) {
      const strike = lampStrike(nightFactor);
      material.uniforms.uNight.value = strike;
      mesh.visible = strike > 0.02;
    },
    setTime(timeSeconds) {
      material.uniforms.uTime.value = timeSeconds;
    },
    setDisabled(id) {
      shadows.forEach((shadow, index) => {
        if (shadow.mast !== id && shadow.lamp !== id) return;
        shape.setW(index, 0);
        shape.needsUpdate = true;
      });
    },
  };
}
