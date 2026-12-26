/**
 * Models one low-poly person from the numbers in lib/mainCharacters.mjs: lofted rings of
 * vertices for the body and clothes, a painted sheet over them, and every vertex already
 * weighted to the boxman's bones, by name. rig-characters.mjs then bakes the result like any
 * other source model.
 *
 * Metres, feet on 0, facing +z, the person's left on +x. An angle round the body is 0 at
 * the front, positive toward the left.
 */

export const SHEET_SIZE = 512;
/** Pixels of every region's edge that no vertex reaches. */
export const INSET = 3;

/** Where each surface is painted, in pixels, and the heights its rows span in metres. A
 * surface with no heights runs 0..1 from bottom to top. */
export const REGIONS = {
  head: { at: [0, 0, 256, 160], y: [1.48, 1.77] },
  hair: { at: [256, 0, 128, 128] },
  hand: { at: [384, 0, 64, 64] },
  gear3: { at: [448, 0, 64, 64] },
  shoe: { at: [384, 64, 128, 64] },
  torso: { at: [0, 160, 256, 192], y: [0.82, 1.48] },
  arm: { at: [256, 128, 128, 224], y: [0.86, 1.45] },
  leg: { at: [384, 128, 128, 224], y: [0.06, 0.96] },
  skirt: { at: [0, 352, 256, 160], y: [0.5, 1.04] },
  gear: { at: [256, 352, 128, 160] },
  gear2: { at: [384, 352, 128, 160] },
};

export const JOINTS = {
  hips: [0, 0.92, 0], chest: [0, 1.12, 0], neck: [0, 1.47, -0.01],
  shoulder: [0.185, 1.385, -0.01], elbow: [0.232, 1.13, -0.015], wrist: [0.258, 0.885, 0.01],
  hip: [0.088, 0.9, 0], knee: [0.098, 0.49, 0.005], ankle: [0.102, 0.09, -0.01],
};

const clamp = (x) => Math.min(1, Math.max(0, x));
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

/** `rows` of numbers keyed by their first, interpolated at `y`. */
export function profile(rows, y) {
  const sorted = [...rows].sort((a, b) => a[0] - b[0]);
  if (y <= sorted[0][0]) return sorted[0].slice(1);
  for (let i = 1; i < sorted.length; i += 1) {
    if (y > sorted[i][0]) continue;
    const t = (y - sorted[i - 1][0]) / (sorted[i][0] - sorted[i - 1][0]);
    return sorted[i].slice(1).map((v, k) => lerp(sorted[i - 1][k + 1], v, t));
  }
  return sorted.at(-1).slice(1);
}

/** Closer together over the face, where the nose and the eye sockets are. */
const HEAD_ANGLES = [0, 11, 26, 44, 66, 90, 115, 145, 180].map((d) => (d * Math.PI) / 180);
export const HEAD_ROUND = [...HEAD_ANGLES.slice(1).reverse().map((a) => -a), ...HEAD_ANGLES];
const evenly = (n) => Array.from({ length: n + 1 }, (_, i) => -Math.PI + (2 * Math.PI * i) / n);

/** Half width, reach forward, reach back, the nose's lift and the ring's middle, by height. */
export const HEAD_ROWS = [
  [1.500, 0.034, 0.050, 0.030, 0, 0.012],
  [1.510, 0.047, 0.081, 0.050, 0, 0.012],
  [1.532, 0.061, 0.096, 0.068, 0, 0.008],
  [1.556, 0.070, 0.096, 0.082, 0.001, 0.004],
  [1.578, 0.075, 0.097, 0.090, 0.004, 0],
  [1.592, 0.077, 0.096, 0.094, 0.022, 0],
  [1.612, 0.079, 0.095, 0.098, 0.018, 0],
  [1.636, 0.080, 0.090, 0.102, 0.009, 0],
  [1.660, 0.081, 0.098, 0.105, 0.002, 0],
  [1.690, 0.080, 0.095, 0.105, 0, 0],
  [1.718, 0.070, 0.079, 0.096, 0, 0],
  [1.737, 0.048, 0.050, 0.070, 0, 0],
  [1.745, 0.018, 0.016, 0.028, 0, 0],
];

export function headPoint(a, y, grow = 0) {
  const [rx, front, back, nose, cz] = profile(HEAD_ROWS, y);
  const reach = Math.cos(a) > 0 ? front : back;
  const lift = nose * Math.max(0, 1 - Math.abs(a) / 0.32);
  return [(rx + grow) * Math.sin(a), y, cz + (reach + grow) * Math.cos(a) + lift];
}

export class Body {
  constructor() {
    this.vertices = [];
    this.triangles = [];
  }

  vertex(p, region, u, v, weights, group) {
    const { at: [x, y, w, h] } = REGIONS[region];
    // In from the edge, so a neighbour's paint does not bleed over the seam in the mipmaps.
    this.vertices.push({
      p, weights, group,
      uv: [(x + INSET + clamp(u) * (w - 2 * INSET)) / SHEET_SIZE, (y + INSET + (1 - clamp(v)) * (h - 2 * INSET)) / SHEET_SIZE],
    });
    return this.vertices.length - 1;
  }

  /**
   * Rings of vertices joined into a skin. `point(row, angle)` places one, `keep(row, a)`
   * leaves out the quads it refuses (the face under a head of hair). `flip` for a surface
   * whose rows run downward or whose sides are mirrored.
   */
  loft({ rows, angles, point, region, weigh, group, keep, v, capTop, capBottom, flip = false, uOf }) {
    const grid = rows.map((row, i) => angles.map((a, j) => {
      const p = point(row, a);
      const span = REGIONS[region].y;
      const up = v ? v(row, i / (rows.length - 1)) : span ? (p[1] - span[0]) / (span[1] - span[0]) : i / (rows.length - 1);
      return this.vertex(p, region, uOf ? uOf(a) : j / (angles.length - 1), up, weigh(p), group);
    }));
    const face = (a, b, c) => this.triangles.push(flip ? [a, c, b] : [a, b, c]);
    for (let i = 0; i + 1 < rows.length; i += 1) {
      for (let j = 0; j + 1 < angles.length; j += 1) {
        if (keep && !keep((rows[i] + rows[i + 1]) / 2, (angles[j] + angles[j + 1]) / 2)) continue;
        face(grid[i][j], grid[i][j + 1], grid[i + 1][j + 1]);
        face(grid[i][j], grid[i + 1][j + 1], grid[i + 1][j]);
      }
    }
    for (const [wanted, ring, turn] of [[capTop, grid.at(-1), false], [capBottom, grid[0], true]]) {
      if (!wanted) continue;
      const around = ring.slice(0, -1).map((index) => this.vertices[index]);
      const middle = [0, 1, 2].map((k) => around.reduce((sum, vertex) => sum + vertex.p[k], 0) / around.length);
      const first = this.vertices[ring[Math.floor(ring.length / 2)]];
      const centre = this.vertices.push({ p: middle, weights: weigh(middle), group, uv: [...first.uv] }) - 1;
      for (let j = 0; j + 1 < ring.length; j += 1) {
        if (turn) face(ring[j + 1], ring[j], centre);
        else face(ring[j], ring[j + 1], centre);
      }
    }
  }

  /** A box, turned about y by `turn`, for a bag, a buckle or the rim of a pair of glasses. */
  box({ at, size, region, cell = [0, 0, 1, 1], weights, turn = 0, group }) {
    const faces = [
      [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
      [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
      [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
    ];
    faces.forEach((corners, side) => {
      const ids = corners.map((corner, k) => {
        const [x, y, z] = corner.map((c, axis) => (c * size[axis]) / 2);
        const p = [at[0] + x * Math.cos(turn) + z * Math.sin(turn), at[1] + y, at[2] - x * Math.sin(turn) + z * Math.cos(turn)];
        const u = k === 1 || k === 2 ? 1 : 0;
        const v = k > 1 ? 1 : 0;
        return this.vertex(p, region, lerp(cell[0], cell[2], u), lerp(cell[1], cell[3], v), weights, `${group}${side}`);
      });
      this.triangles.push([ids[0], ids[1], ids[2]], [ids[0], ids[2], ids[3]]);
    });
  }

  /** A tube through `path`, radius `r` (or one per point), for a headband, a scarf, a hood. */
  tube({ path, r, sides = 6, region, weigh, group, closed = false, squash = [1, 1] }) {
    const count = path.length;
    const rings = path.map((p, i) => {
      const next = path[closed ? (i + 1) % count : Math.min(count - 1, i + 1)];
      const last = path[closed ? (i + count - 1) % count : Math.max(0, i - 1)];
      const along = unit(sub(next, last));
      const side = unit(cross(Math.abs(along[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0], along));
      const up = cross(along, side);
      const radius = Array.isArray(r) ? r[i] : r;
      return Array.from({ length: sides + 1 }, (_, j) => {
        const t = (2 * Math.PI * j) / sides;
        const q = [0, 1, 2].map((k) => p[k] + side[k] * Math.cos(t) * radius * squash[0] + up[k] * Math.sin(t) * radius * squash[1]);
        return this.vertex(q, region, i / (count - (closed ? 0 : 1)), j / sides, weigh(q), group);
      });
    });
    const last = closed ? count : count - 1;
    for (let i = 0; i < last; i += 1) {
      const [a, b] = [rings[i], rings[(i + 1) % count]];
      for (let j = 0; j < sides; j += 1) this.triangles.push([a[j], a[j + 1], b[j + 1]], [a[j], b[j + 1], b[j]]);
    }
  }

  /** Smooth across a group's seams, hard between groups: a collar stays an edge. */
  normals() {
    const sums = new Map();
    const key = (vertex) => `${vertex.group}|${vertex.p.map((n) => n.toFixed(4)).join()}`;
    for (const triangle of this.triangles) {
      const [a, b, c] = triangle.map((index) => this.vertices[index]);
      const n = cross(sub(b.p, a.p), sub(c.p, a.p));
      for (const vertex of [a, b, c]) {
        const sum = sums.get(key(vertex)) ?? [0, 0, 0];
        sums.set(key(vertex), sum.map((s, k) => s + n[k]));
      }
    }
    return this.vertices.map((vertex) => unit(sums.get(key(vertex)) ?? [0, 1, 0]));
  }
}

const sub = (a, b) => a.map((v, k) => v - b[k]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => {
  const length = Math.hypot(...a) || 1;
  return a.map((v) => v / length);
};

const HEAD = () => ({ head: 1 });
const mix = (pairs) => Object.fromEntries(pairs.filter(([, w]) => w > 0.001));

/** The trunk: hips to ribs to neck, handing over to the thighs below the hip joints. */
function weighTrunk([x, y]) {
  const upper = smooth(1.02, 1.2, y);
  const leg = 1 - smooth(0.82, 0.93, y);
  const left = smooth(-0.05, 0.05, x);
  return mix([['body_upper', upper], ['body_lower', (1 - upper) * (1 - leg)],
    ['leg_upperL', leg * left], ['leg_upperR', leg * (1 - left)]]);
}
/** A coat's skirt goes with the thigh on its side, more the lower it hangs, and is shared
 * across the middle, or a stride would split it front and back. */
function weighSkirt([x, y]) {
  const leg = (1 - smooth(0.76, 0.96, y)) * 0.97;
  const left = smooth(-0.09, 0.09, x);
  return mix([['body_lower', 1 - leg], ['leg_upperL', leg * left], ['leg_upperR', leg * (1 - left)]]);
}
const sideOf = (sign) => (sign > 0 ? 'L' : 'R');
function weighArm(sign) {
  const side = sideOf(sign);
  return ([, y]) => {
    const lower = 1 - smooth(1.09, 1.17, y);
    const chest = smooth(1.37, 1.45, y) * 0.6;
    return mix([[`arm_lower${side}`, lower], [`arm_upper${side}`, (1 - lower) * (1 - chest)], ['body_upper', (1 - lower) * chest]]);
  };
}
function weighLeg(sign) {
  const side = sideOf(sign);
  return ([, y]) => {
    const lower = 1 - smooth(0.44, 0.54, y);
    const trunk = smooth(0.86, 0.97, y);
    return mix([[`leg_lower${side}`, lower], [`leg_upper${side}`, (1 - lower) * (1 - trunk)], ['body_lower', trunk]]);
  };
}

/** Where a limb's middle is at height `y`, through its joints. */
function limbAt(joints, y) {
  return profile(joints.map(([x, jy, z]) => [jy, x, z]), y);
}

const superellipse = (a, power) => {
  const [s, c] = [Math.sin(a), Math.cos(a)];
  const e = 2 / power;
  return [Math.sign(s) * Math.abs(s) ** e, Math.sign(c) * Math.abs(c) ** e];
};

export { HEAD, weighTrunk, weighSkirt };

/** Half width, reach forward and reach back of the trunk by height, before a character's own
 * build is multiplied in. */
const TRUNK = [
  [0.830, 0.120, 0.080, 0.085], [0.880, 0.160, 0.100, 0.115], [0.940, 0.166, 0.103, 0.120],
  [1.010, 0.153, 0.100, 0.103], [1.080, 0.146, 0.099, 0.094], [1.160, 0.155, 0.108, 0.098],
  [1.240, 0.170, 0.120, 0.108], [1.310, 0.182, 0.120, 0.115], [1.370, 0.185, 0.104, 0.112],
  [1.410, 0.160, 0.084, 0.100], [1.440, 0.112, 0.068, 0.082], [1.465, 0.072, 0.060, 0.068],
];

export function buildBody(spec) {
  const body = new Body();
  const { build, clothes } = spec;
  const wide = (y) => profile(build.trunk, y);
  const trunkPoint = (y, a, grow = 0) => {
    const [rx, front, back] = profile(TRUNK, y);
    const [kx, kf, kb] = wide(y);
    const [sx, sz] = superellipse(a, 2.5);
    return [(rx * kx + grow) * sx, y, sz * ((sz > 0 ? front * kf : back * kb) + grow) - 0.008];
  };
  body.trunkPoint = trunkPoint;
  const round = evenly(14);

  body.loft({
    rows: TRUNK.map(([y]) => y), angles: round, region: 'torso', group: 'trunk', weigh: weighTrunk,
    point: (y, a) => trunkPoint(y, a, clothes.top * smooth(1.46, 1.36, y)), capBottom: true,
  });
  body.loft({
    rows: [1.42, 1.47, 1.54], angles: evenly(10), region: 'head', group: 'neck', v: () => 0.01,
    weigh: ([, y]) => mix([['head', smooth(1.43, 1.5, y)], ['body_upper', 1 - smooth(1.43, 1.5, y)]]),
    point: (y, a) => [build.neck * Math.sin(a), y, build.neck * 1.05 * Math.cos(a) - 0.012 + (y - 1.42) * 0.12],
  });
  body.loft({
    rows: HEAD_ROWS.map(([y]) => y), angles: HEAD_ROUND, region: 'head', group: 'head', weigh: HEAD,
    point: (y, a) => {
      const p = headPoint(a, y);
      // A jaw and cheeks of their own: the one thing that tells two low-poly faces apart
      // from behind the paint.
      p[0] *= lerp(build.jaw, 1, smooth(1.52, 1.62, y));
      return p;
    },
    capTop: true, capBottom: true,
  });
  for (const sign of [1, -1]) {
    // Ears, which half of what a head wears covers again.
    if (!spec.earsHidden) {
      body.box({ at: [sign * 0.083, 1.618, -0.008], size: [0.014, 0.052, 0.03], region: 'hand', cell: [0.3, 0.3, 0.6, 0.6], weights: { head: 1 }, turn: sign * -0.35, group: `ear${sign}` });
    }
    const arm = [[0.146, 1.45, -0.012], JOINTS.shoulder, JOINTS.elbow, JOINTS.wrist];
    const armWidth = [[1.445, 0.022], [1.425, 0.043], [1.385, 0.058], [1.30, 0.056], [1.20, 0.049], [1.13, 0.046], [1.05, 0.046], [0.96, 0.038], [0.885, 0.030]];
    body.loft({
      rows: [0.885, 0.96, 1.05, 1.13, 1.20, 1.30, 1.385, 1.425, 1.445], angles: evenly(8), region: 'arm', group: `arm${sign}`,
      weigh: weighArm(sign), flip: sign < 0, capTop: true, capBottom: true,
      point: (y, a) => {
        const [x, z] = limbAt(arm, y);
        const r = profile(armWidth, y)[0] * build.arm + profile(clothes.sleeve, y)[0];
        return [sign * (x * build.shoulder + r * Math.sin(a)), y, z + r * 1.06 * Math.cos(a)];
      },
    });
    // Mittens with a thumb: the skeleton has no finger to bend one.
    const hand = { [`arm_lower${sideOf(sign)}`]: 1 };
    const [hx, hz] = [JOINTS.wrist[0] * build.shoulder, JOINTS.wrist[2]];
    const palm = [[0.905, 0.021, 0.027, 0], [0.868, 0.020, 0.037, 0.004], [0.825, 0.018, 0.041, 0.008], [0.785, 0.015, 0.035, 0.012], [0.745, 0.010, 0.022, 0.018]];
    body.loft({
      rows: palm.map(([y]) => y).reverse(), angles: evenly(7), region: 'hand', group: `hand${sign}`, weigh: () => hand, flip: sign < 0, capBottom: true,
      point: (y, a) => {
        const [rx, rz, dz] = profile(palm, y);
        return [sign * (hx + rx * build.hand * Math.sin(a)), y, hz + dz + rz * build.hand * Math.cos(a)];
      },
    });
    body.tube({
      path: [[sign * (hx - 0.004), 0.868, hz + 0.03], [sign * (hx - 0.012), 0.835, hz + 0.056], [sign * (hx - 0.016), 0.8, hz + 0.062]],
      r: [0.013, 0.012, 0.007], sides: 5, region: 'hand', weigh: () => hand, group: `thumb${sign}`,
    });

    const leg = [[JOINTS.hip[0] * build.stance, 0.96, 0], [JOINTS.hip[0] * build.stance, 0.9, 0], JOINTS.knee, JOINTS.ankle];
    const legWidth = [[0.955, 0.070], [0.88, 0.086], [0.78, 0.083], [0.66, 0.072], [0.54, 0.060], [0.49, 0.058], [0.42, 0.057], [0.34, 0.057], [0.22, 0.047], [0.10, 0.040]];
    body.loft({
      rows: [clothes.trouserHem ?? 0.085, 0.2, 0.34, 0.43, 0.49, 0.55, 0.66, 0.78, 0.88, 0.955], angles: evenly(10), region: 'leg', group: `leg${sign}`,
      weigh: weighLeg(sign), flip: sign < 0, capBottom: true,
      point: (y, a) => {
        const [x, z] = limbAt(leg, y);
        const r = profile(legWidth, y)[0] * build.leg + profile(clothes.trouser, y)[0];
        return [sign * (x + r * Math.sin(a)), y, z + r * 1.05 * Math.cos(a) - (y < 0.45 && y > 0.2 ? 0.008 : 0)];
      },
    });
    // A shoe is rings along its length, sole flat on the ground.
    const { shoe } = clothes;
    const last = [[-0.088, 0.024, 0.050], [-0.072, 0.036, 0.085], [-0.02, 0.041, 0.105], [0.035, 0.045, 0.088], [0.09, 0.049, 0.060], [0.13, 0.043, 0.046], [0.158, 0.022, 0.030]];
    const ankleX = sign * JOINTS.ankle[0];
    body.loft({
      rows: last.map(([z]) => z), angles: evenly(8), region: 'shoe', group: `shoe${sign}`, weigh: () => ({ [`leg_lower${sideOf(sign)}`]: 1 }),
      capTop: true, capBottom: true, flip: true, v: (z) => (z + 0.09) / 0.25,
      point: (z, a) => {
        const [w, h] = profile(last, z);
        const [sx, sy] = superellipse(a, 3);
        const high = h * shoe.high * 0.5;
        return [ankleX + sign * 0.006 * (z > 0.05 ? 1 : 0) + sx * w * shoe.wide, high + sy * high, z * shoe.long - 0.005];
      },
    });
    if (shoe.shaft) {
      body.loft({
        rows: [0.06, 0.14, 0.22, shoe.shaft], angles: evenly(8), region: 'shoe', group: `shaft${sign}`, weigh: weighLeg(sign), v: () => 0.35, uOf: (a) => 0.5 + a * 0.05, flip: sign < 0,
        point: (y, a) => [sign * (0.101 + shoe.shaftWidth * Math.sin(a)), y, -0.012 + shoe.shaftWidth * 1.12 * Math.cos(a)],
      });
    }
  }
  if (clothes.skirt) {
    const { hem, flare, top = 1.02 } = clothes.skirt;
    const rows = [hem, lerp(hem, top, 0.35), lerp(hem, top, 0.7), top];
    body.loft({
      rows, angles: evenly(16), region: 'skirt', group: 'skirt', weigh: weighSkirt,
      point: (y, a) => {
        const drop = (top - y) / (top - hem);
        const p = trunkPoint(Math.max(y, 0.93), a, clothes.top + 0.006 + flare * drop);
        return [p[0], y, p[2]];
      },
    });
  }
  spec.extras(body);
  return body;
}

/** A head of hair or a hat: the head's own shape grown by `grow(a, y)` where `keep` says. */
export function shell(body, { rows, grow, keep, region = 'hair', group, move }) {
  body.loft({
    rows, angles: HEAD_ROUND, region, group, weigh: HEAD, keep, capTop: true,
    v: (y) => (y - rows[0]) / (rows.at(-1) - rows[0]),
    point: (y, a) => {
      const p = headPoint(a, Math.min(y, 1.745), 0);
      const g = grow(a, y);
      const length = Math.hypot(p[0], p[2]) || 1;
      const out = [p[0] + (p[0] / length) * g, y, p[2] + (p[2] / length) * g];
      return move ? move(out, a, y) : out;
    },
  });
}
