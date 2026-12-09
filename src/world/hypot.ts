/**
 * `Math.hypot(a, b)` to the bit, as V8 computes it, without what V8's builtin costs: an
 * array allocated for its arguments on every call, and a loop over them. The build asks
 * for a distance millions of times (every road segment's length, every ray against every
 * capsule near a door), and the arrays alone were several percent of what it allocates.
 *
 * The same arithmetic as V8's: both values scaled by the larger, summed, square-rooted and
 * scaled back. V8 sums them with Kahan compensation, which over two terms compensates
 * nothing, so the plain sum is the same number. Infinity wins over NaN, as there.
 */
export function hypot2(a: number, b: number): number {
  const x = Math.abs(a);
  const y = Math.abs(b);
  if (x === Infinity || y === Infinity) return Infinity;
  if (x !== x || y !== y) return NaN;
  const max = x > y ? x : y;
  if (max === 0) return 0;
  const n = x / max;
  const m = y / max;
  return Math.sqrt(n * n + m * m) * max;
}

/** `Math.hypot(a, b, c)` to the bit, as `hypot2` is of two: over three terms V8's Kahan
 * compensation does carry, so it is carried here the same way. */
export function hypot3(a: number, b: number, c: number): number {
  const x = Math.abs(a);
  const y = Math.abs(b);
  const z = Math.abs(c);
  if (x === Infinity || y === Infinity || z === Infinity) return Infinity;
  if (x !== x || y !== y || z !== z) return NaN;
  const max = x > y ? (x > z ? x : z) : (y > z ? y : z);
  if (max === 0) return 0;
  const n = x / max;
  let sum = n * n;
  const m = y / max;
  let summand = m * m;
  let preliminary = sum + summand;
  const compensation = (preliminary - sum) - summand;
  sum = preliminary;
  const o = z / max;
  summand = o * o - compensation;
  preliminary = sum + summand;
  return Math.sqrt(preliminary) * max;
}
