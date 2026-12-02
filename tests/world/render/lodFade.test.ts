import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { createLodFadeUniforms, LOD_FADE_PARS_GLSL, setLodFade, withLodFade } from '@/world/render/lodFade';

describe('lodFade', () => {
  it('decorrelates its 4x4 Bayer phase from retroBayer4 so near and skyline pixels sample balanced thresholds', () => {
    expect(LOD_FADE_PARS_GLSL).toContain('lodBayer4(gl_FragCoord.xy + vec2(2.0, 1.0))');
    expect(LOD_FADE_PARS_GLSL).not.toContain('lodBayer4(gl_FragCoord.xy);');
  });

  it('injects USE_INSTANCING world-space XZ calculation in withLodFade so instanced attachments fade at their own position', () => {
    const uniforms = createLodFadeUniforms();
    setLodFade(uniforms, 12, -34, 96);
    const material = withLodFade(new THREE.MeshStandardMaterial({ color: 0xffffff }), uniforms);

    expect(material.customProgramCacheKey()).toContain('lodFade');

    const fakeShader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: '#include <common>\nvoid main() {\n#include <project_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <clipping_planes_fragment>\n}',
    };
    material.onBeforeCompile(fakeShader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);

    expect(fakeShader.uniforms.uLodCenter).toBe(uniforms.uLodCenter);
    expect(fakeShader.uniforms.uLodRadius).toBe(uniforms.uLodRadius);
    expect(fakeShader.uniforms.uLodBand).toBe(uniforms.uLodBand);
    expect(fakeShader.uniforms.uLodSide.value).toBe(-1);
    expect(fakeShader.vertexShader).toContain('#ifdef USE_INSTANCING');
    expect(fakeShader.vertexShader).toContain('modelMatrix * instanceMatrix * vec4(transformed, 1.0)');
    expect(fakeShader.vertexShader).toContain('modelMatrix * vec4(transformed, 1.0)');
    expect(fakeShader.fragmentShader).toContain('lodFade(vLodWorldXZ);');
  });
});
