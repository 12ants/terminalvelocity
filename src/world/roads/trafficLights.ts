/**
 * Traffic lights: what colour each head is showing right now, and the instanced geometry that
 * draws them. Where they stand is crossingSignals.ts's.
 *
 * The cycle is pure arithmetic over a shared clock (resolveSignalAspect) rather than per
 * junction state, so nothing has to be ticked, nothing drifts, and a junction that was
 * off screen for a minute shows the right aspect the instant it comes back.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { withGroundSurfacePull } from '@/world/render/depthBias';
import type { LocalPoint } from '@/world/types';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { LAMP_HALO_MIN_SCREEN, LAMP_HALO_RENDER_ORDER } from '@/world/props/lampHalos';
import type { LampLightSource } from '@/world/props/lampLightMap';
import type { StopLine } from './roadMarkings';
import { wrapAngle } from '@/world/angle';

type SignalAspect = 'red' | 'amber' | 'green';

/** One mast on a crossing's refuge island, with a head for each direction of traffic. */
export interface TrafficSignal {
  /** Stable prop id matching registerWorldProps.ts, assigned when the street layer finalizes signals. */
  id?: string;
  x: number;
  z: number;
  /** Height of the surface the mast stands on — see BusStopPlacement's own `y`. */
  y?: number;
  /** Yaw of the front head, along the street; the other faces back the other way. */
  yaw: number;
  /** At a junction, which of its two opposed phases this street runs in: exactly half a
   * cycle apart, which is what makes crossing traffic red while this street is green.
   * Absent at a crossing on its own, which runs its own cycle. */
  group?: 0 | 1;
  /** Seconds this junction's cycle is shifted by, so neighbouring junctions don't all
   * change together. Derived from position, so it is stable across rebuilds. */
  offsetSeconds: number;
  /** The lines traffic waits at for it, one for each approach it controls. */
  stops: readonly StopLine[];
}

/** One pedestrian red/green head on a crossing's refuge island. */
export interface PedestrianSignal {
  id?: string;
  x: number;
  z: number;
  y?: number;
  /** Yaw facing across the carriageway toward waiting walkers on the opposite kerb. */
  yaw: number;
  offsetSeconds: number;
  /** At a signalled junction, the vehicle phase this crossing walks with: the traffic
   * running alongside it, never the traffic it crosses. Absent at a mid-block crossing,
   * which runs its own cycle (resolvePedestrianAspect). */
  junctionGroup?: 0 | 1;
}

export type PedestrianAspect = 'red' | 'green';

export const SIGNAL_GREEN_SECONDS = 12;
export const SIGNAL_AMBER_SECONDS = 3;
/** Both directions red between phases — the gap that makes a junction readable rather
 * than a straight swap from one green to the other. */
const SIGNAL_ALL_RED_SECONDS = 2;
const HALF_CYCLE = SIGNAL_GREEN_SECONDS + SIGNAL_AMBER_SECONDS + SIGNAL_ALL_RED_SECONDS;
export const SIGNAL_CYCLE_SECONDS = HALF_CYCLE * 2;

/** Mid-block zebra crossing cycle, summing to SIGNAL_CYCLE_SECONDS (34 s):
 * vehicles run 18 s green + 3 s amber + 2 s all-red before walkers get 8 s green,
 * followed by a 3 s all-red clearance gap before vehicles start again. */
export const CROSSING_VEHICLE_GREEN_SECONDS = 18;
export const CROSSING_VEHICLE_AMBER_SECONDS = 3;
export const CROSSING_ALL_RED_BEFORE_WALK = 2;
export const CROSSING_WALK_SECONDS = 8;
export const CROSSING_CLEARANCE_SECONDS = 3;

function crossingCyclePhase(offsetSeconds: number, timeSeconds: number): number {
  const shifted = timeSeconds + offsetSeconds;
  return ((shifted % SIGNAL_CYCLE_SECONDS) + SIGNAL_CYCLE_SECONDS) % SIGNAL_CYCLE_SECONDS;
}

/** What a head shows, the aspect it showed before, and how many seconds ago it changed:
 * what the light it casts fades by. As much a function of the clock as the aspect. */
interface AspectTiming<T extends string> {
  aspect: T;
  previous: T;
  age: number;
}

const groupPhase = (offsetSeconds: number, group: 0 | 1, timeSeconds: number) => {
  const shifted = timeSeconds + offsetSeconds - group * HALF_CYCLE;
  return ((shifted % SIGNAL_CYCLE_SECONDS) + SIGNAL_CYCLE_SECONDS) % SIGNAL_CYCLE_SECONDS;
};

/** Green, then amber, then red to the end of the cycle, from a phase in it. */
function vehicleTiming(phase: number, green: number, amber: number): AspectTiming<SignalAspect> {
  if (phase < green) return { aspect: 'green', previous: 'red', age: phase };
  if (phase < green + amber) return { aspect: 'amber', previous: 'green', age: phase - green };
  return { aspect: 'red', previous: 'amber', age: phase - green - amber };
}

function signalAspectTiming(signal: TrafficSignal, timeSeconds: number): AspectTiming<SignalAspect> {
  return signal.group === undefined
    ? vehicleTiming(crossingCyclePhase(signal.offsetSeconds, timeSeconds), CROSSING_VEHICLE_GREEN_SECONDS, CROSSING_VEHICLE_AMBER_SECONDS)
    : vehicleTiming(groupPhase(signal.offsetSeconds, signal.group, timeSeconds), SIGNAL_GREEN_SECONDS, SIGNAL_AMBER_SECONDS);
}

/**
 * What one head is showing at `timeSeconds`. Total function of the clock: no state, no
 * accumulation, and the same answer on every machine at the same time.
 */
export function resolveSignalAspect(signal: TrafficSignal, timeSeconds: number): SignalAspect {
  return signalAspectTiming(signal, timeSeconds).aspect;
}

/** How long walkers get at a junction, from the start of the green they walk with. Short
 * of the whole green, so the crossing is red again for the rest of it and the amber, and
 * the last walker off the kerb is across before the crossed traffic is let go. */
export const JUNCTION_WALK_SECONDS = 8;

/** What a pedestrian head is showing at `timeSeconds`. Pure clock function. At a
 * mid-block crossing, red whenever vehicles have green or amber plus both all-red gaps; at
 * a junction, green for the first JUNCTION_WALK_SECONDS of the phase it walks with, so
 * never while the traffic it crosses has anything but red. */
export function resolvePedestrianAspect(
  signal: Pick<PedestrianSignal, 'offsetSeconds' | 'junctionGroup'>,
  timeSeconds: number,
): PedestrianAspect {
  return pedestrianAspectTiming(signal, timeSeconds).aspect;
}

const CROSSING_WALK_START = CROSSING_VEHICLE_GREEN_SECONDS + CROSSING_VEHICLE_AMBER_SECONDS + CROSSING_ALL_RED_BEFORE_WALK;

function pedestrianAspectTiming(
  signal: Pick<PedestrianSignal, 'offsetSeconds' | 'junctionGroup'>,
  timeSeconds: number,
): AspectTiming<PedestrianAspect> {
  const [phase, walkStart, walk] = signal.junctionGroup !== undefined
    ? [groupPhase(signal.offsetSeconds, signal.junctionGroup, timeSeconds), 0, JUNCTION_WALK_SECONDS]
    : [crossingCyclePhase(signal.offsetSeconds, timeSeconds), CROSSING_WALK_START, CROSSING_WALK_SECONDS];
  if (phase >= walkStart && phase < walkStart + walk) return { aspect: 'green', previous: 'red', age: phase - walkStart };
  const sinceWalk = phase - walkStart - walk;
  return { aspect: 'red', previous: 'green', age: sinceWalk >= 0 ? sinceWalk : sinceWalk + SIGNAL_CYCLE_SECONDS };
}

/** A stop line on a route, how far along it, and the light traffic waits for there. */
export interface RouteSignalStop {
  traveledMeters: number;
  signal: TrafficSignal;
}

/** How close to a stop line a route leg must run, and how closely their headings must agree,
 * for the route to be the traffic that waits at it. The route follows the street's own
 * centreline, where the line is measured from, so a few metres is only for its smoothing. */
const ROUTE_STOP_TOLERANCE = 5;
const ROUTE_STOP_AXIS_TOLERANCE = 0.4;

/** Every stop line `path` comes up to, in the order it reaches them. A line only takes the
 * leg heading its own way: the other direction's lies on the crossing's far side. */
export function findRouteSignalStops(path: LocalPoint[], signals: readonly TrafficSignal[]): RouteSignalStop[] {
  if (path.length < 2 || !signals.length) return [];
  const stops: RouteSignalStop[] = [];
  const matched = new Set<StopLine>();
  let cumulative = 0;
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const legLength = Math.hypot(dx, dz);
    if (legLength > 0) {
      const heading = Math.atan2(dx, dz);
      for (const signal of signals) {
        for (const line of signal.stops) {
          if (matched.has(line)) continue;
          if (Math.abs(wrapAngle(Math.atan2(line.dirX, line.dirZ) - heading)) > ROUTE_STOP_AXIS_TOLERANCE) continue;
          const t = Math.min(1, Math.max(0, ((line.x - from.x) * dx + (line.z - from.z) * dz) / (legLength * legLength)));
          if (Math.hypot(line.x - from.x - dx * t, line.z - from.z - dz * t) > ROUTE_STOP_TOLERANCE) continue;
          matched.add(line);
          stops.push({ traveledMeters: cumulative + t * legLength, signal });
        }
      }
    }
    cumulative += legLength;
  }
  return stops.sort((a, b) => a.traveledMeters - b.traveledMeters);
}

/**
 * The nearest ahead-of-`traveledMeters` stop that isn't currently green, or null if
 * everything ahead is clear. Stops still green are skipped rather than stopping the
 * search, so a green junction followed by a red one correctly blocks on the red one.
 */
export function nextBlockingSignalStop(
  stops: RouteSignalStop[],
  traveledMeters: number,
  timeSeconds: number,
): RouteSignalStop | null {
  for (const stop of stops) {
    if (stop.traveledMeters < traveledMeters - 0.5) continue;
    if (resolveSignalAspect(stop.signal, timeSeconds) === 'green') continue;
    return stop;
  }
  return null;
}

/** A built batch of signals plus the calls that drive them. */
export interface TrafficLightBatch {
  group: THREE.Group;
  /** Repaints only the heads whose aspect actually changed since the last call, so the
   * steady state costs one comparison per head and no GPU traffic at all. `onChange` is
   * told of each mast whose colour is another than it last was, for the light it casts
   * (lampLightMap.ts). */
  update(timeSeconds: number, onChange?: (signal: TrafficSignal) => void): void;
  /** Brings the lit lenses, their glow and the light they throw up at dusk (0..1). */
  setNight(nightFactor: number): void;
  /** Switches one signal head on or off when knocked over. */
  setLit(index: number, lit: boolean): void;
}

const POLE_HEIGHT = 3.6;
/** The pavement a signal mast takes (pavementOccupancy.ts): the pole, the head's housing
 * hung off it, and a pedestrian at the push button. */
export const SIGNAL_FOOTPRINT = 0.4;
/** How tall a signal mast stands, for a scattered tree's crown to keep clear of. */
export const SIGNAL_TOP = POLE_HEIGHT;
/** Lamp centres, top to bottom; the housing is centred on the middle one, so the top
 * and bottom lenses sit the same distance in from its ends. */
const LAMP_HEIGHTS = [3.62, 3.24, 2.86] as const;
const HOUSING_Y = LAMP_HEIGHTS[1];
const LENS_RADIUS = 0.11;
/** The head hangs this far in front of the pole's axis on two brackets, so the pole is
 * behind its backplate rather than through the middle of its housing. */
const HEAD_FORWARD = 0.2;
const HEAD_SPEC: SignalHeadSpec = { width: 0.36, height: 1.12, depth: 0.24, lampYs: LAMP_HEIGHTS.map((y) => y - HOUSING_Y), lensRadius: LENS_RADIUS, plateMargin: 0.13 };
const ASPECT_ORDER: readonly SignalAspect[] = ['red', 'amber', 'green'];
const LIT_COLORS = [0xff2d1c, 0xffab1f, 0x2bff62] as const;
/** An unlit lens is not black — it is a dark, slightly coloured piece of glass, and
 * painting it black makes a signal head read as having only one lamp. */
const DARK_COLORS = [0x2a0d0a, 0x2a1d08, 0x0a2a14] as const;
/** How far past white the lit lens runs at full night, so tone mapping blows its core out
 * the way a signal seen in the dark is: by day it is a coloured lamp in sunlight, at night
 * the brightest point at the junction. */
const LENS_NIGHT_BOOST = 2.6;
/** The glow round a lit lens at night, metres, held to the lamps' minimum size on screen
 * far off (LAMP_HALO_MIN_SCREEN) so a junction down a long road still shows its colour. */
const SIGNAL_HALO_RADIUS = 0.8;
/** How far the glow is drawn toward the camera from the lens, so the lens's hood does not
 * hide its own core. */
const SIGNAL_HALO_CLEARANCE = 0.25;
/** Where on the road a head's light is aimed, out from the mast (lampLightRig.ts). */
const SIGNAL_LIGHT_REACH = 5;
/** A walk signal's light: a small round pool at the kerb in front of it. */
const PED_POOL_RADIUS = 1.6;
const PED_POOL_REACH = 0.9;
const PED_POOL_INTENSITY = 0.45;
/** Clear of the ground and the road ribbons (which write no depth, and so do not hide it). */
const SIGNAL_POOL_LIFT = 0.08;
const SIGNAL_POOL_INTENSITY = 0.65;
/** How long the cast light takes to cross from one colour to the next. The lens itself
 * switches at once, as an LED head does; the light it throws on wet asphalt and on its
 * own housing settles over a moment, which is what reads as light rather than paint. */
export const SIGNAL_LIGHT_FADE_SECONDS = 0.35;

/** 0 at the change, 1 once the fade is over, eased. */
function fadeIn(age: number): number {
  const t = Math.min(1, Math.max(0, age / SIGNAL_LIGHT_FADE_SECONDS));
  return t * t * (3 - 2 * t);
}

const SIGNAL_LIT: Record<SignalAspect, THREE.Color> = {
  red: new THREE.Color(LIT_COLORS[0]),
  amber: new THREE.Color(LIT_COLORS[1]),
  green: new THREE.Color(LIT_COLORS[2]),
};

/**
 * The colour of the light a head casts at `timeSeconds`, into `target`: the aspect's,
 * crossed from the one before over SIGNAL_LIGHT_FADE_SECONDS: what the real light in the
 * nearest heads (lampLightRig.ts) shows.
 */
export function signalLightColor(signal: TrafficSignal, timeSeconds: number, target: THREE.Color): THREE.Color {
  const timing = signalAspectTiming(signal, timeSeconds);
  return target.copy(SIGNAL_LIT[timing.previous]).lerp(SIGNAL_LIT[timing.aspect], fadeIn(timing.age));
}

/** A traffic light throws the colour it shows round its mast as a board does, longer along
 * the street, which its two heads face, than across it. */
export const SIGNAL_SPILL_RADIUS = 11;
const SIGNAL_SPILL_ACROSS = 7;
const SIGNAL_SPILL_INTENSITY = 0.9;
/** The light a traffic light casts at `timeSeconds`, in the units of the lamp light map
 * (lampLightMap.ts). */
export function trafficSignalSpill(signal: TrafficSignal, timeSeconds: number): { r: number; g: number; b: number } {
  // Without the fade: the map changes once a change.
  const { r, g, b } = SIGNAL_LIT[resolveSignalAspect(signal, timeSeconds)];
  return { r: r * SIGNAL_SPILL_INTENSITY, g: g * SIGNAL_SPILL_INTENSITY, b: b * SIGNAL_SPILL_INTENSITY };
}

/** A pool round each traffic light, in the colour it shows at `timeSeconds`; the binding's
 * `recolor` changes it when the light does. */
export function trafficSignalSpillSources(signals: readonly TrafficSignal[], timeSeconds: number): LampLightSource[] {
  return signals.map((signal) => ({
    ...(signal.id ? { id: signal.id } : {}),
    x: signal.x,
    z: signal.z,
    y: signal.y ?? 0,
    radius: SIGNAL_SPILL_RADIUS,
    oval: { x: Math.sin(signal.yaw), z: Math.cos(signal.yaw), across: SIGNAL_SPILL_ACROSS },
    ...trafficSignalSpill(signal, timeSeconds),
  }));
}

/** Where the light of a mast's front head (`side` 1) or the one on its back (-1) comes from:
 * the middle of its face, a hand's breadth out in front of it so its own housing never
 * shades what it lights. */
export function signalLightPosition(signal: TrafficSignal, side: number): { x: number; y: number; z: number } {
  const out = (HEAD_FORWARD + HEAD_SPEC.depth / 2 + 0.25) * side;
  return {
    x: signal.x + Math.sin(signal.yaw) * out,
    y: (signal.y ?? 0) + HOUSING_Y,
    z: signal.z + Math.cos(signal.yaw) * out,
  };
}

/** Where on the ground that light is aimed: out over the lane it faces. */
export function signalLightAim(signal: TrafficSignal, side: number): { x: number; y: number; z: number } {
  return {
    x: signal.x + Math.sin(signal.yaw) * SIGNAL_LIGHT_REACH * side,
    y: signal.y ?? 0,
    z: signal.z + Math.cos(signal.yaw) * SIGNAL_LIGHT_REACH * side,
  };
}

const signalFloat = (value: number) => value.toFixed(4);

const SIGNAL_HALO_VERTEX_SHADER = `
  attribute float aLit;
  uniform float uRadius;
  uniform float uMinScreen;
  varying vec2 vHaloUv;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float viewDistance = max(-mvPosition.z, 0.001);
    // An unlit lens has no glow: its quad collapses to nothing.
    float radius = max(uRadius, uMinScreen * viewDistance / projectionMatrix[1][1]) * aLit;
    mvPosition.z += ${signalFloat(SIGNAL_HALO_CLEARANCE)};
    mvPosition.xy += position.xy * 2.0 * radius;
    vHaloUv = position.xy * 2.0;
    vFogDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

const SIGNAL_HALO_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uNight;
  uniform float fogDensity;
  varying vec2 vHaloUv;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    float r2 = dot(vHaloUv, vHaloUv);
    // The lamps' halo shape (lampHalos.ts): a soft skirt under a hot core, to zero at the rim.
    float glow = (exp(-r2 * 5.0) * 0.6 + exp(-r2 * 34.0)) * max(1.0 - r2, 0.0);
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(uColor * (glow * uNight * transmit), 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SIGNAL_POOL_VERTEX_SHADER = `
  attribute vec3 aPoolColor;
  varying vec2 vPoolUv;
  varying vec3 vPoolColor;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vPoolUv = position.xy * 2.0;
    vPoolColor = aPoolColor;
    #include <begin_vertex>
    #include <project_vertex>
    vFogDepth = -mvPosition.z;
    #include <logdepthbuf_vertex>
  }
`;

const SIGNAL_POOL_FRAGMENT_SHADER = `
  uniform float uNight;
  uniform float fogDensity;
  varying vec2 vPoolUv;
  varying vec3 vPoolColor;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    float r2 = dot(vPoolUv, vPoolUv);
    float pool = exp(-r2 * 3.0) * max(1.0 - r2, 0.0);
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(vPoolColor * (pool * ${signalFloat(SIGNAL_POOL_INTENSITY)} * uNight * transmit), 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Light adds onto what is behind it and hides nothing; drawn after the roads (see
 * LAMP_HALO_RENDER_ORDER), and not there at all by day. */
function signalLightMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uNight: { value: 0 }, ...uniforms }]),
    fog: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
}

function signalLightMesh(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial, count: number, name: string) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = LAMP_HALO_RENDER_ORDER;
  // Light is not a thing to click on.
  mesh.raycast = () => {};
  mesh.visible = false;
  return mesh;
}

/** The shape of one signal head, measured from its housing's centre, +z toward the
 * traffic it faces. */
interface SignalHeadSpec {
  width: number;
  height: number;
  depth: number;
  /** Lens centres, up from the housing's centre. */
  lampYs: readonly number[];
  lensRadius: number;
  /** How far the backplate reaches past the housing on every side. */
  plateMargin: number;
}

const HEAD_DARK = new THREE.Color(0x1b1e20);
/** The backplate's border: the light frame that makes a head readable against a bright
 * sky or a dark facade, which a black box on a black plate is not. */
const HEAD_BORDER = new THREE.Color(0xd8d4c8);

function painted(geometry: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) colors.set([color.r, color.g, color.b], index * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Housing, backplate and its border, a hood over each lens and the two brackets back to
 * the pole, as one geometry painted by vertex colour: one instance and one draw for the
 * whole head, where a part per mesh would be a draw call per part for every batch.
 */
function buildSignalHeadGeometry(spec: SignalHeadSpec, forward: number): THREE.BufferGeometry {
  const { width, height, depth, lampYs, lensRadius, plateMargin } = spec;
  const parts: THREE.BufferGeometry[] = [painted(new THREE.BoxGeometry(width, height, depth), HEAD_DARK)];
  const plate = new THREE.BoxGeometry(width + plateMargin * 2, height + plateMargin * 2, 0.02);
  plate.translate(0, 0, -depth / 2 - 0.01);
  parts.push(painted(plate, HEAD_DARK));
  // Behind the plate and a little larger, so from the front it shows only as a rim.
  const border = new THREE.BoxGeometry(width + plateMargin * 2 + 0.07, height + plateMargin * 2 + 0.07, 0.015);
  border.translate(0, 0, -depth / 2 - 0.0275);
  parts.push(painted(border, HEAD_BORDER));
  // And dark again behind that: the rim is painted on the face the traffic sees, and the
  // back of a plate is plain metal, not a light board seen from behind.
  const back = new THREE.BoxGeometry(width + plateMargin * 2 + 0.07, height + plateMargin * 2 + 0.07, 0.01);
  back.translate(0, 0, -depth / 2 - 0.04);
  parts.push(painted(back, HEAD_DARK));
  const hoodLength = lensRadius * 1.3;
  for (const y of lampYs) {
    // The upper half of an open tube, which is what a real hood is: it keeps the sun off
    // the lens from above and leaves it open to a driver below.
    const hood = new THREE.CylinderGeometry(lensRadius + 0.025, lensRadius + 0.025, hoodLength, 8, 1, true, Math.PI / 2, Math.PI);
    hood.rotateX(Math.PI / 2);
    hood.translate(0, y, depth / 2 + hoodLength / 2);
    parts.push(painted(hood, HEAD_DARK));
  }
  const plateBack = -depth / 2 - 0.045;
  const bracketLength = forward + plateBack;
  if (bracketLength > 0.01) {
    for (const y of [height / 2 - 0.12, -height / 2 + 0.12]) {
      const bracket = new THREE.BoxGeometry(0.06, 0.07, bracketLength);
      bracket.translate(0, y, plateBack - bracketLength / 2);
      parts.push(painted(bracket, HEAD_DARK));
    }
  }
  const merged = mergeGeometries(parts.map((part) => part.toNonIndexed()));
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('signal head parts did not merge');
  return merged;
}

/** How far the lit lens's light reaches over its own hood and housing face, metres, and
 * how bright it is there by day (it is what reads at night). */
const HEAD_GLOW_RADIUS = 0.14;
const HEAD_GLOW_DAY = 0.12;
const HEAD_GLOW_STRENGTH = 1.1;

/**
 * Hoods are open tubes, seen from inside as often as from out. The lit lens lights the
 * inside of its hood and the face round it, from a per-head attribute (`aHeadGlow`: the
 * colour, and which lens, as its height in the head): a few lines in the standard
 * material's emissive term rather than a light, which would be a light per head.
 */
function signalHeadMaterial(geometry: THREE.BufferGeometry, count: number, faceZ: number): {
  material: THREE.MeshStandardMaterial;
  glow: THREE.InstancedBufferAttribute;
  night: THREE.IUniform<number>;
} {
  const glow = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
  geometry.setAttribute('aHeadGlow', glow);
  const night: THREE.IUniform<number> = { value: 0 };
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHeadNight = night;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aHeadGlow;\nvarying vec4 vHeadGlow;\nvarying vec3 vHeadLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeadGlow = aHeadGlow;\nvHeadLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uHeadNight;\nvarying vec4 vHeadGlow;\nvarying vec3 vHeadLocal;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec3 fromLens = vHeadLocal - vec3(0.0, vHeadGlow.w, ${signalFloat(faceZ)});
          // Only what the lens shines on: the housing's face (front-facing, in its plane)
          // and the inside of the hood (the open tube's back faces, out in front of it).
          // Not the housing's sides, nor the hood's outside, which the lens is behind.
          float lit = gl_FrontFacing
            ? step(abs(vHeadLocal.z - ${signalFloat(faceZ)}), 0.006)
            : step(${signalFloat(faceZ)} - 0.006, vHeadLocal.z);
          float lensGlow = lit * exp(-dot(fromLens, fromLens) / ${signalFloat(HEAD_GLOW_RADIUS * HEAD_GLOW_RADIUS)});
          totalEmissiveRadiance += vHeadGlow.rgb * lensGlow * mix(${signalFloat(HEAD_GLOW_DAY)}, 1.0, uHeadNight) * ${signalFloat(HEAD_GLOW_STRENGTH)};
        }`);
  };
  material.customProgramCacheKey = () => 'signal-head-glow';
  return { material, glow, night };
}

/** A flat lens just proud of the housing's face, under its hood: a disc rather than a
 * sphere, a tenth of the triangles and the shape a signal lens is. */
function lensGeometry(radius: number): THREE.BufferGeometry {
  return new THREE.CircleGeometry(radius, 14);
}

/** Heads per mast: one for each direction of traffic either side of its island. */
const HEADS_PER_SIGNAL = 2;

export function createTrafficLights(signals: TrafficSignal[]): TrafficLightBatch {
  const group = new THREE.Group();
  group.name = 'world:traffic-lights';
  if (!signals.length) return { group, update: () => {}, setNight: () => {}, setLit: () => {} };

  const poleGeometry = new THREE.CylinderGeometry(0.07, 0.1, POLE_HEIGHT, 6);
  poleGeometry.translate(0, POLE_HEIGHT / 2, 0);
  const metal = new THREE.MeshStandardMaterial({ color: 0x23272a, roughness: 0.55, metalness: 0.4 });
  const poles = new THREE.InstancedMesh(poleGeometry, metal, signals.length);
  poles.name = 'world:traffic-lights:poles';
  poles.castShadow = true;
  poles.receiveShadow = true;

  const headCount = signals.length * HEADS_PER_SIGNAL;
  const headGeometry = buildSignalHeadGeometry(HEAD_SPEC, HEAD_FORWARD);
  const headLight = signalHeadMaterial(headGeometry, headCount, HEAD_SPEC.depth / 2);
  const housings = new THREE.InstancedMesh(headGeometry, headLight.material, headCount);
  housings.name = 'world:traffic-lights:housings';
  housings.castShadow = true;
  housings.receiveShadow = true;

  // One mesh per lens position rather than per colour, so a head's three lenses are
  // three fixed instances and switching aspect is a colour write, never a rebuild.
  const lensShape = lensGeometry(LENS_RADIUS);
  const lenses = ASPECT_ORDER.map((aspect) => {
    const mesh = new THREE.InstancedMesh(
      lensShape,
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      headCount,
    );
    mesh.name = `world:traffic-lights:${aspect}`;
    // A lens is a light source, not a shadow caster; and at 11cm it would contribute
    // nothing to the shadow map but cost.
    mesh.castShadow = false;
    return mesh;
  });

  // A glow round each lens position, lit for the heads showing it.
  const halos = ASPECT_ORDER.map((aspect, lamp) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(headCount), 1));
    const lit = new THREE.Color(LIT_COLORS[lamp]).multiplyScalar(LENS_NIGHT_BOOST);
    const material = signalLightMaterial(SIGNAL_HALO_VERTEX_SHADER, SIGNAL_HALO_FRAGMENT_SHADER, {
      uColor: { value: lit },
      uRadius: { value: SIGNAL_HALO_RADIUS },
      uMinScreen: { value: LAMP_HALO_MIN_SCREEN },
    });
    return signalLightMesh(geometry, material, headCount, `world:traffic-lights:${aspect}-glow`);
  });
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  // The lens sits on the housing's face, under its hood.
  const lensOut = HEAD_FORWARD + HEAD_SPEC.depth / 2 + 0.004;
  signals.forEach((signal, index) => {
    // Every part is measured up from the surface the mast stands on, not from y=0. A
    // signal at a junction inside a landuse mound used to be planted at the ground plane
    // and stand knee-deep in the bank around it.
    const base = signal.y ?? 0;
    matrix.makeRotationY(signal.yaw);
    matrix.setPosition(signal.x, base, signal.z);
    poles.setMatrixAt(index, matrix);
    for (let face = 0; face < HEADS_PER_SIGNAL; face += 1) {
      const head = index * HEADS_PER_SIGNAL + face;
      const yaw = signal.yaw + face * Math.PI;
      const dirX = Math.sin(yaw);
      const dirZ = Math.cos(yaw);
      matrix.makeRotationY(yaw);
      matrix.setPosition(signal.x + dirX * HEAD_FORWARD, base + HOUSING_Y, signal.z + dirZ * HEAD_FORWARD);
      housings.setMatrixAt(head, matrix);
      LAMP_HEIGHTS.forEach((y, lamp) => {
        matrix.makeRotationY(yaw);
        matrix.setPosition(signal.x + dirX * lensOut, base + y, signal.z + dirZ * lensOut);
        lenses[lamp].setMatrixAt(head, matrix);
        halos[lamp].setMatrixAt(head, matrix);
        lenses[lamp].setColorAt(head, color.setHex(DARK_COLORS[lamp]));
      });
    }
  });
  poles.instanceMatrix.needsUpdate = true;
  housings.instanceMatrix.needsUpdate = true;
  for (const mesh of [...lenses, ...halos]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  const records = signals.map((signal, index) => ({
    id: `runtime:traffic-signal:${index}:${signal.x.toFixed(1)}:${signal.z.toFixed(1)}`,
    category: 'object',
    title: 'Traffic signal',
    source: 'runtime',
    properties: { kind: 'traffic_signals', phase: signal.group === 1 ? 'B' : 'A' },
  } satisfies WorldInspectionRecord));
  poles.userData[INSPECTION_USER_DATA_KEY] = records;
  // Indexed by instance, and the housings hold two heads per mast.
  housings.userData[INSPECTION_USER_DATA_KEY] = records.flatMap((record) => Array<WorldInspectionRecord>(HEADS_PER_SIGNAL).fill(record));

  group.add(poles, housings, ...lenses, ...halos);
  const lensMaterials = lenses.map((mesh) => mesh.material as THREE.MeshBasicMaterial);
  const haloLit = halos.map((mesh) => mesh.geometry.getAttribute('aLit') as THREE.InstancedBufferAttribute);
  const litColors = LIT_COLORS.map((hex) => new THREE.Color(hex));
  const from = new THREE.Color();

  // 255 marks "never painted", 254 marks "extinguished" (knocked over).
  const shown = new Uint8Array(signals.length).fill(255);
  // Whether the cast light has finished its fade into the aspect shown.
  const settled = new Uint8Array(signals.length);
  const disabled = new Uint8Array(signals.length);
  const paintDark = (index: number) => {
    for (let face = 0; face < HEADS_PER_SIGNAL; face += 1) {
      const slot = index * HEADS_PER_SIGNAL + face;
      for (let lamp = 0; lamp < lenses.length; lamp += 1) {
        lenses[lamp].setColorAt(slot, color.setHex(DARK_COLORS[lamp]));
        haloLit[lamp].setX(slot, 0);
      }
      headLight.glow.setXYZW(slot, 0, 0, 0, 0);
    }
  };
  const flush = () => {
    for (const mesh of lenses) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    for (const attribute of haloLit) attribute.needsUpdate = true;
    headLight.glow.needsUpdate = true;
  };
  return {
    group,
    update(timeSeconds, onChange) {
      let touched = false;
      for (let index = 0; index < signals.length; index += 1) {
        if (disabled[index]) {
          if (shown[index] !== 254) {
            shown[index] = 254;
            touched = true;
            paintDark(index);
          }
          continue;
        }
        const timing = signalAspectTiming(signals[index], timeSeconds);
        const aspect = ASPECT_ORDER.indexOf(timing.aspect);
        const changed = shown[index] !== aspect;
        if (!changed && settled[index]) continue;
        touched = true;
        if (changed) onChange?.(signals[index]);
        // A head first painted mid-aspect (a rebuild, a batch coming into range) shows the
        // light it has been showing, not a fade it never made.
        const fade = shown[index] === 255 ? 1 : fadeIn(timing.age);
        shown[index] = aspect;
        settled[index] = fade >= 1 ? 1 : 0;
        from.copy(litColors[ASPECT_ORDER.indexOf(timing.previous)]).lerp(litColors[aspect], fade);
        for (let face = 0; face < HEADS_PER_SIGNAL; face += 1) {
          const slot = index * HEADS_PER_SIGNAL + face;
          if (changed) {
            for (let lamp = 0; lamp < lenses.length; lamp += 1) {
              lenses[lamp].setColorAt(slot, color.setHex(lamp === aspect ? LIT_COLORS[lamp] : DARK_COLORS[lamp]));
              haloLit[lamp].setX(slot, lamp === aspect ? 1 : 0);
            }
          }
          headLight.glow.setXYZW(slot, from.r, from.g, from.b, LAMP_HEIGHTS[aspect] - HOUSING_Y);
        }
      }
      if (touched) flush();
    },
    setNight(nightFactor: number) {
      const night = Math.min(1, Math.max(0, nightFactor));
      const boost = 1 + (LENS_NIGHT_BOOST - 1) * night;
      for (const material of lensMaterials) material.color.setRGB(boost, boost, boost);
      headLight.night.value = night;
      for (const mesh of halos) {
        (mesh.material as THREE.ShaderMaterial).uniforms.uNight.value = night;
        // Nothing to add by day, so nothing drawn.
        mesh.visible = night > 0.02;
      }
    },
    setLit(index: number, isLit: boolean) {
      if (index < 0 || index >= signals.length) return;
      const off = isLit ? 0 : 1;
      if (disabled[index] === off) return;
      disabled[index] = off;
      if (off) {
        shown[index] = 254;
        paintDark(index);
        flush();
      } else {
        shown[index] = 255;
      }
    },
  };
}

const PED_POLE_HEIGHT = 2.6;
export const PEDESTRIAN_SIGNAL_TOP = PED_POLE_HEIGHT;
const PED_LAMP_HEIGHTS = [2.33, 1.97] as const;
const PED_HOUSING_Y = (PED_LAMP_HEIGHTS[0] + PED_LAMP_HEIGHTS[1]) / 2;
const PED_LENS_RADIUS = 0.13;
const PED_HEAD_FORWARD = 0.14;
const PED_HEAD_SPEC: SignalHeadSpec = {
  width: 0.32, height: 0.72, depth: 0.2, lampYs: PED_LAMP_HEIGHTS.map((y) => y - PED_HOUSING_Y), lensRadius: PED_LENS_RADIUS, plateMargin: 0.03,
};
const PED_ASPECT_ORDER: readonly PedestrianAspect[] = ['red', 'green'];
const PED_LIT_COLORS = [0xff2d1c, 0x2bff62] as const;
const PED_DARK_COLORS = [0x2a0d0a, 0x0a2a14] as const;
const PED_HALO_RADIUS = 0.55;

export interface PedestrianSignalBatch {
  group: THREE.Group;
  update(timeSeconds: number): void;
  setNight(nightFactor: number): void;
  setLit(index: number, lit: boolean): void;
}

const FIGURE_SIZE = 32;
/** Unlit lens glass round the figure, as a fraction of the lens colour: dim enough that
 * the lit figure reads, not so dark that the lens reads as a hole. */
const FIGURE_GROUND = 0.28;
const figureTextures = new Map<PedestrianAspect, THREE.DataTexture>();

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/**
 * The standing figure (red) or the walking one (green), drawn into the lens as a
 * brightness mask the lens colour multiplies: a figure on a walk signal is what tells it
 * from a vehicle head at a glance. Rasterised from strokes in code rather than a canvas,
 * which a worker or a test has none of, and shared by every batch for the page's life.
 */
function pedestrianFigure(aspect: PedestrianAspect): THREE.DataTexture {
  const cached = figureTextures.get(aspect);
  if (cached) return cached;
  // Strokes on a 32-pixel lens, y up (a DataTexture's first row is its bottom).
  const strokes: Array<[number, number, number, number]> = aspect === 'green'
    ? [[16, 21, 14.5, 13], [14.5, 13, 10, 5], [14.5, 13, 19.5, 5.5], [16, 19.5, 11, 15], [16, 19.5, 21, 16.5]]
    : [[16, 21, 16, 12], [15, 12, 14.5, 4], [17, 12, 17.5, 4], [15, 20, 13.5, 12.5], [17, 20, 18.5, 12.5]];
  const head = aspect === 'green' ? [16.5, 25] : [16, 25];
  const data = new Uint8Array(FIGURE_SIZE * FIGURE_SIZE * 4);
  for (let y = 0; y < FIGURE_SIZE; y += 1) {
    for (let x = 0; x < FIGURE_SIZE; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      let ink = Math.hypot(px - head[0], py - head[1]) - 2.6;
      for (const [ax, ay, bx, by] of strokes) ink = Math.min(ink, distanceToSegment(px, py, ax, ay, bx, by) - 1.3);
      // A pixel's worth of soft edge, so the figure does not shimmer at a distance.
      const cover = Math.min(1, Math.max(0, 0.5 - ink));
      const value = Math.round((FIGURE_GROUND + (1 - FIGURE_GROUND) * cover) * 255);
      data.set([value, value, value, 255], (y * FIGURE_SIZE + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, FIGURE_SIZE, FIGURE_SIZE, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  figureTextures.set(aspect, texture);
  return texture;
}

/** Instanced 2-aspect red/green pedestrian signal heads, at signalised zebra crossings
 * and at both ends of each crossing of a signalled junction. */
export function createPedestrianSignals(signals: readonly PedestrianSignal[]): PedestrianSignalBatch {
  const group = new THREE.Group();
  group.name = 'world:pedestrian-signals';
  if (!signals.length) return { group, update: () => {}, setNight: () => {}, setLit: () => {} };

  const poleGeometry = new THREE.CylinderGeometry(0.055, 0.08, PED_POLE_HEIGHT, 6);
  poleGeometry.translate(0, PED_POLE_HEIGHT / 2, 0);
  const metal = new THREE.MeshStandardMaterial({ color: 0x23272a, roughness: 0.55, metalness: 0.4 });
  const poles = new THREE.InstancedMesh(poleGeometry, metal, signals.length);
  poles.name = 'world:pedestrian-signals:poles';
  poles.castShadow = true;
  poles.receiveShadow = true;

  const headGeometry = buildSignalHeadGeometry(PED_HEAD_SPEC, PED_HEAD_FORWARD);
  const headLight = signalHeadMaterial(headGeometry, signals.length, PED_HEAD_SPEC.depth / 2);
  const housings = new THREE.InstancedMesh(headGeometry, headLight.material, signals.length);
  housings.name = 'world:pedestrian-signals:housings';
  housings.castShadow = true;
  housings.receiveShadow = true;

  const lensShape = lensGeometry(PED_LENS_RADIUS);
  const lenses = PED_ASPECT_ORDER.map((aspect) => {
    const mesh = new THREE.InstancedMesh(
      lensShape,
      new THREE.MeshBasicMaterial({ color: 0xffffff, map: pedestrianFigure(aspect) }),
      signals.length,
    );
    mesh.name = `world:pedestrian-signals:${aspect}`;
    mesh.castShadow = false;
    return mesh;
  });

  const halos = PED_ASPECT_ORDER.map((aspect, lamp) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(signals.length), 1));
    const lit = new THREE.Color(PED_LIT_COLORS[lamp]).multiplyScalar(LENS_NIGHT_BOOST);
    const material = signalLightMaterial(SIGNAL_HALO_VERTEX_SHADER, SIGNAL_HALO_FRAGMENT_SHADER, {
      uColor: { value: lit },
      uRadius: { value: PED_HALO_RADIUS },
      uMinScreen: { value: LAMP_HALO_MIN_SCREEN },
    });
    return signalLightMesh(geometry, material, signals.length, `world:pedestrian-signals:${aspect}-glow`);
  });
  // The figure's colour on the kerb in front of it: a small round pool, not a throw.
  const poolGeometry = new THREE.PlaneGeometry(1, 1);
  poolGeometry.setAttribute('aPoolColor', new THREE.InstancedBufferAttribute(new Float32Array(signals.length * 3), 3));
  const pools = signalLightMesh(
    poolGeometry,
    signalLightMaterial(SIGNAL_POOL_VERTEX_SHADER, withGroundSurfacePull(SIGNAL_POOL_FRAGMENT_SHADER), {}),
    signals.length,
    'world:pedestrian-signals:pools',
  );

  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const poolTurn = new THREE.Quaternion();
  const poolEuler = new THREE.Euler();
  const poolAt = new THREE.Vector3();
  const poolSize = new THREE.Vector3(PED_POOL_RADIUS * 2, PED_POOL_RADIUS * 2, 1);
  signals.forEach((signal, index) => {
    const base = signal.y ?? 0;
    matrix.makeRotationY(signal.yaw);
    matrix.setPosition(signal.x, base, signal.z);
    poles.setMatrixAt(index, matrix);
    const dirX = Math.sin(signal.yaw);
    const dirZ = Math.cos(signal.yaw);
    matrix.setPosition(signal.x + dirX * PED_HEAD_FORWARD, base + PED_HOUSING_Y, signal.z + dirZ * PED_HEAD_FORWARD);
    housings.setMatrixAt(index, matrix);
    const lensOut = PED_HEAD_FORWARD + PED_HEAD_SPEC.depth / 2 + 0.004;
    const outX = dirX * lensOut;
    const outZ = dirZ * lensOut;
    PED_LAMP_HEIGHTS.forEach((y, lamp) => {
      matrix.makeRotationY(signal.yaw);
      matrix.setPosition(signal.x + outX, base + y, signal.z + outZ);
      lenses[lamp].setMatrixAt(index, matrix);
      halos[lamp].setMatrixAt(index, matrix);
      lenses[lamp].setColorAt(index, color.setHex(PED_DARK_COLORS[lamp]));
    });
    poolTurn.setFromEuler(poolEuler.set(-Math.PI / 2, signal.yaw, 0, 'YXZ'));
    poolAt.set(signal.x + dirX * PED_POOL_REACH, base + SIGNAL_POOL_LIFT, signal.z + dirZ * PED_POOL_REACH);
    pools.setMatrixAt(index, matrix.compose(poolAt, poolTurn, poolSize));
  });
  poles.instanceMatrix.needsUpdate = true;
  housings.instanceMatrix.needsUpdate = true;
  for (const mesh of [...lenses, ...halos, pools]) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  const records = signals.map((signal, index) => ({
    id: `runtime:pedestrian-signal:${index}:${signal.x.toFixed(1)}:${signal.z.toFixed(1)}`,
    category: 'object',
    title: 'Pedestrian signal',
    source: 'runtime',
    properties: { kind: 'pedestrian_signals' },
  } satisfies WorldInspectionRecord));
  poles.userData[INSPECTION_USER_DATA_KEY] = records;
  housings.userData[INSPECTION_USER_DATA_KEY] = records;

  group.add(poles, housings, ...lenses, ...halos, pools);
  const lensMaterials = lenses.map((mesh) => mesh.material as THREE.MeshBasicMaterial);
  const haloLit = halos.map((mesh) => mesh.geometry.getAttribute('aLit') as THREE.InstancedBufferAttribute);
  const poolColors = poolGeometry.getAttribute('aPoolColor') as THREE.InstancedBufferAttribute;
  const litColors = PED_LIT_COLORS.map((hex) => new THREE.Color(hex));
  const from = new THREE.Color();
  const shown = new Uint8Array(signals.length).fill(255);
  const settled = new Uint8Array(signals.length);
  const disabled = new Uint8Array(signals.length);
  const paintDark = (index: number) => {
    for (let lamp = 0; lamp < lenses.length; lamp += 1) {
      lenses[lamp].setColorAt(index, color.setHex(PED_DARK_COLORS[lamp]));
      haloLit[lamp].setX(index, 0);
    }
    poolColors.setXYZ(index, 0, 0, 0);
    headLight.glow.setXYZW(index, 0, 0, 0, 0);
  };
  const flush = () => {
    for (const mesh of lenses) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    for (const attribute of haloLit) attribute.needsUpdate = true;
    poolColors.needsUpdate = true;
    headLight.glow.needsUpdate = true;
  };
  return {
    group,
    update(timeSeconds: number) {
      let touched = false;
      for (let index = 0; index < signals.length; index += 1) {
        if (disabled[index]) {
          if (shown[index] !== 254) {
            shown[index] = 254;
            touched = true;
            paintDark(index);
          }
          continue;
        }
        // As the vehicle heads: the figure switches at once, the light it casts fades.
        const timing = pedestrianAspectTiming(signals[index], timeSeconds);
        const aspect = PED_ASPECT_ORDER.indexOf(timing.aspect);
        const changed = shown[index] !== aspect;
        if (!changed && settled[index]) continue;
        touched = true;
        const fade = shown[index] === 255 ? 1 : fadeIn(timing.age);
        shown[index] = aspect;
        settled[index] = fade >= 1 ? 1 : 0;
        if (changed) {
          for (let lamp = 0; lamp < lenses.length; lamp += 1) {
            lenses[lamp].setColorAt(index, color.setHex(lamp === aspect ? PED_LIT_COLORS[lamp] : PED_DARK_COLORS[lamp]));
            haloLit[lamp].setX(index, lamp === aspect ? 1 : 0);
          }
        }
        from.copy(litColors[PED_ASPECT_ORDER.indexOf(timing.previous)]).lerp(litColors[aspect], fade);
        poolColors.setXYZ(index, from.r * PED_POOL_INTENSITY, from.g * PED_POOL_INTENSITY, from.b * PED_POOL_INTENSITY);
        headLight.glow.setXYZW(index, from.r, from.g, from.b, PED_LAMP_HEIGHTS[aspect] - PED_HOUSING_Y);
      }
      if (touched) flush();
    },
    setNight(nightFactor: number) {
      const night = Math.min(1, Math.max(0, nightFactor));
      const boost = 1 + (LENS_NIGHT_BOOST - 1) * night;
      for (const material of lensMaterials) material.color.setRGB(boost, boost, boost);
      headLight.night.value = night;
      for (const mesh of [...halos, pools]) {
        (mesh.material as THREE.ShaderMaterial).uniforms.uNight.value = night;
        mesh.visible = night > 0.02;
      }
    },
    setLit(index: number, isLit: boolean) {
      if (index < 0 || index >= signals.length) return;
      const off = isLit ? 0 : 1;
      if (disabled[index] === off) return;
      disabled[index] = off;
      if (off) {
        shown[index] = 254;
        paintDark(index);
        flush();
      } else {
        shown[index] = 255;
      }
    },
  };
}
