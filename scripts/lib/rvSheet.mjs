/**
 * The RV's one sheet: 8 by 8 small pictures of what it is made of, inside and out, each worn a
 * little (build-rv.mjs). One sheet for everything, so the whole vehicle is a handful of draws,
 * and a picture rather than a colour per corner, so the cabin's lamps can light it by the same
 * sheet (rvModel.ts).
 */
import { valueNoise } from './carWear.mjs';

export const RV_SHEET = 512;
const CELLS = 8;
const CELL = RV_SHEET / CELLS;
/** Pixels kept clear round a picture, which its neighbours blur into from afar. */
const PAD = 3;
/** Metres a picture covers before it is stretched over a larger face. */
const CELL_METRES = 1.2;

const channels = (hex) => [hex >> 16, (hex >> 8) & 255, hex & 255];
const mix = (a, b, t) => a.map((value, at) => value + (b[at] - value) * t);
const inBand = (value, every, wide) => ((value % every) + every) % every < wide;

const plain = (hex, wear = 0.16) => (x, y, seed) => {
  const cloud = valueNoise(x * 0.11, y * 0.11, seed, 5) * 0.65 + valueNoise(x * 0.4, y * 0.4, seed, 6) * 0.35;
  return channels(hex).map((value) => value * (1 - wear * cloud));
};
const wood = (hex, dark) => (x, y, seed) => {
  const grain = valueNoise(x * 0.05, y * 0.9, seed, 7) * 0.6 + valueNoise(x * 0.14, y * 2.1, seed, 8) * 0.4;
  return mix(channels(hex), channels(dark), grain * 0.75);
};
const over = (base, draw) => (x, y, seed) => {
  const on = draw(x, y);
  return on === null || on === undefined ? base(x, y, seed) : channels(on);
};
const cream = plain(0xd8cba9);

/** By name: a painter of x, y in pixels of its picture, y down. */
const LOOKS = {
  // Outside.
  cream: plain(0xcfc3a3),
  creamLow: (x, y, seed) => mix(plain(0xc4b795)(x, y, seed), channels(0x6f604a), Math.max(0, (y - 30) / 34) * 0.55 * valueNoise(x * 0.2, y * 0.05, seed, 3)),
  brown: plain(0x5a3420),
  orange: plain(0xb8622a),
  gold: plain(0xc79a45),
  roof: plain(0xb5ad98, 0.3),
  trim: plain(0x24231f),
  chrome: plain(0x9a978f, 0.3),
  rubber: plain(0x1b1b1a),
  under: plain(0x151413),
  grille: over(plain(0x8d8a82), (x, y) => (inBand(y, 7, 4) ? 0x1a1917 : null)),
  solar: over(plain(0x141d33), (x, y) => (inBand(x, 16, 1.2) || inBand(y, 16, 1.2) ? 0x8f97a3 : null)),
  deck: over(wood(0x7f6a4c, 0x55432d), (x, y) => (inBand(y, 11, 1.4) ? 0x2c241a : null)),
  canvas: over(plain(0xb8622a), (x) => (inBand(x, 16, 8) ? 0xd8cba9 : null)),
  tarp: plain(0x3f5a4a, 0.3),
  plate: over(plain(0xd6d3c6), (x, y) => (y > 22 && y < 42 && [8, 16, 24, 36, 44, 52].some((at) => x > at && x < at + 5) ? 0x22211f : null)),
  // The cabin's lining and its fittings.
  wall: over(cream, (x) => (inBand(x, 16, 0.9) ? 0xb9ac8b : null)),
  ceiling: plain(0xd3ccb6),
  panel: wood(0x9a6a3c, 0x6d4524),
  panelDark: wood(0x70472a, 0x4b2d19),
  cupboard: over(wood(0x9a6a3c, 0x6d4524), (x, y) => {
    if (x < 2 || x > 61 || y < 2 || y > 61 || (x > 30.5 && x < 33.5)) return 0x3d2614;
    return y > 9 && y < 13 && (Math.abs(x - 26) < 3 || Math.abs(x - 38) < 3) ? 0xc79a45 : null;
  }),
  drawers: over(wood(0x9a6a3c, 0x6d4524), (x, y) => {
    if (x < 2 || x > 61 || inBand(y, 21, 2)) return 0x3d2614;
    return inBand(y - 9, 21, 4) && Math.abs(x - 32) < 6 ? 0xc79a45 : null;
  }),
  floor: over(wood(0x86603b, 0x5e3f24), (x, y) => (inBand(y, 13, 1.1) ? 0x39261a : null)),
  tiles: over(plain(0xc9bfa2), (x, y) => (inBand(x, 16, 1) || inBand(y, 16, 1) ? 0x8a8069 : (Math.floor(x / 16) + Math.floor(y / 16)) % 2 ? 0x9d5a30 : null)),
  counter: plain(0xb3a27c, 0.35),
  steel: plain(0x9c9c98, 0.3),
  black: plain(0x1d1d1c),
  stove: over(plain(0x2a2a29), (x, y) => {
    const near = Math.min(...[[17, 17], [47, 17], [17, 47], [47, 47]].map(([a, b]) => Math.hypot(x - a, y - b)));
    return near < 3 ? 0x8a8a86 : near < 12 && inBand(near, 4, 1.6) ? 0x77736b : null;
  }),
  oven: over(plain(0x8f8c84), (x, y) => {
    if (y < 12) return [10, 22, 42, 54].some((at) => Math.hypot(x - at, y - 6) < 3) ? 0x1d1d1c : null;
    if (y > 15 && y < 19 && x > 8 && x < 56) return 0x33322f;
    return x > 10 && x < 54 && y > 24 && y < 50 ? 0x161514 : null;
  }),
  fridge: over(plain(0xc9b98b), (x, y) => {
    if (y > 19 && y < 21) return 0x5b5038;
    if (x > 54 && x < 58 && ((y > 6 && y < 16) || (y > 25 && y < 40))) return 0x77736b;
    if (x > 12 && x < 26 && y > 25 && y < 36) return 0xe8e2cd;
    if (Math.hypot(x - 19, y - 26) < 2) return 0xa3281e;
    if (x > 32 && x < 43 && y > 28 && y < 42) return y < 34 ? 0x5c88a0 : 0x5f7a43;
    return null;
  }),
  plaid: over(plain(0x8c4a28), (x, y) => {
    const [a, b] = [inBand(x, 16, 5), inBand(y, 16, 5)];
    if (inBand(x + 5, 16, 1.4) || inBand(y + 5, 16, 1.4)) return 0xc79a45;
    return a && b ? 0x3a2417 : a || b ? 0x633420 : null;
  }),
  vinyl: plain(0x6b4930),
  quilt: over(plain(0xb9aa85), (x, y) => {
    const [a, b] = [Math.floor(x / 10.7), Math.floor(y / 10.7)];
    if (inBand(x, 10.7, 1) || inBand(y, 10.7, 1)) return 0x8e8163;
    return [null, 0xa85a2c, 0x5a6e55, null, 0x6e3c26][(a * 3 + b * 2) % 5];
  }),
  linen: plain(0xd9d2c0),
  curtain: over(plain(0xb06a35), (x) => (inBand(x, 8, 2.6) ? 0x7f4622 : null)),
  rug: over(plain(0x7a3422), (x, y) => {
    const edge = Math.min(x, 63 - x, y, 63 - y);
    if (edge < 4 || (edge > 8 && edge < 10)) return 0xc7ad74;
    return Math.abs(x - 32) / 13 + Math.abs(y - 32) / 20 < 1 ? 0x2f4a46 : null;
  }),
  pegboard: over(plain(0xa5814f), (x, y) => {
    // The tools on it: a saw, a hammer, spanners and a square.
    if (y > 12 && y < 22 && x > 6 && x < 24 && y < 14 + (x - 6) * 0.45) return 0xa9a8a2;
    if (x >= 24 && x < 30 && y > 11 && y < 23) return 0x6d3a1e;
    if (x > 37 && x < 40 && y > 14 && y < 34) return 0x7d5a32;
    if (x > 33 && x < 44 && y > 10 && y < 15) return 0x4a4a48;
    for (const [at, long] of [[49, 26], [54, 21], [59, 16]]) if (Math.abs(x - at) < 1.3 && y > 10 && y < 10 + long) return 0xb7b5ae;
    if ((x > 8 && x < 11 && y > 30 && y < 50) || (y > 47 && y < 50 && x > 8 && x < 24)) return 0xb7b5ae;
    return Math.hypot(((x % 5) + 5) % 5 - 2.5, ((y % 5) + 5) % 5 - 2.5) < 0.9 ? 0x5a4021 : null;
  }),
  locker: over(plain(0x5d6a58, 0.25), (x, y) => {
    if (x < 2 || x > 61 || y < 1 || y > 62 || Math.abs(x - 32) < 1) return 0x2a3028;
    if (y > 30 && y < 38 && (Math.abs(x - 27) < 1.5 || Math.abs(x - 37) < 1.5)) return 0xc9c6bc;
    return y > 7 && y < 16 && inBand(y, 3, 1.2) && (Math.abs(x - 16) < 8 || Math.abs(x - 48) < 8) ? 0x2a3028 : null;
  }),
  crate: over(wood(0xa78355, 0x7a5a35), (x, y) => (inBand(y, 16, 1.8) || x < 5 || x > 58 ? 0x54391f : null)),
  red: plain(0x9b2a1f),
  jars: over(plain(0x4b2d19), (x, y) => {
    const at = Math.floor(x / 10.7);
    const inX = x - at * 10.7;
    if (inX < 1.5 || inX > 9.2 || y < 18) return null;
    return y < 26 ? 0xb49a52 : [0x9a5a2a, 0xc9b98b, 0x6b7a3c, 0x7f2f20, 0xd8cba9, 0x4f3a22][at];
  }),
  books: over(plain(0x4b2d19), (x, y) => {
    const at = Math.floor(x / 5);
    return y < 12 + ((at * 7) % 11) || x - at * 5 > 4.2 ? null : [0x7f2f20, 0x2f4a46, 0xc7ad74, 0x47536b, 0x6b7a3c, 0xb8622a, 0x3a2417][at % 7];
  }),
  map: over(plain(0xd3c79f), (x, y) => {
    if (Math.abs(y - (20 + Math.sin(x * 0.16) * 9)) < 2.4) return 0x6e93a3;
    if (Math.abs(x - (30 + Math.sin(y * 0.12) * 8)) < 1.1) return 0xa3281e;
    return x > 40 && y > 34 ? 0x8f9c6a : null;
  }),
  dash: over(plain(0x33291f), (x, y) => {
    if (Math.hypot(x - 14, y - 26) < 8) return Math.hypot(x - 14, y - 26) < 6 ? 0x11100f : 0x9a978f;
    if (Math.hypot(x - 32, y - 26) < 8) return Math.hypot(x - 32, y - 26) < 6 ? 0x11100f : 0x9a978f;
    return x > 44 && x < 60 && y > 18 && y < 32 ? 0x0f0f0e : null;
  }),
  leaf: plain(0x4a6238, 0.45),
  lamp: plain(0xfff1cf, 0.03),
};
const NAMES = Object.keys(LOOKS);
if (NAMES.length > CELLS * CELLS) throw new Error('rv sheet: more looks than cells');

export function rvSheet() {
  const pixels = new Uint8Array(RV_SHEET * RV_SHEET * 3);
  NAMES.forEach((name, index) => {
    const [left, top] = [(index % CELLS) * CELL, Math.floor(index / CELLS) * CELL];
    for (let y = 0; y < CELL; y += 1) {
      for (let x = 0; x < CELL; x += 1) {
        const color = LOOKS[name](x + 0.5, y + 0.5, index * 17);
        for (let c = 0; c < 3; c += 1) pixels[((top + y) * RV_SHEET + left + x) * 3 + c] = Math.max(0, Math.min(255, Math.round(color[c])));
      }
    }
  });
  return pixels;
}

/** Faces whose whole picture is drawn on them whatever their size: a stove, not a stuff. */
const WHOLE = new Set(['stove', 'oven', 'fridge', 'cupboard', 'drawers', 'pegboard', 'locker', 'jars', 'books', 'map', 'dash', 'rug', 'plate', 'crate', 'quilt', 'solar', 'curtain']);

/** Where on the sheet each corner of a face is drawn from. */
export function rvPoints(look, corners, normal) {
  const index = NAMES.indexOf(look);
  if (index < 0) throw new Error(`rv sheet: no look named ${look}`);
  const [nx, ny, nz] = normal.map(Math.abs);
  // Across and up as someone facing it sees it; lengthwise along the vehicle when it lies flat.
  const flat = ny >= Math.max(nx, nz);
  const at = flat ? corners.map(([x, , z]) => [z, x])
    : nx > nz ? corners.map(([, y, z]) => [normal[0] > 0 ? -z : z, -y]) : corners.map(([x, y]) => [normal[2] > 0 ? x : -x, -y]);
  const low = [0, 1].map((axis) => Math.min(...at.map((point) => point[axis])));
  const span = [0, 1].map((axis) => Math.max(...at.map((point) => point[axis])) - low[axis]);
  const [left, top] = [(index % CELLS) * CELL, Math.floor(index / CELLS) * CELL];
  return at.map((point) => [0, 1].map((axis) => {
    const share = WHOLE.has(look) ? 1 : Math.min(1, span[axis] / CELL_METRES);
    const along = span[axis] > 1e-6 ? ((point[axis] - low[axis]) / span[axis]) * share : 0;
    return ([left, top][axis] + PAD + along * (CELL - PAD * 2)) / RV_SHEET;
  }));
}
