/**
 * Holds a new surface back until its shader program is ready, rather than the frame.
 *
 * three compiles a program inside the first draw that needs it and then asks the driver how
 * the link went, which waits for it. The world's layers are compiled before they are swapped
 * in (shaderWarmup.ts), but a model is not: a parked car coming into reach brings materials
 * nothing has compiled, each combination of maps a program of its own. On a phone (Mali-G57,
 * 2026-12-23) four such draws in a one-minute drive stopped the picture for some 0.4 s each.
 *
 * So a draw whose material has no program, or one still linking, is left out, and its object
 * is compiled once the frame is drawn. It comes in when the driver says the program is there.
 */
import type * as THREE from 'three';

import { createLinkWatch, type LinkWatch } from './programPrimer';

/** A link that never reports back must not hide a thing for good: after this it is drawn
 * whatever the wait. Well past what a slow driver needs for a queue of them: at 4 s a laptop
 * (Intel UHD 600, 2026-12-26) stopped for over a second at a time for links it was still at. */
const LONGEST_WAIT_MS = 15_000;

interface GatedProgram {
  isReady?: () => boolean;
}

/** `properties` is untyped in @types/three. */
interface MaterialProperties {
  get(material: THREE.Material): { programs?: ReadonlyMap<string, GatedProgram> };
}

export interface ProgramGateRenderer {
  renderBufferDirect: THREE.WebGLRenderer['renderBufferDirect'];
  properties: unknown;
}

export interface ProgramGate {
  /** Draws a frame with the gate in force on `world`, then compiles one of the objects it
   * held back. Outside it every draw goes through: a first load would rather wait than show
   * gaps, and the post pass's own scenes are the whole picture. */
  draw(world: THREE.Object3D, frame: () => void): void;
  /** Whether the last frame held anything back. */
  holding(): boolean;
}

export function installProgramGate(
  renderer: ProgramGateRenderer,
  compile: (object: THREE.Object3D) => void,
  now: () => number = () => performance.now(),
  links: LinkWatch = createLinkWatch(true),
): ProgramGate {
  const properties = renderer.properties as MaterialProperties;
  const drawDirect = renderer.renderBufferDirect;
  /** Materials seen with every program ready: one lookup a draw from then on. */
  const settled = new WeakSet<THREE.Material>();
  const heldSince = new WeakMap<THREE.Material, number>();
  const waiting = new Set<THREE.Object3D>();
  let gated: THREE.Object3D | null = null;
  let held = false;

  const ready = (material: THREE.Material, object: THREE.Object3D): boolean => {
    if (settled.has(material)) return true;
    // Drawn with a material not its own (an override), which compile() never sees.
    const own = (object as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (own !== material && !(Array.isArray(own) && own.includes(material))) return true;
    const programs = properties.get(material).programs;
    let linked = !!programs?.size;
    if (programs) for (const program of programs.values()) if (!links.linked(program)) linked = false;
    if (!linked) {
      const since = heldSince.get(material);
      if (since === undefined) heldSince.set(material, now());
      if (since === undefined || now() - since < LONGEST_WAIT_MS) {
        held = true;
        if (!programs?.size) waiting.add(object);
        return false;
      }
    }
    settled.add(material);
    return true;
  };

  renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    if (gated && (scene as THREE.Object3D | null) === gated && !ready(material, object)) return;
    drawDirect.call(renderer, camera, scene, geometry, material, object, group);
  };

  return {
    draw(world, frame) {
      gated = world;
      held = false;
      try {
        frame();
      } finally {
        gated = null;
      }
      // One a frame: writing a program's source out and handing it over is itself a few
      // milliseconds on a phone. Those left are found again by the next frame's draws.
      const [first] = waiting;
      waiting.clear();
      if (first) compile(first);
    },
    holding: () => held,
  };
}
