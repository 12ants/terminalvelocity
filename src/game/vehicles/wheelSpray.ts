/**
 * What wheels throw up off a wet road: a low cloud behind each, thicker the faster it goes.
 *
 * One pooled draw of points, the oldest overwritten first, so any number of vehicles costs
 * one draw call and a dry day none. A puff is written once, when it leaves the wheel; how far
 * it has drifted, spread and thinned is worked out in the shader from when it was born and the
 * simulation's clock, as the tracks' fading is (tireTracks.ts), so a pause holds it still.
 */
import * as THREE from 'three';

import type { RaycastVehicle } from '@/physics/vehicle';
import { WET_UNIFORMS } from '@/world/render/wetness';

/** Puffs alive at once. A car flat out has some 200. */
export const SPRAY_POOL = 512;
/** Seconds a puff lasts. */
export const SPRAY_LIFE = 0.8;
/** Metres a wheel comes before it throws another. */
const STEP = 0.4;
/** Further than this in one tick, metres, it was put there. */
const MAX_GAP = 4;
/** Speeds, m/s, between which a wheel goes from throwing nothing to all it can. */
const SPEED_FROM = 5;
const SPEED_FULL = 22;
/** Fainter than this a puff is not thrown. */
const LEAST = 0.04;

interface Trail { x: number; z: number; since: number }

export interface WheelSpray {
  points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Throws what a vehicle's wheels raise this tick. `wetAt` is 0 dry .. 1 soaked road. */
  lay(gear: RaycastVehicle, wetAt: (x: number, z: number, y: number) => number, now: number): void;
  /** The same for a wheel with no physics of its own (the bus's), told by its `key`. */
  layWheel(key: object, at: THREE.Vector3, velocity: { x: number; z: number }, wetAt: (x: number, z: number, y: number) => number, now: number): void;
  /** Once a frame: sends what was thrown, and hides the lot once it has all settled. */
  update(now: number): void;
  /** Puffs thrown so far. */
  thrown(): number;
  dispose(): void;
}

const VERTEX_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute vec3 aVelocity;
  /** When it was born, and how thick it is. */
  attribute vec2 aPuff;
  uniform float uNow;
  uniform float uPixels;
  varying float vAlpha;

  void main() {
    float seconds = uNow - aPuff.x;
    float age = clamp(seconds / ${SPRAY_LIFE.toFixed(2)}, 0.0, 1.0);
    // Slowed by the air at once, and then falling.
    vec3 at = position + aVelocity * (1.0 - exp(-3.0 * seconds)) / 3.0;
    at.y -= 0.9 * seconds * seconds;
    vec4 mvPosition = modelViewMatrix * vec4(at, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float size = mix(0.35, 1.9, sqrt(age));
    float away = max(-mvPosition.z, 0.1);
    gl_PointSize = min(size * uPixels * projectionMatrix[1][1] / away, 0.4 * uPixels);
    // Gone as the camera goes into it, or one puff would fill the picture.
    vAlpha = aPuff.y * (1.0 - age) * (1.0 - age) * smoothstep(0.8, 2.5, away);
    #include <logdepthbuf_vertex>
    if (age >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uWetHorizon;
  varying float vAlpha;

  void main() {
    float out_ = length(gl_PointCoord - 0.5) * 2.0;
    float soft = 1.0 - smoothstep(0.0, 1.0, out_);
    if (soft <= 0.0) discard;
    #include <logdepthbuf_fragment>
    gl_FragColor = vec4(uWetHorizon * 1.15 + 0.012, vAlpha * soft * 0.24);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const _size = new THREE.Vector2();

/** A stable -1..1, so a replayed drive throws the same spray. */
function scatter(index: number, stream: number): number {
  const value = Math.sin(index * 12.9898 + stream * 78.233) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

export function createWheelSpray(): WheelSpray {
  const geometry = new THREE.BufferGeometry();
  const attribute = (size: number) => new THREE.BufferAttribute(new Float32Array(SPRAY_POOL * size), size)
    .setUsage(THREE.DynamicDrawUsage);
  const position = attribute(3);
  const velocity = attribute(3);
  const puff = attribute(2);
  geometry.setAttribute('position', position);
  geometry.setAttribute('aVelocity', velocity);
  geometry.setAttribute('aPuff', puff);
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: { uNow: { value: 0 }, uPixels: { value: 360 }, uWetHorizon: WET_UNIFORMS.uWetHorizon },
    transparent: true,
    depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = 'game:wheel-spray';
  // Thrown wherever anyone drives: its bounds are the world's.
  points.frustumCulled = false;
  points.raycast = () => {};
  points.visible = false;
  // Over the road and the water, under the rain (rain.ts).
  points.renderOrder = 1_990;
  points.onBeforeRender = (renderer) => {
    // Half the height of what is drawn into, which is not the canvas's in the PS2 look.
    const target = renderer.getRenderTarget();
    material.uniforms.uPixels.value = (target ? target.height : renderer.getDrawingBufferSize(_size).y) / 2;
  };

  const trails = new WeakMap<object, Trail>();
  let thrown = 0;
  let sent = 0;
  let newest = Number.NEGATIVE_INFINITY;

  const layWheel: WheelSpray['layWheel'] = (key, at, { x: vx, z: vz }, wetAt, now) => {
    let trail = trails.get(key);
    if (!trail) {
      trail = { x: at.x, z: at.z, since: 0 };
      trails.set(key, trail);
    }
    const moved = Math.hypot(at.x - trail.x, at.z - trail.z);
    trail.x = at.x;
    trail.z = at.z;
    trail.since = moved > MAX_GAP ? 0 : trail.since + moved;
    if (trail.since < STEP) return;
    trail.since %= STEP;
    const speed = Math.hypot(vx, vz);
    const fast = THREE.MathUtils.smoothstep(speed, SPEED_FROM, SPEED_FULL);
    if (fast <= 0) return;
    const strength = fast * wetAt(at.x, at.z, at.y);
    if (strength < LEAST) return;
    const slot = thrown % SPRAY_POOL;
    position.setXYZ(slot, at.x, at.y + 0.12, at.z);
    velocity.setXYZ(
      slot,
      vx * 0.45 + scatter(thrown, 1) * 1.4,
      1.1 + speed * 0.07 + scatter(thrown, 2) * 0.5,
      vz * 0.45 + scatter(thrown, 3) * 1.4,
    );
    puff.setXY(slot, now, strength);
    thrown += 1;
    newest = now;
  };

  return {
    points,
    layWheel,
    lay(gear, wetAt, now) {
      const { linearVelocity } = gear.chassis;
      if (linearVelocity.x ** 2 + linearVelocity.z ** 2 < SPEED_FROM * SPEED_FROM) return;
      for (const wheel of gear.wheels) if (wheel.grounded) layWheel(wheel, wheel.contactPoint, linearVelocity, wetAt, now);
    },
    update(now) {
      points.visible = thrown > 0 && now - newest < SPRAY_LIFE;
      if (!points.visible) return;
      material.uniforms.uNow.value = now;
      if (sent === thrown) return;
      const count = Math.min(thrown - sent, SPRAY_POOL);
      const first = (thrown - count) % SPRAY_POOL;
      const runs = first + count <= SPRAY_POOL
        ? [[first, count]]
        : [[first, SPRAY_POOL - first], [0, first + count - SPRAY_POOL]];
      for (const buffer of [position, velocity, puff]) {
        for (const [start, length] of runs) buffer.addUpdateRange(start * buffer.itemSize, length * buffer.itemSize);
        buffer.needsUpdate = true;
      }
      geometry.setDrawRange(0, Math.min(thrown, SPRAY_POOL));
      sent = thrown;
    },
    thrown: () => thrown,
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
