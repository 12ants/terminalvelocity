import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  applyStandingPull,
  DEPTH_BIAS,
  GROUND_SURFACE_PULL,
  applyLogDepthBias,
  EARLY_DEPTH_SHARE,
  enableConservativeDepth,
  LANDUSE_ORDER_ATTRIBUTE,
  landuseOrder,
  landusePullAt,
  SLOPE_PULL_PIXELS,
  SLOPE_PULL_SHARE,
  slopePullAt,
  standingPullShare,
  logDepthBiasChunk,
  pullGroundSurface,
  withLanduseDepthOrder,
  withLogDepthBias,
} from '@/world/render/depthBias';
import { getOrCreateRoadMaterial } from '@/world/roads/roadStyle';
import { LANDUSE_MAX_LEVEL } from '@/world/terrain/landuseLevels';

describe('log depth bias', () => {
  it('scales vFragDepth under the same guard three.js writes gl_FragDepth behind', () => {
    const chunk = logDepthBiasChunk(DEPTH_BIAS.surface);
    expect(chunk).toContain('#include <logdepthbuf_vertex>');
    expect(chunk).toContain('#ifdef USE_LOGARITHMIC_DEPTH_BUFFER');
    expect(chunk).toContain('vFragDepth *=');
    // A build with the log buffer switched off has to compile this away entirely and
    // fall back to the material's own polygonOffset, which is why the guard is there.
    expect(chunk.indexOf('#ifdef')).toBeLessThan(chunk.indexOf('vFragDepth *='));
  });

  it('pulls a positive bias toward the camera and pushes a negative one back', () => {
    const factor = (bias: number) => Number(/vFragDepth \*= ([\d.]+)/.exec(logDepthBiasChunk(bias))![1]);
    // Stored depth is a logarithm of vFragDepth, so shrinking it moves the surface
    // nearer, which is what wins the depth test.
    expect(factor(DEPTH_BIAS.surface)).toBeLessThan(1);
    expect(factor(DEPTH_BIAS.behind)).toBeGreaterThan(1);
    expect(factor(0)).toBe(1);
  });

  it('makes the same share of a reversed depth, which grows toward the camera, without writing it per pixel', () => {
    const chunk = logDepthBiasChunk(DEPTH_BIAS.surface);
    const reversed = chunk.slice(chunk.indexOf('#elif defined( USE_REVERSED_DEPTH_BUFFER )'));
    const factor = Number(/gl_Position\.z \*= ([\d.]+)/.exec(reversed)![1]);
    expect(factor - 1).toBeCloseTo(DEPTH_BIAS.surface, 7);
    expect(chunk).not.toContain('gl_FragDepth');
  });

  it('rewrites a shader of ours in place, and refuses one with no depth to bias', () => {
    const source = 'void main() {\n  #include <logdepthbuf_vertex>\n}';
    const biased = withLogDepthBias(source, DEPTH_BIAS.decal);
    expect(biased).toContain('vFragDepth *=');
    expect(biased).toContain('void main()');

    expect(() => withLogDepthBias('void main() {}', DEPTH_BIAS.decal)).toThrow(/logdepthbuf_vertex/);
  });

  it('gives a patched built-in material its own program cache key', () => {
    // Two MeshStandardMaterials differing only in what onBeforeCompile did would
    // otherwise share one compiled program, and the first to compile would silently
    // decide the bias for both.
    const front = applyLogDepthBias(new THREE.MeshStandardMaterial(), DEPTH_BIAS.decal);
    const back = applyLogDepthBias(new THREE.MeshStandardMaterial(), DEPTH_BIAS.behind);
    expect(front.customProgramCacheKey()).not.toBe(back.customProgramCacheKey());

    const shader = { vertexShader: '#include <logdepthbuf_vertex>' } as THREE.WebGLProgramParametersWithUniforms;
    front.onBeforeCompile(shader, null as never);
    expect(shader.vertexShader).toContain('vFragDepth *=');
  });

  it('pulls a standing body only while it is grounded', () => {
    // Aboard a car the same pull drew the driver through the door and the roof.
    const grounded = { value: 1 };
    const material = new THREE.MeshStandardMaterial();
    applyStandingPull(new THREE.Mesh(new THREE.BufferGeometry(), material), material, grounded);
    const shader = { vertexShader: '#include <logdepthbuf_vertex>', uniforms: {} } as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, null as never);
    expect(shader.uniforms.uStandingGrounded).toBe(grounded);
    expect(shader.vertexShader).toContain('if ( uStandingGrounded > 0.5 &&');
  });

  it('keeps every bias small enough to separate without visibly floating', () => {
    // Roughly: one 24-bit depth unit is 6e-8 and the stored depth moves by 0.128 * bias,
    // so these are tens to hundreds of units apart — far above numerical noise, far
    // below anything that would read as a gap.
    for (const bias of Object.values(DEPTH_BIAS)) {
      expect(Math.abs(bias)).toBeGreaterThan(1e-6);
      expect(Math.abs(bias)).toBeLessThan(1e-3);
    }
    // Surfaces stacked on terrain need more separation than a wall against its own roof.
    expect(DEPTH_BIAS.surface).toBeGreaterThan(DEPTH_BIAS.facade);
    expect(DEPTH_BIAS.behind).toBeLessThan(0);
  });
});

describe('landuse depth order', () => {
  it('orders by level first, then by size within a level', () => {
    expect(landuseOrder(1, 2_000_000, 'residential')).toBeGreaterThan(landuseOrder(0, 5_000, 'park'));
    expect(landuseOrder(0, 5_000, 'park')).toBeGreaterThan(landuseOrder(0, 2_000_000, 'residential'));
    expect(landuseOrder(0, 5_000, 'a')).not.toBe(landuseOrder(0, 5_000, 'b'));
    for (const level of [0, 1, LANDUSE_MAX_LEVEL, LANDUSE_MAX_LEVEL + 5]) {
      for (const area of [0, 1, 10, 1e4, 1e7, 1e9]) {
        const order = landuseOrder(level, area, 'x');
        expect(order).toBeGreaterThanOrEqual(0);
        expect(order).toBeLessThanOrEqual(1);
      }
    }
  });

  it('keeps landuse under every road and a level of it apart at every distance', () => {
    // Depth units of a 24-bit buffer under the log depth (far 2500): see depthBias.ts.
    const units = (pull: number, depth: number) => (pull / (depth + 1)) * 2.13e6;
    for (const depth of [0.5, 2, 10, 40, 100, 400, 1000, 2499]) {
      const road = Math.min((depth + 1) * GROUND_SURFACE_PULL.fraction, GROUND_SURFACE_PULL.cap);
      expect(landusePullAt(depth, 1)).toBeLessThan(road);
      // The bottom of the order is clear of the ground mesh, and one level clear of the next.
      expect(units(landusePullAt(depth, 0), depth)).toBeGreaterThan(10);
      const step = landusePullAt(depth, landuseOrder(1, 1e4, 'x')) - landusePullAt(depth, landuseOrder(0, 1e4, 'x'));
      expect(units(step, depth)).toBeGreaterThan(5);
    }
    // And under a pitch's lines, 4 cm up, as far off as a pitch is drawn.
    expect(landusePullAt(400, 1)).toBeLessThan(0.04);
  });

  it('pulls a body standing on the ground a little more than the street under it, and no further', () => {
    // 1.7 m up on a phone's 360 lines, to a helicopter over a laptop's thousand.
    for (const [height, focal] of [[0.4, 310], [1.7, 310], [2.2, 467], [15, 900]]) {
      for (const depth of [2, 5, 12, 40, 120]) {
        if (depth < height) continue;
        // What pullGroundSurface takes off level ground there, as nearness: a pixel is worth
        // 1 / (height * focal) of it.
        const slope = depth * depth / (height * focal);
        const pulled = 1 / (depth - slopePullAt(depth, slope, SLOPE_PULL_PIXELS.surface));
        const metres = Math.min((depth + 1) * GROUND_SURFACE_PULL.fraction, GROUND_SURFACE_PULL.cap);
        const street = pulled / (1 - metres * pulled) * depth - 1;
        const body = standingPullShare(depth, height, focal);
        expect(body).toBeGreaterThan(street);
        expect(body).toBeLessThan(street + 0.06);
      }
    }
    // Behind the player at the chase camera's distance: under five centimetres.
    expect(5 * standingPullShare(5, 2.2, 467)).toBeLessThan(0.06);
  });

  it('keeps every level apart by more than the rasteriser moves a surface, and roads over all', () => {
    // Two triangles of one plane, their corners each snapped to a sixteenth of a pixel, so
    // up to half of one out either way.
    const snap = 1 / 16;
    const { under, landuse, surface } = SLOPE_PULL_PIXELS;
    const at = (order: number) => under + (landuse - under) * order;
    expect(at(0)).toBeGreaterThan(snap);
    for (let level = 1; level <= LANDUSE_MAX_LEVEL; level += 1) {
      expect(at(landuseOrder(level, 1e4, 'x')) - at(landuseOrder(level - 1, 1e4, 'x'))).toBeGreaterThan(snap);
    }
    expect(surface - at(1)).toBeGreaterThan(snap);
    // What stands on the ground loses no more than about a pixel of its foot.
    expect(surface).toBeLessThan(1.5);
  });

  it('never brings far ground in front of what stands near, and keeps the order out there', () => {
    // From eye height on a 360-line screen a pixel holds this much ground at `depth`.
    const slope = (depth: number) => (depth * depth * 0.0035) / 1.7;
    const { under, landuse, surface } = SLOPE_PULL_PIXELS;
    for (const depth of [100, 200, 500, 1000, 2500, 1e5]) {
      // A wall nearer than ground by more than a sixth is in front of it, horizon and all.
      expect(depth - slopePullAt(depth, slope(depth), surface)).toBeGreaterThan(depth * (5 / 6));
      expect(slopePullAt(depth, slope(depth), surface)).toBeGreaterThan(slopePullAt(depth, slope(depth), landuse));
      expect(slopePullAt(depth, slope(depth), landuse)).toBeGreaterThan(slopePullAt(depth, slope(depth), under));
    }
    // Where a surface is looked at, a shift by so many pixels: what the ground is there.
    const row = 1.7 / 0.0035 / 50;
    expect(50 - slopePullAt(50, slope(50), surface)).toBeCloseTo(1.7 / 0.0035 / (row + surface), 6);
  });

  it('takes a point past the horizon, where one over the distance is not above zero, as far off', () => {
    const shader = pullGroundSurface({ vertexShader: '#include <logdepthbuf_vertex>', fragmentShader: 'void main() {\n#include <logdepthbuf_fragment>\n}' }).fragmentShader;
    expect(shader).toContain('max( gl_FragCoord.w, 1e-6 )');
    expect(shader).toContain('max( gl_FragCoord.z, 0.0 )');
    expect(shader).not.toMatch(/1\.0 \/ gl_FragCoord\.w/);
  });

  it('brings a pulled surface\'s triangles further forward than any pull takes it', () => {
    // What the fragment shader makes of one over the distance, at most (pulledFragmentDepth).
    for (const depth of [0.125, 0.5, 2, 40, 400, 2_500]) {
      const pulled = (1 + SLOPE_PULL_SHARE * SLOPE_PULL_PIXELS.surface) / depth;
      const metres = Math.min((depth + 1) * GROUND_SURFACE_PULL.fraction, GROUND_SURFACE_PULL.cap);
      expect(pulled / (1 - metres * pulled) * depth).toBeLessThan(EARLY_DEPTH_SHARE);
    }
  });

  it('asks for the early test where the context has it, in the shaders that pull their depth alone', () => {
    const sent: string[] = [];
    const contextWith = (extension: object | null) => ({
      getExtension: () => extension, shaderSource: (_shader: WebGLShader, source: string) => { sent.push(source); },
    }) as unknown as Pick<WebGL2RenderingContext, 'getExtension' | 'shaderSource'>;
    const version = '#version 300 es\n';
    const { fragmentShader } = pullGroundSurface({ vertexShader: '#include <logdepthbuf_vertex>', fragmentShader: '#include <logdepthbuf_fragment>' });
    const context = contextWith({});
    expect(enableConservativeDepth(context)).toBe(true);
    context.shaderSource({}, version + fragmentShader);
    context.shaderSource({}, `${version}void main() {}`);
    expect(sent[0].startsWith(`${version}#extension GL_EXT_conservative_depth : enable\n`)).toBe(true);
    expect(sent[1]).toBe(`${version}void main() {}`);
    expect(enableConservativeDepth(contextWith(null))).toBe(false);
  });

  it('lays roads by the pull alone, with no uncapped polygon offset on top of it', () => {
    for (const elevated of [false, true]) {
      expect(getOrCreateRoadMaterial('primary', new Map(), elevated).polygonOffset).toBe(false);
    }
  });

  it('pulls each fragment by its order after the hooks the material already has', () => {
    const material = new THREE.MeshStandardMaterial();
    const calls: string[] = [];
    material.onBeforeCompile = () => { calls.push('lamps'); };
    material.customProgramCacheKey = () => 'lampPools';
    withLanduseDepthOrder(material);
    const shader = { vertexShader: '#include <common>\nvoid main() {\n#include <logdepthbuf_vertex>\n}', fragmentShader: 'void main() {\n#include <logdepthbuf_fragment>\n}', uniforms: {} };
    material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(calls).toEqual(['lamps']);
    expect(shader.vertexShader).toContain(`attribute float ${LANDUSE_ORDER_ATTRIBUTE};`);
    // In the fragment shader: a capped pull blended from a triangle's corners is not the
    // pull at the points between them. And never the renderer's own depth as well as it.
    expect(shader.vertexShader).toContain(`vLanduseOrder = ${LANDUSE_ORDER_ATTRIBUTE};`);
    expect(shader.fragmentShader).toContain('mix(');
    expect(shader.fragmentShader).not.toContain('#include <logdepthbuf_fragment>');
    expect(material.customProgramCacheKey()).toBe('lampPools|landuseOrder');
  });
});
