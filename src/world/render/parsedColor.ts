import * as THREE from 'three';

/** Past this many distinct strings the cache starts over: wall colours are varied per
 * building, so a long drive meets an unbounded number of them. */
const MAX_PARSED_COLORS = 4_096;
const parsed = new Map<string, THREE.Color>();

/**
 * A colour string parsed once and shared. Instanced batches set a colour per instance,
 * and `Color.set(string)` runs a regex parse and an sRGB conversion each time: measured as
 * a fifth of the balconies' slice, thousands of times over for the same few swatches.
 *
 * The returned colour is shared: read it, copy it, never write to it.
 */
export function parsedColor(value: string): THREE.Color {
  let color = parsed.get(value);
  if (!color) {
    if (parsed.size >= MAX_PARSED_COLORS) parsed.clear();
    color = new THREE.Color(value);
    parsed.set(value, color);
  }
  return color;
}
