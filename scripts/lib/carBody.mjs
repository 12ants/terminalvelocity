/**
 * A car body out of numbers (ninetiesCars.mjs): the wall round the car lofted in rows, the
 * bonnet, boot and glasshouse on top of it, a cabin inside, wheels, and the shade baked
 * into its corners.
 *
 * Everything is one list of triangles, each in a part: `body` and `glass` stay put,
 * `door`/`doorGlass` swing with the driver's door, `head`/`tail`/`reverse` are the lamp
 * lenses the game lights, `wheel` is one wheel about its own hub. Whoever is drawn a dozen
 * at a time on a phone has to be few draws, so every solid surface shares one material:
 * its colour and shine are in a small sheet (carWear.mjs) and its shade in the vertices.
 */

import { seededRandom, valueNoise } from './carWear.mjs';

/** What a surface is made of: linear work happens in the renderer, these are sRGB hex. */
const SURFACES = {
  // Drawn from the wear sheet, over whichever colour the game sprays it (carWear.mjs).
  paint: { color: 0xffffff, rough: 0.5, metal: 0 },
  plastic: { color: 0x33363a, rough: 0.75, metal: 0 },
  black: { color: 0x0c0d0f, rough: 0.6, metal: 0 },
  gap: { color: 0x050506, rough: 1, metal: 0 },
  rubber: { color: 0x17181a, rough: 0.9, metal: 0 },
  chrome: { color: 0xc4c9cd, rough: 0.2, metal: 0.9 },
  alloy: { color: 0xb4b8bc, rough: 0.35, metal: 0.6 },
  steel: { color: 0x8b8f93, rough: 0.5, metal: 0.4 },
  amber: { color: 0xc96a12, rough: 0.25, metal: 0 },
  white: { color: 0xe9e9e4, rough: 0.5, metal: 0 },
  red: { color: 0xb50f14, rough: 0.35, metal: 0 },
  fabric: { color: 0x4c5158, rough: 1, metal: 0 },
  dash: { color: 0x24272b, rough: 0.85, metal: 0 },
  lining: { color: 0x9a978f, rough: 1, metal: 0 },
};
export const SURFACE_NAMES = Object.keys(SURFACES);

/** Where the game's origin is over the road: about a hub and a half up, near the centre of
 * mass, which is what the body turns about. */
export const ORIGIN_HEIGHT = 0.45;
/** The gap round an arch over the tyre, and how deep the arch goes in. */
const ARCH_GAP = 0.055;
const ARCH_DEPTH = 0.26;
/** Half the width of a shut line. Real ones are 4 mm; this is what still draws at 480p. */
const SHUT = 0.007;
/** Edges sharper than this stay sharp. */
const CREASE_COS = Math.cos((36 * Math.PI) / 180);

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A smooth line through [x, y] points in rising x. */
export function curve(points) {
  const slope = points.map((p, i) => {
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(points.length - 1, i + 1)];
    return (after[1] - before[1]) / (after[0] - before[0]);
  });
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    let i = 1;
    while (i < points.length - 1 && x > points[i][0]) i += 1;
    const [a, b] = [points[i - 1], points[i]];
    const w = b[0] - a[0];
    const t = Math.min(1, (x - a[0]) / w);
    const u = 1 - t;
    return a[1] * (1 + 2 * t) * u * u + slope[i - 1] * w * t * u * u + b[1] * t * t * (3 - 2 * t) - slope[i] * w * t * t * u;
  };
}

function createSink() {
  const triangles = [];
  const tri = (part, surface, a, b, c, out) => {
    const n = cross(sub(b, a), sub(c, a));
    if (Math.hypot(...n) < 1e-7) return;
    triangles.push(dot(n, out) < 0 ? { part, surface, p: [a, c, b] } : { part, surface, p: [a, b, c] });
  };
  /** Four corners in order round the edge; `out` is any direction off its outer face. */
  const quad = (part, surface, a, b, c, d, out) => {
    tri(part, surface, a, b, c, out);
    tri(part, surface, a, c, d, out);
  };
  /** An upright box, optionally narrowed at the top and leant back. */
  const block = (part, surface, [x0, x1], [y0, y1], [z0, z1], { lean = 0, taper = 0, faces = 'xXyYzZ' } = {}) => {
    const v = (i, j, k) => [
      (i ? x1 : x0) + (j ? (i ? -taper : taper) : 0), j ? y1 : y0, (k ? z1 : z0) + (j ? lean : 0),
    ];
    if (faces.includes('x')) quad(part, surface, v(0, 0, 0), v(0, 1, 0), v(0, 1, 1), v(0, 0, 1), [-1, 0, 0]);
    if (faces.includes('X')) quad(part, surface, v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1), [1, 0, 0]);
    if (faces.includes('y')) quad(part, surface, v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1), [0, -1, 0]);
    if (faces.includes('Y')) quad(part, surface, v(0, 1, 0), v(1, 1, 0), v(1, 1, 1), v(0, 1, 1), [0, 1, 0]);
    if (faces.includes('z')) quad(part, surface, v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0), [0, 0, -1]);
    if (faces.includes('Z')) quad(part, surface, v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1), [0, 0, 1]);
  };
  return { triangles, tri, quad, block };
}

/** The plan and heights of the wall round the car: where row `j` is at each station. */
function bodyLines(car) {
  const half = car.length / 2;
  const [frontAxle, rearAxle] = car.axles;
  const archRadius = car.tyre + ARCH_GAP;
  const edge = curve(car.edge);
  const [frontCorner, rearCorner] = [car.corner, car.rearCorner ?? car.corner];
  const rowsMid = [0.19, 0.3, 0.47, 0.545, 0.62, 0.74].map((y) => y + (car.lift ?? 0));
  // How far each row stands in from the widest line, and how far it reaches past the ends:
  // the sills tuck under, the bumpers stand proud of the lamps, the bonnet's edge is back.
  const inset = [0.075, 0.03, 0.004, 0, 0.004, 0.012, 0.045];
  const reachFront = [-0.05, -0.01, 0, 0, -0.045, -0.065, -0.13];
  const reachRear = [-0.06, -0.01, 0, 0, -0.035, -0.045, -0.075];

  const halfWidthAt = (z) => {
    const f = Math.min(1, Math.max(0, (z - 0.25 * half) / (0.75 * half)));
    const r = Math.min(1, Math.max(0, (-z - 0.25 * half) / (0.75 * half)));
    return car.halfWidth * (1 - car.taper[0] * f ** 2.4 - car.taper[1] * r ** 2.4);
  };
  /** One station of the wall, seven points up the +x side. */
  const station = (z, turn = 0, end = 0) => {
    const corner = end < 0 ? rearCorner : frontCorner;
    const rise = z > 0
      ? smooth(frontAxle, frontAxle + archRadius + 0.05, z) : smooth(-rearAxle, -rearAxle + archRadius + 0.05, -z);
    const rows = z > 0 ? car.rowsFront : car.rowsRear;
    const reach = z > 0 ? reachFront : reachRear;
    const past = smooth(z > 0 ? frontAxle : -rearAxle, half, Math.abs(z));
    const along = z + end * corner[1] * Math.sin(turn);
    const wide = halfWidthAt(z) - corner[0] * (1 - Math.cos(turn));
    const top = edge(along);
    const points = [];
    let arch = 0;
    for (const axle of car.axles) {
      const d = Math.abs(along - axle);
      if (d < archRadius) arch = car.tyre + Math.sqrt(archRadius ** 2 - d * d);
    }
    for (let j = 0; j < 7; j += 1) {
      let y = j === 6 ? top : Math.min(top - 0.02 * (6 - j), mix(rowsMid[j], rows[j], rise));
      y = Math.max(y, arch);
      const fromHub = Math.min(...car.axles.map((axle) => Math.hypot(along - axle, y - car.tyre)));
      const lip = (car.flare ?? 0.012) * Math.exp(-(((fromHub - archRadius) / 0.07) ** 2));
      points.push([
        wide - inset[j] + (j < 6 ? lip : 0), y,
        along + (z > 0 ? 1 : -1) * reach[j] * past,
      ]);
    }
    return { z: along, points, arch };
  };
  return { half, archRadius, edge, station, halfWidthAt, frontCorner, rearCorner };
}

/** Where the wall's stations are, tail to nose, and what each strip between them is. */
function sideStations(car, lines) {
  const zs = [];
  for (const axle of car.axles) {
    // Twice at each foot of the arch: once outside it, down to the sill, and a hair inside,
    // at the hub's height, or the sill ran up to the arch in a slope.
    for (const degrees of [0, 1.5, 22, 45, 68, 90, 112, 135, 158, 178.5, 180]) {
      zs.push(axle - Math.cos((degrees * Math.PI) / 180) * (lines.archRadius + (degrees % 180 ? 0 : 1e-6)));
    }
  }
  for (const z of car.doors) {
    // A door's rear edge over the wheel stops at the arch, so its line is still drawn above it.
    zs.push(z - SHUT, z + SHUT);
  }
  const [front, rear] = [lines.half - car.bow - lines.frontCorner[1], -lines.half + car.bow * 0.7 + lines.rearCorner[1]];
  zs.push(rear, front);
  zs.sort((a, b) => a - b);
  const kept = zs.filter((z, i) => z >= rear && z <= front && (i === 0 || z - zs[i - 1] > 1e-6));
  const quarter = Math.PI / 2;
  return [
    ...[1, 0.66, 0.33].map((t) => lines.station(rear, t * quarter, -1)),
    ...kept.map((z) => lines.station(z)),
    ...[0.33, 0.66, 1].map((t) => lines.station(front, t * quarter, 1)),
  ];
}

const mirror = (p) => [-p[0], p[1], p[2]];

function buildWall(car, lines, sink, stations) {
  const { quad } = sink;
  // A bright bumper is a bar across a painted end; a plastic one is the whole lower end.
  const onBumper = (j) => (car.bumpers === 'chrome' ? j === 2 : j <= 2);
  const isShut = (a, b) => car.doors.some((z) => Math.abs((a.z + b.z) / 2 - z) < SHUT * 0.6);
  const [doorFront, doorRear] = car.doors;
  for (let i = 1; i < stations.length; i += 1) {
    const [a, b] = [stations[i - 1], stations[i]];
    const middle = (a.z + b.z) / 2;
    const cornerFront = i >= stations.length - 3;
    const cornerRear = i <= 3;
    const inDoor = middle < doorFront - SHUT && middle > doorRear + SHUT;
    const pastAxles = middle > car.axles[0] || middle < car.axles[1];
    for (let j = 0; j < 6; j += 1) {
      let surface = 'paint';
      if (j === 2 && !pastAxles && car.strip === 'plastic') surface = 'plastic';
      if (onBumper(j) && pastAxles) surface = car.bumpers;
      if (j === 3) surface = pastAxles && (cornerFront || cornerRear) ? 'gap' : 'paint';
      let part = 'body';
      if (j === 4 && cornerFront) surface = 'amber';
      if (j === 4 && cornerRear && i > 1) { surface = 'red'; part = 'tail'; }
      if (j === 4 && i === 1) { surface = 'red'; part = 'tail'; }
      if (j >= 1 && isShut(a, b)) surface = 'gap';
      const driver = inDoor && j >= 1;
      const corners = [a.points[j], b.points[j], b.points[j + 1], a.points[j + 1]];
      quad(driver ? 'door' : part, surface, ...corners, [1, 0, middle * 0.2]);
      quad(part, surface, ...corners.map(mirror), [-1, 0, middle * 0.2]);
    }
    // The wheel arch, inwards from the wall's lower edge.
    if (a.arch || b.arch) {
      const axle = middle > 0 ? car.axles[0] : car.axles[1];
      const [p, q] = [a.points[0], b.points[0]];
      const deep = (v) => [v[0] - ARCH_DEPTH, v[1], v[2]];
      const down = [0, car.tyre - (p[1] + q[1]) / 2 - 0.01, axle - middle];
      const wall = [deep(p), deep(q), [deep(q)[0], 0.2, q[2]], [deep(p)[0], 0.2, p[2]]];
      quad('body', 'gap', p, q, deep(q), deep(p), down);
      quad('body', 'gap', ...wall, [1, 0, 0]);
      quad('body', 'gap', ...[p, q, deep(q), deep(p)].map(mirror), down);
      quad('body', 'gap', ...wall.map(mirror), [-1, 0, 0]);
    }
  }
}

/** The end of the car between its two corners. */
function buildFascia(car, lines, sink, stations, end) {
  const { quad, tri } = sink;
  const last = end > 0 ? stations[stations.length - 1] : stations[0];
  const spec = end > 0 ? car.front : car.rear;
  const bow = end > 0 ? car.bow : car.bow * 0.7;
  const lampU = spec.lampU;
  const plateU = 0.27 / last.points[3][0];
  // Bonnet and boot stop at the same columns, so there is no crack under their edge.
  const columns = [...new Set([-1, -(1 + lampU) / 2, -lampU, -plateU, 0, plateU, lampU, (1 + lampU) / 2, 1])].sort((a, b) => a - b);
  const at = (u, j) => {
    const [x, y, z] = last.points[j];
    return [x * u, y, z + end * bow * (1 - u * u)];
  };
  const out = [0, 0, end];
  const bumper = car.bumpers;
  const onBumper = (j) => (bumper === 'chrome' ? j === 2 : j <= 2);
  for (let k = 1; k < columns.length; k += 1) {
    const [u0, u1] = [columns[k - 1], columns[k]];
    const u = Math.abs(u0 + u1) / 2;
    for (let j = 0; j < 6; j += 1) {
      let surface = onBumper(j) ? bumper : 'paint';
      let part = 'body';
      if (end > 0) {
        if (j === 1 && u < lampU) surface = 'gap';
        if (j === 3) surface = bumper === 'plastic' ? 'plastic' : 'gap';
        if (j === 4 && u > lampU) {
          surface = spec.round ? 'gap' : 'white';
          part = spec.round ? 'body' : 'head';
        }
        if (j === 4 && u < lampU && spec.grille !== 'none') surface = 'gap';
      } else {
        if (j === 3) surface = bumper === 'plastic' ? 'plastic' : 'gap';
        if (j === 4 && u > lampU) {
          part = u > (1 + lampU) / 2 ? 'tail' : 'reverse';
          surface = part === 'tail' ? 'red' : 'white';
        }
        // An estate's or a hatchback's inner lamp half would sit on the tailgate.
        if (part === 'reverse' && lampU > 0.6) { part = 'tail'; surface = 'red'; }
      }
      const corners = [at(u0, j), at(u1, j), at(u1, j + 1), at(u0, j + 1)];
      if (part === 'reverse') {
        // The lower two fifths reverse, the rest is tail lamp.
        const [a, b, c, d] = corners;
        const [m, n] = [mix3(a, d, 0.4), mix3(b, c, 0.4)];
        quad('reverse', 'white', a, b, n, m, out);
        quad('tail', 'red', m, n, c, d, out);
      } else quad(part, surface, ...corners, out);
    }
  }
  const proud = (p, by) => [p[0], p[1], p[2] + end * by];
  if (end > 0 && spec.grille !== 'none') {
    const bar = spec.grille === 'chrome' ? 'chrome' : 'plastic';
    const inside = columns.filter((u) => Math.abs(u) <= lampU);
    const strip = (t0, t1, surface, by) => {
      for (let k = 1; k < inside.length; k += 1) {
        const [u0, u1] = [inside[k - 1], inside[k]];
        const p = (u, t) => proud(mix3(at(u, 4), at(u, 5), t), by);
        quad('body', surface, p(u0, t0), p(u1, t0), p(u1, t1), p(u0, t1), out);
      }
    };
    for (const t of [0.24, 0.48, 0.72]) strip(t, t + 0.09, bar, 0.006);
    if (spec.grille === 'chrome') { strip(0.93, 1.03, 'chrome', 0.01); strip(-0.03, 0.06, 'chrome', 0.01); }
    if (spec.grille === 'red') { strip(0.92, 1.02, 'red', 0.01); strip(-0.02, 0.07, 'red', 0.01); }
  }
  if (spec.round) {
    for (const side of [-1, 1]) {
      const u = side * (1 + lampU) * 0.49;
      const c = proud(mix3(at(u, 4), at(u, 5), 0.5), 0.02);
      const p = (i, r) => add(c, [Math.cos((i * Math.PI) / 5) * r, Math.sin((i * Math.PI) / 5) * r, 0]);
      for (let s = 0; s < 10; s += 1) {
        tri('head', 'white', c, p(s, 0.088), p(s + 1, 0.088), out);
        quad('body', 'chrome', p(s, 0.088), p(s + 1, 0.088), p(s + 1, 0.104), p(s, 0.104), out);
      }
    }
  }
  if (spec.fogs) {
    for (const side of [-1, 1]) {
      const c = proud(mix3(at(side * 0.74, 1), at(side * 0.74, 2), 0.45), 0.028);
      for (let s = 0; s < 8; s += 1) {
        const p = (i, r) => add(c, [Math.cos((i * Math.PI) / 4) * r, Math.sin((i * Math.PI) / 4) * r, 0]);
        tri('body', 'white', c, p(s, 0.045), p(s + 1, 0.045), out);
        quad('body', 'gap', p(s, 0.045), p(s + 1, 0.045), p(s + 1, 0.062), p(s, 0.062), out);
      }
    }
  }
  // The plate: on the bumper in front, and behind on the panel between the lamps or, where
  // that is glass and tailgate, on the bumper as well.
  const row = end > 0 ? 2 : 4;
  const centre = proud(mix3(at(0, row), at(0, row + 1), 0.5), 0.008);
  const slope = sub(at(0, row + 1), at(0, row));
  buildPlate(sink, car.plate, centre, unit(slope), end);
  return { columns, at };
}

/** Seven-stroke letters, enough for a plate: which strokes each character has. */
const STROKES = {
  A: 'abcefg', B: 'cdefg', C: 'adef', E: 'adefg', G: 'acdef', I: 'bc', K: 'befgc', L: 'def', N: 'abcef',
  O: 'abcdef', P: 'abefg', R: 'abcefg', T: 'ahi', U: 'bcdef', X: 'bcefg', Z: 'abdeg',
  0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
};
const STROKE_BOXES = {
  a: [0, 0.86, 1, 1], d: [0, 0, 1, 0.14], g: [0, 0.43, 1, 0.57],
  f: [0, 0.5, 0.24, 1], b: [0.76, 0.5, 1, 1], e: [0, 0, 0.24, 0.5], c: [0.76, 0, 1, 0.5],
  h: [0.38, 0.5, 0.62, 1], i: [0.38, 0, 0.62, 0.5],
};

function buildPlate({ quad }, text, centre, up, end) {
  const right = [end, 0, 0];
  const normal = unit(cross(right, up));
  const at = (x, y, lift) => add(add(centre, right.map((v) => v * x)), add(up.map((v) => v * y), normal.map((v) => v * lift)));
  const face = (surface, x0, y0, x1, y1, lift) => quad(
    'body', surface, at(x0, y0, lift), at(x1, y0, lift), at(x1, y1, lift), at(x0, y1, lift), [0, 0, end],
  );
  face('white', -0.25, -0.055, 0.25, 0.055, 0.004);
  const [w, h, pitch] = [0.044, 0.074, 0.066];
  let x = (-pitch * text.length) / 2 + (pitch - w) / 2;
  for (const character of text) {
    for (const stroke of STROKES[character] ?? '') {
      const [x0, y0, x1, y1] = STROKE_BOXES[stroke];
      face('gap', x + x0 * w, (y0 - 0.5) * h, x + x1 * w, (y1 - 0.5) * h, 0.007);
    }
    x += pitch;
  }
}

/** Bonnet, boot, windscreen, roof and side glass. */
function buildTop(car, lines, sink, stations, front, rear) {
  const { quad, block } = sink;
  const crown = (z) => 0.035 + 0.02 * smooth(0, 1, Math.abs(z) / lines.half);
  const last = stations[stations.length - 1];
  const first = stations[0];
  const lidY = (y, z, u) => y + crown(z) * (1 - u * u);

  const glass = car.glass;
  const cowl = glass[0][0];
  const tail = glass[glass.length - 1][0];
  const ledge = 0.035;

  // Bonnet and boot lid: strips from the wall's top edge across the car.
  const lid = (end) => {
    const fascia = end > 0 ? front : rear;
    const bow = end > 0 ? car.bow : car.bow * 0.7;
    const limit = end > 0 ? cowl - 0.04 : tail + 0.04;
    const endZ = end > 0 ? last.points[6][2] : first.points[6][2];
    const list = stations.filter((s) => (end > 0 ? s.points[6][2] > limit : s.points[6][2] < limit));
    const ordered = end > 0 ? list : [...list].reverse();
    const edgeStation = { points: Array(7).fill([lines.halfWidthAt(limit) - 0.045, lines.edge(limit), limit]) };
    const rows = end > 0 ? [edgeStation, ...ordered] : [edgeStation, ...ordered];
    const shutU = 0.93;
    const columns = [...new Set([...fascia.columns, -shutU, shutU])].sort((a, b) => a - b);
    const point = (s, u) => {
      const [x, y, z] = s.points[6];
      const share = smooth(limit, endZ, z);
      // Flat at the very end, where it meets the fascia's straight top edge.
      const flat = 1 - share ** 6;
      return [x * u, mix(y, lidY(y, z, u), flat), z + end * bow * share * (1 - u * u)];
    };
    for (let i = 1; i < rows.length; i += 1) {
      for (let k = 1; k < columns.length; k += 1) {
        const [u0, u1] = [columns[k - 1], columns[k]];
        quad('body', 'paint', point(rows[i - 1], u0), point(rows[i - 1], u1), point(rows[i], u1), point(rows[i], u0), [0, 1, 0]);
      }
      // The lid's shut line, laid just over it.
      for (const side of [-1, 1]) {
        if (i === rows.length - 1) continue;
        const p = (s, u) => add(point(s, side * u), [0, 0.0035, 0]);
        quad('body', 'gap', p(rows[i - 1], shutU), p(rows[i - 1], shutU - 0.013), p(rows[i], shutU - 0.013), p(rows[i], shutU), [0, 1, 0]);
      }
    }
    return point;
  };
  lid(1);
  lid(-1);

  const baseAt = (z) => [lines.halfWidthAt(z) - 0.045 - ledge, lines.edge(z) + 0.004, z];
  const [roofFront, roofRear] = [glass[0][1], glass[glass.length - 1][1]];
  const roofMiddle = (roofFront + roofRear) / 2;
  const roofY = (z) => car.roof - 0.045 - car.roofEnds * ((z - roofMiddle) / ((roofFront - roofRear) / 2)) ** 2;
  const headAt = (z) => [lines.halfWidthAt(z * 0.7) - 0.045 - ledge - car.tumble, roofY(z), z];

  // The ledge outside the glass, from the wall's top edge in under the window.
  const ledgeZ = stations.map((s) => s.z).filter((z) => z > tail && z < cowl);
  const ledges = [tail - 0.04, ...ledgeZ, cowl + 0.04];
  for (let i = 1; i < ledges.length; i += 1) {
    const [z0, z1] = [ledges[i - 1], ledges[i]];
    const outer = (z) => [lines.halfWidthAt(z) - 0.045, lines.edge(z), z];
    const inner = (z) => [lines.halfWidthAt(z) - 0.12, lines.edge(z) + 0.002, z];
    const inDoor = z0 >= car.doors[1] - SHUT * 2 && z1 <= car.doors[0] + SHUT * 2;
    const corners = [outer(z0), outer(z1), inner(z1), inner(z0)];
    quad(inDoor ? 'door' : 'body', 'black', ...corners, [0, 1, 0]);
    quad('body', 'black', ...corners.map(mirror), [0, 1, 0]);
  }

  // Side glass: uprights from the window line to the roof's edge.
  const levels = [0, 0.05, 0.5, 0.92, 1];
  const bulge = (t) => 0.03 * 4 * t * (1 - t);
  const sideAt = ([zb, zt], t) => add(mix3(baseAt(zb), headAt(zt), t), [bulge(t), 0, 0]);
  const darkPosts = car.strip === 'paint' || car.doors.length === 2;
  // The driver's window has a frame of its own, or its top rail hangs in the air when the
  // door is open.
  const [fore, aft] = [glass[1], glass[2]];
  const between = (t) => [mix(fore[0], aft[0], t), mix(fore[1], aft[1], t)];
  const uprights = [
    glass[0], [...fore.slice(0, 2), 'post'], [...between(0.04), 'glass'], [...between(0.96), 'post'], ...glass.slice(2),
  ];
  for (let i = 0; i < uprights.length - 1; i += 1) {
    const kind = uprights[i][2];
    const driver = i >= 1 && i <= 3;
    for (let l = 1; l < levels.length; l += 1) {
      const pane = kind === 'glass' && l > 1 && l < levels.length - 1;
      const surface = kind === 'post' && darkPosts ? 'black' : l === 1 ? 'black' : 'paint';
      const corners = [
        sideAt(uprights[i], levels[l - 1]), sideAt(uprights[i + 1], levels[l - 1]),
        sideAt(uprights[i + 1], levels[l]), sideAt(uprights[i], levels[l]),
      ];
      quad(pane ? (driver ? 'doorGlass' : 'glass') : driver ? 'door' : 'body', pane ? 'glass' : surface, ...corners, [1, 0.3, 0]);
      quad(pane ? 'glass' : 'body', pane ? 'glass' : surface, ...corners.map(mirror), [-1, 0.3, 0]);
    }
  }

  // Windscreen and back window between the outer uprights, and the roof between their tops.
  const across = [-1, -0.94, -0.5, 0, 0.5, 0.94, 1];
  const roofBow = (z) => (z > roofMiddle ? car.screenBow * 0.55 : -car.screenBow * 0.4) * smooth(0.5, 1, Math.abs(z - roofMiddle) / ((roofFront - roofRear) / 2));
  const roofPoint = (z, u) => {
    const [x, y] = headAt(z);
    return [x * u, y + 0.045 * (1 - u ** 4), z + roofBow(z) * (1 - u * u)];
  };
  const screen = (upright, end) => {
    const [zb, zt] = upright;
    const bow = end > 0 ? car.screenBow : car.screenBow * 0.6;
    const foot = (u) => {
      const [x, y] = baseAt(zb);
      return [x * u, lidY(y, zb, u) - 0.012 * (1 - u * u), zb + end * bow * (1 - u * u)];
    };
    const rows = [0, 0.06, 0.94, 1];
    for (let k = 1; k < across.length; k += 1) {
      for (let l = 1; l < rows.length; l += 1) {
        const pane = l === 2 && k > 1 && k < across.length - 1;
        const p = (u, t) => {
          const at = mix3(foot(u), roofPoint(zt, u), t);
          return u === 1 || u === -1 ? sideAt(upright, t).map((v, axis) => (axis === 0 ? v * u : v)) : at;
        };
        const surface = k === 1 || k === across.length - 1 ? 'paint' : 'black';
        quad(pane ? 'glass' : 'body', pane ? 'glass' : surface,
          p(across[k - 1], rows[l - 1]), p(across[k], rows[l - 1]), p(across[k], rows[l]), p(across[k - 1], rows[l]), [0, 0.4, end]);
      }
    }
    return { foot, top: (u) => roofPoint(zt, u) };
  };
  const windscreen = screen(glass[0], 1);
  screen(glass[glass.length - 1], -1);
  const roofZ = [...new Set(glass.map(([, zt]) => zt))].sort((a, b) => b - a);
  for (let i = 1; i < roofZ.length; i += 1) {
    for (let k = 1; k < across.length; k += 1) {
      const p = [
        roofPoint(roofZ[i - 1], across[k - 1]), roofPoint(roofZ[i - 1], across[k]),
        roofPoint(roofZ[i], across[k]), roofPoint(roofZ[i], across[k - 1]),
      ];
      quad('body', 'paint', ...p, [0, 1, 0]);
    }
    const [a, b] = [roofZ[i - 1], roofZ[i]];
    const lining = (z, u) => add(roofPoint(z, u * 0.97), [0, -0.03, 0]);
    quad('body', 'lining', lining(a, -1), lining(a, 1), lining(b, 1), lining(b, -1), [0, -1, 0]);
  }

  // Wipers, parked across the foot of the glass.
  for (const from of [-0.62, 0.02]) {
    const on = (u, t) => add(mix3(windscreen.foot(u), windscreen.top(u), t), [0, 0.006, 0.01]);
    quad('body', 'gap', on(from, 0.045), on(from, 0.075), on(from + 0.55, 0.125), on(from + 0.55, 0.1), [0, 0.4, 1]);
  }
  if (car.rails) {
    for (const side of [-1, 1]) {
      const [x] = headAt(roofMiddle);
      block('body', 'black', [side * (x - 0.05) - 0.015, side * (x - 0.05) + 0.015], [roofY(roofMiddle) + 0.05, roofY(roofMiddle) + 0.075], [roofRear + 0.15, roofFront - 0.25]);
      for (const z of [roofRear + 0.17, roofMiddle, roofFront - 0.29]) {
        block('body', 'black', [side * (x - 0.05) - 0.015, side * (x - 0.05) + 0.015], [roofY(z), roofY(z) + 0.06], [z, z + 0.05], { faces: 'xXzZ' });
      }
    }
  }
  if (car.lip) {
    const [x, y] = headAt(roofRear);
    block('body', 'paint', [-x * 0.94, x * 0.94], [y + 0.012, y + 0.035], [roofRear - 0.17, roofRear + 0.03], { taper: 0.03 });
  }
  if (car.wing) {
    const z = -lines.half + 0.24;
    const y = lines.edge(z) + 0.02;
    const x = lines.halfWidthAt(z) - 0.1;
    block('body', 'paint', [-x, x], [y + 0.15, y + 0.18], [z - 0.13, z + 0.12], { taper: 0.01 });
    for (const side of [-1, 1]) block('body', 'paint', [side * x * 0.86 - 0.025, side * x * 0.86 + 0.025], [y - 0.02, y + 0.15], [z - 0.09, z + 0.07], { faces: 'xXzZ', lean: -0.02 });
  }
  return { baseAt, headAt };
}

function buildDetails(car, lines, sink, seat) {
  const { block, quad } = sink;
  const [doorFront] = car.doors;
  const isDriver = (side, i) => side > 0 && i === 0;
  for (const side of [1, -1]) {
    car.doors.slice(0, -1).forEach((_, i) => {
      const z = car.doors[i + 1] + 0.1;
      const x = lines.halfWidthAt(z) - 0.012;
      const y = lines.edge(z) - 0.13;
      block(isDriver(side, i) ? 'door' : 'body', car.bumpers === 'paint' ? 'paint' : 'black',
        side > 0 ? [x - 0.02, x + 0.016] : [-x - 0.016, -x + 0.02], [y, y + 0.032], [z, z + 0.16], { faces: side > 0 ? 'XyYzZ' : 'xyYzZ' });
    });
    const z = doorFront - 0.16;
    const x = lines.halfWidthAt(z) - 0.09;
    const y = lines.edge(z) + 0.03;
    const part = side > 0 ? 'door' : 'body';
    const shell = car.strip === 'paint' || car.wheel === 'five' ? 'paint' : 'plastic';
    const span = (a, b) => (side > 0 ? [a, b] : [-b, -a]);
    block(part, 'black', span(x, x + 0.06), [y - 0.02, y + 0.03], [z - 0.03, z + 0.04]);
    block(part, shell, span(x + 0.05, x + 0.22), [y - 0.02, y + 0.1], [z - 0.03, z + 0.06], { taper: 0.012, faces: 'xXyYZ' });
    block(part, 'chrome', span(x + 0.05, x + 0.22), [y - 0.02, y + 0.1], [z - 0.03, z], { taper: 0.012, faces: 'z' });
    // Door cards, so an open door and a look inside show trim rather than the paint's back.
    for (let i = 0; i < car.doors.length - 1; i += 1) {
      const [z1, z0] = [car.doors[i] - 0.02, Math.max(car.doors[i + 1] + 0.02, car.axles[1] + lines.archRadius)];
      const card = (cz, y0) => [side * (lines.halfWidthAt(cz) - 0.11), y0, cz];
      quad(isDriver(side, i) ? 'door' : 'body', 'dash', card(z0, 0.31), card(z1, 0.31), card(z1, lines.edge(z1)), card(z0, lines.edge(z0)), [-side, 0, 0]);
    }
  }
  // Floor and underside.
  const inner = car.halfWidth - ARCH_DEPTH - 0.09;
  const [zf, zr] = [car.axles[0] - lines.archRadius, car.axles[1] + lines.archRadius];
  const lift = car.lift ?? 0;
  const plane = (x, y0, z0, z1, surface, up) => { const y = y0 + lift;  quad('body', surface, [-x, y, z0], [x, y, z0], [x, y, z1], [-x, y, z1], [0, up, 0]); };
  plane(inner, 0.2, -lines.half + 0.16, lines.half - 0.2, 'gap', -1);
  plane(car.halfWidth - 0.08, 0.195, zr, zf, 'gap', -1);
  plane(car.halfWidth - 0.1, 0.27, zr - 0.35, zf + 0.05, 'dash', 1);
  quad('body', 'dash', [-inner, 0.27, zr - 0.35], [inner, 0.27, zr - 0.35], [inner, 0.9, zr - 0.6], [-inner, 0.9, zr - 0.6], [0, 0, 1]);
  // Dashboard, wheel, seats.
  const cowl = car.glass[0][0];
  const dashWide = lines.halfWidthAt(cowl) - 0.13;
  const dashTop = lines.edge(cowl) + 0.01;
  block('body', 'dash', [-dashWide, dashWide], [0.5, dashTop], [cowl - 0.3, cowl + 0.02], { faces: 'zyY', lean: 0.04 });
  block('body', 'dash', [seat.x - 0.17, seat.x + 0.17], [dashTop, dashTop + 0.06], [cowl - 0.24, cowl - 0.08], { faces: 'xXzY', taper: 0.03 });
  // Where the seated walker's hands are: the sedan's wheel against the sedan's seat.
  const hub = [seat.x, seat.y + 0.47, seat.z + 0.42];
  const lean = 0.45;
  const rim = (angle, r, lift) => add(hub, [
    Math.cos(angle) * r, Math.sin(angle) * r * Math.cos(lean) - lift * Math.sin(lean) * -1, Math.sin(angle) * r * Math.sin(lean) - lift * Math.cos(lean),
  ]);
  for (let i = 0; i < 12; i += 1) {
    const [a, b] = [(i * Math.PI) / 6, ((i + 1) * Math.PI) / 6];
    quad('body', 'black', rim(a, 0.155, 0), rim(b, 0.155, 0), rim(b, 0.185, 0), rim(a, 0.185, 0), [0, 0.4, -1]);
  }
  block('body', 'black', [hub[0] - 0.16, hub[0] + 0.16], [hub[1] - 0.03, hub[1] + 0.02], [hub[2] + 0.002, hub[2] + 0.02], { faces: 'zYy' });
  block('body', 'dash', [hub[0] - 0.035, hub[0] + 0.035], [hub[1] - 0.05, hub[1] + 0.02], [hub[2] + 0.01, cowl - 0.25], { faces: 'xXyY' });
  const chair = (x0, x1, z, rear) => {
    const base = seat.y - (rear ? 0 : 0.03);
    block('body', 'fabric', [x0, x1], [0.27, base + 0.05], [z - 0.24, z + 0.27], { faces: 'xXYZ', taper: 0.02 });
    block('body', 'fabric', [x0, x1], [base, base + 0.62], [z - 0.32, z - 0.2], { faces: 'xXYzZ', lean: -0.13, taper: 0.04 });
  };
  for (const side of [1, -1]) {
    chair(side * seat.x - 0.24, side * seat.x + 0.24, seat.z, false);
    block('body', 'fabric', [side * seat.x - 0.12, side * seat.x + 0.12], [seat.y + 0.63, seat.y + 0.79], [seat.z - 0.47, seat.z - 0.4], { taper: 0.02 });
  }
  chair(-inner, inner, seat.z - 0.86, true);
  // Exhaust.
  const pipeX = -car.halfWidth * 0.55;
  block('body', 'steel', [pipeX - 0.03, pipeX + 0.03], [0.2, 0.255], [-lines.half + 0.005, -lines.half + 0.25], { faces: 'xXyY' });
  block('body', 'gap', [pipeX - 0.03, pipeX + 0.03], [0.2, 0.255], [-lines.half + 0.02, -lines.half + 0.1], { faces: 'z' });
}

/** One wheel about its hub, its face to +x. */
function buildWheel(car, { quad, tri }) {
  const sides = 18;
  const r = car.tyre;
  const rimRadius = r * 0.665;
  const w = 0.1;
  const at = (i, radius, x) => {
    const angle = (i / sides) * Math.PI * 2;
    return [x, Math.cos(angle) * radius, Math.sin(angle) * radius];
  };
  const profile = [
    [r * 0.6, -w, 'rubber'], [r * 0.95, -w, 'rubber'], [r, -w * 0.8, 'rubber'], [r, w * 0.8, 'rubber'], [r * 0.95, w, 'rubber'],
    [rimRadius, w + 0.004, 'rim'], [rimRadius * 0.93, w - 0.008, 'barrel'], [rimRadius * 0.86, w * 0.35, 'barrel'],
  ];
  const metal = car.wheel === 'cover' ? 'steel' : 'alloy';
  for (let i = 0; i < sides; i += 1) {
    for (let k = 1; k < profile.length; k += 1) {
      const [[r0, x0], [r1, x1, kind]] = [profile[k - 1], profile[k]];
      const surface = kind === 'rubber' || profile[k - 1][2] === 'rubber' ? 'rubber' : k === 6 ? metal : 'gap';
      const angle = ((i + 0.5) / sides) * Math.PI * 2;
      const across = k === 3 ? 1 : k === 2 || k === 4 ? 0.7 : 0;
      const out = [k <= 2 ? -1 : k === 3 ? 0 : 1, Math.cos(angle) * across, Math.sin(angle) * across];
      quad('wheel', surface, at(i, r0, x0), at(i + 1, r0, x0), at(i + 1, r1, x1), at(i, r1, x1), out);
    }
    tri('wheel', 'gap', [w * 0.35, 0, 0], at(i, rimRadius * 0.86, w * 0.35), at(i + 1, rimRadius * 0.86, w * 0.35), [1, 0, 0]);
  }
  const spokes = { cover: 7, fan: 9, five: 5 }[car.wheel];
  const [inside, outside] = { cover: [0.62, 0.44], fan: [0.17, 0.27], five: [0.42, 0.3] }[car.wheel];
  for (let s = 0; s < spokes; s += 1) {
    const angle = (s / spokes) * Math.PI * 2;
    const p = (radius, offset, x) => [
      x, Math.cos(angle) * radius - Math.sin(angle) * offset, Math.sin(angle) * radius + Math.cos(angle) * offset,
    ];
    const [r0, r1] = [rimRadius * 0.16, rimRadius * 0.95];
    const [h0, h1] = [inside * rimRadius * 0.5, outside * rimRadius * 0.5];
    const face = [p(r0, -h0, w + 0.004), p(r1, -h1, w - 0.004), p(r1, h1, w - 0.004), p(r0, h0, w + 0.004)];
    quad('wheel', metal, ...face, [1, 0, 0]);
    if (car.wheel !== 'cover') {
      const deep = (v) => [v[0] - 0.035, v[1], v[2]];
      const sideways = [0, -Math.sin(angle), Math.cos(angle)];
      quad('wheel', metal, face[0], face[1], deep(face[1]), deep(face[0]), sideways.map((v) => -v));
      quad('wheel', metal, face[3], face[2], deep(face[2]), deep(face[3]), sideways);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    const p = (k) => [w + 0.008, Math.cos((k * Math.PI) / 4) * rimRadius * 0.24, Math.sin((k * Math.PI) / 4) * rimRadius * 0.24];
    tri('wheel', metal, [w + 0.014, 0, 0], p(i), p(i + 1), [1, 0, 0]);
  }
}

/**
 * Pushes the bodywork out of true: a slow ripple over every panel, and a few knocks in the
 * paint. A point moves by where it is alone, so panels that met still do.
 */
function dentPanels(triangles, car) {
  const random = seededRandom(car.plate);
  const half = car.length / 2;
  const knocks = Array.from({ length: Math.round(2 + car.wear * 5) }, () => ({
    at: [(random() < 0.5 ? -1 : 1) * car.halfWidth, 0.35 + random() * 0.5, (random() * 2 - 1) * half],
    reach: 0.12 + random() * 0.16,
    deep: (0.012 + random() * 0.022) * (0.4 + car.wear),
  }));
  const ripple = 0.003 + car.wear * 0.006;
  for (const t of triangles) {
    // Not the wheels or the cabin, and not the lenses, which would leave their sockets.
    if (t.part === 'wheel') continue;
    t.p = t.p.map(([x, y, z]) => {
      let inward = (valueNoise(x * 2.3, y * 3.1, z * 2.3, 5) - 0.5) * 2 * ripple;
      for (const { at, reach, deep } of knocks) {
        inward += deep * Math.exp(-((x - at[0]) ** 2 + (y - at[1]) ** 2 + (z - at[2]) ** 2) / reach ** 2);
      }
      const lift = (valueNoise(x * 2.1, y * 2, z * 2.6, 9) - 0.5) * 2 * ripple;
      return [x - Math.sign(x) * Math.min(Math.abs(x), 1) * inward, y + (y > 0.6 ? lift : 0), z - Math.sign(z) * inward * smooth(half * 0.75, half, Math.abs(z))];
    });
  }
}

/** Smooth normals, except over an edge sharper than CREASE_COS or between two surfaces
 * that were never one panel. */
function smoothNormals(triangles) {
  const key = (p) => `${Math.round(p[0] * 2000)},${Math.round(p[1] * 2000)},${Math.round(p[2] * 2000)}`;
  const at = new Map();
  for (const t of triangles) {
    t.n = cross(sub(t.p[1], t.p[0]), sub(t.p[2], t.p[0]));
    t.un = unit(t.n);
    for (const p of t.p) {
      const k = `${t.part === 'wheel'}|${key(p)}`;
      if (!at.has(k)) at.set(k, []);
      at.get(k).push(t);
    }
  }
  for (const t of triangles) {
    t.normals = t.p.map((p) => {
      let sum = [0, 0, 0];
      for (const other of at.get(`${t.part === 'wheel'}|${key(p)}`)) if (dot(other.un, t.un) > CREASE_COS) sum = add(sum, other.n);
      return unit(sum);
    });
  }
}

/** Directions over a hemisphere, more of them the closer to straight up. */
function hemisphere(count) {
  return Array.from({ length: count }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / count);
    const angle = i * Math.PI * (3 - Math.sqrt(5));
    return [Math.cos(angle) * r, Math.sin(angle) * r, Math.sqrt(1 - r * r)];
  });
}

/** How far a wall still shades a corner, metres. */
const SHADE_REACH = 0.9;

/** Bakes the shade into `t.shade`: how much of the sky over each corner the car itself, or
 * the road beside it, leaves open. */
function bakeShade(triangles) {
  const solid = triangles.filter((t) => !['glass', 'doorGlass', 'wheel'].includes(t.part));
  const flat = new Float64Array(solid.length * 9);
  solid.forEach((t, i) => {
    const [a, b, c] = t.p;
    flat.set([...a, ...sub(b, a), ...sub(c, a)], i * 9);
  });
  const blocked = (o, d) => {
    for (let i = 0; i < flat.length; i += 9) {
      const px = d[1] * flat[i + 8] - d[2] * flat[i + 7];
      const py = d[2] * flat[i + 6] - d[0] * flat[i + 8];
      const pz = d[0] * flat[i + 7] - d[1] * flat[i + 6];
      const det = flat[i + 3] * px + flat[i + 4] * py + flat[i + 5] * pz;
      if (det > -1e-10 && det < 1e-10) continue;
      const inv = 1 / det;
      const tx = o[0] - flat[i]; const ty = o[1] - flat[i + 1]; const tz = o[2] - flat[i + 2];
      const u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = ty * flat[i + 5] - tz * flat[i + 4];
      const qy = tz * flat[i + 3] - tx * flat[i + 5];
      const qz = tx * flat[i + 4] - ty * flat[i + 3];
      const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const t = (flat[i + 6] * qx + flat[i + 7] * qy + flat[i + 8] * qz) * inv;
      if (t > 0.002 && t < SHADE_REACH) return true;
    }
    return false;
  };
  const rays = hemisphere(40);
  const known = new Map();
  for (const t of triangles) {
    if (t.part === 'wheel' || t.part === 'glass' || t.part === 'doorGlass') { t.shade = [1, 1, 1]; continue; }
    const centre = [0, 1, 2].map((axis) => (t.p[0][axis] + t.p[1][axis] + t.p[2][axis]) / 3);
    t.shade = t.p.map((p, corner) => {
      const n = t.normals[corner];
      const key = [...p, ...n].map((v) => Math.round(v * 200)).join();
      if (known.has(key)) return known.get(key);
      // Off the surface, and off its edge toward its own middle: a corner lying exactly on
      // the next panel would see nothing but it.
      const from = add(add(p.map((v, axis) => mix(v, centre[axis], 0.04)), n.map((v) => v * 0.008)), [0, 0, 0]);
      const side = unit(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n));
      const other = cross(n, side);
      let open = 0;
      for (const [x, y, z] of rays) {
        const d = [0, 1, 2].map((axis) => side[axis] * x + other[axis] * y + n[axis] * z);
        // The road takes half of what comes from below, more the nearer it is.
        const road = d[1] < -0.02 ? mix(0.35, 0.8, Math.min(1, from[1] / 1.1)) : 1;
        if (!blocked(from, d)) open += road;
      }
      const shade = 0.22 + 0.78 * Math.min(1, (open / rays.length) * 1.12);
      known.set(key, shade);
      return shade;
    });
  }
}

/** Everything a GLB of one car needs, in the car's own frame with the road at y = 0. */
export function buildCar(car) {
  const lines = bodyLines(car);
  const sink = createSink();
  const stations = sideStations(car, lines);
  // As high as the head clears the roof: the walker sits a metre tall over the seat and
  // reaches 0.42 m below it, and any lower than this the feet come out through the floor.
  const seat = { x: car.halfWidth * 0.43, y: car.roof - 0.045 - 1.01, z: (car.doors[0] + car.doors[1]) / 2 - 0.36 };
  buildWall(car, lines, sink, stations);
  const front = buildFascia(car, lines, sink, stations, 1);
  const rear = buildFascia(car, lines, sink, stations, -1);
  buildTop(car, lines, sink, stations, front, rear);
  buildDetails(car, lines, sink, seat);
  buildWheel(car, sink);
  dentPanels(sink.triangles, car);
  smoothNormals(sink.triangles);
  bakeShade(sink.triangles);

  const hingeZ = car.doors[0] - SHUT;
  const hullTop = 0.87 + (car.lift ?? 0);
  const roofFrom = car.glass[0][1] + 0.1;
  const roofTo = car.glass[car.glass.length - 1][1] - 0.1;
  return {
    name: car.plate,
    triangles: sink.triangles,
    surfaces: SURFACES,
    spec: car,
    tyre: car.tyre,
    seat: [seat.x, seat.y, seat.z],
    // Out from the seat as the sedan's is, on the road, a stride clear of the door.
    entrance: [car.halfWidth + 0.62, 0, seat.z - 0.2],
    hinge: [lines.halfWidthAt(hingeZ) - 0.03, 0.5, hingeZ],
    wheels: car.axles.flatMap((z) => [1, -1].map((side) => ({
      side, steered: z > 0, position: [side * (car.halfWidth - 0.125), car.tyre, z],
    }))),
    hull: [
      { centre: [0, 0.54 + (car.lift ?? 0), 0], half: [car.halfWidth * 0.94, 0.33, lines.half * 0.96] },
      {
        centre: [0, (hullTop + car.roof - 0.03) / 2, (roofFrom + roofTo) / 2],
        half: [car.halfWidth - car.tumble * 0.75, (car.roof - 0.03 - hullTop) / 2, (roofFrom - roofTo) / 2],
      },
    ],
  };
}
