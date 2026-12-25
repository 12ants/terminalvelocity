/**
 * How a precomputed area is written to its file. As plain JSON one is 10 MB, 1.7 MB of it on
 * the wire, and much of that is `{"x":…,"z":…}` round every point and the same keys round
 * every road: the first thing a first load downloads, and what it waits for longest on a
 * phone. Packed it is under six, and a third less on the wire.
 *
 * - A list of points is its centimetres, each point as the step from the one before.
 * - A list of objects is a column for each key, which also puts like beside like for the
 *   compression.
 *
 * `unpackArea(packArea(area))` is what `JSON.parse(JSON.stringify(area))` is, to the bit: the
 * surfaces and the ground planned from an area are matched to it. A list that would not come
 * back so is left as it is.
 */

/** Shorter lists cost more as columns than as objects. */
const MIN_ROWS = 8;
const PER_METRE = 100;

/** Marks a file as packed, and what a list was made into: neither is a key of WorldData. */
const PACKED = '$packed';
const POINTS = '$p';
const ROWS = '$n';
const COLUMNS = '$c';

type Json = null | boolean | number | string | Json[] | JsonObject;
interface JsonObject { [key: string]: Json }

const isObject = (value: Json): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

function packPoints(list: Json[]): JsonObject | null {
  const steps: number[] = [];
  let lastX = 0;
  let lastZ = 0;
  for (const point of list) {
    if (!isObject(point)) return null;
    const keys = Object.keys(point);
    if (keys.length !== 2 || keys[0] !== 'x' || keys[1] !== 'z') return null;
    if (typeof point.x !== 'number' || typeof point.z !== 'number') return null;
    const x = Math.round(point.x * PER_METRE);
    const z = Math.round(point.z * PER_METRE);
    if (x / PER_METRE !== point.x || z / PER_METRE !== point.z) return null;
    steps.push(x - lastX, z - lastZ);
    lastX = x;
    lastZ = z;
  }
  return { [POINTS]: steps };
}

/** A column of every row's value, or for a key only some rows have, `[rows, values]`. */
function packRows(rows: JsonObject[]): JsonObject {
  const columns: JsonObject = {};
  for (const key of new Set(rows.flatMap((row) => Object.keys(row)))) {
    const at: number[] = [];
    const values: Json[] = [];
    rows.forEach((row, index) => {
      if (!Object.hasOwn(row, key)) return;
      at.push(index);
      values.push(row[key]);
    });
    columns[key] = at.length === rows.length ? [pack(values)] : [pack(values), at];
  }
  return { [ROWS]: rows.length, [COLUMNS]: columns };
}

function pack(value: Json): Json {
  if (Array.isArray(value)) {
    const points = value.length ? packPoints(value) : null;
    if (points) return points;
    if (value.length >= MIN_ROWS && value.every(isObject)) return packRows(value);
    return value.map(pack);
  }
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pack(item)]));
}

function unpack(value: Json): Json {
  if (Array.isArray(value)) return value.map(unpack);
  if (!isObject(value)) return value;
  const steps = value[POINTS] as number[] | undefined;
  if (steps) {
    const points: Json[] = [];
    let x = 0;
    let z = 0;
    for (let index = 0; index < steps.length; index += 2) {
      x += steps[index];
      z += steps[index + 1];
      points.push({ x: x / PER_METRE, z: z / PER_METRE });
    }
    return points;
  }
  const columns = value[COLUMNS] as Record<string, [Json, number[]?]> | undefined;
  if (columns) {
    const rows = Array.from({ length: value[ROWS] as number }, (): JsonObject => ({}));
    for (const [key, [packed, at]] of Object.entries(columns)) {
      (unpack(packed) as Json[]).forEach((item, index) => { rows[at ? at[index] : index][key] = item; });
    }
    return rows;
  }
  const object: JsonObject = {};
  for (const key in value) object[key] = unpack(value[key]);
  return object;
}

export function packArea(area: object): object {
  return { [PACKED]: pack(JSON.parse(JSON.stringify(area)) as Json) };
}

/** An area as its file holds it, packed or plain. */
export function unpackArea(file: object): object {
  return PACKED in file ? unpack(file[PACKED] as Json) as object : file;
}
