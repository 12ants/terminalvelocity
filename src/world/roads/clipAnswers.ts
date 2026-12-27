/**
 * What the clipper answered at deploy, for the questions the starting area's first build asks
 * it again (surfaceBake.ts): mostly the ground's triangles cut along the shore and the roads
 * below ground, a couple of thousand small sums that each go into WebAssembly and back.
 *
 * The clipper is a pure function from whole centimetres to whole centimetres, so an answer is
 * filed under a hash of everything it was asked: the operation, its options, every point. A
 * question that differs anywhere is not found and is worked out live. Nothing here has to know
 * what the answer is for, or be kept in step with the code that asks.
 *
 * Pure: no clipper, no fetching.
 */
import type { ExPolygon, IntPoint, Path, Paths, ReadonlyPaths } from './clipperNative';

/** A path: x and y of its first point, then each point's step from the last. */
type PackedPath = number[];
/** The paths, or per outline its outer path and then its holes'. */
type PackedAnswer = PackedPath[] | PackedPath[][];

/** By the hash of the question. */
export type ClipAnswers = Record<string, PackedAnswer>;

let known: ReadonlyMap<string, PackedAnswer> | null = null;
let recorded: ClipAnswers | null = null;

/** Answers to go by from here on; null for none. */
export function setClipAnswers(answers: ClipAnswers | null): void {
  known = answers && new Map(Object.entries(answers));
}

/** What the clipper answers while `run` runs that was not known already. */
export function recordClipAnswers(run: () => void): ClipAnswers {
  const outer = recorded;
  const own: ClipAnswers = {};
  recorded = own;
  try {
    run();
  } finally {
    recorded = outer;
  }
  return own;
}

function keyOf(question: string, sets: ReadonlyArray<ReadonlyPaths | null>): string {
  // Two hashes over the same numbers, so 64 bits of it.
  let a = 2_166_136_261;
  let b = 5_381;
  const mix = (value: number) => {
    a = Math.imul(a ^ value, 16_777_619);
    b = (Math.imul(b, 33) + value) | 0;
  };
  for (let at = 0; at < question.length; at += 1) mix(question.charCodeAt(at));
  for (const paths of sets) {
    mix(paths ? paths.length : -1);
    for (const path of paths ?? []) {
      mix(path.length);
      for (const { X, Y } of path) { mix(X); mix(Y); }
    }
  }
  return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36);
}

function pack(path: readonly IntPoint[]): PackedPath {
  const packed: PackedPath = [];
  let x = 0;
  let y = 0;
  for (const { X, Y } of path) {
    packed.push(X - x, Y - y);
    x = X;
    y = Y;
  }
  return packed;
}

function unpack(packed: PackedPath): Path {
  const path: Path = [];
  let X = 0;
  let Y = 0;
  for (let at = 0; at < packed.length; at += 2) {
    X += packed[at];
    Y += packed[at + 1];
    path.push({ X, Y });
  }
  return path;
}

/** `work`, without its own questions recorded: its answer stands for them. */
function unrecorded<T>(work: () => T): T {
  const outer = recorded;
  recorded = null;
  try {
    return work();
  } finally {
    recorded = outer;
  }
}

/** `work`, or what it came to at deploy. `question` is everything but the paths. */
export function answeredPaths(question: () => string, sets: ReadonlyArray<ReadonlyPaths | null>, work: () => Paths): Paths {
  if (!known && !recorded) return work();
  const key = keyOf(question(), sets);
  const answer = known?.get(key) as PackedPath[] | undefined;
  if (answer) return answer.map(unpack);
  const paths = unrecorded(work);
  if (recorded) recorded[key] = paths.map(pack);
  return paths;
}

export function answeredPolygons(question: () => string, sets: ReadonlyArray<ReadonlyPaths | null>, work: () => ExPolygon[]): ExPolygon[] {
  if (!known && !recorded) return work();
  const key = keyOf(question(), sets);
  const answer = known?.get(key) as PackedPath[][] | undefined;
  if (answer) return answer.map(([outer, ...holes]) => ({ outer: unpack(outer), holes: holes.map(unpack) }));
  const polygons = unrecorded(work);
  if (recorded) recorded[key] = polygons.map(({ outer, holes }) => [outer, ...holes].map(pack));
  return polygons;
}
