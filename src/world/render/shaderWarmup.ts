/**
 * Compiles the world's shader programs while its tiles are still loading.
 *
 * A program is compiled the first time something drawn with it reaches the screen, and
 * the driver blocks the frame that asks until it is ready: tens of milliseconds a program
 * on a real GPU, more under ANGLE's translation to D3D or Metal, and the opening world
 * needs a dozen or two of them at once. Measured headless, that was the largest single
 * part of the opening load, and all of it landed in the first frames after the curtain
 * lifted. The fetch and decode before it leave the GPU idle for a second or more.
 *
 * So a small world nobody sees is built at start-up from the same code the real one is
 * built from, and handed to the renderer to compile against the live scene's lights and
 * fog. What is compiled is the program, keyed by everything that decides one, not this
 * world's materials: the real world's materials find the programs already there. It is
 * kept for the session, because a program goes when the last material holding it is
 * disposed: the opening world has no facades, decks or piers, and without this world
 * holding theirs they would compile mid-ride, the first time the bus came within sight of
 * one.
 * It is never drawn, so it never uploads a vertex.
 */
import * as THREE from 'three';

import { buildSkylineGeometry, createSkylineMaterial } from '@/world/buildings/buildingSkyline';
import { PROCEDURAL_SAMPLE_WORLD } from '@/world/procedural/sampleWorld';
import type { RenderOptions } from './renderOptions';
import { createRevealFade } from './revealFade';
import { createThreeWorld } from '@/world/threeWorld';
import type { WorldData } from '@/world/types';

/**
 * The procedural sample, plus the road classes and structures it does not have: each
 * class of road and a deck of any kind decides material variants of its own (the deck's
 * slab and depth handling, its railings and piers, the timber of a pier).
 */
const SHADER_WARMUP_WORLD: WorldData = {
  ...PROCEDURAL_SAMPLE_WORLD,
  roads: [
    ...PROCEDURAL_SAMPLE_WORLD.roads,
    { id: 'warmup-path', kind: 'path', width: 2, points: [{ x: 60, z: -60 }, { x: 95, z: -20 }] },
    { id: 'warmup-motorway', kind: 'motorway', width: 18, points: [{ x: -90, z: 60 }, { x: 90, z: 60 }] },
    {
      id: 'warmup-bridge', kind: 'secondary', width: 12, structure: 'bridge', layer: 1,
      points: [{ x: 40, z: 90 }, { x: 40, z: 60 }, { x: 40, z: 30 }],
    },
    // A second bridge, for the guardrail: railingLookFor gives this one a guardrail where
    // the bridge above has a tall railing, so both railings' programs are compiled.
    {
      id: 'warmup-flyover', kind: 'motorway', width: 12, structure: 'bridge', layer: 1,
      points: [{ x: -40, z: 90 }, { x: -40, z: 30 }],
    },
    { id: 'warmup-pier', kind: 'pier', width: 3, points: [{ x: -62, z: 40 }, { x: -85, z: 40 }] },
  ],
  // For a pitch's lines, which have a shader of their own.
  parks: [
    ...PROCEDURAL_SAMPLE_WORLD.parks,
    { id: 'warmup-pitch', kind: 'pitch', rings: [[{ x: -80, z: -100 }, { x: -20, z: -100 }, { x: -20, z: -65 }, { x: -80, z: -65 }]] },
  ],
};

/** Milliseconds of the warm-up build per tick: well inside a frame, since the curtain
 * and the real world's own fetch are running beside it. */
const WARMUP_BUILD_BUDGET_MS = 6;

export interface ShaderWarmup {
  /** Advances the warm-up build, compiling each layer as it finishes. True while work
   * remains. */
  pump(budgetMs?: number): boolean;
  dispose(): void;
}

/**
 * Starts building the warm-up world. `compile` is the runtime's `renderer.compile` bound
 * to the live scene and camera; `options` are the render options the real world will be
 * built with, since they decide material variants too (the PS2 look's plain landuse, the
 * cinematic water).
 */
export function createShaderWarmup(compile: (object: THREE.Object3D) => void, options: RenderOptions): ShaderWarmup {
  const world = createThreeWorld(new THREE.Scene());
  world.setRenderOptions(options);
  world.setShaderWarmup(compile);
  world.replace(SHADER_WARMUP_WORLD, { incremental: true });
  // The skyline is built after everything else, so the warm-up world only reaches it at
  // its very end, and the real world reached its own first cell sooner: its program
  // linked after the curtain lifted (475ms under SwiftShader). One building's worth,
  // compiled on the first tick and held for the session like the world's materials.
  const skyline = new THREE.Mesh(
    buildSkylineGeometry([{
      ring: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }],
      baseY: 0,
      height: 10,
      wallColor: new THREE.Color(0.5, 0.5, 0.5),
      roofColor: new THREE.Color(0.3, 0.3, 0.3),
      capLift: 0.04,
      pitched: null,
    }])!,
    createSkylineMaterial(),
  );
  skyline.name = 'world:skyline:warmup';
  const revealFade = createRevealFade();
  revealFade.prepare(skyline);
  let skylineCompiled = false;
  let disposed = false;
  return {
    pump(budgetMs = WARMUP_BUILD_BUDGET_MS) {
      if (disposed) return false;
      if (!skylineCompiled) {
        skylineCompiled = true;
        compile(skyline);
        return true;
      }
      return world.pump(budgetMs);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      world.dispose();
      skyline.geometry.dispose();
      (skyline.material as THREE.Material).dispose();
    },
  };
}
