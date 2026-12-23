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

/** How long a link is given where the browser cannot say how it stands. */
const UNREPORTED_LINK_MS = 700;

export interface LinkWatch {
  /** Whether a program can be asked about, or drawn with, without waiting for its link. */
  linked(program: { isReady?: () => boolean }): boolean;
  /** This program has been waited for already. */
  finished(program: object): void;
}

/**
 * three's own `isReady`
 * says yes at once where KHR_parallel_shader_compile is missing, and the question after it
 * then waits for the whole link; there a program is given a while from when it is first seen,
 * unless something has waited for it, as the curtain does for the opening world's.
 */
export function createLinkWatch(
  reportsLinks: boolean, now: () => number = () => performance.now(),
): LinkWatch {
  const seenAt = new WeakMap<object, number>();
  return {
    linked(program) {
      if (reportsLinks) return !program.isReady || program.isReady();
      const at = seenAt.get(program);
      if (at === undefined) seenAt.set(program, now());
      return at !== undefined && now() - at >= UNREPORTED_LINK_MS;
    },
    finished(program) {
      seenAt.set(program, -Infinity);
    },
  };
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
  links: LinkWatch = createLinkWatch(true),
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
        if (!waitForLinks && !links.linked(primable)) {
          left = true;
          continue;
        }
        // Its uniforms are known from here on, so how they are sent can be seen to.
        sendLightsOnceARender(primable.getUniforms(), renderer.info);
        primed.add(program);
        links.finished(program);
        done += 1;
      }
      return left;
    },
  };
}
