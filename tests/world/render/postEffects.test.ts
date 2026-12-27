import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import '@/world/render/rendererSetup';
import { DEFAULT_POST_EFFECTS, type PostEffects } from '@/world/render/colorGrade';
import { createPostPipeline } from '@/world/render/postEffects';

/** Records what the pass draws and where, without a GL context. */
function fakeRenderer({ halfFloat = true, reversed = false } = {}) {
  let target: THREE.WebGLRenderTarget | null = null;
  const draws: Array<{ scene: THREE.Scene; target: THREE.WebGLRenderTarget | null; material?: THREE.Material }> = [];
  const compiled: Array<{ material: THREE.Material; target: THREE.WebGLRenderTarget | null }> = [];
  const discarded: Array<[THREE.WebGLRenderTarget | null, number[]]> = [];
  const info = { autoReset: true, resets: 0, reset() { this.resets += 1; } };
  const renderer = {
    extensions: { has: (name: string) => halfFloat && name === 'EXT_color_buffer_float' },
    capabilities: { reversedDepthBuffer: reversed },
    info,
    getDrawingBufferSize: (out: THREE.Vector2) => out.set(800, 448),
    getRenderTarget: () => target,
    getContext: () => ({ FRAMEBUFFER: 0x8d40, invalidateFramebuffer: (_target: number, attachments: number[]) => { discarded.push([target, attachments]); } }),
    setRenderTarget: (next: THREE.WebGLRenderTarget | null) => { target = next; },
    compile: (scene: THREE.Scene) => { compiled.push({ material: (scene.children[0] as THREE.Mesh).material as THREE.Material, target }); },
    render: (scene: THREE.Scene) => {
      // Each render() of the frame must leave the counters alone, or the diagnostics see
      // only the last full-screen pass.
      expect(info.autoReset).toBe(false);
      const mesh = scene.children[0] as THREE.Mesh | undefined;
      draws.push({ scene, target, material: mesh?.material as THREE.Material | undefined });
    },
  };
  return { renderer: renderer as unknown as Parameters<typeof createPostPipeline>[0], draws, compiled, info, discarded, current: () => target };
}

const NOTHING_ON: PostEffects = { ...DEFAULT_POST_EFFECTS, bloom: false, filmGrain: false, chromaticAberration: false };

describe('the post pass', () => {
  it('stays out of the way with nothing on', () => {
    const { renderer } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure(NOTHING_ON, 'off');
    expect(post.active()).toBe(false);
  });

  it('draws every frame under a reversed depth, whose float depth only its own target has', () => {
    const { renderer, draws } = fakeRenderer({ reversed: true });
    const post = createPostPipeline(renderer);
    post.configure(NOTHING_ON, 'off');
    expect(post.active()).toBe(true);
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 1);
    expect(draws[0].target!.depthTexture?.type).toBe(THREE.FloatType);
    expect(draws[0].target!.depthTexture?.format).toBe(THREE.DepthStencilFormat);
  });

  it('stays off where the device cannot draw half-float, rather than clamp the scene at white', () => {
    const { renderer } = fakeRenderer({ halfFloat: false });
    const post = createPostPipeline(renderer);
    post.configure({ ...NOTHING_ON, grade: 'noir', bloom: true }, 'off');
    expect(post.active()).toBe(false);
  });

  it('draws the scene into a multisampled half-float target at the drawing buffer size, then one pass to the screen', () => {
    const { renderer, draws, info, discarded } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure({ ...NOTHING_ON, grade: 'filmic' }, 'msaa4');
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
    // The scene's depth and stencil, and nothing else, are never written out.
    expect(discarded).toEqual([[sceneTarget, [0x821a]]]);
    // The composite is tone mapped by the renderer, so the PS2 look's quantise still applies.
    expect(draws[1].material?.toneMapped).toBe(true);
    expect(info.resets).toBe(1);
    expect(info.autoReset).toBe(true);
  });

  it('adds the bloom chain only with bloom on, at a quarter of the resolution and below', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure({ ...NOTHING_ON, bloom: true }, 'off');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    // Scene, four downsamples, three upsamples, composite.
    expect(draws).toHaveLength(9);
    const chain = draws.slice(1, -1).map((draw) => draw.target!);
    expect(chain.every((target) => target.depthBuffer === false)).toBe(true);
    expect([chain[0].width, chain[0].height]).toEqual([200, 112]);
    expect([chain[3].width, chain[3].height]).toEqual([25, 14]);
  });

  it('has the programs of a bloom the frame rate keeps off, before it is first drawn', () => {
    const { renderer, draws, compiled, current } = fakeRenderer();
    const pipeline = createPostPipeline(renderer);
    pipeline.configure({ ...NOTHING_ON, filmGrain: true }, 'off');
    pipeline.prepare({ ...NOTHING_ON, bloom: true });
    expect(compiled).toHaveLength(3);
    expect(compiled.every(({ target }) => target?.texture.type === THREE.HalfFloatType)).toBe(true);
    expect(current()).toBeNull();
    pipeline.configure({ ...NOTHING_ON, bloom: true }, 'off');
    pipeline.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    const drawn = new Set(draws.filter(({ target }) => target && target.width < 800).map(({ material }) => material));
    expect(drawn).toEqual(new Set(compiled.map(({ material }) => material)));
  });

  it('compiles against the scene target while active, and against the screen otherwise', () => {
    const { renderer, current } = fakeRenderer();
    const post = createPostPipeline(renderer);
    let boundDuringCompile: THREE.WebGLRenderTarget | null | undefined;
    const compile = () => { boundDuringCompile = current(); };
    post.configure(NOTHING_ON, 'off');
    post.withSceneTarget(compile);
    expect(boundDuringCompile).toBeNull();
    post.configure({ ...NOTHING_ON, filmGrain: true }, 'off');
    post.withSceneTarget(compile);
    expect(boundDuringCompile?.texture.type).toBe(THREE.HalfFloatType);
    expect(current()).toBeNull();
  });

  it('builds a composite program that includes three\'s tone mapping and output chunks', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure({ ...NOTHING_ON, chromaticAberration: true }, 'off');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    const composite = draws.at(-1)!.material as THREE.ShaderMaterial;
    expect(composite.fragmentShader).toContain('#include <tonemapping_fragment>');
    expect(composite.fragmentShader).toContain('#include <colorspace_fragment>');
    expect(composite.uniforms.uBloom.value).toBe(0);
  });

  it('draws the aberration ahead of every other effect, and all of them from what it drew', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    const everything: PostEffects = { ...DEFAULT_POST_EFFECTS, grade: 'filmic', bloom: true, filmGrain: true, chromaticAberration: true };
    post.configure(everything, 'fxaa');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    const [scene, lens, glow] = draws;
    const uniforms = (draw: { material?: THREE.Material }) => (draw.material as THREE.ShaderMaterial).uniforms;
    expect(uniforms(lens).tSource.value).toBe(scene.target!.texture);
    expect(uniforms(lens).uAberration.value).toBeGreaterThan(0);
    expect([lens.target!.width, lens.target!.height]).toEqual([800, 448]);
    expect(lens.target!.texture.type).toBe(THREE.HalfFloatType);
    expect(uniforms(glow).tSource.value).toBe(lens.target!.texture);
    expect(uniforms(draws.at(-1)!).tScene.value).toBe(lens.target!.texture);
    // Switched off, no pass for it, and the rest read the scene again.
    const drawn = draws.length;
    post.configure({ ...everything, chromaticAberration: false }, 'fxaa');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    expect(draws.length - drawn).toBe(drawn - 1);
    expect(uniforms(draws.at(-1)!).tScene.value).toBe(scene.target!.texture);
  });

  it('runs for antialiasing alone, and never with everything off', () => {
    const { renderer } = fakeRenderer();
    const post = createPostPipeline(renderer);
    for (const antialias of ['fxaa', 'msaa2', 'msaa4'] as const) {
      post.configure(NOTHING_ON, antialias);
      expect(post.active(), antialias).toBe(true);
    }
    post.configure(NOTHING_ON, 'off');
    expect(post.active()).toBe(false);
  });

  it('takes MSAA as the scene target\'s samples, set up again only when they change', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure(NOTHING_ON, 'msaa2');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    const target = draws[0].target!;
    expect(target.samples).toBe(2);
    let disposed = 0;
    target.addEventListener('dispose', () => { disposed += 1; });
    post.configure({ ...NOTHING_ON, bloom: true }, 'msaa2');
    expect(disposed).toBe(0);
    post.configure(NOTHING_ON, 'msaa4');
    expect(target.samples).toBe(4);
    expect(disposed).toBe(1);
    post.configure(NOTHING_ON, 'fxaa');
    expect(target.samples).toBe(0);
  });

  it('does FXAA inside the composite, over a texel of the scene target', () => {
    const { renderer, draws } = fakeRenderer();
    const post = createPostPipeline(renderer);
    post.configure(NOTHING_ON, 'fxaa');
    post.render(new THREE.Scene(), new THREE.PerspectiveCamera(), 0);
    expect(draws).toHaveLength(2);
    const composite = draws[1].material as THREE.ShaderMaterial;
    expect(composite.uniforms.uFxaa.value).toBe(1);
    expect((composite.uniforms.uSceneTexel.value as THREE.Vector2).toArray()).toEqual([1 / 800, 1 / 448]);
    post.configure(NOTHING_ON, 'msaa4');
    expect(composite.uniforms.uFxaa.value).toBe(0);
  });
});
