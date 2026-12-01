/**
 * Where the walker or the blob stands after the ground under it was rebuilt: a new
 * snapshot (a restream round a moved player, a teleport), or the hills switched on or off.
 * The physics bodies have regroundBodies; these two are not bodies.
 */

/** Under this over the old ground the walker counts as standing on it. */
const RESTING = 1;

/**
 * The new feet height for a walker with its feet at `y`, where the terrain under it was
 * `before` and is now `after`. `settle` answers what a body with its feet at a height
 * stands on there.
 *
 * Settled from its own height over the new terrain, not from above everything: from
 * above, a walker in a tunnel was lifted onto the hill over it, and one under a bridge
 * onto the deck, every time the world restreamed round them.
 */
export function regroundFeetY(y: number, before: number, after: number, settle: (feetY: number) => number): number {
  const clearance = y - before;
  const settled = settle(after + clearance);
  return clearance < RESTING || y < settled ? settled : y;
}
