import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  getSurfaceNoise,
  groundPattern,
  LAWN_TUFTS,
  layVertexPattern,
  lawnInTown,
  SURFACE_GROWTH_ATTRIBUTE,
  SURFACE_NOISE_SPREAD,
  SURFACE_TONE_ATTRIBUTE,
  SURFACE_UNIFORMS_KEY,
  surfaceFrameFor,
  surfaceInTown,
  surfacePatternFor,
  stillSurface,
  surfaceColorAt,
  surfaceNoiseAt,
  surfaceUniforms,
  withGroundSurface,
  withSurfacePattern,
  withVertexPatterns,
  type SurfaceUniforms,
} from '@/world/terrain/surfacePattern';
import { getWindUniforms } from '@/world/render/wind';
import type { LocalPoint } from '@/world/types';

/** Runs a material's onBeforeCompile against a stand-in for the shader three would hand
 * it: the GLSL needs a GPU, but the hooks it edits can be checked for being there. */
function compiled(material: THREE.Material) {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: ['#include <common>', 'void main() {', '#include <begin_vertex>', '#include <project_vertex>', '}'].join('\n'),
    fragmentShader: ['#include <common>', 'void main() {', '#include <color_fragment>', '#include <opaque_fragment>', '}'].join('\n'),
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

/** A `length` by `width` rectangle centred on `centre`, its long side turned `angle` off x. */
function rectangle(centre: LocalPoint, length: number, width: number, angle: number): LocalPoint[] {
  const along = { x: Math.cos(angle), z: Math.sin(angle) };
  const across = { x: -along.z, z: along.x };
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({
    x: centre.x + along.x * a * length / 2 + across.x * b * width / 2,
    z: centre.z + along.z * a * length / 2 + across.z * b * width / 2,
  }));
}

describe('surfacePatternFor', () => {
  it('reads the cover first, then the class, and lays built ground under anything else', () => {
    expect(surfacePatternFor('grass', 'meadow')).toBe(surfacePatternFor('meadow'));
    expect(surfacePatternFor('grass', 'meadow')).not.toBe(surfacePatternFor('grass'));
    // A cover it has no pattern for is the class's.
    expect(surfacePatternFor('grass', 'plant_nursery')).toBe(surfacePatternFor('grass'));
    expect(surfacePatternFor('suburb')).toBe(surfacePatternFor('residential'));
    expect(surfacePatternFor('residential').lawn).toBeGreaterThan(0);
  });

  it('mows a pitch across its length, sows a field along it, and lays allotments in plots', () => {
    expect(surfacePatternFor('pitch').stripes?.runs).toBe('across');
    expect(surfacePatternFor('farmland').stripes?.runs).toBe('along');
    expect(surfacePatternFor('grass', 'allotments').plots).toBeDefined();
    expect(surfacePatternFor('wood').stripes).toBeUndefined();
  });

  it('flowers a bed far more than a lawn, and darkens a wetland more than a wood', () => {
    expect(surfacePatternFor('grass', 'flowerbed').flecks).toBeGreaterThan(surfacePatternFor('grass', 'park').flecks * 10);
    expect(surfacePatternFor('wetland').damp).toBeGreaterThan(surfacePatternFor('wood').damp);
    expect(surfacePatternFor('sand', 'beach').dry).toBe(0);
  });
});

describe('what grows in a surface', () => {
  it('stands taller and thicker in a meadow than on a lawn, sparse in a wood, and not at all on a beach', () => {
    const meadow = surfacePatternFor('grass', 'meadow').tufts!;
    const park = surfacePatternFor('grass', 'park').tufts!;
    expect(meadow.height).toBeGreaterThan(park.height * 2);
    expect(surfacePatternFor('wood').tufts!.density).toBeLessThan(0.5);
    expect(surfacePatternFor('sand', 'beach').tufts).toBeUndefined();
    // A yard grows only its lawn's.
    expect(surfacePatternFor('residential').tufts).toBeUndefined();
    expect(LAWN_TUFTS.height).toBeLessThan(meadow.height);
  });

  it('shows the gusts on a meadow and a field, not on a mown lawn, nor at all without the grass', () => {
    expect(surfacePatternFor('grass', 'meadow').sway).toBe(1);
    expect(stillSurface(surfacePatternFor('grass', 'meadow')).sway).toBe(0);
    expect(stillSurface(surfacePatternFor('grass', 'meadow')).dry).toBe(surfacePatternFor('grass', 'meadow').dry);
    expect(stillSurface(surfacePatternFor('grass', 'park'))).toBe(surfacePatternFor('grass', 'park'));
    expect(surfacePatternFor('farmland').sway).toBeGreaterThan(0.5);
    expect(surfacePatternFor('grass', 'park').sway).toBe(0);
    expect(groundPattern().sway).toBe(0);
  });
});

describe('the pattern worked out on the CPU', () => {
  it('reads the noise tile as the shader does, filtered between its texels', () => {
    const data = getSurfaceNoise().image.data as Uint8Array;
    const size = getSurfaceNoise().image.width;
    // At a texel's centre the clumps are that texel; a clump tile is 3.1 m * 16 cells.
    const tile = 3.1 * 16;
    const at = surfaceNoiseAt((5.5 / size - 0.57) * tile, (9.5 / size - 0.57) * tile, { spread: 0, clump: 0, warpX: 0, warpZ: 0 });
    expect(at.clump).toBeCloseTo((data[(9 * size + 5) * 4 + 1] / 255 - 0.5) / SURFACE_NOISE_SPREAD, 3);
    // Half way between two texels, half of each.
    const between = surfaceNoiseAt((6 / size - 0.57) * tile, (9.5 / size - 0.57) * tile, { spread: 0, clump: 0, warpX: 0, warpZ: 0 });
    const mean = ((data[(9 * size + 5) * 4 + 1] + data[(9 * size + 6) * 4 + 1]) / 2 / 255 - 0.5) / SURFACE_NOISE_SPREAD;
    expect(between.clump).toBeCloseTo(mean, 3);
  });

  it('lays a lawn over a yard where the patches run low, and dries a meadow where they run high', () => {
    const base = new THREE.Color(0.3, 0.3, 0.25);
    const yard = surfacePatternFor('residential');
    const low = base.clone();
    expect(surfaceColorAt(yard, yard.lawn, { spread: -2, clump: 0, warpX: 0, warpZ: 0 }, low)).toBeCloseTo(yard.lawn, 6);
    expect(low.g).toBeGreaterThan(low.r);
    const high = base.clone();
    expect(surfaceColorAt(yard, yard.lawn, { spread: 2, clump: 0, warpX: 0, warpZ: 0 }, high)).toBe(0);
    const meadow = surfacePatternFor('meadow');
    const green = new THREE.Color(0.2, 0.3, 0.12);
    const dry = green.clone();
    surfaceColorAt(meadow, 0, { spread: 2, clump: 0, warpX: 0, warpZ: 0 }, dry);
    expect(dry.r / dry.g).toBeGreaterThan(green.r / green.g);
  });
});

describe('surfaceFrameFor', () => {
  const angle = 0.4;
  const pitch = rectangle({ x: 120, z: -40 }, 100, 60, angle);

  it('lays a pitch\'s stripes stepping along its length, from its middle', () => {
    const frame = surfaceFrameFor(pitch, surfacePatternFor('pitch'))!;
    expect(Math.abs(frame.direction.x * Math.cos(angle) + frame.direction.z * Math.sin(angle))).toBeCloseTo(1, 5);
    expect(frame.centre.x).toBeCloseTo(120, 5);
    expect(frame.centre.z).toBeCloseTo(-40, 5);
  });

  it('lays a field\'s rows along its length, so they step across it', () => {
    const frame = surfaceFrameFor(pitch, surfacePatternFor('farmland'))!;
    expect(frame.direction.x * Math.cos(angle) + frame.direction.z * Math.sin(angle)).toBeCloseTo(0, 5);
    expect(Math.hypot(frame.direction.x, frame.direction.z)).toBeCloseTo(1, 5);
  });

  it('is not worked out for a pattern with no stripes or plots, or for a ring too short to have a side', () => {
    expect(surfaceFrameFor(pitch, surfacePatternFor('grass'))).toBeNull();
    expect(surfaceFrameFor(pitch.slice(0, 2), surfacePatternFor('pitch'))).toBeNull();
  });
});

describe('lawns in town', () => {
  it('keeps every lawn out of town and loses some, never all, in the city', () => {
    expect(lawnInTown(0)).toBe(1);
    expect(lawnInTown(1)).toBeGreaterThan(0.5);
    expect(lawnInTown(1)).toBeLessThan(1);
    expect(lawnInTown(5)).toBe(lawnInTown(1));
    expect(lawnInTown(-1)).toBe(1);
  });

  it('thins a built pattern\'s lawn, and leaves a planted one as it is', () => {
    const built = surfacePatternFor('residential');
    expect(surfaceInTown(built, 0)).toBe(built);
    expect(surfaceInTown(built, 1).lawn).toBeCloseTo(built.lawn * lawnInTown(1), 6);
    expect(surfaceInTown(built, 1).patches).toBe(built.patches);
    const meadow = surfacePatternFor('meadow');
    expect(surfaceInTown(meadow, 1)).toBe(meadow);
  });
});

describe('surfaceUniforms', () => {
  it('packs the tone, the lawn and the noise', () => {
    const meadow = surfacePatternFor('meadow');
    const uniforms = surfaceUniforms(meadow);
    expect(uniforms.uSurfaceTone.value.toArray()).toEqual([meadow.patches, meadow.dry, meadow.damp, meadow.clumps]);
    expect(uniforms.uSurfaceMarks.value.w).toBe(meadow.flecks);
    expect(uniforms.uSurfaceLawn.value).toBe(meadow.lawn);
    expect(uniforms.uSurfaceSway.value).toBe(meadow.sway);
    expect(uniforms.uSurfaceNoise.value).toBe(getSurfaceNoise());
  });

  it('lays stripes and plots only in a frame, counting them per metre', () => {
    const pitch = surfacePatternFor('pitch');
    expect(surfaceUniforms(pitch).uSurfaceMarks.value.x).toBe(0);
    const frame = { direction: { x: 0, z: 1 }, centre: { x: 5, z: 6 } };
    const uniforms = surfaceUniforms(pitch, frame);
    expect(uniforms.uSurfaceMarks.value.x).toBe(pitch.stripes!.amplitude);
    expect(uniforms.uSurfaceMarks.value.y).toBeCloseTo(1 / pitch.stripes!.period, 9);
    expect(uniforms.uSurfaceFrame.value.toArray()).toEqual([0, 1, 5, 6]);
    const allotments = surfacePatternFor('grass', 'allotments');
    const plots = surfaceUniforms(allotments, frame).uSurfacePlots.value;
    expect(plots.x).toBeCloseTo(1 / allotments.plots!.length, 9);
    expect(plots.y).toBeCloseTo(1 / allotments.plots!.width, 9);
    expect(plots.z).toBe(allotments.plots!.bare);
  });
});

describe('getSurfaceNoise', () => {
  const texture = getSurfaceNoise();
  const size = texture.image.width;
  const data = texture.image.data as Uint8Array;
  const channel = (offset: number) => Array.from({ length: size * size }, (_, texel) => data[texel * 4 + offset] / 255);

  it('is one shared, wrapping, mipmapped data tile', () => {
    expect(getSurfaceNoise()).toBe(texture);
    expect(texture.image.height).toBe(size);
    expect(texture.wrapS).toBe(THREE.RepeatWrapping);
    expect(texture.wrapT).toBe(THREE.RepeatWrapping);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.minFilter).toBe(THREE.LinearMipmapNearestFilter);
    // Noise, not a colour: no sRGB decode on the way in.
    expect(texture.colorSpace).toBe(THREE.NoColorSpace);
  });

  it('centres each channel on a half and spreads it as the shader counts it', () => {
    for (const offset of [0, 1]) {
      const values = channel(offset);
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      const spread = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
      expect(mean).toBeCloseTo(0.5, 2);
      expect(spread).toBeCloseTo(SURFACE_NOISE_SPREAD, 2);
    }
  });

  it('runs on across its own edge, so the tile repeats without a seam', () => {
    const red = channel(0);
    const at = (x: number, y: number) => red[((y + size) % size) * size + ((x + size) % size)];
    let across = 0;
    let within = 0;
    for (let y = 0; y < size; y += 1) {
      across += Math.abs(at(0, y) - at(size - 1, y));
      within += Math.abs(at(size / 2, y) - at(size / 2 - 1, y));
    }
    expect(across).toBeLessThan(within * 2);
  });
});

describe('withSurfacePattern', () => {
  it('lays the pattern over the colour after what the material already did, under its own key', () => {
    const material = new THREE.MeshStandardMaterial();
    let earlier = false;
    material.onBeforeCompile = () => { earlier = true; };
    material.customProgramCacheKey = () => 'lampPools';
    withSurfacePattern(material, surfacePatternFor('grass'));
    const shader = compiled(material);
    expect(earlier).toBe(true);
    expect(material.customProgramCacheKey()).toBe('lampPools|surface');
    expect(shader.vertexShader).toMatch(/#include <begin_vertex>\n+vSurfaceWorld = \(modelMatrix/);
    expect(shader.fragmentShader).toMatch(/#include <color_fragment>\n+\{\n {2}vec2 surfaceAt = vSurfaceWorld;/);
    expect(shader.fragmentShader).toContain('uniform sampler2D uSurfaceNoise;');
    // The gusts, from the wind every material shares.
    expect(shader.fragmentShader).toContain('windGust(surfaceAt)');
    expect(shader.uniforms.uWindDrift).toBe(getWindUniforms().uWindDrift);
    const uniforms = material.userData[SURFACE_UNIFORMS_KEY] as SurfaceUniforms;
    expect(shader.uniforms.uSurfaceTone).toBe(uniforms.uSurfaceTone);
  });

  it('shares one program between every pattern', () => {
    const a = withSurfacePattern(new THREE.MeshStandardMaterial(), surfacePatternFor('pitch'));
    const b = withSurfacePattern(new THREE.MeshStandardMaterial(), surfacePatternFor('wood'));
    expect(a.customProgramCacheKey()).toBe(b.customProgramCacheKey());
  });

  it('scales the bare ground\'s lawn by a per-vertex attribute', () => {
    const material = withGroundSurface(new THREE.MeshStandardMaterial({ vertexColors: true }));
    expect(material.defines).toHaveProperty('SURFACE_LAWN_ATTRIBUTE');
    expect((material.userData[SURFACE_UNIFORMS_KEY] as SurfaceUniforms).uSurfaceLawn.value).toBe(groundPattern().lawn);
    const shader = compiled(material);
    expect(shader.vertexShader).toContain('attribute float surfaceLawn;');
    expect(shader.fragmentShader).toContain('lawn *= vSurfaceLawn;');
  });
});

describe('a pattern in the vertices', () => {
  it('lays a pattern on every vertex as the uniforms would have it', () => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const surface = surfacePatternFor('residential');
    layVertexPattern(geometry, surface);
    const tone = geometry.getAttribute(SURFACE_TONE_ATTRIBUTE);
    const growth = geometry.getAttribute(SURFACE_GROWTH_ATTRIBUTE);
    for (let at = 0; at < geometry.getAttribute('position').count; at += 1) {
      expect(tone.getX(at)).toBeCloseTo(surface.patches, 4);
      expect(tone.getY(at)).toBeCloseTo(surface.dry, 4);
      expect(tone.getZ(at)).toBeCloseTo(surface.damp, 4);
      expect(tone.getW(at)).toBeCloseTo(surface.clumps, 4);
      expect(growth.getX(at)).toBeCloseTo(surface.flecks, 4);
      expect(growth.getY(at)).toBeCloseTo(surface.lawn, 4);
      expect(growth.getZ(at)).toBeCloseTo(surface.sway, 4);
    }
  });

  it('holds every kind the map has: a part above one would be clipped', () => {
    for (const kind of ['grass', 'wood', 'sand', 'farmland', 'residential', 'industrial', 'park', 'wetland', 'cemetery', 'railway']) {
      const { patches, dry, damp, clumps, flecks, lawn, sway } = surfacePatternFor(kind);
      for (const part of [patches, dry, damp, clumps, flecks, lawn, sway]) {
        expect([kind, part >= 0 && part <= 1]).toEqual([kind, true]);
      }
    }
  });

  it('reads the pattern from the vertices only where it is asked to', () => {
    expect(withVertexPatterns(new THREE.MeshStandardMaterial()).defines).toHaveProperty('SURFACE_PATTERN_ATTRIBUTES');
    expect(withGroundSurface(new THREE.MeshStandardMaterial()).defines).not.toHaveProperty('SURFACE_PATTERN_ATTRIBUTES');
  });
});
