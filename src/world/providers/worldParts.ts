/**
 * A snapshot handed from the decode worker to the main thread in parts.
 *
 * Whole, it is one structured clone the main thread cannot interrupt: some 100 ms on a
 * desktop for a town, three times that on a phone, and a frozen picture every time the world
 * streamed in. In parts, each is a task of its own with frames drawn between.
 */

/** Values (numbers, strings, objects) in a part: about a millisecond of cloning. */
export const PART_WEIGHT = 6_000;

export interface WorldPart {
  key: string;
  items: unknown[];
}

export interface PartedWorld {
  /** Everything but the lists worth splitting; those are here too, empty. */
  head: Record<string, unknown>;
  parts: WorldPart[];
}

function weigh(value: unknown): number {
  if (value === null || typeof value !== 'object') return 1;
  let weight = 1;
  if (Array.isArray(value)) for (const item of value) weight += weigh(item);
  else for (const key in value) weight += weigh((value as Record<string, unknown>)[key]);
  return weight;
}

export function splitWorld(world: object, partWeight = PART_WEIGHT): PartedWorld {
  const head: Record<string, unknown> = {};
  const parts: WorldPart[] = [];
  for (const [key, value] of Object.entries(world)) {
    if (!Array.isArray(value)) {
      head[key] = value;
      continue;
    }
    head[key] = [];
    let items: unknown[] = [];
    let weight = 0;
    for (const item of value) {
      const own = weigh(item);
      if (items.length && weight + own > partWeight) {
        parts.push({ key, items });
        items = [];
        weight = 0;
      }
      items.push(item);
      weight += own;
    }
    if (items.length) parts.push({ key, items });
  }
  return { head, parts };
}

/** Puts a part where it came from. They arrive in order. */
export function addPart(head: Record<string, unknown>, { key, items }: WorldPart): void {
  const list = head[key] as unknown[];
  for (const item of items) list.push(item);
}
