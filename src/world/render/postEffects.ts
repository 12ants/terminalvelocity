/**
 * The post-processing pass behind the Color grade, Bloom, Film grain and Chromatic
 * aberration options (colorGrade.ts), and the Antialiasing option: MSAA as the scene
 * target's samples, FXAA inside the composite.
 *
 * With every option off, antialiasing included, nothing here runs: the frame goes straight
 * to the screen and each material tone maps itself, as it always has. With any on, the scene
 * is drawn into one half-float target in linear light, three leaving tone mapping out of every
 * program when it draws into a target. The aberration comes first, a pass of its own, and one
 * more full-screen pass does the rest: antialiasing, bloom, grade and grain in linear light,
 * then the renderer's own tone mapping and output conversion through the stock chunks. Those
 * are the same code the materials ran, so the plain ACES grade at WORLD_EXPOSURE, and the PS2
 * look's quantise and dither when it is on, come out exactly as they did in each material, and
 * the PS2 look's 448 lines stay 448 lines: every target here is sized to the drawing buffer,
 * never to the CSS size.
 *
 * Why it is affordable on the hardware this game targets:
 * - One extra full-screen read and write for everything but bloom, and one more for the
 *   aberration, branching on uniforms, so changing an option recompiles nothing (except the composite itself when the PS2 look
 *   changes the renderer's tone mapping, as it does every material).
 * - Bloom is a chain at a quarter of the resolution and below of 4-tap downsamples and 9-tap
 *   upsamples: about a tenth of one full-resolution pass, whatever the scene holds. Seven
 *   passes, since a phone's chip pays for each target it changes to, however small.
 * - Under the PS2 look all of it runs at 448 lines.
 * - MSAA costs what the canvas's own did, plus the composite; FXAA is no pass of its own,
 *   five extra taps a pixel and four more on an edge.
 *
 * What it changes: tone mapping now comes after blending, so the additive glow of lamp caps
 * and muzzle flashes is graded once over the sum rather than each layer clipped on its own,
 * and the few materials marked toneMapped: false (lamps, vehicle lights) are graded with the
 * rest. Both are what bloom needs, since a light clipped at white has nothing over the
 * threshold to glow with.
 */
import * as THREE from 'three';

import { COLOR_GRADES, isGraded, postEffectsActive, type PostEffects } from './colorGrade';
import type { Antialiasing } from './renderOptions';

/** Linear luminance, before exposure, from which a pixel starts to glow. Above white: the
 * lit world tops out round 1 by day, so only lights, emissives and the sun's glare bloom,
 * not every sunlit wall. */
const BLOOM_THRESHOLD = 1.0;
/** Width of the soft knee under the threshold, so a light fading in does not snap on. */
const BLOOM_KNEE = 0.5;
/** Share of the blurred light added back, after averaging over the levels. */
const BLOOM_STRENGTH = 0.4;
/** Levels in the chain, the first at a quarter of the resolution: what one at half would add
 * is a glow two pixels wide, on the light itself. Four reach 1/32: a halo a few percent of
 * the frame wide, about a street lamp's at a block. */
const BLOOM_LEVELS = 4;
/** The brightest a pixel enters the chain at: a single sun-glint pixel on a car would
 * otherwise flash a halo frame to frame as it crosses texel boundaries. */
const BLOOM_CLAMP = 24;
/** Grain as a share of the pixel's light, ± about this. */
const GRAIN_AMOUNT = 0.07;
/** Grain changes this many times a second, film's rate, not the frame rate's: at 60 Hz
 * it reads as video noise. */
const GRAIN_RATE = 24;
/** Red and blue offset at the frame's corners, as a share of its size. */
const ABERRATION_AMOUNT = 0.0045;
/** Samples per pixel of the scene target, by the Antialiasing option. The canvas itself is
 * made without MSAA (terminalVelocityRuntime), so these are the only
 * samples: a canvas's MSAA is fixed when its context is made, and the target's can change
 * between two frames. */
const SCENE_SAMPLES: Readonly<Record<Antialiasing, number>> = { off: 0, fxaa: 0, msaa2: 2, msaa4: 4 };
/** FXAA's search: the longest edge step it follows, in texels, and the floor and share of
 * the local contrast below which a pixel is left alone, which is most of the frame. */
const FXAA_SPAN_MAX = 8;
const FXAA_REDUCE_MIN = 1 / 128;
const FXAA_REDUCE_MUL = 1 / 8;
const FXAA_EDGE_MIN = 0.0312;
const FXAA_EDGE_SHARE = 0.125;

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * The scene as a lens hands it on, red and blue drawn apart towards the frame's edges. A pass
 * of its own ahead of every other effect, as a lens comes before the film and the framebuffer:
 * inside the composite only green could be antialiased, and red and blue stood out along every
 * edge as jagged steps, and bloom glowed from light without its fringes. FXAA reading each of
 * its taps through the lens did it without the pass, but took 12% more of a whole frame under
 * SwiftShader.
 */
const LENS_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform float uAberration;
varying vec2 vUv;
void main() {
  vec2 fromCentre = vUv - 0.5;
  vec2 shift = fromCentre * dot(fromCentre, fromCentre) * uAberration;
  gl_FragColor = vec4(texture2D(tSource, vUv + shift).r, texture2D(tSource, vUv).g, texture2D(tSource, vUv - shift).b, 1.0);
}
`;

const PREFILTER_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
vec3 tap(vec2 uv) { return min(texture2D(tSource, uv).rgb, vec3(${BLOOM_CLAMP.toFixed(1)})); }
void main() {
  vec3 c = 0.25 * (
    tap(vUv + uTexel * vec2(-1.0, -1.0)) + tap(vUv + uTexel * vec2(1.0, -1.0)) +
    tap(vUv + uTexel * vec2(-1.0, 1.0)) + tap(vUv + uTexel * vec2(1.0, 1.0)));
  float bright = max(c.r, max(c.g, c.b));
  float soft = clamp(bright - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  c *= max(soft, bright - uThreshold) / max(bright, 1e-4);
  gl_FragColor = vec4(c, 1.0);
}
`;

const DOWNSAMPLE_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(0.25 * (
    texture2D(tSource, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSource, vUv + uTexel * vec2(1.0, -1.0)).rgb +
    texture2D(tSource, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSource, vUv + uTexel * vec2(1.0, 1.0)).rgb), 1.0);
}
`;

/** This level's own light plus the level under it, spread by a 3x3 tent. */
const UPSAMPLE_FRAGMENT = /* glsl */ `
uniform sampler2D tSource;
uniform sampler2D tLower;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tLower, vUv).rgb * 4.0;
  s += (texture2D(tLower, vUv + uTexel * vec2(-1.0, 0.0)).rgb + texture2D(tLower, vUv + uTexel * vec2(1.0, 0.0)).rgb +
        texture2D(tLower, vUv + uTexel * vec2(0.0, -1.0)).rgb + texture2D(tLower, vUv + uTexel * vec2(0.0, 1.0)).rgb) * 2.0;
  s += texture2D(tLower, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tLower, vUv + uTexel * vec2(1.0, -1.0)).rgb +
       texture2D(tLower, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tLower, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(texture2D(tSource, vUv).rgb + s / 16.0, 1.0);
}
`;

/**
 * The tone mapping and colour-space chunks are three's: with toneMapped left on, three
 * prepends the renderer's tone mapping function (the PS2 look's CustomToneMapping when it
 * is on) and the output conversion to this program as it does to every material's.
 */
const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uSceneTexel;
uniform float uFxaa;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uGrain;
uniform float uGrainFrame;
uniform float uOutlines;
uniform float uGraded;
uniform float uGradeExposure;
uniform vec3 uWhiteBalance;
uniform float uSaturation;
uniform float uContrast;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
varying vec2 vUv;

float postHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

// Edge contrast is judged on a tone-mapped estimate: the target is linear HDR, where a lamp
// at 20 would make every edge near it look flat and the night's darks look like no edge.
float fxaaLuma(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return sqrt(l / (1.0 + l));
}

// Compressed linear colour for ink edge detection, so bright sky/lamps and dark silhouettes
// register on the same perceptual scale without ringing around glowing lights.
vec3 inkTone(vec3 c) {
  return sqrt(max(c, 0.0) / (1.0 + max(c, 0.0)));
}

// Four-tap Roberts cross over the diagonal neighbours: catches building edges, window trim,
// faceted crowns and character silhouettes inside the existing composite pass for no extra target.
float inkEdge(vec2 uv) {
  vec3 nw = inkTone(texture2D(tScene, uv + vec2(-1.0, -1.0) * uSceneTexel).rgb);
  vec3 ne = inkTone(texture2D(tScene, uv + vec2(1.0, -1.0) * uSceneTexel).rgb);
  vec3 sw = inkTone(texture2D(tScene, uv + vec2(-1.0, 1.0) * uSceneTexel).rgb);
  vec3 se = inkTone(texture2D(tScene, uv + vec2(1.0, 1.0) * uSceneTexel).rgb);
  float edge = length(nw - se) + length(ne - sw);
  return smoothstep(0.11, 0.3, edge);
}

// The single-pass FXAA (Lottes' console variant): five taps, and four more only on an edge.
// In this pass rather than one of its own, which would need a second full-screen target,
// and ahead of the grade, so the PS2 look's dither is not smoothed away.
vec3 fxaa(vec2 uv) {
  vec3 m = texture2D(tScene, uv).rgb;
  vec3 nw = texture2D(tScene, uv + vec2(-1.0, -1.0) * uSceneTexel).rgb;
  vec3 ne = texture2D(tScene, uv + vec2(1.0, -1.0) * uSceneTexel).rgb;
  vec3 sw = texture2D(tScene, uv + vec2(-1.0, 1.0) * uSceneTexel).rgb;
  vec3 se = texture2D(tScene, uv + vec2(1.0, 1.0) * uSceneTexel).rgb;
  float lm = fxaaLuma(m);
  float lnw = fxaaLuma(nw);
  float lne = fxaaLuma(ne);
  float lsw = fxaaLuma(sw);
  float lse = fxaaLuma(se);
  float lumaMin = min(lm, min(min(lnw, lne), min(lsw, lse)));
  float lumaMax = max(lm, max(max(lnw, lne), max(lsw, lse)));
  if (lumaMax - lumaMin < max(${FXAA_EDGE_MIN}, lumaMax * ${FXAA_EDGE_SHARE})) return m;
  vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), (lnw + lsw) - (lne + lse));
  float reduce = max((lnw + lne + lsw + lse) * (0.25 * ${FXAA_REDUCE_MUL}), ${FXAA_REDUCE_MIN});
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
  dir = clamp(dir * rcpDirMin, vec2(-${FXAA_SPAN_MAX.toFixed(1)}), vec2(${FXAA_SPAN_MAX.toFixed(1)})) * uSceneTexel;
  vec3 a = 0.5 * (texture2D(tScene, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture2D(tScene, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture2D(tScene, uv - dir * 0.5).rgb + texture2D(tScene, uv + dir * 0.5).rgb);
  float lb = fxaaLuma(b);
  return (lb < lumaMin || lb > lumaMax) ? a : b;
}

void main() {
  vec3 color = uFxaa > 0.0 ? fxaa(vUv) : texture2D(tScene, vUv).rgb;
  if (uOutlines > 0.0) {
    float ink = clamp(inkEdge(vUv) * 0.34 * uOutlines, 0.0, 0.78);
    color = mix(color, vec3(0.015, 0.019, 0.028), ink);
  }
  if (uBloom > 0.0) color += texture2D(tBloom, vUv).rgb * uBloom;

  // The neutral grade, the default, is no change at all.
  if (uGraded > 0.0) {
    color *= uGradeExposure * uWhiteBalance;
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = max(mix(vec3(luma), color, uSaturation), 0.0);
    // Contrast as a power round 18% grey, so the exposure the palettes were tuned at holds.
    color = 0.18 * pow(color / 0.18, vec3(uContrast));
    float stops = clamp(log2(max(luma, 1e-5) / 0.18) * 0.25 + 0.5, 0.0, 1.0);
    color *= mix(uShadowTint, uHighlightTint, stops);
  }

  if (uGrain > 0.0) {
    // Two uniform hashes summed: a triangle distribution, closer to film's than white noise.
    vec3 seed = vec3(gl_FragCoord.xy, uGrainFrame);
    float noise = postHash(seed) + postHash(seed + 17.0) - 1.0;
    color *= 1.0 + noise * uGrain;
  }

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** GL's DEPTH_STENCIL_ATTACHMENT. */
const DEPTH_AND_STENCIL = [0x821a];

type PostRenderer = Pick<THREE.WebGLRenderer,
  'render' | 'compile' | 'getContext' | 'setRenderTarget' | 'getRenderTarget' | 'getDrawingBufferSize' | 'info'> & {
  extensions: Pick<THREE.WebGLExtensions, 'has'>;
  capabilities: Pick<THREE.WebGLCapabilities, 'reversedDepthBuffer'>;
};

export interface PostPipeline {
  /**
   * Takes new settings. Uniforms only, but for a change of MSAA samples, which remakes
   * the scene target on the next frame; free to call on every options change either way.
   */
  configure(effects: PostEffects, antialias: Antialiasing): void;
  /** Whether frames go through the pass: something is on (an effect, or antialiasing) and
   * the device can draw half-float. */
  active(): boolean;
  /**
   * Draws the frame to the screen through the pass. `time` is the animation clock
   * (setAnimationTime's), so the grain is a pure function of it.
   */
  render(scene: THREE.Scene, camera: THREE.Camera, time: number): void;
  /**
   * Runs `compile` with the scene target bound while the pass is active. A program drawn
   * into a target is a different program (no tone mapping, linear output), so one compiled
   * against the screen would be compiled again on the first frame that draws it.
   */
  withSceneTarget(compile: () => void): void;
  /** Compiles what `effects` are drawn with, though they are not drawn yet: the frame rate may
   * keep the bloom off at first (budgetedPostPass), and its three programs were then compiled
   * in one frame of play, the picture waiting, when it came back. */
  prepare(effects: PostEffects): void;
  dispose(): void;
}

function fullscreenMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, toneMapped = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped,
  });
}

function bloomTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
}

export function createPostPipeline(renderer: PostRenderer): PostPipeline {
  // Half-float colour attachments are an extension even in WebGL2. Without one the scene
  // would be clamped at white before the tone mapping, which flattens every highlight and
  // leaves bloom nothing to find; the frame is drawn the plain way instead.
  const supported = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  const reversed = renderer.capabilities.reversedDepthBuffer;
  let effects: PostEffects | null = null;
  let enabled = false;

  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    // The water sheets draw each pixel once through the stencil (createWaterMaterial).
    stencilBuffer: true,
    samples: 0,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    // A reversed depth is only finer far off as a float (createWorldRenderer).
    depthTexture: reversed ? new THREE.DepthTexture(1, 1, THREE.FloatType, undefined, undefined, undefined, undefined, undefined, undefined, THREE.DepthStencilFormat) : null,
    resolveDepthBuffer: !reversed,
  });
  // Unused, it is never given any memory: three sets a target up when it is first drawn into.
  const lensTarget = bloomTarget();
  const down = Array.from({ length: BLOOM_LEVELS }, bloomTarget);
  const up = Array.from({ length: BLOOM_LEVELS - 1 }, bloomTarget);

  const lens = fullscreenMaterial(LENS_FRAGMENT, { tSource: { value: sceneTarget.texture }, uAberration: { value: 0 } });
  const prefilter = fullscreenMaterial(PREFILTER_FRAGMENT, {
    tSource: { value: null }, uTexel: { value: new THREE.Vector2() },
    uThreshold: { value: BLOOM_THRESHOLD }, uKnee: { value: BLOOM_KNEE },
  });
  const downsample = fullscreenMaterial(DOWNSAMPLE_FRAGMENT, { tSource: { value: null }, uTexel: { value: new THREE.Vector2() } });
  const upsample = fullscreenMaterial(UPSAMPLE_FRAGMENT, {
    tSource: { value: null }, tLower: { value: null }, uTexel: { value: new THREE.Vector2() },
  });
  const composite = fullscreenMaterial(COMPOSITE_FRAGMENT, {
    tScene: { value: sceneTarget.texture },
    uSceneTexel: { value: new THREE.Vector2() },
    uFxaa: { value: 0 },
    tBloom: { value: null },
    uBloom: { value: 0 },
    uGrain: { value: 0 },
    uGrainFrame: { value: 0 },
    uOutlines: { value: 0 },
    uGraded: { value: 0 },
    uGradeExposure: { value: 1 },
    uWhiteBalance: { value: new THREE.Vector3(1, 1, 1) },
    uSaturation: { value: 1 },
    uContrast: { value: 1 },
    uShadowTint: { value: new THREE.Vector3(1, 1, 1) },
    uHighlightTint: { value: new THREE.Vector3(1, 1, 1) },
  }, true);

  // One triangle over the whole frame: a quad's diagonal is a seam of helper pixels
  // shaded twice.
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const quad = new THREE.Mesh(geometry, composite);
  quad.frustumCulled = false;
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const size = new THREE.Vector2();
  let width = 0;
  let height = 0;

  const resize = (w: number, h: number) => {
    width = w;
    height = h;
    sceneTarget.setSize(w, h);
    lensTarget.setSize(w, h);
    (composite.uniforms.uSceneTexel.value as THREE.Vector2).set(1 / w, 1 / h);
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const lw = Math.max(1, w >> (i + 2));
      const lh = Math.max(1, h >> (i + 2));
      down[i].setSize(lw, lh);
      if (i < BLOOM_LEVELS - 1) up[i].setSize(lw, lh);
    }
  };

  const pass = (material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) => {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCamera);
  };

  const texel = (material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget) => {
    (material.uniforms.uTexel.value as THREE.Vector2).set(1 / target.width, 1 / target.height);
  };

  const renderBloom = (source: THREE.WebGLRenderTarget): THREE.Texture => {
    prefilter.uniforms.tSource.value = source.texture;
    texel(prefilter, source);
    pass(prefilter, down[0]);
    for (let i = 1; i < BLOOM_LEVELS; i++) {
      downsample.uniforms.tSource.value = down[i - 1].texture;
      texel(downsample, down[i - 1]);
      pass(downsample, down[i]);
    }
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      const lower = i === BLOOM_LEVELS - 2 ? down[i + 1] : up[i + 1];
      upsample.uniforms.tSource.value = down[i].texture;
      upsample.uniforms.tLower.value = lower.texture;
      texel(upsample, lower);
      pass(upsample, up[i]);
    }
    return up[0].texture;
  };

  return {
    configure(next, antialias) {
      effects = { ...next };
      // Always under a reversed depth, which the canvas's own is too coarse for.
      enabled = supported && (reversed || postEffectsActive(effects) || antialias !== 'off');
      const samples = SCENE_SAMPLES[antialias];
      if (sceneTarget.samples !== samples) {
        // three reads `samples` when it first sets a target up; disposed, it is set up again
        // with the new count the next time it is drawn into.
        sceneTarget.samples = samples;
        sceneTarget.dispose();
      }
      composite.uniforms.uFxaa.value = antialias === 'fxaa' ? 1 : 0;
      const grade = COLOR_GRADES[effects.grade];
      const u = composite.uniforms;
      // Averaged over the levels, since each upsample adds its own level's light again.
      u.uBloom.value = effects.bloom ? effects.bloomStrength * BLOOM_STRENGTH / BLOOM_LEVELS : 0;
      lens.uniforms.uAberration.value = effects.chromaticAberration ? effects.chromaticAberrationStrength * ABERRATION_AMOUNT * 4 : 0;
      u.uGrain.value = effects.filmGrain ? effects.filmGrainStrength * GRAIN_AMOUNT : 0;
      u.uOutlines.value = effects.outlines ? effects.outlinesStrength : 0;
      u.uGraded.value = isGraded(effects) ? 1 : 0;
      u.uGradeExposure.value = grade.exposure * effects.brightness;
      (u.uWhiteBalance.value as THREE.Vector3).fromArray(grade.whiteBalance);
      u.uSaturation.value = grade.saturation * effects.saturation;
      u.uContrast.value = grade.contrast * effects.contrast;
      (u.uShadowTint.value as THREE.Vector3).fromArray(grade.shadowTint);
      (u.uHighlightTint.value as THREE.Vector3).fromArray(grade.highlightTint);
    },
    active: () => enabled,
    render(scene, camera, time) {
      renderer.getDrawingBufferSize(size);
      if (size.x !== width || size.y !== height) resize(size.x, size.y);
      // Every pass is a render() of its own, and each would zero the counters the frame's
      // diagnostics read (draw calls, triangles) unless the frame resets them once.
      const info = renderer.info;
      const autoReset = info.autoReset;
      if (autoReset) info.reset();
      info.autoReset = false;
      try {
        renderer.setRenderTarget(sceneTarget);
        renderer.render(scene, camera);
        // Nothing reads the depth again. Told so, a phone's chip leaves it in its tiles;
        // otherwise it is written out to memory every frame.
        const gl = renderer.getContext() as WebGL2RenderingContext;
        gl.invalidateFramebuffer(gl.FRAMEBUFFER, DEPTH_AND_STENCIL);
        const u = composite.uniforms;
        // First of all, and what every effect after it reads.
        const seen = effects?.chromaticAberration ? lensTarget : sceneTarget;
        if (seen === lensTarget) pass(lens, lensTarget);
        u.tScene.value = seen.texture;
        u.tBloom.value = effects?.bloom ? renderBloom(seen) : null;
        // Wrapped well inside a float's exact integers, whatever the session's length.
        u.uGrainFrame.value = Math.floor(time * GRAIN_RATE) % 4096;
        pass(composite, null);
      } finally {
        info.autoReset = autoReset;
      }
    },
    withSceneTarget(compile) {
      if (!enabled) {
        compile();
        return;
      }
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(sceneTarget);
      try {
        compile();
      } finally {
        renderer.setRenderTarget(previous);
      }
    },
    prepare(wanted) {
      if (!supported) return;
      const materials = [...(wanted.bloom ? [prefilter, downsample, upsample] : []), ...(wanted.chromaticAberration ? [lens] : [])];
      const drawn = quad.material;
      const previous = renderer.getRenderTarget();
      // One of theirs: the target's format is part of the program.
      renderer.setRenderTarget(lensTarget);
      try {
        for (const material of materials) {
          quad.material = material;
          renderer.compile(quadScene, quadCamera);
        }
      } finally {
        quad.material = drawn;
        renderer.setRenderTarget(previous);
      }
    },
    dispose() {
      sceneTarget.dispose();
      for (const target of [lensTarget, ...down, ...up]) target.dispose();
      for (const material of [lens, prefilter, downsample, upsample, composite]) material.dispose();
      geometry.dispose();
    },
  };
}
