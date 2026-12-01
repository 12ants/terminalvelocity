/**
 * Whether anything that moves has moved since the shadow map was last drawn.
 *
 * The shadow map is baked (`shadowMap.autoUpdate` off): it is redrawn only when its focus
 * drifts past a threshold or something else invalidates it. That suits the city, which
 * does not move, but not what moves through it. A walking body's shadow stayed where the
 * last redraw left it until the focus had drifted 0.75m and then jumped; a bus pulling
 * away from a player standing still left its shadow behind at the stop. Comparing the
 * poses of the few bodies that do move against the ones the map was drawn with, and
 * redrawing when one differs, keeps every moving shadow under its caster and still leaves
 * the map baked whenever nothing moves.
 *
 * Pure apart from reading the objects it is handed; no scene, no renderer.
 */

/** What a caster is to the tracker: where it is, which way it faces, whether it is out. */
export interface ShadowCaster {
  position: { x: number; y: number; z: number };
  rotation: { y: number };
  visible: boolean;
}

/** Below these a caster has not moved, as far as its shadow shows: about a texel of the
 * largest shadow map, and half a degree. */
const POSITION_TOLERANCE = 0.02;
const YAW_TOLERANCE = 0.009;
/** Numbers recorded per caster: x, y, z, yaw, visible. */
const STRIDE = 5;

interface ShadowCasterTracker {
  /** The poses the shadow map was last drawn with, STRIDE numbers per caster. */
  drawn: number[];
}

export function createShadowCasterTracker(): ShadowCasterTracker {
  return { drawn: [] };
}

/** Whether any of `casters` differs from the poses the map was last drawn with: moved,
 * turned, shown or hidden, or a caster come or gone. */
export function shadowCastersMoved(tracker: ShadowCasterTracker, casters: readonly (ShadowCaster | null | undefined)[]): boolean {
  const { drawn } = tracker;
  if (drawn.length !== casters.length * STRIDE) return true;
  for (let index = 0; index < casters.length; index += 1) {
    const caster = casters[index];
    const at = index * STRIDE;
    const visible = caster?.visible ? 1 : 0;
    if (drawn[at + 4] !== visible) return true;
    // Hidden, it casts nothing wherever it is.
    if (!caster || !visible) continue;
    const { x, y, z } = caster.position;
    if (Math.abs(drawn[at] - x) > POSITION_TOLERANCE
      || Math.abs(drawn[at + 1] - y) > POSITION_TOLERANCE
      || Math.abs(drawn[at + 2] - z) > POSITION_TOLERANCE) return true;
    const turn = drawn[at + 3] - caster.rotation.y;
    if (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) > YAW_TOLERANCE) return true;
  }
  return false;
}

/** Records `casters` as what the shadow map has just been drawn with. Reuses the array. */
export function recordShadowCasters(tracker: ShadowCasterTracker, casters: readonly (ShadowCaster | null | undefined)[]): void {
  const { drawn } = tracker;
  drawn.length = casters.length * STRIDE;
  for (let index = 0; index < casters.length; index += 1) {
    const caster = casters[index];
    const at = index * STRIDE;
    drawn[at] = caster?.position.x ?? 0;
    drawn[at + 1] = caster?.position.y ?? 0;
    drawn[at + 2] = caster?.position.z ?? 0;
    drawn[at + 3] = caster?.rotation.y ?? 0;
    drawn[at + 4] = caster?.visible ? 1 : 0;
  }
}
