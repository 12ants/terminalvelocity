/** The part of clipper-lib (JSClipper 6.4.2, a port of Angus Johnson's Clipper) that
 * polygonOps.ts uses. The package ships no types of its own. */
declare module 'clipper-lib' {
  export interface IntPoint { X: number; Y: number }
  export type Path = IntPoint[];
  export type Paths = Path[];

  export const ClipType: { ctIntersection: number; ctUnion: number; ctDifference: number; ctXor: number };
  export const PolyType: { ptSubject: number; ptClip: number };
  export const PolyFillType: { pftEvenOdd: number; pftNonZero: number; pftPositive: number; pftNegative: number };
  export const JoinType: { jtSquare: number; jtRound: number; jtMiter: number };
  export const EndType: {
    etOpenSquare: number; etOpenRound: number; etOpenButt: number; etClosedLine: number; etClosedPolygon: number;
  };

  export class PolyTree {}

  export class Clipper {
    PreserveCollinear: boolean;
    StrictlySimple: boolean;
    AddPath(path: Path, polyType: number, closed: boolean): boolean;
    AddPaths(paths: Paths, polyType: number, closed: boolean): boolean;
    Execute(clipType: number, solution: Paths | PolyTree, subjectFill: number, clipFill: number): boolean;
    static Area(path: Path): number;
    static CleanPolygons(paths: Paths, distance: number): Paths;
  }

  export class ClipperOffset {
    constructor(miterLimit?: number, arcTolerance?: number);
    AddPath(path: Path, joinType: number, endType: number): void;
    AddPaths(paths: Paths, joinType: number, endType: number): void;
    Execute(solution: Paths, delta: number): void;
  }

  export const JS: {
    PolyTreeToExPolygons(tree: PolyTree): Array<{ outer: Path; holes: Paths }>;
  };

  const ClipperLib: {
    ClipType: typeof ClipType;
    PolyType: typeof PolyType;
    PolyFillType: typeof PolyFillType;
    JoinType: typeof JoinType;
    EndType: typeof EndType;
    PolyTree: typeof PolyTree;
    Clipper: typeof Clipper;
    ClipperOffset: typeof ClipperOffset;
    JS: typeof JS;
  };
  export default ClipperLib;
}
