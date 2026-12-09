/** The part of js-angusj-clipper's WebAssembly build (Clipper 6.4.2 compiled with
 * Emscripten and bound with embind) that clipperNative.ts uses. Imported by its file path,
 * past the package's own wrapper, whose loader also pulls in a 350 kB asm.js fallback. */
declare module 'js-angusj-clipper/web/wasm/clipper-wasm.js' {
  export interface NativeEnum { value: number }
  export interface NativeDeletable { delete(): void }
  export interface NativeVector<T> extends NativeDeletable {
    size(): number;
    get(index: number): T;
  }
  export type NativePath = NativeVector<unknown>;
  export type NativePaths = NativeVector<NativePath>;
  export interface NativePolyNode extends NativeDeletable {
    readonly contour: NativePath;
    readonly childs: NativeVector<NativePolyNode>;
  }
  export type NativePolyTree = NativePolyNode;
  export interface NativeClipper extends NativeDeletable {
    addPaths(paths: NativePaths, polyType: NativeEnum, closed: boolean): boolean;
    executePathsWithFillTypes(clipType: NativeEnum, out: NativePaths, subjectFill: NativeEnum, clipFill: NativeEnum): boolean;
    executePolyTreeWithFillTypes(clipType: NativeEnum, out: NativePolyTree, subjectFill: NativeEnum, clipFill: NativeEnum): boolean;
  }
  export interface NativeClipperOffset extends NativeDeletable {
    addPaths(paths: NativePaths, joinType: NativeEnum, endType: NativeEnum): void;
    executePaths(out: NativePaths, delta: number): void;
  }
  export interface NativeClipperLib {
    HEAPF64: Float64Array;
    _malloc(bytes: number): number;
    _free(pointer: number): void;
    toPaths(out: NativePaths, pointer: number): void;
    fromPath(path: NativePath): Float64Array;
    fromPaths(paths: NativePaths): Float64Array;
    cleanPolygons(paths: NativePaths, distance: number): void;
    Paths: new () => NativePaths;
    PolyTree: new () => NativePolyTree;
    Clipper: new (initOptions: number) => NativeClipper;
    ClipperOffset: new (miterLimit: number, arcTolerance: number) => NativeClipperOffset;
    ClipType: { Intersection: NativeEnum; Union: NativeEnum; Difference: NativeEnum; Xor: NativeEnum };
    PolyType: { Subject: NativeEnum; Clip: NativeEnum };
    PolyFillType: { EvenOdd: NativeEnum; NonZero: NativeEnum; Positive: NativeEnum; Negative: NativeEnum };
    InitOptions: { ReverseSolution: NativeEnum; StrictlySimple: NativeEnum; PreserveCollinear: NativeEnum };
    JoinType: { Square: NativeEnum; Round: NativeEnum; Miter: NativeEnum };
    EndType: { ClosedPolygon: NativeEnum; ClosedLine: NativeEnum; OpenButt: NativeEnum; OpenSquare: NativeEnum; OpenRound: NativeEnum };
  }
  const createClipperModule: (overrides?: object) => Promise<NativeClipperLib>;
  export default createClipperModule;
}
