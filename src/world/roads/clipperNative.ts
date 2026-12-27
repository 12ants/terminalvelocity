/**
 * Clipper 6.4.2 as WebAssembly (js-angusj-clipper's build of Angus Johnson's C++), bound
 * to the integer paths polygonOps.ts works in. The same library as the JavaScript port
 * this replaced (clipper-lib), the same algorithm and the same integer arithmetic, a little
 * over twice as fast on a build's own calls, conversion in and out of the module's memory
 * included (5,134 calls of a Nacka build: 1,280 ms to 552 ms).
 *
 * The module is instantiated once, by the top-level await below, before anything that
 * imports this file runs: every operation after it is synchronous, as the sliced build
 * needs. Everything it hands out is plain JavaScript; every native object is deleted
 * before the call that made it returns, since WebAssembly memory is not collected.
 */
import createClipperModule, {
  type NativeClipperLib,
  type NativeEnum,
  type NativePath,
  type NativePaths,
  type NativePolyNode,
} from 'js-angusj-clipper/web/wasm/clipper-wasm.js';

import { answeredPaths, answeredPolygons } from './clipAnswers';

export interface IntPoint {
  X: number;
  Y: number;
}
export type Path = IntPoint[];
export type Paths = Path[];
export type ReadonlyPaths = ReadonlyArray<ReadonlyArray<IntPoint>>;

/** One outline and the holes directly in it, as clipper-lib's ExPolygon was. */
export interface ExPolygon {
  outer: Path;
  holes: Paths;
}

export type ClipKind = 'intersection' | 'union' | 'difference';
export type FillRule = 'nonZero' | 'evenOdd' | 'positive';

const native: NativeClipperLib = await createClipperModule();

const CLIP: Record<ClipKind, NativeEnum> = {
  intersection: native.ClipType.Intersection,
  union: native.ClipType.Union,
  difference: native.ClipType.Difference,
};
const FILL: Record<FillRule, NativeEnum> = {
  nonZero: native.PolyFillType.NonZero,
  evenOdd: native.PolyFillType.EvenOdd,
  positive: native.PolyFillType.Positive,
};

/** The paths as the module's own, written through its heap as a count, then each path's
 * length and coordinates: the layout its `toPaths` reads. */
function toNative(paths: ReadonlyPaths): NativePaths {
  let doubles = 1;
  for (const path of paths) doubles += 1 + path.length * 2;
  const pointer = native._malloc(doubles * 8);
  // Read after the allocation: growing the memory replaces the view.
  const heap = native.HEAPF64;
  let at = pointer >> 3;
  heap[at++] = paths.length;
  for (const path of paths) {
    heap[at++] = path.length;
    for (const point of path) {
      heap[at++] = point.X;
      heap[at++] = point.Y;
    }
  }
  const out = new native.Paths();
  native.toPaths(out, pointer);
  native._free(pointer);
  return out;
}

function readPath(array: Float64Array, from: number, into: Path): number {
  const length = array[from];
  let at = from + 1;
  for (let index = 0; index < length; index += 1) {
    into.push({ X: array[at], Y: array[at + 1] });
    at += 2;
  }
  return at;
}

/** The module's paths as plain ones, deleting them. */
function fromNative(paths: NativePaths): Paths {
  const array = native.fromPaths(paths);
  paths.delete();
  const count = array[0];
  const out: Paths = [];
  let at = 1;
  for (let index = 0; index < count; index += 1) {
    const path: Path = [];
    at = readPath(array, at, path);
    out.push(path);
  }
  native._free(array.byteOffset);
  return out;
}

/** A node's contour, which the module hands out as a copy to delete. */
function contourOf(node: NativePolyNode): Path {
  const contour: NativePath = node.contour;
  const array = native.fromPath(contour);
  contour.delete();
  const path: Path = [];
  readPath(array, 0, path);
  native._free(array.byteOffset);
  return path;
}

/** The outer nodes under `node` as outlines with their holes, in clipper-lib's
 * PolyTreeToExPolygons order: an outline after the ones nested in its holes. The child
 * lists are copies to delete; the nodes in them belong to the tree. */
function addOuter(node: NativePolyNode, into: ExPolygon[]): void {
  const outer = contourOf(node);
  const holes: Paths = [];
  const children = node.childs;
  for (let index = 0, count = children.size(); index < count; index += 1) {
    const hole = children.get(index);
    holes.push(contourOf(hole));
    const nested = hole.childs;
    for (let at = 0, inside = nested.size(); at < inside; at += 1) addOuter(nested.get(at), into);
    nested.delete();
  }
  children.delete();
  into.push({ outer, holes });
}

export interface ClipOptions {
  subjectFill?: FillRule;
  clipFill?: FillRule;
  /** Keep a vertex on a straight run of an edge. */
  preserveCollinear?: boolean;
  /** Split an outline where it touches itself. */
  strictlySimple?: boolean;
}

function clipperFor(subject: ReadonlyPaths, clip: ReadonlyPaths | null, options: ClipOptions) {
  let init = 0;
  if (options.strictlySimple) init += native.InitOptions.StrictlySimple.value;
  if (options.preserveCollinear) init += native.InitOptions.PreserveCollinear.value;
  const clipper = new native.Clipper(init);
  const subjectPaths = toNative(subject);
  clipper.addPaths(subjectPaths, native.PolyType.Subject, true);
  subjectPaths.delete();
  if (clip && clip.length) {
    const clipNative = toNative(clip);
    clipper.addPaths(clipNative, native.PolyType.Clip, true);
    clipNative.delete();
  }
  return clipper;
}

const clipQuestion = (as: string, kind: ClipKind, options: ClipOptions) => () =>
  [as, kind, options.subjectFill, options.clipFill, options.preserveCollinear, options.strictlySimple].join();

/** `subject` clipped by `clip`, both closed, as paths. */
export function clipToPaths(kind: ClipKind, subject: ReadonlyPaths, clip: ReadonlyPaths | null, options: ClipOptions = {}): Paths {
  return answeredPaths(clipQuestion('paths', kind, options), [subject, clip], () => clipPaths(kind, subject, clip, options));
}

function clipPaths(kind: ClipKind, subject: ReadonlyPaths, clip: ReadonlyPaths | null, options: ClipOptions): Paths {
  const clipper = clipperFor(subject, clip, options);
  const out = new native.Paths();
  clipper.executePathsWithFillTypes(CLIP[kind], out, FILL[options.subjectFill ?? 'nonZero'], FILL[options.clipFill ?? 'nonZero']);
  clipper.delete();
  return fromNative(out);
}

/** `subject` clipped by `clip`, both closed, as outlines with their holes. */
export function clipToExPolygons(kind: ClipKind, subject: ReadonlyPaths, clip: ReadonlyPaths | null, options: ClipOptions = {}): ExPolygon[] {
  return answeredPolygons(clipQuestion('polygons', kind, options), [subject, clip], () => clipPolygons(kind, subject, clip, options));
}

function clipPolygons(kind: ClipKind, subject: ReadonlyPaths, clip: ReadonlyPaths | null, options: ClipOptions): ExPolygon[] {
  const clipper = clipperFor(subject, clip, options);
  const tree = new native.PolyTree();
  clipper.executePolyTreeWithFillTypes(CLIP[kind], tree, FILL[options.subjectFill ?? 'nonZero'], FILL[options.clipFill ?? 'nonZero']);
  clipper.delete();
  const polygons: ExPolygon[] = [];
  const top = tree.childs;
  for (let index = 0, count = top.size(); index < count; index += 1) addOuter(top.get(index), polygons);
  top.delete();
  // Deletes every node and contour it holds.
  tree.delete();
  return polygons;
}

export interface OffsetOptions {
  join: 'miter' | 'round';
  end: 'closedPolygon' | 'openRound' | 'openButt';
  miterLimit: number;
  arcTolerance: number;
}

/** The paths offset by `delta` (in, if negative), the result joined where it overlaps. */
export function offsetToPaths(paths: ReadonlyPaths, delta: number, options: OffsetOptions): Paths {
  return answeredPaths(() => ['offset', delta, options.join, options.end, options.miterLimit, options.arcTolerance].join(), [paths],
    () => offsetPaths(paths, delta, options));
}

function offsetPaths(paths: ReadonlyPaths, delta: number, options: OffsetOptions): Paths {
  const offset = new native.ClipperOffset(options.miterLimit, options.arcTolerance);
  const input = toNative(paths);
  offset.addPaths(
    input,
    options.join === 'miter' ? native.JoinType.Miter : native.JoinType.Round,
    options.end === 'closedPolygon' ? native.EndType.ClosedPolygon : options.end === 'openRound' ? native.EndType.OpenRound : native.EndType.OpenButt,
  );
  input.delete();
  const out = new native.Paths();
  offset.executePaths(out, delta);
  offset.delete();
  return fromNative(out);
}

/** The paths without vertices within `distance` of the line between their neighbours. */
export function cleanToPaths(paths: ReadonlyPaths, distance: number): Paths {
  return answeredPaths(() => `clean,${distance}`, [paths], () => cleanedPaths(paths, distance));
}

function cleanedPaths(paths: ReadonlyPaths, distance: number): Paths {
  const inOut = toNative(paths);
  native.cleanPolygons(inOut, distance);
  return fromNative(inOut);
}

/** Signed area, positive for a path the clipper winds as an outline (Clipper::Area). */
export function pathArea(path: ReadonlyArray<IntPoint>): number {
  const count = path.length;
  if (count < 3) return 0;
  let area = 0;
  for (let index = 0, previous = count - 1; index < count; previous = index, index += 1) {
    area += (path[previous].X + path[index].X) * (path[previous].Y - path[index].Y);
  }
  return -area * 0.5;
}
