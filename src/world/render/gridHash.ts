/** Cells before the hash starts over: a power of two, for which GLSL's mod is exact. */
export const GRID_HASH_PERIOD = 1024;

/**
 * GLSL for `name(vec2 cell)`: a whole-numbered cell's own 0..1, for noise laid on the world's
 * metres.
 *
 * The roads and the puddles took fract(cell * vec2(127.31, 311.7)). Of a whole number that
 * keeps only the .31 and the .7, so every pattern on the asphalt began again after ten cells
 * north or south: the grain every 0.8 m, the relaid patches every 90 m. And a few kilometres
 * from WORLD_ORIGIN the product ran out of a float's digits, and the grain came out as stripes.
 * Wrapped first, the numbers stay small wherever in the world they are.
 */
export const gridHashGlsl = (name: string): string => `
  float ${name}(vec2 cell) {
    vec3 p = fract(mod(cell, ${GRID_HASH_PERIOD.toFixed(1)}).xyx * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
`;
