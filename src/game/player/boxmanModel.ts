/**
 * The boxman: gta11's playable character, and the skeleton every on-foot body here is baked onto.
 *
 * Only the GLB and its clips come across from gta11. Its Sketchbook state machine and
 * Cannon capsule do not: the walker is still moved by this game's character controller,
 * and this model only stands where that puts it and plays the clip boxmanAnimation picks.
 *
 * The asset is authored at Sketchbook's scale, where the character is about a metre tall.
 * It is measured on load and scaled to BOXMAN_HEIGHT rather than by a constant, so a
 * re-export at another scale still stands 1.75m with its feet on the group's origin.
 *
 * The other characters (characterCatalog.ts) are baked onto this same skeleton with these
 * same clips, so the loader takes any of their URLs and nothing below tells them apart.
 */
import * as THREE from 'three';
import { gltfLoader } from '@/game/gltfLoaders';
import { CHARACTERS, DEFAULT_CHARACTER } from './characterCatalog';
import { applyStandingPull } from '@/world/render/depthBias';
import { disposeModel } from '@/world/render/disposeModel';
import { createFootPlant } from './footPlant';
import { createRiderRig } from './riderRig';
import type { Point, RiderPose } from './riderPose';
import type { Footwell } from '@/game/vehicles/gtaVehicleModel';
import { boxmanClipLoops, boxmanClipStands, boxmanFadeSeconds, type BoxmanClip } from './boxmanAnimation';

export const BOXMAN_HEIGHT = 1.75;
/** Half his width across the shoulders, for the shadow a lit board throws (noSigns.ts). */
export const BOXMAN_SHADOW_RADIUS = 0.3;

export interface BoxmanModel {
  /** Feet on its origin, facing +z. Parented under the walker's own group. */
  group: THREE.Group;
  /** Every material on the character, for the walker's fade-in. */
  materials: THREE.Material[];
  /** Crossfades to `clip` and plays it at `timeScale` (negative runs it backwards, which
   * is how the stride walks back); a repeat call only updates the rate. */
  play(clip: BoxmanClip, timeScale: number): void;
  /** The clip's authored length, seconds, or 0 if the GLB lacks it. */
  duration(clip: BoxmanClip): number;
  update(dt: number): void;
  /** Bends the body to `pose`, in the group's frame, over the clip that is playing: how a
   * horse is ridden, which no clip covers. Holds until the next `update`. */
  ride(pose: RiderPose, weight: number): void;
  /** Puts the hands on what is held (riderRig.ts's reach), over the clip, as `ride` does. */
  reach(right: Point, left: Point | null, weight: number): void;
  /** Whether it stands on the ground outdoors, so the streets never cover its soles
   * (applyStandingPull). Off for anyone aboard something, or they show through its walls. */
  setGrounded(grounded: boolean): void;
  /** Stretches a sitter's legs out ahead where their feet would go through the floor of
   * `footwell`, over the clip, as `ride` does. `seatY` is the group's height in its frame. */
  tuckLegs(footwell: Footwell, seatY: number, weight: number): void;
  dispose(): void;
}

export function loadBoxmanModel(url: string = CHARACTERS[DEFAULT_CHARACTER].url): Promise<BoxmanModel> {
  return new Promise((resolve, reject) => {
    gltfLoader().load(url, (gltf) => {
      const character = gltf.scene;
      const materials = new Set<THREE.Material>();
      const grounded = { value: 1 };
      character.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        // A skinned mesh is culled by its bind-pose bounds, which the clips swing the arms
        // out past: a sprinting arm would blink out at the edge of the view.
        object.frustumCulled = false;
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
          if (!materials.has(material)) applyStandingPull(object, material, grounded);
          materials.add(material);
        }
      });

      const bounds = new THREE.Box3().setFromObject(character, true);
      const height = bounds.max.y - bounds.min.y;
      const scale = height > 0 ? BOXMAN_HEIGHT / height : 1;
      character.scale.setScalar(scale);
      character.position.y = -bounds.min.y * scale;

      const group = new THREE.Group();
      group.name = 'boxman';
      group.add(character);

      const rider = createRiderRig(group);
      const plant = createFootPlant(group, character);
      const mixer = new THREE.AnimationMixer(character);
      const actions = new Map<BoxmanClip, THREE.AnimationAction>();
      const action = (clip: BoxmanClip) => {
        let found = actions.get(clip);
        if (found) return found;
        const source = THREE.AnimationClip.findByName(gltf.animations, clip);
        if (!source) return null;
        found = mixer.clipAction(source);
        if (!boxmanClipLoops(clip)) {
          found.setLoop(THREE.LoopOnce, 1);
          found.clampWhenFinished = true;
        }
        actions.set(clip, found);
        return found;
      };
      let current: BoxmanClip | null = null;
      const play = (clip: BoxmanClip, timeScale: number) => {
        const next = action(clip);
        if (!next) return;
        next.timeScale = timeScale;
        if (clip === current) return;
        const previous = current ? action(current) : null;
        const fade = previous ? boxmanFadeSeconds(clip) : 0;
        next.reset().fadeIn(fade).play();
        previous?.fadeOut(fade);
        current = clip;
      };
      play('idle', 1);

      resolve({
        group,
        materials: [...materials],
        play,
        duration: (clip) => THREE.AnimationClip.findByName(gltf.animations, clip)?.duration ?? 0,
        update(dt) {
          rider?.release();
          mixer.update(dt);
          plant.update(current !== null && boxmanClipStands(current), dt);
        },
        ride(pose, weight) {
          rider?.apply(pose, weight);
        },
        reach(right, left, weight) {
          rider?.reach(right, left, weight);
        },
        setGrounded(on) {
          grounded.value = on ? 1 : 0;
        },
        tuckLegs(footwell, seatY, weight) {
          rider?.tuckLegs(footwell.floor - seatY, footwell.ahead ?? Infinity, weight);
        },
        dispose() {
          mixer.stopAllAction();
          disposeModel(character);
        },
      });
    }, undefined, (error) => {
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}
