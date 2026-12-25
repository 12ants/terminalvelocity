/**
 * Rain: streaks in a box that travels with the camera, one draw call of lines.
 *
 * Each streak has a fixed place in a tile of the world and falls as a pure function of the
 * animation clock; the vertex shader wraps it into the box round whichever camera draws it, so
 * walking moves through the rain rather than taking it along, and nothing is written per frame
 * but a time. How hard it rains is how many of them are drawn.
 */
import * as THREE from 'three';

const STREAKS = 1_600;
/** Metres: the box's sides, half of it to each side of the camera. */
const BOX = new THREE.Vector3(26, 16, 26);
const FALL_SPEED = 15;
/** Metres a second, east and south: the wind the clouds go by (clouds.ts), at street level. */
export const RAIN_SLANT = { x: 2.2, z: -1.5 } as const;
/** Seconds of fall a streak spans. */
const STREAK_SECONDS = 0.045;
/** Nothing nearer than this, metres: a cockpit camera would have it raining in the car. */
const DRY_RADIUS = 2.6;

const NIGHT_STREAK = new THREE.Color(0x6b7488);

const VERTEX_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  uniform vec3 uFallen;
  uniform vec3 uStreak;
  attribute float tail;
  varying float vAlpha;
  const vec3 BOX = vec3(${BOX.x.toFixed(1)}, ${BOX.y.toFixed(1)}, ${BOX.z.toFixed(1)});

  void main() {
    vec3 offset = mod(position + uFallen - cameraPosition, BOX) - 0.5 * BOX;
    float away = length(offset.xz);
    vAlpha = smoothstep(${DRY_RADIUS.toFixed(1)}, ${(DRY_RADIUS + 1.5).toFixed(1)}, away)
      * (1.0 - smoothstep(0.32 * BOX.x, 0.5 * BOX.x, away)) * (1.0 - 0.75 * tail);
    gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + offset - uStreak * tail, 1.0);
    #include <logdepthbuf_vertex>
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;

  void main() {
    #include <logdepthbuf_fragment>
    gl_FragColor = vec4(uColor, uOpacity * vAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const wrap = (value: number, size: number) => value - Math.floor(value / size) * size;

/** How far the rain has fallen and blown at `seconds`, wrapped to the box it repeats in, or
 * an hour of it would cost the shader's floats their precision. */
export function rainFallen(seconds: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(
    wrap(RAIN_SLANT.x * seconds, BOX.x), wrap(-FALL_SPEED * seconds, BOX.y), wrap(RAIN_SLANT.z * seconds, BOX.z),
  );
}

export interface Rain {
  object: THREE.Object3D;
  /** `amount` and `night` 0..1; `sky` is the haze's colour. */
  update(amount: number, sky: THREE.Color, night: number): void;
  /** `sheltered`: something is over the player's head, so none is drawn. */
  setAnimationTime(seconds: number, sheltered: boolean): void;
  dispose(): void;
}

export function createRain(): Rain {
  const positions = new Float32Array(STREAKS * 6);
  const tails = new Float32Array(STREAKS * 2);
  let state = 0x1b873593;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4_294_967_296;
  };
  for (let index = 0; index < STREAKS; index += 1) {
    const [x, y, z] = [random() * BOX.x, random() * BOX.y, random() * BOX.z];
    positions.set([x, y, z, x, y, z], index * 6);
    tails[index * 2 + 1] = 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('tail', new THREE.BufferAttribute(tails, 1));
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      uFallen: { value: new THREE.Vector3() },
      uStreak: { value: new THREE.Vector3(RAIN_SLANT.x, -FALL_SPEED, RAIN_SLANT.z).multiplyScalar(STREAK_SECONDS) },
      uColor: { value: new THREE.Color() },
      uOpacity: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.name = 'world:rain';
  lines.visible = false;
  // Placed by the shader, so its box says nothing about where it is.
  lines.frustumCulled = false;
  // Over the water and the lamps' glow.
  lines.renderOrder = 2_000;
  let drawn = 0;
  return {
    object: lines,
    update(amount, sky, night) {
      const count = Math.round(THREE.MathUtils.clamp(amount, 0, 1) * STREAKS);
      drawn = count;
      geometry.setDrawRange(0, count * 2);
      // Paler than the haze behind it by day; by night the lamps' light in it, or it is lost.
      (material.uniforms.uColor.value as THREE.Color).copy(sky).multiplyScalar(1.5)
        .lerp(NIGHT_STREAK, night);
      material.uniforms.uOpacity.value = THREE.MathUtils.lerp(0.42, 0.32, night);
    },
    setAnimationTime(seconds, sheltered) {
      lines.visible = drawn > 0 && !sheltered;
      if (lines.visible) rainFallen(seconds, material.uniforms.uFallen.value as THREE.Vector3);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
