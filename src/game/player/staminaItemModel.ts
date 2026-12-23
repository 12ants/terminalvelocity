/**
 * The stamina items as drawn: one instanced mesh of small glowing crystals, low-poly and
 * flat-shaded like everything else the player handles, each bobbing and turning over the
 * spot staminaItems.ts placed it on.
 *
 * Their motion is a pure function of the animation clock and of the item's own key, never
 * an accumulator, so a dropped frame, a rebuild or a re-placement shows each crystal exactly
 * where it would have been; and the key gives each its own phase, so a street of them does
 * not bob in step.
 */
import * as THREE from 'three';
import { setInstanceCount } from '@/world/render/instanceCount';
import { ITEM_CAPACITY, ITEM_HOVER, type PlacedItem } from './staminaItems';

/** Metres either side of the hover height. */
export const ITEM_BOB_AMPLITUDE = 0.12;
/** Radians per second: a bob about every two and a half seconds. */
const ITEM_BOB_RATE = 2.4;
/** Radians per second about the vertical: a turn about every four seconds. */
const ITEM_SPIN_RATE = 1.6;
/** The crystal's half-height; its width is about half of that. */
const ITEM_HALF_HEIGHT = 0.3;

/** A phase per item, from its key: a golden-angle step keeps neighbouring keys apart. */
function itemPhase(key: number): number {
  return (key * 2.399963229728653) % (Math.PI * 2);
}

/** Height of an item's centre over its surface at `time` seconds. */
export function itemBob(time: number, key: number): number {
  return ITEM_HOVER + Math.sin(time * ITEM_BOB_RATE + itemPhase(key)) * ITEM_BOB_AMPLITUDE;
}

/** The item's turn about the vertical at `time` seconds. */
export function itemSpin(time: number, key: number): number {
  return time * ITEM_SPIN_RATE + itemPhase(key);
}

export interface StaminaItemModel {
  mesh: THREE.InstancedMesh;
  /** Draws `items` as they stand at `time`, on the animation clock. */
  update(items: readonly PlacedItem[], time: number): void;
  dispose(): void;
}

const _position = new THREE.Vector3();
const _rotation = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);
const _matrix = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);

export function createStaminaItemModel(): StaminaItemModel {
  // An octahedron stretched upright: six vertices, the cheapest shape that still reads as
  // a cut gem from every side.
  const geometry = new THREE.OctahedronGeometry(1, 0);
  geometry.scale(ITEM_HALF_HEIGHT * 0.55, ITEM_HALF_HEIGHT, ITEM_HALF_HEIGHT * 0.55);
  // Emissive, so one can be spotted on a dark roof at night without a light of its own:
  // every real light is charged to every lit fragment in the scene.
  const material = new THREE.MeshStandardMaterial({
    color: 0x7dffcf,
    emissive: 0x2bd9a0,
    emissiveIntensity: 0.9,
    roughness: 0.35,
    metalness: 0.1,
    flatShading: true,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, ITEM_CAPACITY);
  mesh.name = 'stamina-items';
  setInstanceCount(mesh, 0);
  // The instances move every frame, and an instanced mesh's bounds are computed once from
  // wherever they first stood; culled against those, items placed later would vanish.
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  return {
    mesh,
    update(items, time) {
      const count = Math.min(items.length, ITEM_CAPACITY);
      for (let index = 0; index < count; index += 1) {
        const item = items[index];
        _position.set(item.x, item.y + itemBob(time, item.key), item.z);
        _rotation.setFromAxisAngle(_up, itemSpin(time, item.key));
        _matrix.compose(_position, _rotation, _scale);
        mesh.setMatrixAt(index, _matrix);
      }
      setInstanceCount(mesh, count);
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
