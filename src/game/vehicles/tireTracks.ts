/**
 * The tracks tyres leave: prints pressed into grass and dirt by any wheel that rolls over
 * them, and rubber on the road where one slides (Wheel.skid).
 *
 * Every wheel draws a ribbon, a quad for each half metre it has come, all in one pooled mesh
 * with the oldest overwritten first, so any number of cars costs one draw call. A quad never
 * changes once laid: its fading is worked out in the shader from when it was born and the
 * simulation's clock, so a pause or a dropped frame changes nothing about it, and only the
 * quads just laid are sent to the graphics card.
 *
 * They darken what is under them (a multiply) rather than being painted over it. Whatever
 * light, shade, rain or lamp is on the ground is then on the track as well, at no cost.
 */
import * as THREE from 'three';

import type { RigidBody } from '@/physics/rigidBody';
import type { RaycastVehicle, Wheel } from '@/physics/vehicle';
import { LAMP_HALO_RENDER_ORDER } from '@/world/props/lampHalos';
import { withGroundSurfacePull } from '@/world/render/depthBias';
import { WET_UNIFORMS } from '@/world/render/wetness';

/** Quads alive at once, at most: some 500 m of a car on grass, whose two rear wheels each
 * lay one every STEP. */
export const TRACK_POOL = 2048;
/** Metres a wheel comes before it lays another quad. */
export const TRACK_STEP = 0.5;
/** Seconds a track lasts, the last part of it spent fading. */
export const TRACK_LIFE = 90;
const FADE_FROM = 0.55;
/** A wheel further than this from its last quad, metres, was put there rather than driven:
 * past the fastest car's one tick, short of any teleport. */
const MAX_GAP = 4;
/** Slower than this, m/s, a car is standing. */
const STANDING_SPEED = 0.3;
/** Fainter than this at both ends, a quad is not laid. */
const LEAST_STRENGTH = 0.03;
/** Of the skid at which rubber starts to show, and at which it is as dark as it gets. Under
 * the first is the squeal of a brisk corner, which left a line round every bend in town. */
const SKID_FROM = 0.25;
const SKID_FULL = 0.8;
const GRAVITY = 9.81;
/** Steering, radians, from which the front wheels leave the rear ones' line. Under it the rear
 * roll over their print, and two laid on each other would be twice as dark. */
const OWN_LINE_FROM = 0.03;
const OWN_LINE_FULL = 0.1;
/** A tyre's width against its radius, and the narrowest and widest there are, metres. */
const WIDTH_PER_RADIUS = 0.6;
const MIN_WIDTH = 0.14;
const MAX_WIDTH = 0.34;
/** Over the ground. The depth pull does the rest (GROUND_SURFACE_PULL). */
const LIFT = 0.02;
/** A corner this near the terrain, metres, lies on it, and not on a deck or in a tunnel. */
const ON_TERRAIN = 0.3;
/** Metres the tread repeats over. `along` is wrapped to a whole number of them, so it stays
 * small enough for a phone's precision however far a car drives. */
const TREAD = 0.16;
const ALONG_WRAP = TREAD * 100;
/** How far off tracks fade out, metres: past it a tyre's width is under a pixel and shimmers. */
const FAR_FROM = 60;
const FAR_TO = 110;

/** What the runtime tells the layer about the ground, asked once a quad. */
export interface TrackGround {
  /** The physics world's ground body: a wheel on anything else marks nothing. */
  body: RigidBody;
  heightAt(x: number, z: number, maxHeight: number): number;
  /** 0 paved .. 1 soft (trackSurface.ts), or null where nothing is marked: water. */
  softnessAt(x: number, z: number, groundY: number): number | null;
}

export interface TireTracks {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Lays what a vehicle's wheels left this tick, at `now` on the simulation's clock. */
  lay(gear: RaycastVehicle, ground: TrackGround, now: number): void;
  /** Once a frame: hands over what was laid, and hides the lot when none is left. */
  update(now: number): void;
  /**
   * Sets the tracks on the bare ground down on the new one, when a snapshot arrives whose
   * ground is another height. `before` and `after` are the terrain's own, and `at` is when the
   * wheels went over to the new one: what was laid since is on it already.
   */
  reground(before: (x: number, z: number) => number, after: (x: number, z: number) => number, at: number): void;
  /** Quads laid so far, for the dev bridge and the tests. */
  laid(): number;
  dispose(): void;
}

/** Where a wheel's ribbon has got to. */
interface Trail {
  open: boolean;
  x: number;
  z: number;
  /** The end of the last quad, which the next one starts from, so a bend has no gaps. */
  left: THREE.Vector3;
  right: THREE.Vector3;
  /** False until there is a quad to start from. */
  joined: boolean;
  soft: number;
  rubber: number;
  along: number;
  /** The hardest it slid since the last quad. */
  skid: number;
}

const VERTEX_SHADER = `
  /** Across -1..1, along in metres, when it was born. */
  attribute vec3 aTrack;
  /** How strong it is as a print in soft ground, and as rubber. */
  attribute vec2 aMark;
  uniform float uNow;
  varying vec2 vAt;
  varying vec2 vMark;
  varying float vAway;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vAt = aTrack.xy;
    float age = (uNow - aTrack.z) / ${TRACK_LIFE.toFixed(1)};
    vMark = aMark * (1.0 - smoothstep(${FADE_FROM.toFixed(2)}, 1.0, age));
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vAway = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
    // Spent: off the screen, all four corners at once, so nothing of it is rasterised.
    if (age >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const FRAGMENT_SHADER = `
  uniform float uWetness;
  uniform float fogDensity;
  varying vec2 vAt;
  varying vec2 vMark;
  varying float vAway;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    float aside = abs(vAt.x);
    float edge = 1.0 - smoothstep(0.7, 1.0, aside);
    // The tread: lugs slanting out from the middle, gone where they are finer than a pixel.
    float phase = vAt.y / ${TREAD.toFixed(3)} + aside * 0.45;
    float crisp = 1.0 - smoothstep(0.2, 0.6, fwidth(phase));
    float lug = mix(0.5, smoothstep(0.25, 0.75, abs(fract(phase) * 2.0 - 1.0)), crisp);
    float print = vMark.x * edge * (0.62 + 0.38 * lug) * (1.0 + 0.3 * uWetness);
    // Rubber: a few streaks lengthwise, as its ribs scrape. Water keeps most of it off the road.
    float streaks = 0.82 + 0.18 * cos(vAt.x * 9.4);
    float rubber = vMark.y * edge * streaks * (1.0 - 0.7 * uWetness);

    float fogged = fogDensity * vAway;
    float seen = exp(-fogged * fogged) * (1.0 - smoothstep(${FAR_FROM.toFixed(1)}, ${FAR_TO.toFixed(1)}, vAway));
    // What is left of the ground's colour: brown where the turf is pressed into the soil.
    vec3 left = mix(vec3(1.0), vec3(0.50, 0.41, 0.31), clamp(print * seen, 0.0, 1.0));
    left *= mix(vec3(1.0), vec3(0.24, 0.24, 0.25), clamp(rubber * seen, 0.0, 1.0));
    gl_FragColor = vec4(left, 1.0);

    #include <logdepthbuf_fragment>
    // The share in the target's own encoding: drawn straight to the screen the ground is
    // already encoded, and a linear share of it would come out far darker.
    #include <colorspace_fragment>
  }
`;

function createMaterial(): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: withGroundSurfacePull(FRAGMENT_SHADER),
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uNow: { value: 0 } }]),
    fog: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  // After the merge, which copies: this is the one shared with every wet surface.
  material.uniforms.uWetness = WET_UNIFORMS.uWetness;
  return material;
}

const ramp = (from: number, to: number, value: number) => THREE.MathUtils.smoothstep(value, from, to);

export function createTireTracks(): TireTracks {
  const geometry = new THREE.BufferGeometry();
  const attribute = (size: number) => new THREE.BufferAttribute(new Float32Array(TRACK_POOL * 4 * size), size)
    .setUsage(THREE.DynamicDrawUsage);
  const position = attribute(3);
  const track = attribute(3);
  const mark = attribute(2);
  geometry.setAttribute('position', position);
  geometry.setAttribute('aTrack', track);
  geometry.setAttribute('aMark', mark);
  const index = new Uint16Array(TRACK_POOL * 6);
  for (let quad = 0; quad < TRACK_POOL; quad += 1) {
    const a = quad * 4;
    index.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], quad * 6);
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.setDrawRange(0, 0);

  const mesh = new THREE.Mesh(geometry, createMaterial());
  mesh.name = 'game:tire-tracks';
  // Laid wherever anyone has driven, and moving every tick: its bounds are the world's.
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.raycast = () => {};
  mesh.visible = false;
  // After the roads, which blend and write no depth, and under the shadows and lights on them.
  mesh.renderOrder = LAMP_HALO_RENDER_ORDER - 0.75;

  const trails = new WeakMap<Wheel, Trail>();
  let laid = 0;
  let sent = 0;
  let newest = Number.NEGATIVE_INFINITY;
  const left = new THREE.Vector3();
  const right = new THREE.Vector3();

  const corner = (at: number, point: THREE.Vector3, side: number, along: number, born: number, soft: number, rubber: number) => {
    position.setXYZ(at, point.x, point.y, point.z);
    track.setXYZ(at, side, along, born);
    mark.setXY(at, soft, rubber);
  };

  /** One wheel, whose own line shows by `ownLine` (OWN_LINE_FROM). `share` is the weight it
   * carries at rest, N: one a corner or a hard start has nearly lifted spins but rubs off little. */
  const layWheel = (wheel: Wheel, share: number, ownLine: number, ground: TrackGround, now: number) => {
    let trail = trails.get(wheel);
    if (!trail) {
      trail = {
        open: false, x: 0, z: 0, left: new THREE.Vector3(), right: new THREE.Vector3(), joined: false,
        soft: 0, rubber: 0, along: 0, skid: 0,
      };
      trails.set(wheel, trail);
    }
    if (!wheel.grounded || wheel.contactBody !== ground.body) {
      trail.open = false;
      return;
    }
    const { x, z } = wheel.centre;
    const dx = x - trail.x;
    const dz = z - trail.z;
    const moved = Math.hypot(dx, dz);
    if (!trail.open || moved > MAX_GAP) {
      Object.assign(trail, { open: true, x, z, joined: false, soft: 0, rubber: 0, skid: 0 });
      return;
    }
    trail.skid = Math.max(trail.skid, wheel.skid * Math.min(1, wheel.load / share));
    if (moved < TRACK_STEP) return;

    // Under the hub, not at the contact, which moves to the front of the tyre on a rise.
    const groundY = ground.heightAt(x, z, wheel.contactPoint.y + 0.5);
    const softness = ground.softnessAt(x, z, groundY);
    const soft = softness === null ? 0 : softness * Math.max(ownLine, trail.skid);
    const rubber = softness === null ? 0 : (1 - softness) * ramp(SKID_FROM, SKID_FULL, trail.skid);
    const half = THREE.MathUtils.clamp(wheel.spec.radius * WIDTH_PER_RADIUS, MIN_WIDTH, MAX_WIDTH) / 2;
    const sideX = (-dz / moved) * half;
    const sideZ = (dx / moved) * half;
    // Tipped with the ground across the tyre, or a bank buries one edge of it.
    const normal = wheel.contactNormal;
    const tip = normal.y > 0.3 ? -(normal.x * sideX + normal.z * sideZ) / normal.y : 0;
    left.set(x + sideX, groundY + LIFT + tip, z + sideZ);
    right.set(x - sideX, groundY + LIFT - tip, z - sideZ);

    if (trail.joined && Math.max(soft, rubber, trail.soft, trail.rubber) >= LEAST_STRENGTH) {
      const at = (laid % TRACK_POOL) * 4;
      const from = trail.along;
      const to = from + moved;
      corner(at, trail.left, -1, from, now, trail.soft, trail.rubber);
      corner(at + 1, trail.right, 1, from, now, trail.soft, trail.rubber);
      corner(at + 2, left, -1, to, now, soft, rubber);
      corner(at + 3, right, 1, to, now, soft, rubber);
      laid += 1;
      newest = now;
    }
    trail.left.copy(left);
    trail.right.copy(right);
    trail.along = (trail.along + moved) % ALONG_WRAP;
    Object.assign(trail, { x, z, joined: true, soft, rubber, skid: 0 });
  };

  return {
    mesh,
    lay(gear, ground, now) {
      const { x, z } = gear.chassis.linearVelocity;
      if (x * x + z * z < STANDING_SPEED * STANDING_SPEED) return;
      const forward = gear.forwardSpeed() >= 0;
      let steer = 0;
      for (const wheel of gear.wheels) steer = Math.max(steer, Math.abs(wheel.steer));
      const ownLine = ramp(OWN_LINE_FROM, OWN_LINE_FULL, steer);
      const share = GRAVITY / (gear.chassis.invMass * gear.wheels.length);
      for (const wheel of gear.wheels) {
        const leads = wheel.spec.connection.z > 0 === forward;
        layWheel(wheel, share, leads ? ownLine : 1, ground, now);
      }
    },
    update(now) {
      mesh.visible = laid > 0 && now - newest < TRACK_LIFE;
      if (!mesh.visible) return;
      mesh.material.uniforms.uNow.value = now;
      if (sent === laid) return;
      const count = Math.min(laid - sent, TRACK_POOL);
      const first = (laid - count) % TRACK_POOL;
      const runs = first + count <= TRACK_POOL
        ? [[first, count]]
        : [[first, TRACK_POOL - first], [0, first + count - TRACK_POOL]];
      for (const buffer of [position, track, mark]) {
        for (const [start, length] of runs) {
          buffer.addUpdateRange(start * 4 * buffer.itemSize, length * 4 * buffer.itemSize);
        }
        buffer.needsUpdate = true;
      }
      geometry.setDrawRange(0, Math.min(laid, TRACK_POOL) * 6);
      sent = laid;
    },
    reground(before, after, since) {
      let moved = false;
      for (let at = 0; at < Math.min(laid, TRACK_POOL) * 4; at += 1) {
        const born = track.getZ(at);
        // Laid on the new ground, or faded and never drawn again.
        if (born > since || newest - born >= TRACK_LIFE) continue;
        const x = position.getX(at);
        const z = position.getZ(at);
        const from = before(x, z);
        const by = after(x, z) - from;
        if (by === 0 || Math.abs(position.getY(at) - from) > ON_TERRAIN) continue;
        position.setY(at, position.getY(at) + by);
        moved = true;
      }
      if (!moved) return;
      // All of it, whatever has yet to be sent.
      position.clearUpdateRanges();
      position.addUpdateRange(0, position.array.length);
      position.needsUpdate = true;
    },
    laid: () => laid,
    dispose() {
      geometry.dispose();
      mesh.material.dispose();
    },
  };
}
