/**
 * The four main characters, as numbers and paint: how each is built, what they wear and
 * what is painted on it. characterBody.mjs turns one into a mesh, build-main-characters.mjs
 * writes it as a GLB for rig-characters.mjs to bake.
 *
 * Paint is a function of where on the body a pixel is, not of the pixel: `a` the angle round
 * from the front, `y` the height in metres, `x` the sideways offset on the face. A pocket is
 * then where a pocket is, whatever the sheet's layout.
 */
import { HEAD_ROUND, INSET, REGIONS, SHEET_SIZE, headPoint, shell, smooth, weighTrunk } from './characterBody.mjs';

const hash = (x, y, seed) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Smooth noise, 0..1. */
export const noise = (x, y, seed = 0) => {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [smooth(0, 1, x - ix), smooth(0, 1, y - iy)];
  const top = hash(ix, iy, seed) * (1 - fx) + hash(ix + 1, iy, seed) * fx;
  const low = hash(ix, iy + 1, seed) * (1 - fx) + hash(ix + 1, iy + 1, seed) * fx;
  return top * (1 - fy) + low * fy;
};
const rgb = (hex) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const scale = (c, k) => c.map((v) => v * k);
const blend = (a, b, t) => a.map((v, k) => v + (b[k] - v) * Math.min(1, Math.max(0, t)));
const spot = (x, y, rx, ry) => Math.max(0, 1 - Math.hypot(x / rx, y / ry));
/** A line `width` wide where `d` crosses 0, soft for a pixel or so. */
const line = (d, width) => 1 - smooth(width * 0.5, width, Math.abs(d));

/** Cloth: its colour, a weave, wear in patches, and the folds light would find, painted in
 * because the mesh is too coarse to have any. */
function cloth(color, { u, v, seed, folds = 0.12, weave = 0.07, lean = 1.5 }) {
  const crease = noise(u * 9 + v * lean, v * 5, seed) - 0.5 + 0.5 * (noise(u * 20 - v * 3, v * 11, seed + 1) - 0.5);
  const thread = hash(Math.floor(u * 256), Math.floor(v * 192), seed + 2) - 0.5;
  return scale(color, 1 + crease * folds * 2 + thread * weave * 2);
}

/** A face. Heights are characterBody.mjs's: eyes at 1.636, nose at 1.592, mouth at 1.556. */
function face(spec) {
  const { skin, brow, iris, lip, age = 0, beard, freckles, browLift = 0, browWeight = 1, lashes = 0.5, blush = 0.12, nape = brow } = spec;
  return ({ a, y, px, py }) => {
    const front = Math.cos(a) > 0;
    const x = 0.08 * Math.sin(a);
    const ax = Math.abs(x);
    let c = scale(skin, 1 + (hash(px, py, 5) - 0.5) * 0.05 + (noise(px / 14, py / 14, 3) - 0.5) * 0.07);
    if (y < 1.51) return scale(c, 0.8);
    c = scale(c, 1 - 0.28 * smooth(0.055, 0.085, ax) - 0.2 * smooth(1.535, 1.508, y));
    // Behind the ears a head is skin only up to the hairline, whatever the shell over it covers.
    if (!front) return blend(scale(c, 0.8), nape, 0.85 * smooth(1.55, 1.575, y + (hash(px, py, 6) - 0.5) * 0.01) * smooth(1.6, 1.8, Math.abs(a)));
    c = blend(c, [205, 90, 80], blush * spot(ax - 0.044, y - 1.592, 0.026, 0.022));
    // The socket, and the shade beside and under the nose.
    c = scale(c, 1 - 0.34 * spot(ax - 0.03, y - 1.643, 0.027, 0.02));
    c = scale(c, 1 - 0.24 * line(ax - 0.0125, 0.007) * smooth(1.584, 1.6, y) * smooth(1.65, 1.615, y));
    c = scale(c, 1 + 0.08 * line(ax, 0.012) * smooth(1.588, 1.6, y) * smooth(1.655, 1.63, y));
    c = scale(c, 1 - 0.5 * spot(ax - 0.0075, y - 1.586, 0.006, 0.004) - 0.22 * spot(ax, y - 1.581, 0.018, 0.006));
    if (freckles) c = scale(c, 1 - 0.2 * (hash(px >> 1, py >> 1, 9) > 0.8 ? 1 : 0) * spot(ax - 0.026, y - 1.602, 0.034, 0.018) * 2);
    if (age) {
      c = scale(c, 1 - age * 0.3 * line((ax - 0.021) - (1.59 - y) * 0.45, 0.004) * smooth(1.55, 1.562, y) * smooth(1.594, 1.584, y));
      c = scale(c, 1 - age * 0.22 * (line(y - 1.690 - ax * 0.05, 0.003) + line(y - 1.702 - ax * 0.05, 0.003)) * smooth(0.055, 0.03, ax));
      c = scale(c, 1 - age * 0.25 * line(y - 1.624 + ax * 0.12, 0.004) * line(ax - 0.031, 0.016));
      c = scale(c, 1 - age * 0.24 * line(y - 1.637 - (ax - 0.05) * 0.5, 0.004) * line(ax - 0.054, 0.01));
    }
    if (beard) {
      const cheek = 1.572 + Math.max(0, ax - 0.03) * 1.1;
      const jaw = smooth(cheek + 0.007, cheek - 0.007, y + (hash(px, py, 21) - 0.5) * 0.008);
      const lipGap = spot(ax, y - 1.553, 0.021, 0.0095) > 0.12 ? 0 : 1;
      const strand = 0.78 + 0.45 * hash(px, py >> 1, 22);
      c = blend(c, scale(beard.color, strand), beard.thick * jaw * lipGap);
    }
    // Mouth: a dark line, a lip over and a fuller one under it.
    const curve = y - 1.5555 - ax * ax * 5;
    c = blend(c, lip, 0.8 * smooth(0.0235, 0.017, ax) * (smooth(0.0065, 0.003, curve) * smooth(-0.0085, -0.004, curve)));
    c = scale(c, 1 - 0.55 * line(curve, 0.0026) * smooth(0.026, 0.022, ax));
    c = scale(c, 1 - 0.16 * spot(ax, y - 1.543, 0.016, 0.005));
    // Eyes, almond shaped, a lid's shade over the white so they do not stare.
    const ex = ax - 0.0305;
    const lid = 1.6365 + 0.0068 * (1 - (ex / 0.0152) ** 2);
    const under = 1.6365 - 0.0052 * (1 - (ex / 0.0152) ** 2);
    if (Math.abs(ex) < 0.0152 && y < lid && y > under) {
      const look = Math.hypot(ex, (y - 1.637) * 1.05);
      c = look < 0.0028 ? [14, 12, 12] : look < 0.0062 ? iris : [222, 214, 204];
      if (Math.hypot(ex - 0.0022 * Math.sign(x), y - 1.6395) < 0.0014) c = [250, 250, 246];
      c = scale(c, 1 - 0.45 * smooth(lid - 0.005, lid, y));
    }
    if (Math.abs(ex) < 0.0175) c = blend(c, [26, 18, 16], (0.45 + lashes * 0.5) * line(y - lid - 0.0004, 0.0026 + lashes * 0.0012));
    const arch = 1.6565 + browLift + 0.005 * (1 - ((ax - 0.034) / 0.02) ** 2);
    c = blend(c, brow, 0.88 * line(y - arch, 0.0052 * browWeight) * smooth(0.011, 0.015, ax) * smooth(0.054, 0.046, ax));
    return c;
  };
}

function hair(color, { seed, streak = 0.34, curl = 0 }) {
  return ({ u, v }) => {
    const sway = u * 90 + Math.sin(v * 9) * 1.2;
    const strand = noise(sway, v * (3 + curl * 24), seed) - 0.5 + 0.5 * (noise(sway * 2.7, v * (6 + curl * 30), seed + 1) - 0.5);
    // A band of shine where the crown turns to the sky.
    return scale(color, 1 + strand * streak * 2 + 0.22 * line(v - 0.72, 0.16) - 0.25 * smooth(0.35, 0, v));
  };
}
const flesh = (skin) => ({ u, v }) => {
  // Fingers: dark lines up the last half of the mitten.
  const finger = v < 0.5 ? 0.24 * line(((u * 14) % 1) - 0.5, 0.16) * smooth(0.5, 0.36, v) : 0;
  return scale(skin, 0.94 - finger + (noise(u * 8, v * 8, 4) - 0.5) * 0.12);
};
const denim = (color, seed) => ({ a, y, u, v }) => {
  let c = cloth(color, { u, v, seed, folds: 0.13, weave: 0.11 });
  c = blend(c, scale(color, 1.5), 0.32 * smooth(1.3, 0.2, Math.abs(a)) * (spot(0, y - 0.68, 1, 0.2) + spot(0, y - 0.48, 1, 0.09)));
  c = scale(c, 1 - 0.32 * line(Math.abs(a) - 1.57, 0.06));
  // Creases where the knee bends and the hem piles up on the shoe.
  c = scale(c, 1 - 0.2 * line(Math.sin(y * 130 + a * 2), 0.35) * (spot(0, y - 0.45, 1, 0.07) + spot(0, y - 0.14, 1, 0.07)));
  return scale(c, 1 - 0.3 * smooth(0.13, 0.07, y));
};
function shoePaint(upper, sole, { laces, stripe } = {}) {
  return ({ u, v }) => {
    const down = Math.abs(u - 0.5) * 2;
    // u runs from the sole, over the top, to the sole again.
    const top = 1 - down;
    if (top < 0.34) return scale(sole, 0.92 + 0.1 * noise(u * 30, v * 20, 7));
    let c = scale(upper, 0.95 + 0.25 * (noise(u * 12, v * 12, 8) - 0.5) - (top < 0.42 ? 0.3 : 0));
    if (laces && top > 0.84 && v > 0.42 && v < 0.74) c = Math.sin(v * 120) > 0 ? laces : scale(c, 0.7);
    if (stripe && top > 0.45 && top < 0.75 && line(((v * 9 + top * 1.4) % 1) - 0.5, 0.24) > 0.4 && v > 0.36 && v < 0.66) c = stripe;
    return c;
  };
}

const hoodPath = (r, low, back) => Array.from({ length: 13 }, (_, i) => {
  const a = Math.PI * (0.16 + (1.68 * i) / 12);
  const rear = (1 - Math.cos(a)) / 2;
  return [Math.sin(a) * r, 1.418 + low * rear, Math.cos(a) * r * 0.86 - 0.012 - back * rear];
});
const chest = () => ({ body_upper: 1 });

// ---------------------------------------------------------------------------------------

const MAJA = (() => {
  const skin = rgb(0xe2b08f);
  const coat = rgb(0xe0a818);
  const jeans = rgb(0x2c3b56);
  const strap = rgb(0x2b2f33);
  const shine = (c, u, v) => scale(c, 1 + 0.16 * smooth(0.6, 0.85, noise(u * 11, v * 7, 33)));
  return {
    id: 'maja',
    earsHidden: true,
    build: {
      shoulder: 0.9, arm: 0.86, hand: 0.88, leg: 0.94, stance: 1, neck: 0.049, jaw: 0.86,
      trunk: [[0.83, 1.02, 1, 1.04], [0.94, 1.02, 1, 1.04], [1.05, 0.88, 0.9, 0.9], [1.25, 0.88, 1.03, 0.9], [1.4, 0.88, 0.94, 0.9], [1.47, 0.88, 0.94, 0.95]],
    },
    clothes: {
      top: 0.014, sleeve: [[0.88, 0.017], [1.1, 0.012], [1.44, 0.012]], trouser: [[0.09, 0.0], [0.5, 0.002], [0.95, 0]],
      skirt: { hem: 0.74, flare: 0.062 }, shoe: { high: 1, wide: 1.02, long: 0.94, shaft: 0.32, shaftWidth: 0.063 },
    },
    paint: {
      head: face({ skin, brow: rgb(0x2a1c16), iris: rgb(0x5a7a52), lip: rgb(0xb4605a), freckles: true, lashes: 1, browWeight: 0.8, blush: 0.22 }),
      hair: hair(rgb(0x35221a), { seed: 11 }),
      hand: flesh(skin),
      torso: ({ a, y, u, v }) => {
        const open = 0.17 * smooth(1.33, 1.46, y) * 2.4;
        if (Math.abs(a) < open) {
          return Math.sin(y * 390) > 0 ? cloth([226, 222, 210], { u, v, seed: 2 }) : cloth([42, 54, 84], { u, v, seed: 2 });
        }
        let c = shine(cloth(coat, { u, v, seed: 12, folds: 0.13, weave: 0.02 }), u, v);
        c = scale(c, 1 - 0.4 * line(Math.abs(a) - open - 0.02, 0.05) - 0.3 * line(y - 1.29, 0.004) * smooth(0.5, 0.7, Math.abs(a)));
        c = scale(c, 1 - 0.35 * smooth(1.3, 1.36, y) * line(Math.abs(a) - 1.57, 0.5));
        const band = y - 1.17 - Math.sin(a) * 0.24 * (Math.cos(a) > 0 ? 1 : 0.8);
        if (Math.abs(band) < 0.022) return scale(cloth(strap, { u, v, seed: 5, weave: 0.14 }), Math.abs(band) > 0.018 ? 1.5 : 1);
        c = scale(c, 1 - 0.3 * line(band + 0.027, 0.012));
        return c;
      },
      skirt: ({ a, y, u, v }) => {
        let c = shine(cloth(coat, { u, v, seed: 13, folds: 0.17, weave: 0.02, lean: 0.3 }), u, v);
        c = scale(c, 1 - 0.4 * line(a - 0.06, 0.03) - 0.35 * line(y - 0.765, 0.006));
        const pocket = Math.max(Math.abs(Math.abs(a) - 0.85) / 0.36, Math.abs(y - 0.88) / 0.055);
        c = scale(c, 1 - 0.36 * line(pocket - 1, 0.1) - (pocket < 1 && y > 0.912 ? 0.12 : 0));
        if (Math.hypot((a + 0.02) * 0.17, ((y - 0.80) % 0.09) - 0.045) < 0.008) return [70, 62, 44];
        return c;
      },
      arm: ({ y, u, v }) => {
        const c = shine(cloth(coat, { u, v, seed: 14, folds: 0.18, weave: 0.02, lean: 4 }), u, v);
        return scale(c, 1 - 0.4 * line(y - 0.925, 0.006) - 0.2 * smooth(0.9, 0.88, y));
      },
      leg: denim(jeans, 15),
      shoe: ({ u, v }) => {
        const top = 1 - Math.abs(u - 0.5) * 2;
        if (top < 0.3) return [196, 188, 164];
        return scale([44, 84, 66], 0.95 + 0.7 * smooth(0.62, 0.8, noise(u * 6, v * 5, 17)) * 0.5);
      },
      gear: ({ u, v }) => {
        let c = cloth(rgb(0x3b4a4c), { u: u * 2, v, seed: 18, weave: 0.14 });
        const edge = Math.min(u, 1 - u, v, 1 - v);
        c = scale(c, edge < 0.05 ? 0.6 : 1);
        if (v > 0.42 && v < 0.46) c = scale(c, 0.55);
        if (v < 0.36 && v > 0.24 && u > 0.12 && u < 0.88) return [206, 210, 204];
        if (Math.abs(u - 0.5) < 0.07 && v > 0.36 && v < 0.54) return [222, 118, 38];
        return c;
      },
      gear2: ({ u, v }) => scale(shine(coat, u, v), 0.9 + 0.2 * noise(u * 14, v * 5, 19)),
    },
    extras(body) {
      // A bob to the jaw with a fringe, parted off centre.
      shell(body, {
        group: 'hair', rows: [1.515, 1.545, 1.585, 1.625, 1.662, 1.690, 1.718, 1.737, 1.750],
        grow: (a, y) => (y > 1.745 ? 0.012 : 0.016 + 0.012 * smooth(1.68, 1.55, y) * smooth(0.6, 1.6, Math.abs(a)) - 0.008 * smooth(1.53, 1.515, y)),
        keep: (y, a) => Math.abs(a) > (y > 1.655 ? 0 : 0.95 + smooth(1.6, 1.52, y) * 0.12),
      });
      body.tube({ path: hoodPath(0.107, -0.03, 0.05), r: [0.012, 0.018, 0.026, 0.034, 0.042, 0.048, 0.05, 0.048, 0.042, 0.034, 0.026, 0.018, 0.012], sides: 7, region: 'gear2', weigh: chest, group: 'hood', squash: [1, 0.85] });
      body.box({ at: [-0.205, 0.86, -0.05], size: [0.3, 0.215, 0.085], turn: Math.PI / 2 + 0.16, region: 'gear', weights: { body_lower: 0.75, leg_upperR: 0.25 }, group: 'bag' });
    },
  };
})();

const ELIAS = (() => {
  const skin = rgb(0xd29a78);
  const jacket = rgb(0x2b3a55);
  const ginger = rgb(0x8a4a25);
  const tape = [206, 210, 200];
  return {
    id: 'elias',
    build: {
      shoulder: 1.1, arm: 1.16, hand: 1.16, leg: 1.1, stance: 1.06, neck: 0.066, jaw: 1.12,
      trunk: [[0.83, 1.06, 1.06, 1.02], [0.95, 1.06, 1.14, 1.04], [1.08, 1.16, 1.34, 1.1], [1.25, 1.13, 1.2, 1.1], [1.4, 1.13, 1.08, 1.12], [1.47, 1.1, 1.12, 1.1]],
    },
    clothes: {
      top: 0.014, sleeve: [[0.88, 0.014], [1.1, 0.012], [1.44, 0.01]], trouser: [[0.09, 0.02], [0.3, 0.016], [0.5, 0.012], [0.95, 0.004]],
      skirt: { hem: 0.875, flare: 0.008 }, shoe: { high: 1.12, wide: 1.14, long: 1.06 },
    },
    paint: {
      head: face({ skin, brow: rgb(0x6b3a1e), iris: rgb(0x4d7690), lip: rgb(0xa8604f), beard: { color: ginger, thick: 0.95 }, age: 0.55, lashes: 0.1, browWeight: 1.5, browLift: -0.002, blush: 0.26 }),
      hair: ({ u, v }) => {
        // A ribbed knit, and the cuff turned up at the bottom.
        const rib = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 44);
        const c = scale(rgb(0xb4501f), 0.76 + 0.3 * rib + 0.16 * (noise(u * 40, v * 40, 30) - 0.5));
        return scale(c, v < 0.36 && v > 0.32 ? 0.55 : v <= 0.32 ? 1.1 : 1 - 0.1 * v);
      },
      hand: flesh(skin),
      torso: ({ a, y, u, v }) => {
        if (Math.abs(a) < 0.34 * smooth(1.35, 1.46, y) * 1.6) return cloth([120, 122, 118], { u, v, seed: 31 });
        let c = cloth(jacket, { u, v, seed: 32, folds: 0.15, weave: 0.12 });
        if (Math.abs(y - 1.145) < 0.022) return scale(cloth(tape, { u, v, seed: 3, folds: 0.05, weave: 0.05 }), Math.abs(y - 1.145) > 0.018 ? 0.6 : 1);
        c = scale(c, 1 - 0.3 * smooth(1.3, 1.37, y) * line(Math.abs(a) - 1.57, 0.5));
        const pocket = Math.max(Math.abs(Math.abs(a) - 0.62) / 0.25, Math.abs(y - 1.262) / 0.045);
        c = scale(c, 1 - 0.42 * line(pocket - 1, 0.12) - (pocket < 1 && y > 1.285 ? 0.18 : 0));
        if (pocket < 0.65 && y > 1.268 && y < 1.283 && a > 0) return [200, 150, 60];
        if (Math.abs(a) < 0.03) return Math.sin(y * 700) > 0 ? [168, 164, 150] : [84, 82, 76];
        // Oil, wiped where hands get wiped.
        return scale(c, 1 - 0.3 * smooth(0.62, 0.8, noise(u * 13, v * 9, 34)));
      },
      skirt: ({ a, y, u, v }) => scale(cloth(jacket, { u, v, seed: 35, folds: 0.15, weave: 0.12 }), 1 - 0.4 * line(y - 0.9, 0.005) - 0.3 * line(a, 0.04)),
      arm: ({ y, u, v }) => {
        if (Math.abs(y - 1.225) < 0.02) return scale(cloth(tape, { u, v, seed: 3, folds: 0.05, weave: 0.05 }), 0.95);
        const c = cloth(jacket, { u, v, seed: 36, folds: 0.2, weave: 0.12, lean: 4 });
        return scale(c, 1 - 0.4 * line(y - 0.93, 0.006));
      },
      leg: ({ a, y, u, v }) => {
        let c = cloth(rgb(0x55584f), { u, v, seed: 37, folds: 0.17, weave: 0.1 });
        const pocket = Math.max(Math.abs(a - 1.6) / 0.62, Math.abs(y - 0.63) / 0.075);
        c = scale(c, 1 - 0.36 * line(pocket - 1, 0.1) - (pocket < 1 && y > 0.665 ? 0.15 : 0));
        if (Math.abs(a) < 0.85 && Math.abs(y - 0.485) < 0.075) c = scale(c, 0.72);
        if (Math.abs(y - 0.29) < 0.018) return scale(tape, 0.9);
        return scale(c, 1 - 0.25 * smooth(0.15, 0.08, y));
      },
      shoe: shoePaint(rgb(0x4a3322), [30, 28, 27], { laces: [150, 120, 70] }),
      gear: ({ u, v }) => cloth([58, 74, 104], { u, v, seed: 38, weave: 0.12 }),
      gear2: ({ v, u }) => scale(ginger, 0.62 + 0.6 * noise(u * 50, v * 14, 39)),
    },
    extras(body) {
      shell(body, {
        group: 'hat', rows: [1.660, 1.678, 1.694, 1.700, 1.718, 1.737, 1.750],
        grow: (a, y) => (y < 1.697 ? 0.017 : y > 1.745 ? 0.02 : 0.013),
        keep: () => true,
        move: (p, a, y) => [p[0], p[1] + (y > 1.7 ? (y - 1.7) * 0.35 : 0) - 0.02 * (1 - Math.cos(a)) * 0.5, p[2]],
      });
      // The beard has a body of its own, off the chin.
      body.loft({
        rows: [1.488, 1.503, 1.525, 1.550, 1.568], angles: HEAD_ROUND, region: 'gear2', group: 'beard', weigh: () => ({ head: 1 }),
        keep: (y, a) => Math.abs(a) < 1.35 && !(y > 1.548 && Math.abs(a) < 0.5), capBottom: false,
        point: (y, a) => {
          const p = headPoint(a, Math.max(1.512, y + 0.01), 0.014 - 0.012 * smooth(1.545, 1.568, y));
          return [p[0] * 1.08, y, p[2] + 0.004];
        },
      });
      body.tube({ path: hoodPath(0.092, 0.03, 0.012), r: 0.019, sides: 6, region: 'gear', weigh: chest, group: 'collar', squash: [0.7, 1.5] });
    },
  };
})();

const SIGNE = (() => {
  const skin = rgb(0xe0b49c);
  const coat = rgb(0x6f2430);
  const silver = rgb(0xb9b6b0);
  const scarf = ({ u, v }) => {
    const stripe = Math.floor(u * 22) % 4;
    const c = [rgb(0x2f5d62), rgb(0xd8c08a), rgb(0x2f5d62), rgb(0xb9653a)][stripe];
    return cloth(c, { u: u * 3, v, seed: 50, weave: 0.18 });
  };
  return {
    id: 'signe',
    build: {
      shoulder: 0.92, arm: 0.92, hand: 0.9, leg: 0.96, stance: 1, neck: 0.05, jaw: 0.92,
      trunk: [[0.83, 1.02, 1.04, 1.06], [0.95, 1.04, 1.08, 1.06], [1.08, 1, 1.1, 1.02], [1.25, 0.93, 1.1, 0.98], [1.4, 0.9, 0.96, 1.04], [1.47, 0.9, 0.95, 1]],
    },
    clothes: {
      top: 0.016, sleeve: [[0.88, 0.018], [1.1, 0.013], [1.44, 0.012]], trouser: [[0.09, 0.012], [0.3, 0.006], [0.5, 0.004], [0.95, 0]],
      skirt: { hem: 0.62, flare: 0.045 }, shoe: { high: 0.95, wide: 0.98, long: 0.93 },
    },
    paint: {
      head: face({ skin, brow: rgb(0x8d8780), iris: rgb(0x5b86a3), lip: rgb(0xa8473f), age: 1, lashes: 0.35, browWeight: 0.8, blush: 0.2 }),
      hair: hair(silver, { seed: 41, streak: 0.24 }),
      hand: flesh(scale(skin, 0.97)),
      torso: ({ a, y, u, v }) => {
        const open = 0.42 * smooth(1.27, 1.46, y) * 1.5;
        if (Math.abs(a) < open) return cloth([222, 212, 192], { u, v, seed: 42, weave: 0.1 });
        let c = cloth(coat, { u, v, seed: 43, folds: 0.13, weave: 0.17 });
        const lapel = Math.abs(a) - open - 0.24 * smooth(1.2, 1.32, y);
        c = scale(c, lapel < 0 && y > 1.2 ? 1.16 : 1);
        c = scale(c, 1 - 0.45 * line(lapel, 0.035) * smooth(1.19, 1.22, y) - 0.4 * line(a - 0.14, 0.03) * smooth(1.24, 1.2, y));
        for (const h of [1.16, 1.06]) if (Math.hypot((Math.abs(a) - 0.3) * 0.15, y - h) < 0.0115) return [38, 24, 22];
        return scale(c, 1 - 0.32 * smooth(1.3, 1.36, y) * line(Math.abs(a) - 1.57, 0.5));
      },
      skirt: ({ a, y, u, v }) => {
        let c = cloth(coat, { u, v, seed: 44, folds: 0.18, weave: 0.17, lean: 0.2 });
        c = scale(c, 1 - 0.42 * line(a - 0.14, 0.03) - 0.25 * smooth(0.66, 0.62, y));
        const flap = Math.max(Math.abs(Math.abs(a) - 0.95) / 0.33, Math.abs(y - 0.92) / 0.02);
        c = scale(c, 1 - 0.4 * line(flap - 1, 0.22) + (flap < 1 ? 0.12 : 0));
        if (Math.hypot((Math.abs(a) - 0.3) * 0.15, y - 0.95) < 0.0115) return [38, 24, 22];
        return c;
      },
      arm: ({ y, u, v }) => {
        const c = cloth(coat, { u, v, seed: 45, folds: 0.17, weave: 0.17, lean: 3 });
        return scale(c, 1 - 0.4 * line(y - 0.95, 0.006));
      },
      leg: ({ a, y, u, v }) => scale(cloth(rgb(0x45464e), { u, v, seed: 46, folds: 0.13, weave: 0.1 }), 1 + 0.25 * line(a, 0.08) - 0.3 * smooth(0.13, 0.07, y)),
      shoe: shoePaint(rgb(0x5d3a28), [40, 28, 24], { laces: [40, 26, 20] }),
      gear: scarf,
      gear2: scarf,
      gear3: () => [58, 38, 26],
    },
    extras(body) {
      shell(body, {
        group: 'hair', rows: [1.560, 1.590, 1.625, 1.655, 1.685, 1.705, 1.725, 1.740, 1.750],
        grow: (a, y) => (y < 1.575 ? 0.002 : y > 1.745 ? 0.012 : 0.012 + 0.006 * Math.sin(a * 9) * smooth(1.6, 1.7, y) * 0.4),
        keep: (y, a) => Math.abs(a) > (y > 1.70 ? 0 : y > 1.67 ? 0.62 : y > 1.64 ? 1.1 : 1.32),
      });
      // The bun, low on the back of the head: any higher and it would be her height.
      const bun = Array.from({ length: 6 }, (_, i) => (Math.PI * i) / 5);
      body.loft({
        rows: bun, angles: HEAD_ROUND, region: 'hair', group: 'bun', weigh: () => ({ head: 1 }), v: (t) => 0.4 + t / 8, flip: false,
        point: (t, a) => [0.042 * Math.sin(t) * Math.sin(a), 1.672 - 0.038 * Math.cos(t), -0.132 + 0.036 * Math.sin(t) * Math.cos(a)],
      });
      body.tube({ path: hoodPath(0.08, 0.022, 0.006), r: 0.031, sides: 7, region: 'gear', weigh: ([, y]) => ({ body_upper: 1 - 0.3 * smooth(1.42, 1.47, y), head: 0.3 * smooth(1.42, 1.47, y) }), group: 'scarf', squash: [0.95, 0.95] });
      const end = (x) => [1.44, 1.38, 1.3, 1.22].map((y) => {
        const [, , z] = body.trunkPoint(y, 0.2, 0.026);
        return [x + (1.44 - y) * 0.06, y, y > 1.42 ? z + 0.02 : z + 0.008];
      });
      body.tube({ path: end(0.028), r: [0.02, 0.03, 0.032, 0.034], sides: 6, region: 'gear2', weigh: weighTrunk, group: 'scarfEnd', squash: [1, 0.36] });
      // Round glasses: rims as rings, and arms back to the ears.
      for (const sign of [1, -1]) {
        const rim = Array.from({ length: 10 }, (_, i) => {
          const t = (2 * Math.PI * i) / 10;
          return [sign * (0.0315 + 0.021 * Math.cos(t)), 1.635 + 0.019 * Math.sin(t), 0.103 - 0.009 * Math.cos(t)];
        });
        body.tube({ path: rim, r: 0.0019, sides: 3, region: 'gear3', weigh: () => ({ head: 1 }), group: `rim${sign}`, closed: true });
        body.tube({ path: [[sign * 0.052, 1.64, 0.094], [sign * 0.083, 1.64, 0.06], [sign * 0.093, 1.636, -0.01]], r: 0.0018, sides: 3, region: 'gear3', weigh: () => ({ head: 1 }), group: `temple${sign}` });
      }
      body.tube({ path: [[-0.0105, 1.637, 0.111], [0, 1.641, 0.114], [0.0105, 1.637, 0.111]], r: 0.0019, sides: 3, region: 'gear3', weigh: () => ({ head: 1 }), group: 'bridge' });
    },
  };
})();

const AMIR = (() => {
  const skin = rgb(0x9c6644);
  const teal = rgb(0x1f7f80);
  const cream = rgb(0xe6dcc2);
  const plum = rgb(0x57325f);
  const track = (c, at, seed) => cloth(c, { ...at, seed, folds: 0.17, weave: 0.04, lean: 3 });
  return {
    id: 'amir',
    earsHidden: true,
    build: {
      shoulder: 1, arm: 0.98, hand: 1.02, leg: 0.96, stance: 1, neck: 0.057, jaw: 0.99,
      trunk: [[0.83, 0.96, 1, 0.98], [0.95, 0.96, 0.98, 0.98], [1.08, 0.99, 0.98, 1], [1.25, 1.02, 1, 1.02], [1.4, 1.02, 1, 1.03], [1.47, 1, 1, 1]],
    },
    clothes: {
      top: 0.02, sleeve: [[0.88, 0.008], [0.93, 0.022], [1.1, 0.019], [1.44, 0.013]], trouser: [[0.09, 0.012], [0.3, 0.016], [0.5, 0.012], [0.95, 0.004]],
      skirt: { hem: 0.885, flare: -0.004 }, shoe: { high: 1.05, wide: 1.08, long: 1.02 },
    },
    paint: {
      head: face({ skin, brow: rgb(0x1d1310), iris: rgb(0x4a2d1a), lip: rgb(0x8a4c42), beard: { color: rgb(0x33221b), thick: 0.5 }, lashes: 0.6, browWeight: 1.35, blush: 0.08 }),
      hair: hair(rgb(0x231814), { seed: 61, streak: 0.55, curl: 1 }),
      hand: flesh(skin),
      torso: (at) => {
        const { a, y, u, v } = at;
        if (Math.abs(a) < 0.36 * smooth(1.32, 1.46, y) * 1.5) return cloth([236, 232, 222], { u, v, seed: 62 });
        // Three slabs of colour, the seams between them slanting to the zip.
        const seam = y - 0.05 * Math.abs(Math.sin(a));
        let c = track(seam > 1.255 ? teal : seam > 1.195 ? cream : plum, at, 63);
        c = scale(c, 1 - 0.35 * (line(seam - 1.255, 0.004) + line(seam - 1.195, 0.004)));
        if (Math.abs(a) < 0.035) return Math.sin(y * 700) > 0 ? [214, 206, 186] : [96, 90, 84];
        return scale(c, 1 - 0.32 * smooth(1.3, 1.36, y) * line(Math.abs(a) - 1.57, 0.5));
      },
      skirt: (at) => (at.y < 0.93 ? scale(plum, 0.62 + 0.3 * (0.5 + 0.5 * Math.sin(at.u * 400))) : track(plum, at, 64)),
      arm: (at) => {
        const { a, y } = at;
        if (y < 0.925) return scale(plum, 0.62 + 0.3 * (0.5 + 0.5 * Math.sin(at.u * 160)));
        if (Math.abs(a - 1.5) < 0.5 && Math.abs(Math.abs(a - 1.5) - 0.25) > 0.1) return track(cream, at, 65);
        return track(y > 1.2 ? teal : plum, at, 65);
      },
      leg: (at) => scale(cloth(rgb(0xa58d66), { ...at, seed: 66, folds: 0.15, weave: 0.08 }), 1 - 0.3 * line(Math.abs(at.a) - 1.57, 0.05) - 0.3 * smooth(0.13, 0.07, at.y)),
      shoe: shoePaint([226, 222, 212], [240, 236, 226], { laces: [250, 250, 246], stripe: teal }),
      gear: ({ u, v }) => track(teal, { u, v }, 67),
      gear2: ({ u, v }) => {
        const r = Math.hypot(u - 0.5, v - 0.5);
        return r < 0.16 ? [222, 118, 38] : scale([34, 34, 38], 1 + 0.5 * line(r - 0.36, 0.05));
      },
      gear3: () => [40, 40, 44],
    },
    extras(body) {
      // Loose curls: the shell is pushed in and out so its outline is never smooth.
      shell(body, {
        group: 'hair', rows: [1.585, 1.615, 1.645, 1.672, 1.695, 1.715, 1.732, 1.750],
        grow: (a, y) => (y < 1.6 ? 0.004 : y > 1.745 ? 0.028 : 0.021 + 0.017 * (hash(Math.round(a * 40), Math.round(y * 1000), 71) - 0.35)),
        keep: (y, a) => Math.abs(a) > (y > 1.70 ? 0 : y > 1.682 ? 0.55 : y > 1.64 ? 1.02 : 1.36),
        move: (p, a, y) => [p[0], p[1] + (y > 1.7 ? (y - 1.7) * 0.3 : 0), p[2]],
      });
      const arc = Array.from({ length: 9 }, (_, i) => {
        const t = Math.PI * (i / 8);
        return [0.118 * Math.cos(t), 1.628 + 0.172 * Math.sin(t), -0.004];
      });
      body.tube({ path: arc, r: 0.01, sides: 5, region: 'gear3', weigh: () => ({ head: 1 }), group: 'band' });
      for (const sign of [1, -1]) {
        const ring = Array.from({ length: 11 }, (_, i) => -Math.PI + (2 * Math.PI * i) / 10);
        body.loft({
          rows: [0, 1], angles: ring, region: 'gear3', group: `cup${sign}`, weigh: () => ({ head: 1 }), flip: sign > 0,
          point: (t, a) => [sign * (0.086 + 0.042 * t), 1.618 + 0.037 * Math.sin(a), -0.01 + 0.032 * Math.cos(a)],
        });
        body.loft({
          rows: [0.001, 1], angles: ring, region: 'gear2', group: `face${sign}`, weigh: () => ({ head: 1 }), flip: sign < 0,
          v: () => 0.5, point: (t, a) => [sign * (0.129 - 0.001 * t), 1.618 + 0.037 * t * Math.sin(a), -0.01 + 0.032 * t * Math.cos(a)],
        });
      }
      body.tube({ path: hoodPath(0.088, 0.02, 0.008), r: 0.018, sides: 6, region: 'gear', weigh: chest, group: 'collar', squash: [0.7, 1.5] });
    },
  };
})();

export const MAIN_CHARACTERS = [MAJA, ELIAS, SIGNE, AMIR];

/** The angle a head's sheet shows at `u`: its columns are vertices, set closer over the
 * face, so the paint has to be read through the same uneven spacing. */
function headAngle(u) {
  const at = Math.min(HEAD_ROUND.length - 1.0001, u * (HEAD_ROUND.length - 1));
  const i = Math.floor(at);
  return HEAD_ROUND[i] + (HEAD_ROUND[i + 1] - HEAD_ROUND[i]) * (at - i);
}

/** Dyes a little faded and dirt in the cloth, so new people do not outshine a worn city. */
function grade(color, column, row) {
  const grey = color[0] * 0.3 + color[1] * 0.59 + color[2] * 0.11;
  const dirt = 0.9 + 0.12 * noise(column / 17, row / 17, 90);
  return color.map((v) => (v + (grey - v) * 0.2) * dirt);
}

/** The character's sheet, RGB. */
export function paintSheet(spec) {
  const pixels = new Uint8Array(SHEET_SIZE * SHEET_SIZE * 3).fill(90);
  for (const [name, { at: [x0, y0, w, h], y: span }] of Object.entries(REGIONS)) {
    const paint = spec.paint[name];
    if (!paint) continue;
    for (let row = 0; row < h; row += 1) {
      for (let column = 0; column < w; column += 1) {
        const u = Math.min(1, Math.max(0, (column + 0.5 - INSET) / (w - 2 * INSET)));
        const v = 1 - Math.min(1, Math.max(0, (row + 0.5 - INSET) / (h - 2 * INSET)));
        const at = {
          u, v, px: column, py: row,
          a: name === 'head' ? headAngle(u) : (u * 2 - 1) * Math.PI,
          y: span ? span[0] + (span[1] - span[0]) * v : v,
        };
        // The seat of the trousers is the bottom of the trunk, under the jacket's hem.
        const color = grade(name === 'torso' && at.y < 0.93 ? spec.paint.leg({ ...at, a: 0.6 }) : paint(at), column, row);
        const index = ((y0 + row) * SHEET_SIZE + x0 + column) * 3;
        for (let k = 0; k < 3; k += 1) pixels[index + k] = Math.min(255, Math.max(0, Math.round(color[k])));
      }
    }
  }
  return pixels;
}

