/**
 * Flat-sided shapes for the scripts that build a model from nothing: polygons, boxes, bars
 * and prisms, gathered per part and material. A polygon is drawn from the side `out` points to.
 */
export const minus = (a, b) => a.map((value, axis) => value - b[axis]);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((value) => value / Math.hypot(...a));

export const circle = (count, radius, turn = 0) => Array.from({ length: count }, (_, at) => {
  const angle = ((at + turn) / count) * Math.PI * 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
});

/** `add(polygon)` is given every polygon as { corners, normal, look }: what `look` means is
 * the caller's, a colour or a cell of a sheet. */
export function flatShapes(add) {
  function face(look, corners, out) {
    // Across the diagonals: right for a polygon with two corners in one place.
    let normal = cross(minus(corners[2], corners[0]), minus(corners.at(-1), corners[1]));
    if (Math.hypot(...normal) < 1e-9) return;
    normal = unit(normal);
    const kept = dot(normal, out) >= 0;
    add({
      look,
      corners: kept ? corners : [...corners].reverse(),
      normal: kept ? normal : normal.map((value) => -value),
    });
  }

  /** Two outlines of as many corners, joined and closed at both ends. `looks.end` is for the
   * second outline's cap. */
  function solid(look, from, to, end = look) {
    const middle = [0, 1, 2].map((axis) => [...from, ...to].reduce((sum, corner) => sum + corner[axis], 0) / (from.length * 2));
    const put = (what, corners) => face(what, corners, minus([0, 1, 2].map((axis) => corners.reduce((sum, c) => sum + c[axis], 0) / corners.length), middle));
    from.forEach((corner, at) => {
      const next = (at + 1) % from.length;
      put(look, [corner, from[next], to[next], to[at]]);
    });
    put(look, from);
    put(end, to);
  }

  /** The six sides of a box by the axis they look along; `looks` gives some their own look,
   * and null leaves one out. */
  function box(look, [x0, x1], [y0, y1], [z0, z1], looks = {}) {
    const sides = {
      '-x': [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
      '+x': [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]],
      '-y': [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
      '+y': [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]],
      '-z': [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
      '+z': [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    };
    const outs = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
    for (const [side, corners] of Object.entries(sides)) {
      const what = side in looks ? looks[side] : look;
      if (what === null) continue;
      face(what, corners, outs[side[1]].map((value) => value * (side[0] === '+' ? 1 : -1)));
    }
  }

  /** A bar of `wide` by `deep` from one point to another, `wide` across `side`. */
  function bar(look, from, to, wide, deep = wide, side = null) {
    const along = unit(minus(to, from));
    const thick = unit(cross(along, side ?? (Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])));
    const across = cross(thick, along);
    const ring = (end) => [[-1, -1], [1, -1], [1, 1], [-1, 1]]
      .map(([a, b]) => end.map((value, axis) => value + across[axis] * a * wide / 2 + thick[axis] * b * deep / 2));
    solid(look, ring(from), ring(to));
  }

  /** A round thing standing on `at`, `height` tall. */
  function drum(look, [x, y, z], radius, height, { top = look, count = 10, topRadius = radius } = {}) {
    const ring = (r, level) => circle(count, r).map(([a, b]) => [x + a, level, z + b]);
    solid(look, ring(radius, y), ring(topRadius, y + height), top);
  }

  return { face, solid, box, bar, drum };
}
