/**
 * Not working out matrices nobody has changed.
 *
 * three composes every object's matrix from its position, turn and scale each frame, moved
 * or not, drawn or not. Of the thousand or so objects in a frame in the city, half are the
 * world's own layers, whose vertices already stand in world coordinates, and another sixth
 * the bus, waiting out of sight for its next ride: on a slow phone that was a twentieth of
 * the frame.
 */
import * as THREE from 'three';

/**
 * Fixes everything under `root` where it stands now, but for `moving` (the planes that
 * follow the player). For a world layer going into the scene: anything placed later has to
 * be placed before this, or keep its own `matrixAutoUpdate`.
 */
export function fixTransforms(root: THREE.Object3D, moving: readonly THREE.Object3D[] = []): void {
  root.traverse((object) => {
    if (!object.matrixAutoUpdate || moving.includes(object)) return;
    object.updateMatrix();
    object.matrixWorldNeedsUpdate = true;
    object.matrixAutoUpdate = false;
  });
}

/**
 * Leaves the matrices under `object` alone while it is hidden. The first update after it is
 * shown again is a full one: what it hangs from has moved meanwhile, and three passes that
 * on only in the frame it happens.
 */
export function skipTransformsWhileHidden(object: THREE.Object3D): void {
  const update = object.updateMatrixWorld;
  let skipped = false;
  object.updateMatrixWorld = function updateMatrixWorld(force?: boolean) {
    if (!this.visible) {
      skipped = true;
      return;
    }
    update.call(this, force || skipped);
    skipped = false;
  };
}
