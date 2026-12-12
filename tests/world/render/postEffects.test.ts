import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import '@/world/render/rendererSetup';
import { DEFAULT_POST_EFFECTS } from '@/world/render/colorGrade';
import { createPostPipeline } from '@/world/render/postEffects';

/** Records what the pass draws and where, without a GL context. */
function fakeRenderer({ halfFloat = true } = {}) {
  let target: THREE.WebGLRenderTarget | null = null;
  const draws: Array<{ scene: THREE.Scene; target: THREE.WebGLRenderTarget | null; material?: THREE.Material }> = [];
  const info = { autoReset: true, resets: 0, reset() { this.resets += 1; } };
  const renderer = {
    extensions: { has: (name: string) => halfFloat && name === 'EXT_color_buffer_float' },
    info,
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(800, 448),
    getRenderTarget: () => target,
    setRenderTarget: (next: THREE.WebGLRenderTarget | null) => { target = next; },
    render: (scene: THREE.Scene) => {
      // Each render() of the frame must leave the counters alone, or the diagnostics see
      // only the last full-screen pass.
      expect(info.autoReset).toBe(false);
      const mesh = scene.children[0] as THREE.Mesh | undefined;
      draws.push({ scene, target, material: mesh?.material as THREE.Material | undefined });
    },
  };
  return { renderer: renderer as unknown as Parameters<typeof createPostPipeline>[0], draws, info, current: () => target };
}

describe('the post pass', () => {
  it('stays out of the way with nothing on', () => {
    const { renderer } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure(DEFAULT_POST_EFFECTS, 'off');
    expect(post.active()).toBe(false);
  });

  it('stays off where the device cannot draw half-float, rather than clamp the scene at white', () => {
    const { renderer } = fakeRenderer({ halfFloat: false });
    const post = createPostPipeline(renderer);
    post.configure({ ...DEFAULT_POST_EFFECTS, grade: 'noir', bloom: true }, 'off');
    expect(post.active()).toBe(false);
  });

  it('draws the scene into a multisampled half-float target at the drawing buffer size, then one pass to the screen', () => {
    const { renderer, draws, info } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure({ ...DEFAULT_POST_EFFECTS, grade: 'filmic' }, 'msaa4');
    const scene = new THREE.Scene();
    post.render(scene, new THREE.PerspectiveCamera(), 1);
    expect(draws).toHaveLength(2);
    const sceneTarget = draws[0].target!;
    expect(draws[0].scene).toBe(scene);
    expect(sceneTarget.texture.type).toBe(THREE.HalfFloatType);
    expect(sceneTarget.samples).toBe(4);
    expect(sceneTarget.stencilBuffer).toBe(true);
    expect([sceneTarget.width, sceneTarget.height]).toEqual([800, 448]);
    expect(draws[1].target).toBeNull();
    // The composite is tone mapped by the renderer, so the PS2 look's quantise still applies.
    expect(draws[1].material?.toneMapped).toBe(true);
    expect(info.resets).toBe(1);
    expect(info.autoReset).toBe(true);
  });

  it('adds the bloom chain only with bloom on, at half resolution and below', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure({ ...DEFAULT_POST_EFFECTS, bloom: true }, 'off');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    // Scene, five downsamples, four upsamples, composite.
    expect(draws).toHaveLength(11);
    const chain = draws.slice(1, -1).map((draw) => draw.target!);
    expect(chain.every((target) => target.depthBuffer === false)).toBe(true);
    expect([chain[0].width, chain[0].height]).toEqual([400, 224]);
    expect([chain[4].width, chain[4].height]).toEqual([25, 14]);
  });

  it('compiles against the scene target while active, and against the screen otherwise', () => {
    const { renderer, current } = fakeRenderer();
    const post = createPostPipeline(renderer);
    let boundDuringCompile: THREE.WebGLRenderTarget | null | undefined;
    const compile = () => { boundDuringCompile = current(); };
    post.configure(DEFAULT_POST_EFFECTS, 'off');
    post.withSceneTarget(compile);
    expect(boundDuringCompile).toBeNull();
    post.configure({ ...DEFAULT_POST_EFFECTS, filmGrain: true }, 'off');
    post.withSceneTarget(compile);
    expect(boundDuringCompile?.texture.type).toBe(THREE.HalfFloatType);
    expect(current()).toBeNull();
  });

  it('builds a composite program that includes three\'s tone mapping and output chunks', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure({ ...DEFAULT_POST_EFFECTS, chromaticAberration: true }, 'off');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    const composite = draws.at(-1)!.material as THREE.ShaderMaterial;
    expect(composite.fragmentShader).toContain('#include <tonemapping_fragment>');
    expect(composite.fragmentShader).toContain('#include <colorspace_fragment>');
    expect(composite.uniforms.uAberration.value).toBeGreaterThan(0);
    expect(composite.uniforms.uBloom.value).toBe(0);
  });

  it('runs for antialiasing alone, and never with everything off', () => {
    const { renderer } = fakeRenderer();
    const post = createPostPipeline(renderer);
    for (const antialias of ['fxaa', 'msaa2', 'msaa4'] as const) {
      post.configure(DEFAULT_POST_EFFECTS, antialias);
      expect(post.active(), antialias).toBe(true);
    }
    post.configure(DEFAULT_POST_EFFECTS, 'off');
    expect(post.active()).toBe(false);
  });

  it('takes MSAA as the scene target\'s samples, set up again only when they change', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure(DEFAULT_POST_EFFECTS, 'msaa2');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    const target = draws[0].target!;
    expect(target.samples).toBe(2);
    let disposed = 0;
    target.addEventListener('dispose', () => { disposed += 1; });
    post.configure({ ...DEFAULT_POST_EFFECTS, bloom: true }, 'msaa2');
    expect(disposed).toBe(0);
    post.configure(DEFAULT_POST_EFFECTS, 'msaa4');
    expect(target.samples).toBe(4);
    expect(disposed).toBe(1);
    post.configure(DEFAULT_POST_EFFECTS, 'fxaa');
    expect(target.samples).toBe(0);
  });

  it('does FXAA inside the composite, over a texel of the scene target', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure(DEFAULT_POST_EFFECTS, 'fxaa');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    expect(draws).toHaveLength(2);
    const composite = draws[1].material as THREE.ShaderMaterial;
    expect(composite.uniforms.uFxaa.value).toBe(1);
    expect((composite.uniforms.uSceneTexel.value as THREE.Vector2).toArray()).toEqual([1 / 800, 1 / 448]);
    post.configure(DEFAULT_POST_EFFECTS, 'msaa4');
    expect(composite.uniforms.uFxaa.value).toBe(0);
  });
});
