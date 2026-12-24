/**
 * The sheet a car is drawn from, and what years of road salt have done to it.
 *
 * One 256-pixel square: a strip of plain swatches along the top for everything that is not
 * paint, and under it the paintwork laid out flat, each side, the top and the two ends. The
 * paintwork holds no paint. It is what lies over it (rust, dirt, chalk, scratches), see-through where the paint shows, so the game can spray one car any
 * colour by filling the sheet with it first, and fit it a door off another by filling that
 * door's patch with a second (carPaint.ts).
 *
 * About 2 cm a pixel: rough on purpose, and near what the game's own picture resolves.
 */
const SHEET = 256;
const SWATCH = 16;
const SHINE_SHEET = 64;
/** Where each view of the car lies on the sheet: x, y, width, height in pixels. */
const VIEWS = {
  left: [0, 16, 256, 64], right: [0, 80, 256, 64], top: [0, 144, 256, 64],
  front: [0, 208, 128, 48], rear: [128, 208, 128, 48],
};
const PAD = 2;
/** The heights the side and end views cover, metres. */
const SIDE_Y = [0.1, 1.7];
const END_Y = [0.1, 1.2];

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

export function seededRandom(text) {
  let a = 2166136261;
  for (const character of text) a = Math.imul(a ^ character.charCodeAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth noise, 0 to 1, one lump a unit. */
export function valueNoise(x, y, z, seed = 0) {
  const lattice = (i, j, k) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647) ^ Math.imul(seed + 1, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  };
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [x - i, y - j, z - k].map((t) => t * t * (3 - 2 * t));
  const row = (dj, dk) => mix(lattice(i, j + dj, k + dk), lattice(i + 1, j + dj, k + dk), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}

const rough = (x, y, z, seed) => valueNoise(x, y, z, seed) * 0.55 + valueNoise(x * 2.1, y * 2.1, z * 2.1, seed + 1) * 0.3
  + valueNoise(x * 4.3, y * 4.3, z * 4.3, seed + 2) * 0.15;

/** Where on the sheet a corner of a triangle is drawn from, 0 to 1. */
export function sheetPoint(car, triangle, corner, swatch) {
  if (triangle.surface !== 'paint') return [(swatch + 0.5) * SWATCH / SHEET, SWATCH / 2 / SHEET];
  const [nx, ny, nz] = triangle.un;
  const [x, y, z] = triangle.p[corner];
  const along = clamp01(z / car.length + 0.5);
  const across = clamp01(x / (car.halfWidth * 2) + 0.5);
  const height = ([low, high]) => 1 - clamp01((y - low) / (high - low));
  let view = 'top';
  let [u, v] = [along, across];
  if (Math.abs(nz) > 0.75) {
    view = nz > 0 ? 'front' : 'rear';
    [u, v] = [across, height(END_Y)];
  } else if (Math.abs(nx) > Math.abs(ny) * 0.8) {
    view = nx > 0 ? 'left' : 'right';
    [u, v] = [along, height(SIDE_Y)];
  }
  const [x0, y0, w, h] = VIEWS[view];
  return [(x0 + PAD + u * (w - PAD * 2)) / SHEET, (y0 + PAD + v * (h - PAD * 2)) / SHEET];
}

/** Where each panel's paint lies on the sheet: x, y, width, height in pixels. The game
 * sprays a car's odd panels by these, so they end at the shut lines the body has. */
export function panelPatches(car) {
  const { doors, glass, length } = car;
  const half = length / 2;
  const [cowl, tail] = [glass[0][0], glass[glass.length - 1][0]];
  const patch = (view, z0, z1) => {
    const [x, y, w, h] = VIEWS[view];
    const px = (z) => x + PAD + (z / length + 0.5) * (w - PAD * 2);
    return [Math.round(px(z0)), y, Math.round(px(z1)) - Math.round(px(z0)), h];
  };
  const last = doors[doors.length - 1];
  const sides = Object.fromEntries(['left', 'right'].flatMap((side) => [
    [`wing-${side}`, patch(side, doors[0], half + 0.05)],
    [`door-${side}`, patch(side, doors[1], doors[0])],
    ...(doors.length > 2 ? [[`rear-door-${side}`, patch(side, last, doors[1])]] : []),
    [`quarter-${side}`, patch(side, -half - 0.05, last)],
  ]));
  return { ...sides, bonnet: patch('top', cowl - 0.05, half + 0.05), boot: patch('top', -half - 0.05, tail + 0.05), tail: [...VIEWS.rear] };
}

/** What road dirt leaves of the light, by height, on everything: brown low down, clean at
 * the roof. In the vertices, so bumpers and glass surrounds share it. */
export function grimeAt([x, y, z], car) {
  const low = 1 - smooth(0.2, 0.75, y - (car.lift ?? 0));
  const dirt = low * (0.25 + car.wear * 0.45) * (0.5 + valueNoise(x * 4, y * 4, z * 4, 21));
  return [1 - dirt * 0.5, 1 - dirt * 0.62, 1 - dirt * 0.78].map((v) => Math.max(0.2, v));
}

/** Both sheets: `color`, RGBA, and `shine`, the glTF roughness and metalness. */
export function paintSheets(car, surfaces) {
  const color = new Float64Array(SHEET * SHEET * 4);
  const rust = new Float64Array(SHEET * SHEET);
  const over = (at, hex, alpha) => {
    if (alpha <= 0) return;
    const under = color[at + 3];
    const total = alpha + under * (1 - alpha);
    for (let c = 0; c < 3; c += 1) {
      const value = (hex >> (16 - c * 8)) & 255;
      color[at + c] = (value * alpha + color[at + c] * under * (1 - alpha)) / total;
    }
    color[at + 3] = total;
  };
  const { wear } = car;
  const arch = car.tyre + 0.055;
  const sill = 0.19 + (car.lift ?? 0);

  const soil = (px, py, view, x, y, z) => {
    const at = (py * SHEET + px) * 4;
    const grain = valueNoise(x * 37, y * 37, z * 37, 3);
    // Mottling, then chalk where the sun has been at it.
    over(at, grain > 0.5 ? 0xffffff : 0x000000, Math.abs(grain - 0.5) * 0.22);
    const chalk = rough(x * 1.8, y * 1.8, z * 1.8, 31);
    over(at, 0xd9d6cf, smooth(0.45, 0.75, chalk) * (view === 'top' ? 0.42 : 0.16) * (0.35 + wear));
    // Rust: from the arches, the sills and the ends' lower edges, and in from chips anywhere.
    const hub = Math.min(...car.axles.map((axle) => Math.hypot(z - axle, y - car.tyre)));
    const onSide = view === 'left' || view === 'right';
    const near = view === 'top' ? 0 : Math.max(
      onSide ? 1 - smooth(arch, arch + 0.05 + wear * 0.16, hub) : 0,
      1 - smooth(sill, sill + 0.06 + wear * 0.2, y),
    );
    const eaten = near * 0.62 + rough(x * 6.5, y * 6.5, z * 6.5, 11) * 0.75 + (view === 'top' ? 0.02 : 0.05);
    const line = 1.02 - wear * 0.34;
    const amount = smooth(line - 0.015, line + 0.015, eaten);
    if (amount > 0) {
      over(at, grain > 0.45 ? 0x7d3f1d : 0x5b2b15, amount);
      if (eaten > line + 0.14) over(at, 0x2b1710, 0.75);
      rust[py * SHEET + px] = amount;
    } else if (eaten > line - 0.05) {
      // The stain round it.
      over(at, 0x9c5a2a, 0.38);
    }
    // Dirt thrown up behind the wheels and lying along the bottom.
    if (view !== 'top') {
      const thrown = car.axles.some((axle) => z < axle && z > axle - 0.75) ? 0.22 : 0;
      over(at, 0x6f6352, (1 - smooth(0.25, 0.62 + thrown, y - (car.lift ?? 0))) * (0.25 + wear * 0.4) * (0.4 + grain * 0.8));
    }
  };

  for (const [view, [x0, y0, w, h]] of Object.entries(VIEWS)) {
    for (let j = 0; j < h; j += 1) {
      for (let i = 0; i < w; i += 1) {
        const u = clamp01((i + 0.5 - PAD) / (w - PAD * 2));
        const v = clamp01((j + 0.5 - PAD) / (h - PAD * 2));
        const height = ([low, high]) => mix(high, low, v);
        const across = (t) => (t - 0.5) * car.halfWidth * 2;
        let point;
        if (view === 'top') point = [across(v), 1, (u - 0.5) * car.length];
        else if (view === 'front' || view === 'rear') point = [across(u), height(END_Y), (view === 'front' ? 0.5 : -0.5) * car.length];
        else point = [(view === 'left' ? 1 : -1) * car.halfWidth, height(SIDE_Y), (u - 0.5) * car.length];
        soil(x0 + i, y0 + j, view, ...point);
      }
    }
  }

  // Scratches: car-park height, mostly level, down to the primer.
  const random = seededRandom(`${car.plate} scratches`);
  for (let n = 0; n < Math.round(4 + wear * 14); n += 1) {
    const [x0, y0, w, h] = VIEWS[['left', 'right', 'left', 'right', 'top'][Math.floor(random() * 5)]];
    let [x, y] = [x0 + 4 + random() * (w - 40), y0 + h * (0.4 + random() * 0.4)];
    const slope = (random() - 0.5) * 0.3;
    for (let step = 0, end = 5 + random() * 26; step < end; step += 1) {
      over((Math.round(y) * SHEET + Math.round(x)) * 4, 0xb9b4aa, 0.55);
      x += 1;
      y = Math.min(y0 + h - 2, Math.max(y0 + 1, y + slope));
    }
  }

  surfaces.forEach((surface, index) => {
    for (let j = 0; j < SWATCH; j += 1) {
      for (let i = 0; i < SWATCH; i += 1) over((j * SHEET + index * SWATCH + i) * 4, surface.color, 1);
    }
  });

  const shine = new Uint8Array(SHINE_SHEET * SHINE_SHEET * 3);
  const step = SHEET / SHINE_SHEET;
  const paint = surfaces[0];
  for (let j = 0; j < SHINE_SHEET; j += 1) {
    for (let i = 0; i < SHINE_SHEET; i += 1) {
      const surface = j < SWATCH / step ? surfaces[Math.floor(i / (SWATCH / step))] ?? paint : paint;
      let eaten = 0;
      for (let k = 0; k < step * step; k += 1) eaten += rust[(j * step + Math.floor(k / step)) * SHEET + i * step + (k % step)] / step ** 2;
      const roughness = surface === paint ? mix(paint.rough + wear * 0.2, 1, eaten) : surface.rough;
      shine.set([255, Math.round(roughness * 255), Math.round(surface.metal * 255)], (j * SHINE_SHEET + i) * 3);
    }
  }
  return {
    color: {
      size: SHEET, channels: 4,
      pixels: Uint8Array.from(color, (value, index) => Math.round(index % 4 === 3 ? value * 255 : value)),
    },
    shine: { size: SHINE_SHEET, channels: 3, pixels: shine },
  };
}
