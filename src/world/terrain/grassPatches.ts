/**
 * The tufts of grass round the player, or the camera where the setting says so (grassTufts.ts
 * hands over either as the middle; "the player" below is whichever it is), planted on the CPU a patch at a time and handed to the
 * GPU only where they show (grassTufts.ts).
 *
 * The ground round the player is cut in patches of a few metres. A patch is planted once, as
 * the player comes within reach of it, and kept until it has gone out of it again: where its
 * tufts stand, how tall, in what colour. What is drawn is a copy of the patches in view, taken
 * again when the camera has turned or moved far enough to need another, so open ground costs
 * what is seen of it and a street costs nothing at all.
 *
 * A patch's tufts lie in an order any beginning of which is spread evenly over the patch. So a
 * patch further off is thinned by looking at fewer, from the front, and of those the ones that
 * stand and are in view are taken: patch by patch alone, two in three of those drawn stood
 * nowhere to be seen. The shader does the same sum (grassShare), and shrinks the last of them
 * into the ground, so none is seen to come or go.
 */
import * as THREE from 'three';

import type { GrassGround, GrassSample } from './grassGround';

/** Metres along a patch's side. */
export const PATCH_METERS = 1;
/** Metres between two questions to the ground, which is what keeps blades off a road's edge. */
const SAMPLE_METERS = 0.25;
/** Questions along a patch's side at the grass's size: a larger patch is asked more often,
 * or its blades would stand out over the kerb. */
const samplesAt = (size: number) => (size > 3 ? 4 : size > 1.5 ? 2 : 1) * PATCH_METERS / SAMPLE_METERS;
/** Tufts on a patch grown full: twenty a square metre, of four broad blades each. */
export const TUFTS_PER_PATCH = 20;
/** The most tufts planted at once, twenty bytes each. Over the largest area there is not room for
 * all the density asked for, and it is planted as dense as this allows. */
const MOST_PLANTED = 1_100_000;

/** Metres from the player all of them are drawn to, and to which any are. Round the player and
 * not the camera unless chosen, as leonel asked (2026-12-27): it stays with them however far back the camera
 * is, and none of it is spent on the ground between the two. */
export const GRASS_FULL = 5.2;
export const GRASS_REACH = 16;
/** The last stretch of the reach, over which what is left goes. */
export const GRASS_LAST = 5;
/** The share at the player's feet, over one so that the last tuft in the order is grown
 * whole there. */
export const GRASS_MOST = 1.3;

/** The tallest tuft a byte tells, metres. */
export const TALLEST_TUFT = 0.9;
/** Metres from the camera to the player's ground the grass is gone at, and over which it goes:
 * from a helicopter it is a dark spot under them. */
const SEEN = { none: 30, over: 10 } as const;
/** Metres past the reach that patches are planted, to be up when the player gets there. */
const AHEAD = 1.5;

/** How far the camera turns, radians, or moves, metres, before the patches in view are picked
 * again. Picked with a margin for both, or grass would be missing at the edge meanwhile. */
const NEXT_TURN = 5 * Math.PI / 180;
const NEXT_MOVE = 0.25;
/** Metres a tuft leans out from where it stands. */
const TUFT_LEAN = 0.6;
/** Seconds a patch planted in view takes to fill in, and between two copies meanwhile. */
const SPROUT_SECONDS = 0.6;
const SPROUT_STEP = 0.06;

/** Patches along the side of the square kept: the reach either way, and one over for the
 * patch the player is in. */
const keptFor = (area: number, side: number) => 2 * Math.ceil((GRASS_REACH * area + AHEAD) / side) + 2;
const NOWHERE = 0x7fffffff;

/** The most tufts drawn at once. What is over is left out from the far end, which would show as
 * an edge: a circle with more in it is thinned with distance instead (fullFor). */
export const MOST_TUFTS = 20_480;

/** Metres out to which every tuft of a circle of GRASS_REACH * `area` can stand, `density` of
 * them a square metre: less than its share of the circle once the whole of it would be too many.
 * The whole, as a camera some way behind the player has nearly all of it in view. */
export function fullFor(area: number, density: number): number {
  const reach = GRASS_REACH * area;
  const standing = (full: number) => GRASS_MOST * density * Math.PI * full * full * (1 + 2 * Math.log(reach / full));
  let full = GRASS_FULL * area;
  while (standing(full) > MOST_TUFTS) full *= 0.97;
  return full;
}

/** The share of a patch's tufts standing `distance` metres from the middle, `reach` being the
 * circle against GRASS_REACH and `full` how far out all of them stand. The shader has the same. */
export function grassShare(distance: number, reach: number, full = GRASS_FULL * reach): number {
  const end = GRASS_REACH * reach;
  const near = full / Math.max(distance, full);
  const last = Math.min(1, Math.max(0, (end - distance) / (GRASS_LAST * reach)));
  return GRASS_MOST * near * near * last;
}

export interface DrawnGrass {
  /** Three floats a tuft: where it stands, metres. */
  readonly roots: Float32Array;
  /** Four bytes a tuft: its height (of TALLEST_TUFT), its place in the patch's order, and the
   * way it is turned (cosine and sine, 0..255 for -1..1). */
  readonly shapes: Uint8Array;
  /** Four bytes a tuft: the root of its colour, linear, and one to spare. */
  readonly tints: Uint8Array;
}

export interface GrassPatches {
  /** What is drawn, the first `drawn()` of it. */
  readonly out: DrawnGrass;
  drawn(): number;
  /** What grows where from now on: every patch is planted again, keeping what it has until
   * then. Null clears them all. */
  setGround(ground: GrassGround | null): void;
  /** How large the grass is, 1 as the constants above say: the circle, the blades and the ground
   * between them all grow together, so as many tufts are drawn at any size. */
  setSize(size: number): void;
  /** How far out it goes with its blades as they are, 1 as the constants above say. */
  setArea(area: number): void;
  /** How many tufts stand on the same ground, and how tall, 1 as the constants above say. */
  setGrowth(density: number, height: number): void;
  /** Plants for up to `budgetMs` round (x, y, z), nearest first. Returns how many questions
   * the ground was asked. */
  plant(x: number, y: number, z: number, budgetMs: number, now?: () => number): number;
  /** Copies what `camera` sees round (x, z) into `out` if what is there will no
   * longer do. True when it did. `seconds` is any clock; `reach` 1 for all of it. */
  gather(camera: THREE.Camera, x: number, z: number, reach: number, seconds: number): boolean;
  /** The reach to draw with, as grassShare takes it: what gather was given at the grass's size,
   * less for a camera far from the player. */
  reach(): number;
  /** Metres out to which all of them stand, as grassShare takes it. */
  full(): number;
  /** Patches within reach still to be planted. */
  pending(): number;
}

/** Where in a patch each tuft stands: the R2 sequence, whose every beginning covers the
 * square evenly, shaken a little so its rows do not show. */
function placesFor(count: number) {
  const places = new Float32Array(count * 2);
  const shaken = (index: number, salt: number) => (hash(index, salt, 0x5bd1) - 0.5) * 0.09;
  for (let index = 0; index < count; index += 1) {
    places[index * 2] = (0.5 + 0.7548776662 * (index + 1) + shaken(index, 1)) % 1;
    places[index * 2 + 1] = (0.5 + 0.5698402909 * (index + 1) + shaken(index, 2)) % 1;
  }
  return places;
}

/** 0..1, the same for the same three. */
function hash(a: number, b: number, c: number): number {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** How tall the tufts stand for what their kind of ground says, metres: a meadow to the knee,
 * a park's grass to the shin, a pitch mown, so its lines are still seen. */
const grown = (tuft: number) => Math.max(0.04, Math.min(5 * tuft - 0.28, 0.34 + 0.3 * tuft));

/** Metres between the taller and the shorter patches of a meadow, and how much taller and
 * shorter they are: all at one height it stood like a brush. */
const SWARD_METERS = 5;
const SWARD = { least: 0.75, most: 1.25 } as const;

/** How tall the grass stands about here, 1 for as tall as its kind of ground says. */
function sward(x: number, z: number): number {
  const column = Math.floor(x / SWARD_METERS);
  const row = Math.floor(z / SWARD_METERS);
  const u = THREE.MathUtils.smoothstep(x / SWARD_METERS - column, 0, 1);
  const v = THREE.MathUtils.smoothstep(z / SWARD_METERS - row, 0, 1);
  const near = hash(column, row, 17) * (1 - u) + hash(column + 1, row, 17) * u;
  const next = hash(column, row + 1, 17) * (1 - u) + hash(column + 1, row + 1, 17) * u;
  return SWARD.least + (SWARD.most - SWARD.least) * (near * (1 - v) + next * v);
}

/** The patches round the one the player is in, nearest first. */
function roundFor(area: number, side: number, kept: number): Array<[number, number]> {
  const half = kept / 2 - 1;
  const round: Array<[number, number]> = [];
  for (let dz = -half; dz <= half; dz += 1) {
    // Any part of it within reach of any part of the player's own.
    for (let dx = -half; dx <= half; dx += 1) {
      const nearest = Math.hypot(Math.max(0, Math.abs(dx) - 1), Math.max(0, Math.abs(dz) - 1));
      if (nearest * side < GRASS_REACH * area + AHEAD) round.push([dx, dz]);
    }
  }
  return round.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2);
}

const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);

export function createGrassPatches(): GrassPatches {
  // By the area and the density (relay): the patches kept, a square of `kept` a side, and room
  // for `tufts` on each.
  let kept = 0;
  let tufts = 0;
  let around: Array<[number, number]> = [];
  let places = new Float32Array(0);
  let roots = new Float32Array(0);
  let shapes = new Uint8Array(0);
  let tints = new Uint8Array(0);
  let patchX = new Int32Array(0);
  let patchZ = new Int32Array(0);
  /** The ground a patch was planted on, by number. */
  let plantedOn = new Int32Array(0);
  let counts = new Uint16Array(0);
  let low = new Float32Array(0);
  let high = new Float32Array(0);
  /** When it was planted, by the clock gather is given. */
  let since = new Float64Array(0);
  let clock = 0;
  const out: DrawnGrass = {
    roots: new Float32Array(MOST_TUFTS * 3), shapes: new Uint8Array(MOST_TUFTS * 4), tints: new Uint8Array(MOST_TUFTS * 4),
  };
  // The same bytes, to be copied a tuft at a time.
  let shapeWords = new Uint32Array(0);
  let tintWords = new Uint32Array(0);
  const words = { outShapes: new Uint32Array(out.shapes.buffer), outTints: new Uint32Array(out.tints.buffer) };
  /** The four sides of the view, a b c d each. */
  const sides = new Float64Array(16);

  // The lengths of grass drawn at `size`.
  let size = 1;
  let patch = PATCH_METERS;
  let tallest = TALLEST_TUFT;
  let samples = samplesAt(1);
  let area = 1;
  let density = 1;
  /** fullFor, as a share of the reach. */
  let fullShare = GRASS_FULL;
  /** Metres the player moves before the patches in view are picked again. */
  let nextMove = NEXT_MOVE;
  /** Metres to the camera the grass is gone at: a wide circle is seen from further. */
  let gone: number = SEEN.none;
  let growth = 1;
  let ground: GrassGround | null = null;
  let grounds = 0;
  const sample: GrassSample = { height: 0, tuft: 0, density: 0, color: new THREE.Color() };

  // The patch being planted: its samples, kept between frames.
  let sampled = { height: new Float32Array(0), tuft: new Float32Array(0), density: new Float32Array(0), color: new Float32Array(0) };
  let plantingX = NOWHERE;
  let plantingZ = NOWHERE;
  let asked = 0;

  // Where the search for the next patch to plant has got to, and round where.
  let middleX = NOWHERE;
  let middleZ = NOWHERE;
  let next = 0;
  /** The ground's height at the middle: from far over it nothing is planted. */
  let middleHeight = Number.NaN;

  let count = 0;
  let changed = true;
  let sprouting = false;
  const seen = { at: new THREE.Vector3(Infinity, 0, 0), back: new THREE.Vector3(), across: 0, up: 0, reach: 0, seconds: 0, x: Infinity, z: Infinity };
  let drawnReach = 1;

  const slotOf = (px: number, pz: number) => (((pz % kept) + kept) % kept) * kept + (((px % kept) + kept) % kept);

  const forgetPlanting = () => {
    plantingX = NOWHERE;
    plantingZ = NOWHERE;
    asked = 0;
  };

  /** Clears every patch, to be planted again by what was just set. */
  const startOver = () => {
    patchX.fill(NOWHERE);
    patchZ.fill(NOWHERE);
    counts.fill(0);
    middleX = NOWHERE;
    middleZ = NOWHERE;
    next = 0;
    forgetPlanting();
    changed = true;
  };

  /** Lays the patches out for the size, the area and the density, none of them planted. */
  const relay = () => {
    // A wide circle in larger patches: thousands of small ones would be looked through a frame.
    const side = GRASS_REACH * area > 20 ? 4 : GRASS_REACH * area > 3 ? 2 : 1;
    patch = PATCH_METERS * side * size;
    tallest = TALLEST_TUFT * size * growth;
    // Asked half as closely in the largest, or the ground's answers would be seconds behind.
    samples = samplesAt(size) * side / (side > 2 ? 2 : 1);
    kept = keptFor(area, side);
    around = roundFor(area, side, kept);
    const slots = kept * kept;
    tufts = Math.max(1, Math.min(Math.round(TUFTS_PER_PATCH * density * side * side), Math.floor(MOST_PLANTED / slots)));
    fullShare = fullFor(area, tufts / (side * side)) / area;
    nextMove = NEXT_MOVE * Math.min(4, Math.max(1, GRASS_REACH * area * size / 8));
    gone = Math.max(SEEN.none, 1.5 * GRASS_REACH * area * size + SEEN.over);
    if (places.length < tufts * 2) places = placesFor(tufts);
    // Kept while it is large enough, as a slider dragged asks for another at every step.
    if (shapes.length < slots * tufts * 4) {
      roots = new Float32Array(slots * tufts * 3);
      shapes = new Uint8Array(slots * tufts * 4);
      tints = new Uint8Array(slots * tufts * 4);
      shapeWords = new Uint32Array(shapes.buffer);
      tintWords = new Uint32Array(tints.buffer);
    }
    if (patchX.length < slots) {
      patchX = new Int32Array(slots);
      patchZ = new Int32Array(slots);
      plantedOn = new Int32Array(slots);
      counts = new Uint16Array(slots);
      low = new Float32Array(slots);
      high = new Float32Array(slots);
      since = new Float64Array(slots);
    }
    if (sampled.height.length < samples * samples) {
      const asks = samples * samples;
      sampled = { height: new Float32Array(asks), tuft: new Float32Array(asks), density: new Float32Array(asks), color: new Float32Array(asks * 3) };
    }
    startOver();
  };
  relay();

  /** The patch's tufts out of its samples. */
  const sow = (slot: number, px: number, pz: number) => {
    const held = patchX[slot] === px && patchZ[slot] === pz;
    const { height, tuft, density: thick, color } = sampled;
    const first = slot * tufts;
    let planted = 0;
    let lowest = Infinity;
    let highest = -Infinity;
    const shiftX = hash(px, pz, 11);
    const shiftZ = hash(px, pz, 12);
    for (let index = 0; index < tufts; index += 1) {
      const u = (places[index * 2] + shiftX) % 1;
      const v = (places[index * 2 + 1] + shiftZ) % 1;
      const column = Math.min(samples - 1, Math.floor(u * samples));
      const row = Math.min(samples - 1, Math.floor(v * samples));
      const at = row * samples + column;
      if (!(tuft[at] > 0) || hash(px * 257 + index, pz, 13) >= thick[at]) continue;
      // Between two samples the ground is a plane, or as good as one.
      const left = row * samples + Math.max(0, column - 1);
      const right = row * samples + Math.min(samples - 1, column + 1);
      const above = Math.max(0, row - 1) * samples + column;
      const below = Math.min(samples - 1, row + 1) * samples + column;
      const y = height[at]
        + (u * samples - column - 0.5) * (height[right] - height[left]) / Math.max(1, right - left)
        + (v * samples - row - 0.5) * (height[below] - height[above]) / Math.max(1, (below - above) / samples);
      const to = first + planted;
      roots[to * 3] = (px + u) * patch;
      roots[to * 3 + 1] = y;
      roots[to * 3 + 2] = (pz + v) * patch;
      const turn = hash(px * 257 + index, pz, 14) * Math.PI * 2;
      shapes[to * 4] = byte(grown(tuft[at]) * sward(roots[to * 3], roots[to * 3 + 2]) * (0.8 + 0.4 * hash(px * 257 + index, pz, 15)) / TALLEST_TUFT);
      shapes[to * 4 + 1] = byte(index / tufts);
      shapes[to * 4 + 2] = byte(0.5 + 0.5 * Math.cos(turn));
      shapes[to * 4 + 3] = byte(0.5 + 0.5 * Math.sin(turn));
      // No two tufts quite alike. The root, squared again in the shader: dark greens are a
      // dozen steps of a linear byte.
      const shade = 0.86 + 0.28 * hash(px * 257 + index, pz, 16);
      for (let channel = 0; channel < 3; channel += 1) tints[to * 4 + channel] = byte(Math.sqrt(color[at * 3 + channel] * shade));
      if (y < lowest) lowest = y;
      if (y > highest) highest = y;
      planted += 1;
    }
    if (planted || (held && counts[slot])) changed = true;
    patchX[slot] = px;
    patchZ[slot] = pz;
    plantedOn[slot] = grounds;
    counts[slot] = planted;
    low[slot] = lowest;
    high[slot] = highest + tallest;
    if (!held) since[slot] = clock;
  };

  /** The next patch round the middle that is not planted on this ground, or false. */
  const pick = (): boolean => {
    for (; next < around.length; next += 1) {
      const px = middleX + around[next][0];
      const pz = middleZ + around[next][1];
      const slot = slotOf(px, pz);
      if (patchX[slot] === px && patchZ[slot] === pz && plantedOn[slot] === grounds) continue;
      plantingX = px;
      plantingZ = pz;
      asked = 0;
      return true;
    }
    return false;
  };

  return {
    out,
    drawn: () => count,
    setGround(nextGround) {
      ground = nextGround;
      grounds += 1;
      next = 0;
      middleHeight = Number.NaN;
      forgetPlanting();
      if (nextGround) return;
      patchX.fill(NOWHERE);
      patchZ.fill(NOWHERE);
      counts.fill(0);
      changed = true;
    },
    setSize(nextSize) {
      if (nextSize === size) return;
      size = nextSize;
      relay();
    },
    setArea(nextArea) {
      if (nextArea === area) return;
      area = nextArea;
      relay();
    },
    setGrowth(nextDensity, height) {
      if (nextDensity === density && height === growth) return;
      density = nextDensity;
      growth = height;
      relay();
    },
    plant(x, y, z, budgetMs, now = () => performance.now()) {
      if (!ground || !Number.isFinite(x) || !Number.isFinite(z)) return 0;
      const px = Math.floor(x / patch);
      const pz = Math.floor(z / patch);
      if (px !== middleX || pz !== middleZ || Number.isNaN(middleHeight)) {
        middleX = px;
        middleZ = pz;
        next = 0;
        ground(x, z, sample);
        middleHeight = sample.height;
        if (Math.max(Math.abs(plantingX - px), Math.abs(plantingZ - pz)) >= kept / 2) forgetPlanting();
      }
      if (y - middleHeight > gone) return 0;
      const deadline = now() + budgetMs;
      let done = 0;
      while (plantingX !== NOWHERE || pick()) {
        // A row, some twentieth of a millisecond, between two looks at the clock.
        if (done && now() >= deadline) break;
        for (let column = 0; column < samples; column += 1, asked += 1, done += 1) {
          const row = asked / samples | 0;
          ground((plantingX + (column + 0.5) / samples) * patch, (plantingZ + (row + 0.5) / samples) * patch, sample);
          sampled.height[asked] = sample.height;
          sampled.tuft[asked] = sample.tuft;
          sampled.density[asked] = sample.density;
          sampled.color[asked * 3] = sample.color.r;
          sampled.color[asked * 3 + 1] = sample.color.g;
          sampled.color[asked * 3 + 2] = sample.color.b;
        }
        if (asked < samples * samples) continue;
        sow(slotOf(plantingX, plantingZ), plantingX, plantingZ);
        forgetPlanting();
      }
      return done;
    },
    reach: () => drawnReach,
    full: () => fullShare * drawnReach,
    gather(camera, bodyX, bodyZ, fullReach, seconds) {
      clock = seconds;
      _at.setFromMatrixPosition(camera.matrixWorld);
      const off = Math.hypot(_at.x - bodyX, Number.isNaN(middleHeight) ? 0 : _at.y - middleHeight, _at.z - bodyZ);
      const reach = fullReach * size * area * THREE.MathUtils.clamp((gone - off) / SEEN.over, 0, 1);
      drawnReach = Math.max(reach, 0.001);
      if (!(reach > 0)) {
        const had = count > 0;
        count = 0;
        changed = true;
        return had;
      }
      _back.setFromMatrixColumn(camera.matrixWorld, 2).normalize();
      const { elements } = camera.projectionMatrix;
      const across = Math.atan(1 / elements[0]);
      const up = Math.atan(1 / elements[5]);
      const turned = _back.angleTo(seen.back) + Math.max(Math.abs(across - seen.across), Math.abs(up - seen.up));
      if (!changed && Math.abs(reach - seen.reach) < 0.02 * Math.max(1, area) && Math.hypot(bodyX - seen.x, bodyZ - seen.z) < nextMove / 2 && turned < NEXT_TURN && _at.distanceTo(seen.at) < nextMove
        && !(sprouting && Math.abs(seconds - seen.seconds) >= SPROUT_STEP)) return false;
      seen.at.copy(_at);
      seen.back.copy(_back);
      seen.across = across;
      seen.up = up;
      seen.reach = reach;
      seen.x = bodyX;
      seen.z = bodyZ;
      seen.seconds = seconds;
      changed = false;
      sprouting = false;
      _frustum.setFromProjectionMatrix(
        _viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth,
      );
      // Nothing here is past the far plane.
      for (let side = 0; side < 4; side += 1) {
        const { normal, constant } = _frustum.planes[side];
        sides[side * 4] = normal.x;
        sides[side * 4 + 1] = normal.y;
        sides[side * 4 + 2] = normal.z;
        sides[side * 4 + 3] = constant;
      }
      const middlePatchX = Math.floor(bodyX / patch);
      const middlePatchZ = Math.floor(bodyZ / patch);
      const before = count;
      const full = fullShare * reach;
      count = 0;
      for (const [dx, dz] of around) {
        const px = middlePatchX + dx;
        const pz = middlePatchZ + dz;
        const slot = slotOf(px, pz);
        const planted = counts[slot];
        if (!planted || patchX[slot] !== px || patchZ[slot] !== pz) continue;
        const x = px * patch;
        const z = pz * patch;
        const distance = Math.sqrt(
          Math.max(x - _at.x, 0, _at.x - x - patch) ** 2
          + Math.max(low[slot] - _at.y, 0, _at.y - high[slot]) ** 2
          + Math.max(z - _at.z, 0, _at.z - z - patch) ** 2,
        );
        // As near as the player can come before the next gather.
        const fromBody = Math.hypot(Math.max(x - bodyX, 0, bodyX - x - patch), Math.max(z - bodyZ, 0, bodyZ - z - patch));
        let share = grassShare(Math.max(0, fromBody - nextMove), reach, full);
        if (share <= 0) continue;
        if (!inSight(sides, x + patch / 2, (low[slot] + high[slot]) / 2, z + patch / 2,
          patch / 2, (high[slot] - low[slot]) / 2, nextMove + TUFT_LEAN * size * growth + (distance + patch * Math.SQRT2) * NEXT_TURN)) continue;
        const age = Math.abs(seconds - since[slot]) / SPROUT_SECONDS;
        if (age < 1) {
          sprouting = true;
          share = Math.min(share, 1) * age;
        }
        const first = slot * tufts;
        const last = first + standing(shapes, first, planted, share * 255);
        for (let index = first; index < last && count < MOST_TUFTS; index += 1) {
          const tuftX = roots[index * 3];
          const tuftY = roots[index * 3 + 1];
          const tuftZ = roots[index * 3 + 2];
          const away = Math.sqrt((tuftX - _at.x) ** 2 + (tuftY - _at.y) ** 2 + (tuftZ - _at.z) ** 2);
          if (shapes[index * 4 + 1] >= 255 * grassShare(Math.max(0, Math.hypot(tuftX - bodyX, tuftZ - bodyZ) - nextMove), reach, full)) continue;
          if (!inSight(sides, tuftX, tuftY + tallest / 2, tuftZ, 0, tallest / 2, nextMove + TUFT_LEAN * size * growth + away * NEXT_TURN)) continue;
          out.roots[count * 3] = tuftX;
          out.roots[count * 3 + 1] = tuftY;
          out.roots[count * 3 + 2] = tuftZ;
          words.outShapes[count] = shapeWords[index];
          words.outTints[count] = tintWords[index];
          count += 1;
        }
        if (count === MOST_TUFTS) break;
      }
      return count > 0 || before > 0;
    },
    pending() {
      let left = plantingX === NOWHERE ? 0 : 1;
      for (let index = next; index < around.length; index += 1) {
        const px = middleX + around[index][0];
        const pz = middleZ + around[index][1];
        const slot = slotOf(px, pz);
        if (px === plantingX && pz === plantingZ) continue;
        if (patchX[slot] !== px || patchZ[slot] !== pz || plantedOn[slot] !== grounds) left += 1;
      }
      return left;
    },
  };
}

/** Whether a box, by its middle and half its size, is within `margin` of the view. */
function inSight(sides: Float64Array, x: number, y: number, z: number, half: number, halfHeight: number, margin: number): boolean {
  for (let at = 0; at < 16; at += 4) {
    const a = sides[at];
    const b = sides[at + 1];
    const c = sides[at + 2];
    if (a * x + b * y + c * z + sides[at + 3] + (Math.abs(a) + Math.abs(c)) * half + Math.abs(b) * halfHeight < -margin) return false;
  }
  return true;
}

/** How many of a patch's tufts come before `rank` in its order. */
function standing(shapes: Uint8Array, first: number, planted: number, rank: number): number {
  let from = 0;
  let to = planted;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (shapes[(first + middle) * 4 + 1] < rank) from = middle + 1;
    else to = middle;
  }
  return from;
}

const _at = new THREE.Vector3();
const _back = new THREE.Vector3();
const _frustum = new THREE.Frustum();
const _viewProjection = new THREE.Matrix4();
