/**
 * Which placements survive a per-snapshot cap.
 *
 * Every procedural street stage (lamps, shelters, post boxes, benches and bins, neon)
 * produces more candidates than it may draw, and each used to keep whichever came first:
 * `generate(...).slice(0, cap)`. First meant road-array order, or storefront id order, so
 * the survivors had nothing to do with the player. A street right beside them could go
 * dark because a road 600m away was listed earlier, and when the anchor moved and a new
 * road entered the list ahead of theirs, lamps they were standing under dropped out of
 * the batch on the next rebuild. The cap should cost the placements furthest away.
 */

interface Placed {
  x: number;
  z: number;
}

const positionOfPlaced = (item: Placed): Placed => item;

/**
 * The `limit` items nearest to `anchor` among those within `radius` of it, returned in
 * their original relative order. `positionOf` says where an item stands.
 *
 * Original order rather than distance order on purpose: a prop's identity
 * (registerWorldProps) embeds its index in the batch, and a knocked-over lamp is
 * remembered by that identity across rebuilds (propLayer). Sorting the output by distance
 * would renumber every lamp each time the anchor moved; keeping input order renumbers
 * nothing unless the chosen set itself changes, which is no worse than before.
 *
 * Ties at the cut go to the earlier item, so the result is a pure function of the input.
 */
export function keepNearestBy<T>(
  items: readonly T[],
  positionOf: (item: T) => Placed,
  anchor: Placed,
  limit: number,
  radius = Infinity,
): T[] {
  if (limit <= 0 || !items.length) return [];
  const radiusSq = radius * radius;
  const distanceSq = new Float64Array(items.length);
  const kept: number[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const position = positionOf(items[index]);
    const dx = position.x - anchor.x;
    const dz = position.z - anchor.z;
    const squared = dx * dx + dz * dz;
    // Negated so a NaN fails it too: a placement with a non-finite coordinate is dropped
    // rather than allowed to sort anywhere at all.
    if (!(squared <= radiusSq)) continue;
    distanceSq[index] = squared;
    kept.push(index);
  }
  if (kept.length > limit) {
    kept.sort((a, b) => distanceSq[a] - distanceSq[b] || a - b);
    kept.length = limit;
    kept.sort((a, b) => a - b);
  }
  const result: T[] = new Array(kept.length);
  for (let index = 0; index < kept.length; index += 1) result[index] = items[kept[index]];
  return result;
}

/** keepNearestBy for placements that carry their own `x`/`z`. */
export function keepNearest<T extends Placed>(
  items: readonly T[],
  anchor: Placed,
  limit: number,
  radius = Infinity,
): T[] {
  return keepNearestBy(items, positionOfPlaced, anchor, limit, radius);
}
