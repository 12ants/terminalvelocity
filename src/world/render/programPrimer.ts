/**
 * Finishing each new shader program before the frame that first draws with it.
 *
 * `renderer.compile` (shaderWarmup.ts, and every staged layer of a build) starts a program
 * linking, but three asks the driver how the link went, and where each uniform is, only the
 * first time something is drawn with it. Every one of those questions waits for the GPU
 * side: for the link, and under Chrome for everything queued ahead of it. The first frame of
 * the opening world asked them of some thirty programs at once, on top of uploading its
 * geometry, and spent 400ms of a 3.8s frame in them (headless, software WebGL).
 *
 * Asked here instead, a few programs at a time, while the world is built under the curtain
 * or, in play, only of programs the driver says are linked, so the frame never waits for one.
 */
import type * as THREE from 'three';
import { sendLightsOnceARender } from './lightUniforms';

/** What of a WebGLProgram this needs: `isReady` is untyped in @types/three. */
interface PrimableProgram {
  getUniforms(): unknown;
  isReady?: () => boolean;
}

export interface ProgramPrimer {
  /**
   * Primes the renderer's programs not primed yet until `budgetMs` is spent, one at least.
   * With `waitForLinks` false a program still linking is passed over for a later call.
   * True while any is left.
   */
  pump(budgetMs: number, waitForLinks: boolean): boolean;
}

export function createProgramPrimer(
  renderer: { info: Pick<THREE.WebGLInfo, 'programs' | 'render'> },
  now: () => number = () => performance.now(),
): ProgramPrimer {
  const primed = new WeakSet<object>();
  return {
    pump(budgetMs, waitForLinks) {
      const programs = renderer.info.programs ?? [];
      const start = now();
      let done = 0;
      let left = false;
      for (const program of programs) {
        if (primed.has(program)) continue;
        if (done > 0 && now() - start >= budgetMs) {
          left = true;
          break;
        }
        const primable = program as unknown as PrimableProgram;
        if (!waitForLinks && primable.isReady && !primable.isReady()) {
          left = true;
          continue;
        }
        // Its uniforms are known from here on, so how they are sent can be seen to.
        sendLightsOnceARender(primable.getUniforms(), renderer.info);
        primed.add(program);
        done += 1;
      }
      return left;
    },
  };
}
