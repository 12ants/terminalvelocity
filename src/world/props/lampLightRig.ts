/**
 * Real lights in the street lamps nearest the player: a few THREE.SpotLights that cast
 * shadows, moved from lamp to lamp as the player goes.
 *
 * Every lamp's pool is baked into the lamp light map (lampLightMap.ts), which is what lets
 * a street of a hundred lamps cost one texture fetch. What the bake cannot do is light
 * what moves, or shade it: a bus under a lamp at night was lit as if the lamp were not
 * there and laid no shadow on the road, and nothing moving in the city ever cast one after
 * dark. These lights add that, on top of the pools, for the handful of lamps close enough
 * for it to show.
 *
 * Three costs:
 * - **A light per fragment.** Every MeshStandardMaterial and the shared road and facade
 *   shaders (dynamicLightsContribution) light by every spot light in the scene, so the
 *   count is fixed and small, and a lamp switched off by day is intensity 0, never
 *   removed one at a time: a change in the number of lights needs another program for
 *   every material. nightLights.ts takes all the spotlights out together by day.
 * - **A shadow pass per light.** Each shadow camera sees only LAMP_SHADOW_LAYER, which the
 *   runtime enables on the bodies that move (the player, the bus, the cars). The city does
 *   not move, so the lamps need not shade it, and a pass over the whole city per lamp
 *   would cost more than the frame has.
 * - **A pop where a lamp changes hands.** Each light fades with its rank: at the distance
 *   of the nearest lamp that has no light it is at nothing, so a lamp takes the light over,
 *   or gives it up, in the dark.
 *
 * The lit "no" boards (noSigns.ts) and the traffic signals' heads (trafficLights.ts) share
 * the same lights rather than adding their own, which would recompile every program and
 * add shadow passes: the four go to whichever lamps, boards or masts are nearest, the masts
 * taking at most MAX_SIGNAL_LIGHTS of them. On a board a light takes the board's colour and shines out from the
 * face on the player's side, so a body passing one is washed in it and shades the pavement.
 */
import * as THREE from 'three';

import { SILHOUETTE_LAYER } from './bodySilhouettes';
import { LAMP_POOL_SHAPE } from './lampLightMap';
import { NO_SIGN_LIGHT_HEIGHT, NO_SIGN_SHAPE, type NoSignPlacement } from './noSigns';
import { lampLensPosition, type LampPlacement } from './streetLights';
import { evaluateLightFlicker, flickerSpecForPosition, flickerSpecForSeed } from '@/world/render/lightFlicker';
import { signalLightAim, signalLightColor, signalLightPosition, type TrafficSignal } from '@/world/roads/trafficLights';

/** The layer the lamp lights' shadow cameras draw. Bodies that move enable it beside the
 * default layer, so the main camera still sees them and the lamps shade only them. */
export const LAMP_SHADOW_LAYER = 3;
/** How many lamps carry a real light. */
const REAL_LAMP_LIGHTS = 4;
/** Past this a lamp gets no light however few there are nearer: its pool is far enough off
 * that a shadow in it is a few pixels. */
const MAX_LIGHT_DISTANCE = 60;
/** Warm sodium-white, a shade warmer than the baked pools so the two read as one lamp. */
const LAMP_LIGHT_COLOR = 0xffc27a;
/** Candela at full night. Added to the baked pool rather than replacing it, so modest. */
const LAMP_LIGHT_INTENSITY = 12;
const LAMP_LIGHT_RANGE = 26;
const LAMP_LIGHT_ANGLE = 1.05;
const LAMP_LIGHT_PENUMBRA = 0.65;
const LAMP_LIGHT_DECAY = 1.6;
const LAMP_SHADOW_MAP = 512;
/** A board's light, three times a lamp's: its face is twelve square metres of light against
 * a lamp's lens, and a body beside one should be washed in its colour from a few metres
 * off, the street round it brightening with it. */
const BOARD_LIGHT_INTENSITY = 36;
const BOARD_LIGHT_RANGE = 20;
/** Wide, as a flat face lights a half-space rather than a cone under a lens. */
const BOARD_LIGHT_ANGLE = 1.3;
const BOARD_LIGHT_PENUMBRA = 0.85;
/** How far out in front of the face, on the ground, the light is aimed. */
const BOARD_LIGHT_AIM = 6;
/**
 * A traffic light's: two thirds of a board's, in the colour it shows (signalLightColor),
 * over the same reach. At a quarter of a board's it was there to measure and not to see: a
 * body waiting at a red should stand in red and lay a shadow back from the mast, which is
 * the moment the crossing reads as lit by its signals.
 */
const SIGNAL_LIGHT_INTENSITY = 24;
const SIGNAL_LIGHT_RANGE = 20;
const SIGNAL_LIGHT_ANGLE = 1.15;
const SIGNAL_LIGHT_PENUMBRA = 0.85;
/** How many of the lights the traffic lights may take. A junction is four masts standing
 * among its lamps: ranked by distance alone, every light in reach of one went to the
 * signals and the street lamps round it stopped shading anything. */
export const MAX_SIGNAL_LIGHTS = 2;

/**
 * Which lamps get a light: the `count` nearest `(x, z)` within MAX_LIGHT_DISTANCE, nearest
 * first, each with the fade it lights at (1 near, 0 at the first lamp left out). Pure.
 */
export function selectLampLights(
  lamps: readonly Pick<LampPlacement, 'x' | 'z'>[],
  x: number,
  z: number,
  count = REAL_LAMP_LIGHTS,
): Array<{ index: number; weight: number }> {
  return selectLights([lamps], x, z, count).map(({ index, weight }) => ({ index, weight }));
}

/**
 * The same over several lists at once (lamps, boards), without joining them every frame:
 * which `group`'s `index`, nearest first, with the fade it lights at. Pure.
 */
export function selectLights(
  groups: ReadonlyArray<readonly { x: number; z: number }[]>,
  x: number,
  z: number,
  count = REAL_LAMP_LIGHTS,
  /** The most lights each group may take, by group; a group not listed has no cap. */
  caps: readonly number[] = [],
): Array<{ group: number; index: number; weight: number }> {
  // Kept as a short sorted list rather than sorting every lamp: a build holds hundreds.
  // Per group, at most as many as it may take plus the one past them, which is where its
  // light runs out if it is the first left out.
  const nearest: Array<{ group: number; index: number; distance: number }> = [];
  groups.forEach((points, group) => {
    const keep = Math.min(count, caps[group] ?? count) + 1;
    const own: Array<{ group: number; index: number; distance: number }> = [];
    for (let index = 0; index < points.length; index += 1) {
      const distance = Math.hypot(points[index].x - x, points[index].z - z);
      if (distance > MAX_LIGHT_DISTANCE) continue;
      if (own.length === keep && distance >= own[keep - 1].distance) continue;
      let at = own.length;
      while (at > 0 && own[at - 1].distance > distance) at -= 1;
      own.splice(at, 0, { group, index, distance });
      if (own.length > keep) own.pop();
    }
    nearest.push(...own);
  });
  nearest.sort((a, b) => a.distance - b.distance);
  // Taken nearest first, a group past its cap passing its turn; where the light runs out
  // is the first one left out that would otherwise have had one, or the reach itself.
  const taken: Array<{ group: number; index: number; distance: number }> = [];
  const perGroup = groups.map(() => 0);
  let cutoff = MAX_LIGHT_DISTANCE;
  for (const candidate of nearest) {
    if (perGroup[candidate.group] >= (caps[candidate.group] ?? Infinity)) continue;
    if (taken.length === count) {
      cutoff = candidate.distance;
      break;
    }
    taken.push(candidate);
    perGroup[candidate.group] += 1;
  }
  const start = cutoff * 0.6;
  return taken.map(({ group, index, distance }) => {
    const t = Math.min(1, Math.max(0, (distance - start) / Math.max(1e-6, cutoff - start)));
    return { group, index, weight: 1 - t * t * (3 - 2 * t) };
  });
}

export interface LampLightRig {
  readonly lights: readonly THREE.SpotLight[];
  /** Adds the lights and their targets to `parent`. */
  attach(parent: THREE.Object3D): void;
  /** Moves the lights onto the lamps and lit boards nearest (x, z). True if any light moved
   * to another lamp, board or traffic light, or to its other face, which the baked shadow map needs
   * to be redrawn for. When `timeSeconds` is given, each light's intensity follows its
   * fixture's flicker curve in lockstep with its mesh and halo. */
  update(
    lamps: readonly LampPlacement[],
    x: number,
    z: number,
    nightFactor: number,
    boards?: readonly NoSignPlacement[],
    timeSeconds?: number,
    /** The signal heads still standing, whose lights take the colour each shows now. */
    signals?: readonly TrafficSignal[],
  ): boolean;
  /** Shadows on or off with the render quality. A change recompiles, like the sun's. */
  setShadows(enabled: boolean): void;
  /** The lamps' shadow maps at this share of their size. Changed, they are gone until the
   * next shadow pass. */
  setShadowMapScale(scale: number): void;
  dispose(): void;
}

export function createLampLightRig(count = REAL_LAMP_LIGHTS): LampLightRig {
  const lights = Array.from({ length: count }, (_, index) => {
    const light = new THREE.SpotLight(
      LAMP_LIGHT_COLOR, 0, LAMP_LIGHT_RANGE, LAMP_LIGHT_ANGLE, LAMP_LIGHT_PENUMBRA, LAMP_LIGHT_DECAY,
    );
    light.name = `world:lamp-light-${index}`;
    light.castShadow = true;
    light.shadow.mapSize.set(LAMP_SHADOW_MAP, LAMP_SHADOW_MAP);
    light.shadow.camera.near = 0.5;
    light.shadow.camera.far = LAMP_LIGHT_RANGE;
    light.shadow.bias = -0.0008;
    light.shadow.normalBias = 0.03;
    light.shadow.camera.layers.set(LAMP_SHADOW_LAYER);
    // Parked out of the way until a lamp is in reach: a light at the origin at intensity 0
    // lights nothing, but its shadow camera would still look at whatever is there.
    light.position.set(0, -1000, 0);
    light.target.position.set(0, -1001, 0);
    return light;
  });
  /** The lamp or board each light is on, by identity, so a rebuild's equal lamps do not
   * count as moves, and for a board which of its faces. */
  const assigned: Array<LampPlacement | NoSignPlacement | TrafficSignal | null> = lights.map(() => null);
  const assignedSide = lights.map(() => 0);
  const onLamp = (light: THREE.SpotLight, lamp: LampPlacement) => {
    const lens = lampLensPosition(lamp);
    light.color.setHex(LAMP_LIGHT_COLOR);
    light.distance = LAMP_LIGHT_RANGE;
    light.angle = LAMP_LIGHT_ANGLE;
    light.penumbra = LAMP_LIGHT_PENUMBRA;
    light.position.set(lens.x, lens.y, lens.z);
    light.target.position.set(
      lamp.x + Math.sin(lamp.facing) * LAMP_POOL_SHAPE[lamp.style].reach,
      lamp.y,
      lamp.z + Math.cos(lamp.facing) * LAMP_POOL_SHAPE[lamp.style].reach,
    );
  };
  const onBoard = (light: THREE.SpotLight, board: NoSignPlacement, side: number) => {
    const normalX = Math.sin(board.yaw) * side;
    const normalZ = Math.cos(board.yaw) * side;
    const ground = board.y ?? 0;
    // Just off the face, so its own panel is never between the light and what it lights.
    const off = NO_SIGN_SHAPE.frameDepth / 2 + 0.05;
    light.color.setHex(board.color);
    light.distance = BOARD_LIGHT_RANGE;
    light.angle = BOARD_LIGHT_ANGLE;
    light.penumbra = BOARD_LIGHT_PENUMBRA;
    light.position.set(board.x + normalX * off, ground + NO_SIGN_LIGHT_HEIGHT, board.z + normalZ * off);
    light.target.position.set(board.x + normalX * BOARD_LIGHT_AIM, ground, board.z + normalZ * BOARD_LIGHT_AIM);
  };
  const onSignal = (light: THREE.SpotLight, signal: TrafficSignal, side: number) => {
    const from = signalLightPosition(signal, side);
    const aim = signalLightAim(signal, side);
    light.distance = SIGNAL_LIGHT_RANGE;
    light.angle = SIGNAL_LIGHT_ANGLE;
    light.penumbra = SIGNAL_LIGHT_PENUMBRA;
    light.position.set(from.x, from.y, from.z);
    light.target.position.set(aim.x, aim.y, aim.z);
  };
  return {
    lights,
    attach(parent) {
      for (const light of lights) parent.add(light, light.target);
    },
    update(lamps, x, z, nightFactor, boards = [], timeSeconds, signals = []) {
      const picks = nightFactor > 0
        ? selectLights([lamps, boards, signals], x, z, lights.length, [lights.length, lights.length, MAX_SIGNAL_LIGHTS])
        : [];
      let moved = false;
      lights.forEach((light, slot) => {
        const pick = picks[slot];
        const lamp = pick?.group === 0 ? lamps[pick.index] : null;
        const board = pick?.group === 1 ? boards[pick.index] : null;
        const signal = pick?.group === 2 ? signals[pick.index] : null;
        // A board or a mast lights the side the player is on: crossing in front of it to its
        // back turns its light round.
        const faced = board ?? signal;
        const side = faced
          ? ((x - faced.x) * Math.sin(faced.yaw) + (z - faced.z) * Math.cos(faced.yaw) >= 0 ? 1 : -1)
          : 0;
        if (signal) {
          // Every frame, not on assignment: the colour changes with the aspect, and fades.
          signalLightColor(signal, timeSeconds ?? 0, light.color);
          light.intensity = SIGNAL_LIGHT_INTENSITY * nightFactor * (pick?.weight ?? 0);
          if (signal === assigned[slot] && side === assignedSide[slot]) return;
          assigned[slot] = signal;
          assignedSide[slot] = side;
          moved = true;
          onSignal(light, signal, side);
          light.target.updateMatrixWorld();
          return;
        }
        let flicker = 1;
        if (timeSeconds !== undefined) {
          if (lamp) {
            const spec = flickerSpecForPosition(lamp.x, lamp.z, 'street_light');
            flicker = evaluateLightFlicker(timeSeconds, spec.seed, spec.tier);
          } else if (board) {
            const spec = flickerSpecForSeed(board.seed, 'ad_sign');
            flicker = evaluateLightFlicker(timeSeconds, spec.seed, spec.tier);
          }
        }
        light.intensity = pick ? (board ? BOARD_LIGHT_INTENSITY : LAMP_LIGHT_INTENSITY) * nightFactor * pick.weight * flicker : 0;
        const source = lamp ?? board;
        if (source === assigned[slot] && side === assignedSide[slot]) return;
        assigned[slot] = source;
        assignedSide[slot] = side;
        moved = true;
        if (lamp) onLamp(light, lamp);
        else if (board) onBoard(light, board, side);
        else {
          light.position.set(0, -1000, 0);
          light.target.position.set(0, -1001, 0);
        }
        light.target.updateMatrixWorld();
      });
      return moved;
    },
    setShadows(enabled) {
      for (const light of lights) light.castShadow = enabled;
    },
    setShadowMapScale(scale) {
      const size = LAMP_SHADOW_MAP * scale;
      for (const { shadow } of lights) {
        if (shadow.mapSize.x === size) continue;
        shadow.mapSize.set(size, size);
        shadow.map?.dispose();
        shadow.map = null;
      }
    },
    dispose() {
      for (const light of lights) {
        light.removeFromParent();
        light.target.removeFromParent();
        light.dispose();
      }
    },
  };
}

/** Lets `object` and everything under it be shaded by the lamp lights, beside whatever
 * layers it already draws on. Cheap enough to run over the few moving bodies now and then. */
export function enableLampShadows(object: THREE.Object3D): void {
  object.traverse((child) => {
    child.layers.enable(LAMP_SHADOW_LAYER);
    if (child.castShadow) child.layers.enable(SILHOUETTE_LAYER);
  });
}
