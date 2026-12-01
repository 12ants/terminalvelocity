/**
 * What grows on the ground round the player, on a grid that moves with them: the ground's
 * height, how tall the tufts are and how many stand, and their colour, a texel every half
 * metre, for the blades to be placed from on the GPU (grassTufts.ts).
 *
 * The blades cannot be planted as the trees are, per street layer: that is rebuilt after
 * hundreds of metres, and blades worth drawing are within a few dozen of the camera. Nor
 * can the GPU find out for itself what is a lawn and what is a road. So this keeps a small
 * square of answers centred on the player, wrapped round on itself (texel `ix` lives in
 * column `ix mod size`): as the player moves, only the strip of texels coming into the
 * square is worked out, a few hundred a second at a run, and the rest stay as they were.
 * The texture wraps the same way, so the shader reads a world position straight off it.
 *
 * Asked nearest first, within a budget a frame (`fill`), so a fresh square grows outward
 * from the player rather than costing one long frame. A texel not yet worked out holds no
 * grass, never another place's.
 */
import * as THREE from 'three';

export interface GrassSample {
  /** The ground's height, metres. */
  height: number;
  /** Metres, how tall the tufts stand here; 0 where nothing grows. */
  tuft: number;
  /** Share of the tufts' places with one standing in it, 0..1. */
  density: number;
  /** The tufts' colour at the root, linear: the ground's under them. */
  color: THREE.Color;
}

/** What grows at (x, z), written into `out`. A world build's answer (grassGround.ts). */
export type GrassGround = (x: number, z: number, out: GrassSample) => void;

export interface GrassFieldOptions {
  /** Texels along a side. Even. */
  size: number;
  /** Metres a texel. */
  texel: number;
}

export interface GrassField {
  readonly size: number;
  readonly texel: number;
  /** Half floats, four a texel: the height over `base()`, the tuft height, the density, 0. */
  readonly values: Uint16Array;
  /** Bytes, four a texel: the colour, sRGB, and 255. */
  readonly colors: Uint8Array;
  /** Metres the stored heights are measured from: the ground near the player, so a half
   * float keeps its centimetres on a hill a hundred metres up. */
  base(): number;
  /** Centres the square on (x, z). The strips that come into it are emptied and queued. */
  moveTo(x: number, z: number): void;
  /** What grows where from now on; the square is worked out again, nearest first, keeping
   * what it holds until each texel is redone. Null empties it. */
  setGround(ground: GrassGround | null): void;
  /** Works out queued texels for up to `budgetMs`, nearest first. Returns how many. */
  fill(budgetMs: number, now?: () => number): number;
  /** The ground's height the field holds at (x, z), or NaN where it holds none yet. */
  heightAt(x: number, z: number): number;
  /** Texels with any grass standing in them: none, and there is nothing to draw. */
  grassy(): number;
  /** Texels still queued. */
  pending(): number;
  /** True once after anything `values` or `colors` hold changed. */
  takeChanged(): boolean;
}

/** No texel: an owner no world texel can be. */
const NOBODY = 0x7fffffff;
/** How far the ground near the player may stray from `base` before the heights are
 * measured again from it. Half floats lose a centimetre past 16 m and three past 32. */
const REBASE_AFTER = 16;
/** Texels worked out between two looks at the clock. */
const TEXELS_PER_CLOCK = 16;

/** Offsets from the centre texel to every texel of a square `size` a side, nearest first. */
const spirals = new Map<number, Int16Array>();
function spiralFor(size: number): Int16Array {
  let spiral = spirals.get(size);
  if (spiral) return spiral;
  const half = size / 2;
  const offsets: Array<[number, number]> = [];
  for (let dz = -half; dz < half; dz += 1) {
    for (let dx = -half; dx < half; dx += 1) offsets.push([dx, dz]);
  }
  offsets.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]));
  spiral = new Int16Array(offsets.length * 2);
  offsets.forEach(([dx, dz], index) => {
    spiral![index * 2] = dx;
    spiral![index * 2 + 1] = dz;
  });
  spirals.set(size, spiral);
  return spiral;
}

export function createGrassField({ size, texel }: GrassFieldOptions): GrassField {
  const half = size / 2;
  const texels = size * size;
  const values = new Uint16Array(texels * 4);
  const colors = new Uint8Array(texels * 4);
  const heights = new Float32Array(texels);
  const ownerX = new Int32Array(texels).fill(NOBODY);
  const ownerZ = new Int32Array(texels).fill(NOBODY);
  /** Worked out against the ground set now, not an earlier one. */
  const fresh = new Uint8Array(texels);
  /** Holding any grass, and how many do. */
  const grows = new Uint8Array(texels);
  let grassy = 0;
  const spiral = spiralFor(size);
  // Twice the square: the strips one frame brings in on top of a square still queued.
  const capacity = texels * 2;
  const queue = new Int32Array(capacity * 2);
  let head = 0;
  let count = 0;
  let overflowed = false;
  let centreX = 0;
  let centreZ = 0;
  let centred = false;
  let base = 0;
  let based = false;
  let ground: GrassGround | null = null;
  let changed = false;
  const sample: GrassSample = { height: 0, tuft: 0, density: 0, color: new THREE.Color() };
  const srgb = { r: 0, g: 0, b: 0 };

  const slotOf = (ix: number, iz: number) => (((iz % size) + size) % size) * size + (((ix % size) + size) % size);
  const inWindow = (ix: number, iz: number) => ix >= centreX - half && ix < centreX + half && iz >= centreZ - half && iz < centreZ + half;

  const push = (ix: number, iz: number) => {
    if (count >= capacity) {
      overflowed = true;
      return;
    }
    const at = ((head + count) % capacity) * 2;
    queue[at] = ix;
    queue[at + 1] = iz;
    count += 1;
  };

  /** Every texel of the square, nearest first, in place of whatever was queued. */
  const queueAll = () => {
    head = 0;
    count = 0;
    overflowed = false;
    for (let index = 0; index < spiral.length; index += 2) push(centreX + spiral[index], centreZ + spiral[index + 1]);
  };

  const empty = (slot: number) => {
    grassy -= grows[slot];
    grows[slot] = 0;
    values[slot * 4 + 1] = 0;
    values[slot * 4 + 2] = 0;
    ownerX[slot] = NOBODY;
    ownerZ[slot] = NOBODY;
    fresh[slot] = 0;
  };

  const emptyAll = () => {
    for (let slot = 0; slot < texels; slot += 1) empty(slot);
    changed = true;
  };

  const enter = (ix: number, iz: number) => {
    empty(slotOf(ix, iz));
    push(ix, iz);
  };

  const rebase = (height: number) => {
    base = Math.round(height);
    based = true;
    for (let slot = 0; slot < texels; slot += 1) {
      if (ownerX[slot] !== NOBODY) values[slot * 4] = THREE.DataUtils.toHalfFloat(heights[slot] - base);
    }
    changed = true;
  };

  const write = (slot: number, ix: number, iz: number) => {
    if (!based) rebase(sample.height);
    heights[slot] = sample.height;
    values[slot * 4] = THREE.DataUtils.toHalfFloat(sample.height - base);
    values[slot * 4 + 1] = THREE.DataUtils.toHalfFloat(Math.max(0, sample.tuft));
    values[slot * 4 + 2] = THREE.DataUtils.toHalfFloat(Math.min(1, Math.max(0, sample.density)));
    values[slot * 4 + 3] = 0;
    const growing = sample.tuft > 0 && sample.density > 0 ? 1 : 0;
    grassy += growing - grows[slot];
    grows[slot] = growing;
    sample.color.getRGB(srgb, THREE.SRGBColorSpace);
    colors[slot * 4] = Math.round(Math.min(1, Math.max(0, srgb.r)) * 255);
    colors[slot * 4 + 1] = Math.round(Math.min(1, Math.max(0, srgb.g)) * 255);
    colors[slot * 4 + 2] = Math.round(Math.min(1, Math.max(0, srgb.b)) * 255);
    colors[slot * 4 + 3] = 255;
    ownerX[slot] = ix;
    ownerZ[slot] = iz;
    fresh[slot] = 1;
    changed = true;
  };

  return {
    size,
    texel,
    values,
    colors,
    base: () => base,
    moveTo(x, z) {
      const nextX = Math.floor(x / texel);
      const nextZ = Math.floor(z / texel);
      if (!Number.isFinite(nextX) || !Number.isFinite(nextZ)) return;
      if (centred && nextX === centreX && nextZ === centreZ) return;
      if (!centred || Math.abs(nextX - centreX) >= size || Math.abs(nextZ - centreZ) >= size) {
        centreX = nextX;
        centreZ = nextZ;
        centred = true;
        emptyAll();
        queueAll();
        return;
      }
      const fromX = centreX;
      const fromZ = centreZ;
      centreX = nextX;
      centreZ = nextZ;
      overflowed = false;
      // The columns coming in, every row of the new square; then the rows coming in, the
      // columns not already done.
      const columnsFrom = nextX > fromX ? fromX + half : nextX - half;
      const columnsTo = nextX > fromX ? nextX + half : fromX - half;
      for (let ix = columnsFrom; ix < columnsTo; ix += 1) {
        for (let iz = nextZ - half; iz < nextZ + half; iz += 1) enter(ix, iz);
      }
      const rowsFrom = nextZ > fromZ ? fromZ + half : nextZ - half;
      const rowsTo = nextZ > fromZ ? nextZ + half : fromZ - half;
      for (let iz = rowsFrom; iz < rowsTo; iz += 1) {
        for (let ix = nextX - half; ix < nextX + half; ix += 1) {
          if (ix < columnsFrom || ix >= columnsTo) enter(ix, iz);
        }
      }
      if (overflowed) queueAll();
      if (columnsTo > columnsFrom || rowsTo > rowsFrom) changed = true;
      const middle = slotOf(centreX, centreZ);
      if (based && ownerX[middle] === centreX && ownerZ[middle] === centreZ && Math.abs(heights[middle] - base) > REBASE_AFTER) {
        rebase(heights[middle]);
      }
    },
    setGround(next) {
      ground = next;
      fresh.fill(0);
      if (!next) {
        emptyAll();
        head = 0;
        count = 0;
        return;
      }
      if (centred) queueAll();
    },
    fill(budgetMs, now = () => performance.now()) {
      if (!ground) return 0;
      const deadline = now() + budgetMs;
      let done = 0;
      while (count > 0) {
        if (done > 0 && done % TEXELS_PER_CLOCK === 0 && now() >= deadline) break;
        const at = head * 2;
        const ix = queue[at];
        const iz = queue[at + 1];
        head = (head + 1) % capacity;
        count -= 1;
        if (!inWindow(ix, iz)) continue;
        const slot = slotOf(ix, iz);
        if (fresh[slot] && ownerX[slot] === ix && ownerZ[slot] === iz) continue;
        ground(
          (ix + 0.5) * texel,
          (iz + 0.5) * texel,
          sample,
        );
        write(slot, ix, iz);
        done += 1;
      }
      return done;
    },
    heightAt(x, z) {
      const ix = Math.floor(x / texel);
      const iz = Math.floor(z / texel);
      if (!inWindow(ix, iz)) return Number.NaN;
      const slot = slotOf(ix, iz);
      return ownerX[slot] === ix && ownerZ[slot] === iz ? heights[slot] : Number.NaN;
    },
    grassy: () => grassy,
    pending: () => count,
    takeChanged() {
      const was = changed;
      changed = false;
      return was;
    },
  };
}
