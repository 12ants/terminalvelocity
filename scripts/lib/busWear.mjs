/**
 * What years on the last route have done to the SL bus, as two small sheets
 * (build-sl-bus.mjs draws them into its GLB).
 *
 * `paintSheet` is the bodywork laid out flat, the two sides, the roof and the two ends: paint
 * gone dull and chalky, soot run down from the roof and the windows, road dirt thrown up along
 * the skirts, rust at the arches and the lower edges, a panel off another bus. `grimeSheet`
 * repeats over everything aboard, stained and rubbed, and only ever darkens what it lies on.
 *
 * In the model and not in a shader, so that a phone on low automatic quality, which leaves
 * the walls' and props' wear out (src/world/render/wear.ts), still gets a worn bus, and so
 * the garage's bus and other players' are as worn as the one that is ridden.
 */
import { valueNoise } from './carWear.mjs';

export const PAINT_SHEET = 512;
export const GRIME_SHEET = 128;
/** Metres the grime sheet covers before it repeats. */
const GRIME_METRES = 2;

const HALF_LENGTH = 5.5;
const HALF_WIDTH = 1.42;
const HEIGHT = 3.2;
/** Where each view of the bus lies on the paint sheet: x, y, width, height in pixels. */
const VIEWS = {
  left: [0, 0, 512, 144], right: [0, 144, 512, 144], top: [0, 288, 512, 128],
  front: [0, 416, 256, 96], rear: [256, 416, 256, 96],
};
const PAD = 1;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const linear = (byte) => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const encoded = (value) => Math.round(255 * clamp01(value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
const channels = (hex) => [hex >> 16, (hex >> 8) & 255, hex & 255];

/** How strongly the wear is laid on, outside and in. At 1 the bus looked wrecked rather than
 * old, and at half the dirt was still the first thing one saw of it. */
const PAINT_WEAR = 0.18;
const GRIME_WEAR = 0.18;

const PAINT = 0x86201c;
/** A replaced panel, resprayed from a tin that did not quite match. */
const RESPRAY = 0x8c2a1e;
const CHALK = 0x8a4a3f;
const SOOT = 0x231d1a;
const DIRT = 0x554a3c;
const RUST = [0x6f3a1c, 0x4a2413];
const PRIMER = 0x7a6a60;

/** The paint's own colour in the material, which the sheet is multiplied by: as bright in each
 * channel as anything drawn on the sheet, so that rust and dirt can be told on red. */
export const PAINT_FACTOR = 0x906a60;

/** Where on the paint sheet a point of the bodywork is drawn from, 0 to 1, for the side of
 * the bus its face looks out of. */
export function paintPoint([x, y, z], [nx, ny, nz]) {
  let view = 'top';
  let [u, v] = [z / HALF_LENGTH / 2 + 0.5, x / HALF_WIDTH / 2 + 0.5];
  if (Math.abs(nz) > Math.max(Math.abs(nx), Math.abs(ny))) {
    view = nz > 0 ? 'front' : 'rear';
    [u, v] = [v, 1 - y / HEIGHT];
  } else if (Math.abs(nx) > Math.abs(ny)) {
    view = nx > 0 ? 'left' : 'right';
    v = 1 - y / HEIGHT;
  }
  const [x0, y0, w, h] = VIEWS[view];
  return [(x0 + PAD + clamp01(u) * (w - PAD * 2)) / PAINT_SHEET, (y0 + PAD + clamp01(v) * (h - PAD * 2)) / PAINT_SHEET];
}

/** The same for everything aboard, whose sheet repeats: metres, laid from whichever side the
 * face looks, with dirt running downwards on what stands up. */
export function grimePoint([x, y, z], [nx, ny, nz]) {
  const flat = Math.abs(ny) >= Math.max(Math.abs(nx), Math.abs(nz));
  const at = flat ? [x, z] : Math.abs(nx) > Math.abs(nz) ? [z, -y] : [x, -y];
  return at.map((metres) => metres / GRIME_METRES);
}

const rough = (x, y, z, seed) => valueNoise(x, y, z, seed) * 0.55 + valueNoise(x * 2.1, y * 2.1, z * 2.1, seed + 1) * 0.3
  + valueNoise(x * 4.3, y * 4.3, z * 4.3, seed + 2) * 0.15;

/** The bodywork's colour at a point of it, sRGB bytes. */
function paintAt(view, x, y, z, wheels) {
  const color = channels(PAINT);
  const over = (hex, alpha) => channels(hex).forEach((value, c) => { color[c] = mix(color[c], value, clamp01(alpha * PAINT_WEAR)); });
  const grain = valueNoise(x * 23, y * 23, z * 23, 3);
  const side = view === 'left' || view === 'right';
  if ((view === 'left' && z > -3.9 && z < -2.1 && y < 1.25) || (view === 'right' && z > 3.7 && z < 4.6 && y < 1.2)) over(RESPRAY, 0.85);
  over(SOOT, 0.12 + (0.5 - grain) * 0.3);
  over(CHALK, smooth(0.45, 0.72, rough(x * 0.9, y * 0.9, z * 0.9, 31)) * (view === 'top' ? 0.6 : 0.42));
  if (view === 'top') {
    over(SOOT, 0.2 + 0.5 * smooth(0.4, 0.75, rough(x * 1.3, 0, z * 0.7, 51)));
  } else {
    // Down from the roof's edge and from the window sills, in runs a hand wide.
    const along = side ? z : x + 20;
    const run = smooth(0.42, 0.8, valueNoise(along * 5.5, y * 0.35, 0, 71) * 0.6 + valueNoise(along * 13, y * 0.5, 0, 73) * 0.4);
    over(SOOT, run * 0.75 * Math.max(smooth(1.9, HEIGHT, y), y < 1.45 ? smooth(0.55, 1.45, y) : 0));
    const behind = side && wheels.some((axle) => z < axle && z > axle - 1.3) ? 0.3 : 0;
    over(DIRT, (1 - smooth(0.4, 1 + behind + grain * 0.35, y)) * (0.55 + grain * 0.4));
    if (view === 'rear') over(SOOT, 0.55 * (1 - smooth(0.6, 2, y)) + 0.15);
  }
  const hub = side ? Math.min(...wheels.map((axle) => Math.hypot(z - axle, y - 0.495))) : Infinity;
  const edge = view === 'top' ? 0 : Math.max(1 - smooth(0.6, 0.86, hub), 1 - smooth(0.36, 0.62, y));
  const eaten = edge * 0.42 + rough(x * 4.5, y * 4.5, z * 4.5, 11) * 0.8;
  const rusted = smooth(0.76, 0.79, eaten);
  over(RUST[0], smooth(0.68, 0.76, eaten) * 0.45);
  over(RUST[grain > 0.5 ? 0 : 1], rusted * 1.7);
  return color;
}

/** RGB, PAINT_SHEET square. `wheels` are the two axles' z. */
export function paintSheet(wheels) {
  const pixels = new Uint8Array(PAINT_SHEET * PAINT_SHEET * 3);
  const factor = channels(PAINT_FACTOR).map(linear);
  const put = (px, py, color) => color.forEach((value, c) => {
    pixels[(py * PAINT_SHEET + px) * 3 + c] = encoded(linear(value) / factor[c]);
  });
  for (const [view, [x0, y0, w, h]] of Object.entries(VIEWS)) {
    for (let j = 0; j < h; j += 1) {
      for (let i = 0; i < w; i += 1) {
        const u = clamp01((i + 0.5 - PAD) / (w - PAD * 2));
        const v = clamp01((j + 0.5 - PAD) / (h - PAD * 2));
        const [along, across, height] = [(u - 0.5) * HALF_LENGTH * 2, (v - 0.5) * HALF_WIDTH * 2, (1 - v) * HEIGHT];
        let point = [across, HEIGHT, along];
        if (view === 'left' || view === 'right') point = [view === 'left' ? HALF_WIDTH : -HALF_WIDTH, height, along];
        else if (view !== 'top') point = [(u - 0.5) * HALF_WIDTH * 2, height, view === 'front' ? HALF_LENGTH : -HALF_LENGTH];
        put(x0 + i, y0 + j, paintAt(view, ...point, wheels));
      }
    }
  }
  // Scrapes along the sides at the height of bollards and other cars, down to the primer.
  for (const [view, z, y, length] of [
    ['left', 3.9, 0.95, 1.1], ['left', -1.2, 0.72, 1.7], ['left', -1.4, 0.8, 0.9], ['left', -4.9, 1.1, 0.7],
    ['right', 4.2, 0.85, 0.9], ['right', 1.2, 1.02, 1.5], ['right', -3.6, 0.78, 1.3], ['right', -4.8, 1.2, 0.5],
  ]) {
    const [x0, y0, w, h] = VIEWS[view];
    const px = w / HALF_LENGTH / 2;
    for (let i = 0; i < length * px; i += 1) {
      const at = Math.round(x0 + (z + HALF_LENGTH) * px + i);
      if (at >= x0 + w || valueNoise(i * 0.4, y * 9, 0, 91) < 0.35) continue;
      put(at, Math.round(y0 + (1 - y / HEIGHT) * h + Math.sin(i * 0.07)), channels(PAINT).map((value, c) => mix(value, channels(PRIMER)[c], PAINT_WEAR)));
    }
  }
  return pixels;
}

/** RGB, GRIME_SHEET square, repeating both ways. */
export function grimeSheet() {
  const pixels = new Uint8Array(GRIME_SHEET * GRIME_SHEET * 3);
  // Blended with itself one sheet over, so that the edges meet.
  const tiled = (u, v, fx, fy, seed) => {
    const at = (du, dv) => valueNoise((u - du) * fx + 50, (v - dv) * fy + 50, 0, seed);
    return mix(mix(at(0, 0), at(1, 0), u), mix(at(0, 1), at(1, 1), u), v);
  };
  for (let j = 0; j < GRIME_SHEET; j += 1) {
    for (let i = 0; i < GRIME_SHEET; i += 1) {
      const [u, v] = [(i + 0.5) / GRIME_SHEET, (j + 0.5) / GRIME_SHEET];
      const stain = smooth(0.46, 0.68, tiled(u, v, 5, 5, 5) * 0.7 + tiled(u, v, 13, 13, 7) * 0.3);
      const run = smooth(0.5, 0.75, tiled(u, v, 17, 2, 9));
      const grain = tiled(u, v, 60, 60, 11) - 0.5;
      const dark = clamp01((0.08 + stain * 0.42 + run * 0.2 + grain * 0.2) * GRIME_WEAR);
      // Brown rather than grey: smoke, hands and wet shoes.
      [0.86, 1, 1.18].forEach((share, c) => { pixels[(j * GRIME_SHEET + i) * 3 + c] = Math.round(255 * clamp01(1 - dark * share)); });
    }
  }
  return pixels;
}
