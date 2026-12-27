/**
 * Gaussian smoothing over the index, `spread` in entries. Past an end the values are
 * mirrored through it, so both ends stay exactly where they are: a line smoothed this way
 * still starts and stops at its own points.
 */
export function smoothSeries(values: Float64Array, spread: number): Float64Array {
  const reach = Math.ceil(spread * 3);
  const weights = Array.from({ length: reach + 1 }, (_, offset) => Math.exp(-0.5 * (offset / spread) ** 2));
  const total = weights.reduce((sum, weight, offset) => sum + (offset ? 2 * weight : weight), 0);
  const end = values.length - 1;
  const at = (index: number) => {
    if (index < 0) return 2 * values[0] - values[Math.min(end, -index)];
    if (index > end) return 2 * values[end] - values[Math.max(0, 2 * end - index)];
    return values[index];
  };
  return values.map((value, index) => {
    let sum = value * weights[0];
    for (let offset = 1; offset <= reach; offset += 1) sum += weights[offset] * (at(index - offset) + at(index + offset));
    return sum / total;
  });
}
