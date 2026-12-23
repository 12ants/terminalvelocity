/**
 * The player's car, and the lights on it that actually do something.
 *
 * Split out of terminalVelocityRuntime for the same reason busModel.ts is: the geometry is inert
 * setup, and the small amount of per-frame state it has (which lamps are lit, how
 * brightly) reads far better as a couple of named functions than as more lines inside an
 * 1800-line frame loop.
 *
 * Lighting model, in ascending order of cost:
 *
 * - **Tail lights** are emissive only. They are visible because the lens glows, not
 *   because they illuminate anything, which is also true of the real thing.
 * - **Brake lights** are the same lenses driven much harder. One material, three
 *   states — off, tail, braking — so there is nothing to keep in sync.
 * - **Headlights** are two real SpotLights, because a headlight that does not put a
 *   cone of light on the road ahead is not a working headlight. They are the only
 *   dynamic lights this car adds, and Three's forward renderer charges every
 *   MeshStandardMaterial fragment in the scene for each one, so they exist as exactly
 *   two and are switched off outright (intensity 0) whenever it is not dark. They stay
 *   in the scene while the car is hidden, for the reason setCarShown gives.
 */
import * as THREE from 'three';
import { skipTransformsWhileHidden } from '@/world/render/stillTransforms';

/** Wheel radius the physics vehicle's struts are sized against, and the radius the
 * tyre below is actually built at. */
export const CAR_WHEEL_RADIUS = 0.42;
/** Half-track and half-wheelbase: where the four struts are bolted to the body. Shared
 * with the physics vehicle so the wheels it simulates are the wheels you can see. */
export const CAR_HALF_TRACK = 1.08;
export const CAR_HALF_WHEELBASE = 1.35;

export interface CarModel {
  group: THREE.Group;
  /**
   * The four wheels: front-left, front-right, rear-left, rear-right. Each is a group
   * whose transform the suspension writes every frame — its local y is where the strut
   * has travelled to, its rotation the steering and the roll. Ordered to match the
   * physics vehicle's wheel list exactly, so index i is the same wheel in both.
   */
  wheels: [THREE.Group, THREE.Group, THREE.Group, THREE.Group];
  headlights: [THREE.SpotLight, THREE.SpotLight];
  /** Front lens glow, so the car reads as lit from in front of it too. */
  headlightLensMaterial: THREE.MeshStandardMaterial;
  /** Rear lens glow. Carries both the tail and the brake state — see setCarLights. */
  tailLensMaterial: THREE.MeshStandardMaterial;
  /** White reversing lamps, beside the tail lights. */
  reverseLensMaterial: THREE.MeshStandardMaterial;
}

/** Peak headlight intensity at full night, with a daytime floor so dipped beams remain
 * active in tunnels, under bridges and on shaded walls by day. */
const HEADLIGHT_INTENSITY = 26;
const HEADLIGHT_DAY_FACTOR = 0.55;
const HEADLIGHT_LENS_EMISSIVE = 1.5;
const HEADLIGHT_LENS_DAY_FACTOR = 0.75;

/** Tail lamps: on with the headlights, dim. Brake lamps: the same lenses at roughly
 * four times that, which is about the ratio a real tail/brake filament pair runs at and
 * is what makes a brake application readable from behind. */
const TAIL_EMISSIVE = 0.5;
const TAIL_DAY_FACTOR = 0.7;
const BRAKE_EMISSIVE = 2.2;
const REVERSE_EMISSIVE = 1.6;

export function createCarModel(): CarModel {
  const group = new THREE.Group();
  group.name = 'car';

  const bodyMaterial = new THREE.MeshStandardMaterial({ color: 0xf04f36, roughness: 0.42, metalness: 0.18 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x13191d, roughness: 0.7 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.65, 4.25), bodyMaterial);
  body.position.y = 0.85;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.8, 0.65, 1.9),
    new THREE.MeshStandardMaterial({ color: 0x8ab6c2, roughness: 0.25, metalness: 0.25 }),
  );
  cabin.position.set(0, 1.45, -0.25);
  cabin.castShadow = true;
  cabin.receiveShadow = true;
  group.add(cabin);

  // The tyre is baked lying on its side so the wheel group's own rotation is free to
  // carry steering (y) and roll (x) without a fixed tilt composing into them.
  const tyreGeometry = new THREE.CylinderGeometry(CAR_WHEEL_RADIUS, CAR_WHEEL_RADIUS, 0.32, 18)
    .rotateZ(Math.PI / 2);
  const wheels = ([
    [-CAR_HALF_TRACK, CAR_HALF_WHEELBASE],
    [CAR_HALF_TRACK, CAR_HALF_WHEELBASE],
    [-CAR_HALF_TRACK, -CAR_HALF_WHEELBASE],
    [CAR_HALF_TRACK, -CAR_HALF_WHEELBASE],
  ] as const).map(([x, z]) => {
    const hub = new THREE.Group();
    hub.name = `car:wheel:${x > 0 ? 'left' : 'right'}:${z > 0 ? 'front' : 'rear'}`;
    hub.position.set(x, CAR_WHEEL_RADIUS, z);
    const tyre = new THREE.Mesh(tyreGeometry, dark);
    tyre.castShadow = true;
    tyre.receiveShadow = true;
    hub.add(tyre);
    group.add(hub);
    return hub;
  }) as [THREE.Group, THREE.Group, THREE.Group, THREE.Group];

  // Lenses sit a hair proud of the 4.25m-long body's own faces (±2.125) so they never
  // z-fight with the panel they are mounted on.
  const frontZ = 2.14;
  const rearZ = -2.14;

  const headlightLensMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff0cf,
    emissive: 0xffd79a,
    emissiveIntensity: 0,
    toneMapped: false,
  });
  const lensGeometry = new THREE.BoxGeometry(0.42, 0.16, 0.06);
  for (const x of [-0.7, 0.7]) {
    const lens = new THREE.Mesh(lensGeometry, headlightLensMaterial);
    lens.position.set(x, 0.92, frontZ);
    group.add(lens);
  }

  const tailLensMaterial = new THREE.MeshStandardMaterial({
    color: 0x7a1512,
    emissive: 0xff2a18,
    emissiveIntensity: 0,
    toneMapped: false,
  });
  for (const x of [-0.72, 0.72]) {
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.06), tailLensMaterial);
    lens.position.set(x, 0.95, rearZ);
    group.add(lens);
  }

  const reverseLensMaterial = new THREE.MeshStandardMaterial({
    color: 0xd8dee2,
    emissive: 0xf2f6ff,
    emissiveIntensity: 0,
    toneMapped: false,
  });
  for (const x of [-0.34, 0.34]) {
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.06), reverseLensMaterial);
    lens.position.set(x, 0.78, rearZ);
    group.add(lens);
  }

  const targets: THREE.Object3D[] = [];
  const headlights = [-0.7, 0.7].map((x, index) => {
    const light = new THREE.SpotLight(0xffe6bd, 0, 55, Math.PI / 8, 0.5, 1.5);
    light.name = index === 0 ? 'car:headlight-left' : 'car:headlight-right';
    light.position.set(x, 0.92, frontZ);
    // Shadow-casting headlights would mean two more shadow maps rendered every frame,
    // on top of the sun's. The cone on the road is what sells them; the geometry it
    // passes is already shadowed by the sun.
    light.castShadow = false;
    // Aimed slightly down and well ahead, so the pool of light lands on the road rather
    // than on the horizon.
    const target = new THREE.Object3D();
    target.position.set(x * 1.6, -0.6, frontZ + 22);
    group.add(light, target);
    light.target = target;
    targets.push(target);
    return light;
  }) as [THREE.SpotLight, THREE.SpotLight];

  const model: CarModel = { group, wheels, headlights, headlightLensMaterial, tailLensMaterial, reverseLensMaterial };
  // Everything but the headlights and what they aim at, under one group that showing and
  // hiding the car toggles: see setCarShown for why the lights stay out of it.
  const shell = new THREE.Group();
  shell.name = 'car:body';
  for (const child of [...group.children]) {
    if (!(child as THREE.Light).isLight && !targets.includes(child)) shell.add(child);
  }
  group.add(shell);
  skipTransformsWhileHidden(shell);
  carPresence.set(model, { body: shell, shown: true });
  setCarLights(model, { nightFactor: 0, braking: false, reversing: false, headlights: true });
  return model;
}

const carPresence = new WeakMap<CarModel, { body: THREE.Group; shown: boolean }>();

/**
 * Shows or hides the car, leaving its headlights in the scene either way.
 *
 * A light the renderer can reach counts toward the scene's light count whatever its
 * intensity, and every lit program is compiled for that count. A car added to the scene
 * on its first spawn brought two spotlights with it, and the change recompiled every lit
 * material in the world: a long hitch, on the frame the player wanted the car. So the car
 * is in the scene from the start with its body hidden, and its lights held at 0 until it
 * is shown. The bus does the same (setBusShown).
 */
export function setCarShown(model: CarModel, shown: boolean): void {
  const presence = carPresence.get(model);
  if (!presence) return;
  presence.shown = shown;
  presence.body.visible = shown;
  if (!shown) {
    for (const light of model.headlights) light.intensity = 0;
    model.headlightLensMaterial.emissiveIntensity = 0;
    model.tailLensMaterial.emissiveIntensity = 0;
    model.reverseLensMaterial.emissiveIntensity = 0;
  }
}

/**
 * Whether a driven road vehicle's brake lamps should be lit, given the driver's inputs
 * and signed forward speed.
 *
 * Callers gate this on a driver actually being at the wheel, so holding the handbrake
 * (`brake`) lights the brake lamps even at a standstill, while opposing throttle (`S`
 * while rolling forward, or `W` while rolling backward) lights them until the vehicle
 * slows below rolling speed. Coasting does not.
 */
export function isCarBraking(brake: boolean, forward: number, velocity: number): boolean {
  if (brake) return true;
  if (forward < 0 && velocity > 0.5) return true;
  return forward > 0 && velocity < -0.5;
}

export interface CarLightState {
  /** 0 in daylight, 1 at full night, the same value the sky and the bus run on. */
  nightFactor: number;
  braking: boolean;
  reversing: boolean;
  /** Dipped headlights and tail lamps, on by default day and night unless switched off. */
  headlights?: boolean;
}

/**
 * Drives every lamp on the car from one call per frame.
 *
 * Headlights default to on at all hours (like Swedish daytime running lights) and can be
 * toggled off by the driver; brake and reverse lamps remain active regardless of the
 * headlight switch.
 */
export function setCarLights(model: CarModel, state: CarLightState): void {
  const night = Math.max(0, Math.min(1, state.nightFactor));
  // A hidden car's headlights stay in the scene (setCarShown) and must stay dark there.
  const shown = carPresence.get(model)?.shown ?? true;
  const headlightsOn = shown && (state.headlights ?? true);
  const beamScale = HEADLIGHT_DAY_FACTOR + (1 - HEADLIGHT_DAY_FACTOR) * night;
  const lensScale = HEADLIGHT_LENS_DAY_FACTOR + (1 - HEADLIGHT_LENS_DAY_FACTOR) * night;
  const tailScale = TAIL_DAY_FACTOR + (1 - TAIL_DAY_FACTOR) * night;

  const intensity = headlightsOn ? HEADLIGHT_INTENSITY * beamScale : 0;
  for (const light of model.headlights) light.intensity = intensity;
  model.headlightLensMaterial.emissiveIntensity = headlightsOn ? HEADLIGHT_LENS_EMISSIVE * lensScale : 0;

  model.tailLensMaterial.emissiveIntensity = !shown ? 0
    : state.braking ? BRAKE_EMISSIVE
      : headlightsOn ? TAIL_EMISSIVE * tailScale : 0;
  model.reverseLensMaterial.emissiveIntensity = shown && state.reversing ? REVERSE_EMISSIVE : 0;
}
