/** The part of meshoptimizer's simplifier, as three ships it, that coarseRuns.ts uses:
 * `@types/three` declares the decoder beside it, not this. */
declare module 'three/examples/jsm/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: {
    supported: boolean;
    ready: Promise<void>;
    /** The new corners, of the same vertices, and the error they came to. */
    simplify(
      indices: Uint32Array, positions: Float32Array, stride: number, targetIndexCount: number, targetError: number,
      flags?: Array<'LockBorder' | 'Sparse' | 'ErrorAbsolute' | 'Prune'>,
    ): [Uint32Array, number];
  };
}
