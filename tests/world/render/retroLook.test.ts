import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import '@/world/render/rendererSetup';
import { installRetroToneMapping, RETRO_RENDER_LINES, worldPixelRatio, worldToneMapping } from '@/world/render/retroLook';

describe('the PS2 look', () => {
  it('replaces three\'s CustomToneMapping stub with the dithered 16-bit grade, once', () => {
    // Installed by rendererSetup at import, ahead of any program compiling.
    const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
    expect(chunk).toContain('retroBayer4');
    expect(chunk).not.toContain('vec3 CustomToneMapping( vec3 color ) { return color; }');
    expect(chunk.match(/vec3 CustomToneMapping\(/g)).toHaveLength(1);
    // Graded the way the rest of the world is before it is quantised.
    expect(chunk).toMatch(/CustomToneMapping\( vec3 color \) \{\s*vec3 display = retroToDisplay\(clamp\(ACESFilmicToneMapping\(color\)/);
    installRetroToneMapping();
    expect(THREE.ShaderChunk.tonemapping_pars_fragment).toBe(chunk);
  });

  it('selects the grade through the tone mapping, so switching recompiles every program', () => {
    expect(worldToneMapping(true)).toBe(THREE.CustomToneMapping);
    expect(worldToneMapping(false)).toBe(THREE.ACESFilmicToneMapping);
  });

  it('draws the frame in 448 lines, never more finely than the device or the tier allow', () => {
    // A 1080-pixel-tall window on a 2x display, balanced tier's 1.5 cap.
    expect(Math.floor(worldPixelRatio(true, 1080, 2, 1.5) * 1080)).toBe(RETRO_RENDER_LINES);
    // Every window height lands on exactly 448 lines once three floors it, not 447.
    for (let height = RETRO_RENDER_LINES + 1; height <= 2160; height += 1) {
      expect(Math.floor(height * worldPixelRatio(true, height, 4, 4)), `${height}px`).toBe(RETRO_RENDER_LINES);
    }
    expect(worldPixelRatio(false, 1080, 2, 1.5)).toBe(1.5);
    // A small window already at fewer lines keeps its own resolution...
    expect(worldPixelRatio(true, 400, 1, 1.5)).toBe(1);
    // ...and a budget that has cut the cap below 448 lines wins.
    expect(worldPixelRatio(true, 1080, 2, 0.35)).toBe(0.35);
    // A canvas with no height yet falls back to the plain ratio rather than dividing by it.
    expect(worldPixelRatio(true, 0, 2, 1.5)).toBe(1.5);
  });

  it('draws a share of the lines when the frame budget asks, upright phones included', () => {
    // An upright phone: its 448 lines are under any pixel ratio cap already.
    expect(Math.floor(worldPixelRatio(true, 844, 3, 0.525, 0.65) * 844)).toBe(Math.floor(RETRO_RENDER_LINES * 0.65));
    expect(worldPixelRatio(false, 844, 3, 1.5, 0.65)).toBe(1.5);
  });
});
