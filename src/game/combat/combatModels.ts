/**
 * What combat looks like: the enemies, the weapon in the walker's hand, and the
 * tracers, muzzle flashes and puffs a hit leaves.
 *
 * All of it is drawn as a pure function of the clock it is handed and the state it is
 * shown, never by advancing anything per frame, so a dropped frame or a slow one changes
 * nothing about what is on screen (the world's own rule, see setAnimationTime).
 *
 * No lights. A muzzle flash that was a PointLight would change the number of lights in
 * the scene every shot, and three.js recompiles every lit material when that number
 * changes: a stall the length of the facade shaders' compile on each trigger pull. The
 * flash is an unlit additive sprite instead.
 */
import * as THREE from 'three';
import { setInstanceCount } from '@/world/render/instanceCount';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { gltfLoader } from '@/game/gltfLoaders';
import { ENEMY, ENEMY_SPECS, type Enemy, type EnemyMoveState } from './enemies';
import { createNightModels } from './nightModels';
import { createBlastModels } from './blastModels';
import type { Projectile } from './explosives';
import { WARHEAD_AT, weaponGeometry, type ShapeName } from './weaponShapes';
import { WEAPONS, type WeaponKind } from './weapons';

const FLASH_COLOUR = new THREE.Color(1, 1, 1);
/** Subtle self-lit lift on Bearman's lit material so it reads on an unlit night street
 * without glowing flat like its authored KHR_materials_unlit did. */
const BEARMAN_EMISSIVE = new THREE.Color(0x241914);
const HIT_FLASH_SECONDS = 0.12;
const BEARMAN_URL = new URL('../../assets/models/npc/bearman.glb', import.meta.url).href;

interface BearmanTemplate {
  scene: THREE.Object3D;
  scale: number;
  footOffsetY: number;
  clips: Record<EnemyMoveState, THREE.AnimationClip | null>;
}

interface BearmanSlot {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Partial<Record<EnemyMoveState, THREE.AnimationAction>>;
  activeClip: EnemyMoveState | null;
  materials: THREE.MeshStandardMaterial[];
}

let bearmanTemplatePromise: Promise<BearmanTemplate> | null = null;

/** Converts Bearman's unlit materials to lit PBR once on the shared template. */
function toLitBearmanMaterial(material: THREE.Material): THREE.MeshStandardMaterial {
  if (material instanceof THREE.MeshBasicMaterial) {
    const lit = new THREE.MeshStandardMaterial({
      name: material.name,
      color: material.color,
      map: material.map,
      side: material.side,
      roughness: 0.78,
      metalness: 0,
      emissive: BEARMAN_EMISSIVE.clone(),
    });
    material.dispose();
    return lit;
  }
  if (material instanceof THREE.MeshStandardMaterial) {
    material.emissive.copy(BEARMAN_EMISSIVE);
    return material;
  }
  return new THREE.MeshStandardMaterial({ color: 0x6b4a34, roughness: 0.78, emissive: BEARMAN_EMISSIVE.clone() });
}

function loadBearmanTemplate(): Promise<BearmanTemplate> {
  if (!bearmanTemplatePromise) {
    bearmanTemplatePromise = gltfLoader().loadAsync(BEARMAN_URL).then((gltf) => {
      const converted = new Map<THREE.Material, THREE.MeshStandardMaterial>();
      gltf.scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        // Skinned bounds stay at bind pose while animations move vertices; avoid popping out.
        object.frustumCulled = false;
        const convert = (mat: THREE.Material) => {
          const known = converted.get(mat);
          if (known) return known;
          const lit = toLitBearmanMaterial(mat);
          converted.set(mat, lit);
          return lit;
        };
        object.material = Array.isArray(object.material) ? object.material.map(convert) : convert(object.material);
      });
      gltf.scene.updateMatrixWorld(true);
      const bounds = new THREE.Box3().setFromObject(gltf.scene);
      const rawHeight = Math.max(bounds.max.y - bounds.min.y, 1e-3);
      const scale = ENEMY_SPECS.bearman.height / rawHeight;
      const footOffsetY = -bounds.min.y * scale;
      const findClip = (name: string) => THREE.AnimationClip.findByName(gltf.animations, name) ?? gltf.animations[0] ?? null;
      return {
        scene: gltf.scene,
        scale,
        footOffsetY,
        clips: {
          idle: findClip('Idle01'),
          walk: findClip('WalkAxeDown'),
          sprint: findClip('SprintAxeUp'),
        },
      };
    });
    bearmanTemplatePromise.catch(() => { bearmanTemplatePromise = null; });
  }
  return bearmanTemplatePromise;
}

function createBearmanSlot(template: BearmanTemplate): BearmanSlot {
  const root = new THREE.Group();
  root.name = 'combat:bearman';
  const model = cloneSkinned(template.scene);
  model.scale.setScalar(template.scale);
  model.position.y = template.footOffsetY;
  const materials: THREE.MeshStandardMaterial[] = [];
  const clonedMats = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  // Cloned per slot so one Bearman flashing white on a hit does not flash the others.
  model.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const cloneMat = (mat: THREE.Material) => {
      const known = clonedMats.get(mat);
      if (known) return known;
      const copy = (mat as THREE.MeshStandardMaterial).clone();
      clonedMats.set(mat, copy);
      materials.push(copy);
      return copy;
    };
    object.material = Array.isArray(object.material) ? object.material.map(cloneMat) : cloneMat(object.material);
  });
  root.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const actions: Partial<Record<EnemyMoveState, THREE.AnimationAction>> = {};
  for (const state of ['idle', 'walk', 'sprint'] as const) {
    const clip = template.clips[state];
    if (clip) actions[state] = mixer.clipAction(clip);
  }
  root.visible = false;
  return { root, mixer, actions, activeClip: null, materials };
}

const TRACER_SECONDS = 0.07;
const TRACERS = 24;
const PUFF_SECONDS = 0.35;
const PUFFS = 24;
const MUZZLE_FLASH_SECONDS = 0.05;
/** Instances for dropped ammunition: combatSystem keeps at most sixteen. */
const PICKUPS = 16;

/** Where the hand holds a weapon, in the walker's own frame (+z forward, +x left). Out
 * to the right of the body rather than in front of it: the chase camera is always behind
 * the walker, and a weapon held at the chest is a weapon behind the walker's own back. */
const HAND = new THREE.Vector3(-0.42, 1.0, 0.12);
const GUN_HAND = new THREE.Vector3(-0.42, 1.22, 0.3);
/** The weapons are drawn a size up from life, as the boxman is a chunkier man than life. */
const WEAPON_SCALE = 1.35;
/** Radians a gun is turned out to the right of straight ahead. */
const GUN_TURN_OUT = -0.3;
/** Where the ones not held at GUN_HAND are: the launcher lies along the shoulder, the saw
 * hangs from both hands. */
const HELD_AT: Partial<Record<WeaponKind, THREE.Vector3>> = {
  rifle: new THREE.Vector3(-0.32, 1.2, 0.24),
  sniper: new THREE.Vector3(-0.32, 1.22, 0.24),
  launcher: new THREE.Vector3(-0.3, 1.42, 0.12),
  grenade: new THREE.Vector3(-0.36, 1.16, 0.32),
  chainsaw: new THREE.Vector3(-0.32, 0.98, 0.34),
};
/** Where the hands go on each, in its own frame before it is drawn a size up. One without a
 * left is held in the right alone. */
const GRIPS: Record<WeaponKind, { right: Triple; left?: Triple }> = {
  crowbar: { right: [0, 0, 0] },
  pistol: { right: [0, -0.05, -0.02] },
  shotgun: { right: [0, -0.03, -0.06], left: [0, -0.05, 0.2] },
  rifle: { right: [0, -0.06, -0.03], left: [0, -0.03, 0.27] },
  sniper: { right: [0, -0.06, -0.08], left: [0, -0.04, 0.22] },
  launcher: { right: [0, -0.03, 0.08], left: [0, 0.02, 0.26] },
  grenade: { right: [0, -0.045, -0.02] },
  chainsaw: { right: [0, 0.04, -0.2], left: [0.03, 0.14, 0.05] },
};
type Triple = readonly [number, number, number];
/** Seconds a throw's arm takes to come over, and before the next grenade is in the hand. */
const THROW_SECONDS = 0.22;
const NEXT_GRENADE_SECONDS = 0.6;
/** The saw shakes: metres, and radians a second. Still for longer than its cooldown is long
 * and it has been let go. */
const SAW_SHAKE = 0.007;
const SAW_SHAKE_RATE = 190;
const SAW_RUNNING_SECONDS = 0.14;
/** Seconds after a shot that the next rocket is in the tube. */
const RELOAD_SECONDS = 1.1;
/** Rockets, and grenades, drawn in the air at once: more than their cooldowns allow. */
const FLYING = 5;
/** Seconds a rocket or a grenade takes to come from the muzzle it is drawn leaving onto the
 * line it really flies. */
const LEAVING_TAU = 0.12;
/** From the muzzle to the back of the tube, as seconds of the rocket's flight. */
const BACK_OF_TUBE = 0.03;
/** Radians a second a grenade tumbles. */
const TUMBLE = 11;
/** Seconds a crowbar swing takes from over the shoulder to the follow-through. */
export const SWING_SECONDS = 0.28;

export interface WeaponGrips {
  right: THREE.Vector3;
  left: THREE.Vector3;
  /** Whether the left hand is on it. */
  both: boolean;
}

export interface CombatModels {
  /** Everything drawn in the world: added to the scene once. */
  group: THREE.Group;
  /** The weapon in hand: parented under the walker's own group. */
  hand: THREE.Group;
  /** Muzzle position, in the hand group's frame, of the gun in hand. */
  muzzleLocal(kind: WeaponKind): THREE.Vector3;
  drawEnemies(enemies: readonly Enemy[], now: number): void;
  /** Holds the weapon at `at` in the walker's frame, pointed `yaw` left and `pitch` up, for
   * a body whose arm has gone somewhere (a rider's); null puts it back at the walker's side. */
  hold(at: { x: number; y: number; z: number } | null, yaw?: number, pitch?: number): void;
  /** The weapon in hand, mid-swing or flashing if it has just been used. `loaded` is whether
   * there is anything left to fire from it. */
  drawWeapon(kind: WeaponKind | null, now: number, lastAttackAt: number, loaded?: boolean): void;
  /** Where the hands are on what `drawWeapon` last drew, in the walker's frame: false with
   * nothing in them. `left` is null for a weapon held in one. */
  grips(out: WeaponGrips): boolean;
  addTracer(from: THREE.Vector3, to: THREE.Vector3, now: number): void;
  addPuff(at: THREE.Vector3, colour: THREE.ColorRepresentation, now: number): void;
  /** An explosion that reaches `radius` metres. */
  addBlast(at: THREE.Vector3, radius: number, now: number): void;
  /** The smoke a rocket in flight leaves this tick. */
  addTrail(rocket: Projectile, now: number): void;
  /** What comes out of the back of the launcher, fired from `muzzle` along `velocity`. */
  addBackblast(muzzle: THREE.Vector3, velocity: THREE.Vector3, now: number): void;
  /** Tracers, puffs and blasts at `now`. */
  drawEffects(now: number, camera: THREE.Camera): void;
  /** Rockets and grenades on their way. */
  drawProjectiles(projectiles: readonly Projectile[], now: number): void;
  /** Ammunition lying where enemies died, bobbing and turning on the clock. */
  drawPickups(pickups: readonly { x: number; y: number; z: number; droppedAt: number }[], now: number): void;
  /** The ring where a shot would land, facing the camera; `lockColour` when it is on an
   * enemy, null for the plain one. Hidden with a null point. */
  drawReticle(point: THREE.Vector3 | null, lockColour: THREE.ColorRepresentation | null, camera: THREE.Camera): void;
  dispose(): void;
}

interface Effect {
  bornAt: number;
}

export function createCombatModels(): CombatModels {
  const group = new THREE.Group();
  group.name = 'combat';
  const disposables: Array<{ dispose(): void }> = [];
  const own = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  // --- Bearman enemies: lazy-loaded skinned clones pooled by slot. ----------------------
  const bearmenGroup = new THREE.Group();
  bearmenGroup.name = 'combat:bearmen';
  group.add(bearmenGroup);
  const bearmanSlots: BearmanSlot[] = [];
  let bearmanTemplate: BearmanTemplate | null = null;
  let bearmanRequested = false;
  let disposed = false;

  const night = createNightModels();
  group.add(night.group);

  // --- The weapons, built from boxes, each in its own pivot under the hand. -------------
  const hand = new THREE.Group();
  hand.name = 'combat:hand';
  const steel = own(new THREE.MeshStandardMaterial({ color: 0xc0281e, roughness: 0.45, metalness: 0.4 }));
  // Lighter than real gunmetal: a near-black gun is invisible on a night street.
  const gunmetal = own(new THREE.MeshStandardMaterial({ color: 0x50545c, roughness: 0.4, metalness: 0.5 }));
  const wood = own(new THREE.MeshStandardMaterial({ color: 0x5a3820, roughness: 0.8 }));
  const part = (w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(own(new THREE.BoxGeometry(w, h, d)), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    return mesh;
  };

  // A crowbar held by its straight end, its claw at the top end bent forward.
  const crowbar = new THREE.Group();
  crowbar.add(part(0.035, 0.78, 0.035, steel, 0, 0.3, 0));
  const claw = part(0.035, 0.035, 0.13, steel, 0, 0.69, 0.05);
  claw.rotation.x = -0.5;
  crowbar.add(claw);

  // Pistol and shotgun point down +z from the grip; the muzzle is at each one's front.
  const pistol = new THREE.Group();
  pistol.add(part(0.04, 0.11, 0.05, gunmetal, 0, -0.05, -0.02));
  pistol.add(part(0.045, 0.05, 0.2, gunmetal, 0, 0.02, 0.05));
  const shotgun = new THREE.Group();
  shotgun.add(part(0.05, 0.07, 0.32, wood, 0, -0.02, -0.2));
  shotgun.add(part(0.045, 0.05, 0.62, gunmetal, 0, 0.03, 0.25));
  shotgun.add(part(0.05, 0.05, 0.18, wood, 0, -0.02, 0.2));
  const painted = own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 }));
  const shapes = new Map<ShapeName, THREE.BufferGeometry>();
  const shaped = (name: ShapeName) => {
    let geometry = shapes.get(name);
    if (!geometry) shapes.set(name, geometry = own(weaponGeometry(name)));
    const mesh = new THREE.Mesh(geometry, painted);
    mesh.castShadow = true;
    return mesh;
  };
  const inHand = (name: ShapeName) => new THREE.Group().add(shaped(name));
  const launcher = inHand('launcher');
  const warhead = shaped('rocket');
  warhead.position.copy(WARHEAD_AT);
  launcher.add(warhead);
  const muzzles: Record<WeaponKind, THREE.Vector3> = {
    rifle: new THREE.Vector3(0, 0.024, 0.76),
    sniper: new THREE.Vector3(0, 0.042, 0.99),
    launcher: new THREE.Vector3(0, 0.06, 0.6),
    grenade: new THREE.Vector3(0, 0, 0),
    chainsaw: new THREE.Vector3(0, 0, 0.66),
    crowbar: new THREE.Vector3(0, 0.7, 0),
    pistol: new THREE.Vector3(0, 0.02, 0.16),
    shotgun: new THREE.Vector3(0, 0.03, 0.57),
  };
  const pivots: Record<WeaponKind, THREE.Group> = {
    crowbar, pistol, shotgun, launcher,
    rifle: inHand('rifle'), sniper: inHand('sniper'), grenade: inHand('grenade'), chainsaw: inHand('chainsaw'),
  };
  for (const pivot of Object.values(pivots)) {
    pivot.visible = false;
    pivot.scale.setScalar(WEAPON_SCALE);
    hand.add(pivot);
  }

  const flashMaterial = own(new THREE.MeshBasicMaterial({
    color: 0xffd27a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  const flash = new THREE.Mesh(own(new THREE.OctahedronGeometry(0.09)), flashMaterial);
  flash.visible = false;
  hand.add(flash);

  const flying = (name: ShapeName) => Array.from({ length: FLYING }, () => {
    const mesh = shaped(name);
    mesh.scale.setScalar(WEAPON_SCALE);
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  });
  const inTheAir = { rocket: flying('rocket'), grenade: flying('grenade') };
  const blasts = createBlastModels();
  group.add(blasts.mesh);
  /** Where one is drawn: on its line, or still on its way there from the muzzle. */
  const seenAt = ({ position: at, drawnFrom, bornAt }: Projectile, now: number, out: THREE.Vector3) => out
    .copy(at).addScaledVector(drawnFrom, Math.exp(-Math.max(0, now - bornAt) / LEAVING_TAU));

  // --- Tracers: one line-segment buffer, two vertices per tracer. ------------------------
  const tracerPositions = new Float32Array(TRACERS * 2 * 3);
  const tracerColours = new Float32Array(TRACERS * 2 * 3);
  const tracerGeometry = own(new THREE.BufferGeometry());
  tracerGeometry.setAttribute('position', new THREE.BufferAttribute(tracerPositions, 3));
  tracerGeometry.setAttribute('color', new THREE.BufferAttribute(tracerColours, 3));
  const tracerMaterial = own(new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  const tracerLines = new THREE.LineSegments(tracerGeometry, tracerMaterial);
  tracerLines.name = 'combat:tracers';
  tracerLines.frustumCulled = false;
  group.add(tracerLines);
  const tracers: Array<Effect & { from: THREE.Vector3; to: THREE.Vector3 }> = [];
  let nextTracer = 0;

  // --- Puffs: small cubes that pop out of a hit and fade. -------------------------------
  // Additive, so fading a puff is dimming its colour to nothing rather than to black.
  const puffMaterial = own(new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  const puffMeshes = new THREE.InstancedMesh(own(new THREE.BoxGeometry(0.12, 0.12, 0.12)), puffMaterial, PUFFS);
  puffMeshes.name = 'combat:puffs';
  puffMeshes.frustumCulled = false;
  setInstanceCount(puffMeshes, 0);
  // Coloured from the start: the instance colour attribute is part of the shader, and one
  // that first appeared on the first hit would recompile it in the middle of a fight.
  for (let i = 0; i < PUFFS; i += 1) puffMeshes.setColorAt(i, FLASH_COLOUR);
  group.add(puffMeshes);
  const puffs: Array<Effect & { at: THREE.Vector3; colour: THREE.Color }> = [];
  let nextPuff = 0;

  // --- Pickups: amber boxes where an enemy dropped ammunition. ------------------------------
  // Self-lit, so one lying on an unlit street is still seen.
  const pickupMaterial = own(new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0x6a4000, roughness: 0.5 }));
  const pickupMeshes = new THREE.InstancedMesh(own(new THREE.BoxGeometry(0.25, 0.25, 0.25)), pickupMaterial, PICKUPS);
  pickupMeshes.name = 'combat:pickups';
  pickupMeshes.castShadow = true;
  pickupMeshes.frustumCulled = false;
  setInstanceCount(pickupMeshes, 0);
  group.add(pickupMeshes);

  // --- The reticle: a ring drawn over everything, a constant size on screen. ------------
  const reticleMaterial = own(new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false, depthWrite: false, toneMapped: false,
  }));
  const reticle = new THREE.Mesh(own(new THREE.RingGeometry(0.75, 1, 24)), reticleMaterial);
  reticle.name = 'combat:reticle';
  reticle.renderOrder = 10;
  reticle.frustumCulled = false;
  reticle.visible = false;
  group.add(reticle);
  const reticleColour = new THREE.Color(0xffffff);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const euler = new THREE.Euler();
  const colour = new THREE.Color();
  let inHands: WeaponKind | null = null;
  let held = false;
  const heldAt = new THREE.Vector3();
  let heldYaw = 0;
  let heldPitch = 0;

  return {
    group,
    hand,
    muzzleLocal: (kind) => muzzles[kind].clone().applyMatrix4(pivots[kind].matrix),

    drawEnemies(enemies, now) {
      let bearmanCount = 0;
      night.draw(enemies, now);
      for (const enemy of enemies) {
        if (enemy.kind !== 'bearman') continue;
        if (!bearmanTemplate) {
          if (!bearmanRequested) {
            bearmanRequested = true;
            void loadBearmanTemplate().then((template) => {
              if (!disposed) bearmanTemplate = template;
            }).catch(() => {
              bearmanRequested = false;
            });
          }
          continue;
        }
        while (bearmanSlots.length <= bearmanCount) {
          const slot = createBearmanSlot(bearmanTemplate);
          bearmenGroup.add(slot.root);
          bearmanSlots.push(slot);
        }
        const slot = bearmanSlots[bearmanCount];
        const dying = enemy.diedAt !== null ? Math.min(1, (now - enemy.diedAt) / ENEMY.dyingSeconds) : 0;
        slot.root.visible = true;
        slot.root.position.set(enemy.x, enemy.y, enemy.z);
        if (dying > 0) {
          const fall = dying * dying;
          slot.root.rotation.set(-fall * Math.PI * 0.48, enemy.heading, 0, 'YXZ');
          const shrink = dying > 0.45 ? 1 - ((dying - 0.45) / 0.55) * 0.99 : 1;
          slot.root.scale.setScalar(Math.max(0.01, shrink));
        } else {
          slot.root.rotation.set(0, enemy.heading, 0, 'YXZ');
          slot.root.scale.setScalar(1);
        }
        const wantedClip = enemy.moveState;
        if (slot.activeClip !== wantedClip) {
          for (const [state, action] of Object.entries(slot.actions) as Array<[EnemyMoveState, THREE.AnimationAction]>) {
            if (state === wantedClip) {
              action.reset().setEffectiveWeight(1).play();
            } else {
              action.stop();
            }
          }
          slot.activeClip = wantedClip;
        }
        // Driven purely from the clock (phased by id) so a pause or dropped frame changes nothing.
        const animClock = enemy.diedAt !== null ? enemy.diedAt : now;
        slot.mixer.setTime(Math.max(0, animClock - enemy.spawnedAt + enemy.id * 0.37));
        const flashing = now - enemy.hitAt < HIT_FLASH_SECONDS;
        const emissive = flashing ? FLASH_COLOUR : colour.copy(BEARMAN_EMISSIVE).multiplyScalar(1 - dying * 0.7);
        for (const mat of slot.materials) mat.emissive.copy(emissive);
        bearmanCount += 1;
      }
      for (let i = bearmanCount; i < bearmanSlots.length; i += 1) {
        bearmanSlots[i].root.visible = false;
      }
    },

    hold(at, yaw = 0, pitch = 0) {
      held = at !== null;
      if (!at) return;
      heldAt.set(at.x, at.y, at.z);
      heldYaw = yaw;
      heldPitch = pitch;
    },

    drawWeapon(kind, now, lastAttackAt, loaded = true) {
      for (const [name, pivot] of Object.entries(pivots) as Array<[WeaponKind, THREE.Group]>) {
        pivot.visible = name === kind;
      }
      flash.visible = false;
      inHands = kind;
      if (!kind) return;
      const spec = WEAPONS[kind];
      const pivot = pivots[kind];
      const since = now - lastAttackAt;
      if (kind === 'crowbar') {
        pivot.position.copy(held ? heldAt : HAND);
        // Resting, it hangs forward and down; a swing comes from over the shoulder,
        // through level, to low across the body. Eased so it whips through the middle.
        const t = since >= 0 && since < SWING_SECONDS ? since / SWING_SECONDS : 1;
        const eased = t < 1 ? 1 - (1 - t) * (1 - t) : 1;
        pivot.rotation.set(
          t < 1 ? THREE.MathUtils.lerp(-1.6, 1.9, eased) : 0.9,
          (held ? heldYaw : 0) + (t < 1 ? THREE.MathUtils.lerp(0.5, -0.4, eased) : 0),
          0,
          'YXZ',
        );
        return;
      }
      pivot.position.copy(held ? heldAt : HELD_AT[kind] ?? GUN_HAND);
      if (kind === 'grenade') {
        // Over the shoulder and gone; the next one is in the hand a moment later.
        const over = since >= 0 && since < THROW_SECONDS ? since / THROW_SECONDS : 0;
        pivot.visible = loaded && !(since >= THROW_SECONDS * 0.6 && since < NEXT_GRENADE_SECONDS);
        pivot.position.y += Math.sin(over * Math.PI) * 0.45;
        pivot.position.z += over * 0.35;
        pivot.rotation.set(over * 2, held ? heldYaw : 0, 0, 'YXZ');
        return;
      }
      if (kind === 'chainsaw') {
        const running = since >= 0 && since < SAW_RUNNING_SECONDS;
        if (running) {
          pivot.position.x += Math.sin(now * SAW_SHAKE_RATE) * SAW_SHAKE;
          pivot.position.y += Math.sin(now * SAW_SHAKE_RATE * 1.31) * SAW_SHAKE;
        }
        // Held out level while it cuts, hung nose down while it does not.
        pivot.rotation.set(running ? -heldPitch * Number(held) : 0.4, held ? heldYaw : GUN_TURN_OUT * 0.4, 0, 'YXZ');
        return;
      }
      if (kind === 'launcher') warhead.visible = loaded && !(since >= 0 && since < RELOAD_SECONDS);
      // A kick up on firing that settles in a tenth of a second. Turned a little out to
      // the right: pointed straight away from a camera behind the walker, a gun is only its
      // own back end.
      const kick = since >= 0 && since < 0.1 ? (1 - since / 0.1) * (spec.kind === 'melee' ? 0 : spec.kick) : 0;
      if (held) pivot.rotation.set(-kick - heldPitch, heldYaw, 0, 'YXZ');
      else pivot.rotation.set(-kick, GUN_TURN_OUT, 0, 'YXZ');
      if (since >= 0 && since < MUZZLE_FLASH_SECONDS) {
        pivot.updateMatrix();
        flash.position.copy(muzzles[kind]).applyMatrix4(pivot.matrix);
        flash.rotation.set(since * 40, since * 25, 0);
        flash.scale.setScalar(kind === 'pistol' ? 1 : kind === 'rifle' ? 1.2 : 1.6);
        flash.visible = true;
      }
    },

    grips(out) {
      if (!inHands) return false;
      const { right, left } = GRIPS[inHands];
      const pivot = pivots[inHands];
      pivot.updateMatrix();
      out.right.set(...right).applyMatrix4(pivot.matrix);
      out.both = left !== undefined;
      if (left) out.left.set(...left).applyMatrix4(pivot.matrix);
      return true;
    },

    addTracer(from, to, now) {
      const slot = nextTracer % TRACERS;
      nextTracer += 1;
      tracers[slot] = { bornAt: now, from: from.clone(), to: to.clone() };
    },

    addPuff(at, puffColour, now) {
      const slot = nextPuff % PUFFS;
      nextPuff += 1;
      puffs[slot] = { bornAt: now, at: at.clone(), colour: new THREE.Color(puffColour) };
    },

    addBlast: (at, radius, now) => blasts.addBlast(at, radius, now),

    addTrail(rocket, now) {
      seenAt(rocket, now, position);
      // Behind its tail, and carried on a little by what it came out of.
      scale.copy(rocket.velocity).multiplyScalar(0.03);
      blasts.addTrail(position, scale, 0.45, now);
    },

    addBackblast(muzzle, velocity, now) {
      // Kept near the tube: the camera is behind the walker, and is not to be smoked out.
      for (let i = 1; i <= 3; i += 1) {
        position.copy(muzzle).addScaledVector(velocity, -BACK_OF_TUBE);
        scale.copy(velocity).multiplyScalar(-0.012 * i);
        blasts.addTrail(position, scale, 0.22 + i * 0.05, now);
      }
    },

    drawProjectiles(projectiles, now) {
      const drawn = { rocket: 0, grenade: 0 };
      for (const projectile of projectiles) {
        const mesh = inTheAir[projectile.kind][drawn[projectile.kind]];
        if (!mesh) continue;
        drawn[projectile.kind] += 1;
        mesh.visible = true;
        seenAt(projectile, now, mesh.position);
        const { x, y, z } = projectile.velocity;
        const flat = Math.hypot(x, z);
        const age = now - projectile.bornAt;
        if (projectile.kind === 'rocket') mesh.rotation.set(-Math.atan2(y, flat), Math.atan2(x, z), age * 9, 'YXZ');
        // Lying still it has stopped tumbling, wherever that left it.
        else if (flat + Math.abs(y) > 0) mesh.rotation.set(age * TUMBLE, Math.atan2(x, z), age * TUMBLE * 0.4, 'YXZ');
      }
      for (const kind of ['rocket', 'grenade'] as const) {
        for (let i = drawn[kind]; i < FLYING; i += 1) inTheAir[kind][i].visible = false;
      }
    },

    drawEffects(now, camera) {
      blasts.draw(now, camera);
      let streaks = 0;
      for (let i = 0; i < TRACERS; i += 1) {
        const tracer = tracers[i];
        const life = tracer ? (now - tracer.bornAt) / TRACER_SECONDS : 1;
        const fade = life >= 0 && life < 1 ? 1 - life : 0;
        const o = i * 6;
        if (fade > 0 && tracer) {
          streaks += 1;
          tracerPositions.set([tracer.from.x, tracer.from.y, tracer.from.z, tracer.to.x, tracer.to.y, tracer.to.z], o);
        } else {
          tracerPositions.fill(0, o, o + 6);
        }
        // The near end dimmer than the far: a streak toward the hit, not a bar.
        tracerColours.set([fade * 0.5, fade * 0.42, fade * 0.2, fade, fade * 0.86, fade * 0.45], o);
      }
      tracerLines.visible = streaks > 0;
      tracerGeometry.attributes.position.needsUpdate = true;
      tracerGeometry.attributes.color.needsUpdate = true;

      let count = 0;
      for (const puff of puffs) {
        if (!puff) continue;
        const life = (now - puff.bornAt) / PUFF_SECONDS;
        if (life < 0 || life >= 1) continue;
        position.copy(puff.at);
        position.y += life * 0.4;
        quaternion.setFromEuler(euler.set(life * 3, life * 5, 0));
        scale.setScalar(0.6 + life * 1.6);
        matrix.compose(position, quaternion, scale);
        puffMeshes.setMatrixAt(count, matrix);
        puffMeshes.setColorAt(count, colour.copy(puff.colour).multiplyScalar(1 - life));
        count += 1;
      }
      setInstanceCount(puffMeshes, count);
      puffMeshes.instanceMatrix.needsUpdate = true;
      if (puffMeshes.instanceColor) puffMeshes.instanceColor.needsUpdate = true;
    },

    drawPickups(pickups, now) {
      let count = 0;
      for (const pickup of pickups) {
        if (count >= PICKUPS) break;
        const age = now - pickup.droppedAt;
        position.set(pickup.x, pickup.y + 0.3 + Math.sin(age * 3) * 0.08, pickup.z);
        quaternion.setFromEuler(euler.set(0, age * 1.6, 0));
        scale.setScalar(1);
        matrix.compose(position, quaternion, scale);
        pickupMeshes.setMatrixAt(count, matrix);
        count += 1;
      }
      setInstanceCount(pickupMeshes, count);
      pickupMeshes.instanceMatrix.needsUpdate = true;
    },

    drawReticle(point, lockColour, camera) {
      reticle.visible = point !== null;
      if (!point) return;
      reticle.position.copy(point);
      reticle.quaternion.copy(camera.quaternion);
      // A fixed share of the view's height at that distance: about 1.2% of it.
      const distance = camera.position.distanceTo(point);
      const fov = camera instanceof THREE.PerspectiveCamera ? THREE.MathUtils.degToRad(camera.fov) : 1;
      reticle.scale.setScalar(Math.max(0.02, distance * Math.tan(fov / 2) * 0.024));
      reticleMaterial.color.copy(lockColour === null ? reticleColour : colour.set(lockColour));
    },

    dispose() {
      disposed = true;
      for (const slot of bearmanSlots) {
        slot.mixer.stopAllAction();
        for (const mat of slot.materials) mat.dispose();
        slot.root.removeFromParent();
      }
      bearmanSlots.length = 0;
      night.dispose();
      blasts.dispose();
      group.removeFromParent();
      hand.removeFromParent();
      puffMeshes.dispose();
      pickupMeshes.dispose();
      for (const thing of disposables) thing.dispose();
    },
  };
}
