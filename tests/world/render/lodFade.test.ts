import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { applyLodFade, createLodFadeUniforms, LOD_FADE_PARS_GLSL, setLodFade, withLodFade } from '@/world/render/lodFade';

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

  it('leaves out what is told to be seen from afar, a lamp\'s glow', () => {
    const [post, glow] = ['post', 'glow'].map((name) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
      mesh.name = name;
      return mesh;
    });
    const root = new THREE.Group().add(post, glow);
    applyLodFade(root, createLodFadeUniforms(), (mesh) => mesh.name === 'glow');
    expect(post.material.customProgramCacheKey()).toContain('lodFade');
    expect(glow.material.customProgramCacheKey()).not.toContain('lodFade');
  });

  it('patches custom ShaderMaterials via applyLodFade and skips double-patching', () => {
    const uniforms = createLodFadeUniforms();
    const group = new THREE.Group();
    const customMat = new THREE.ShaderMaterial({
      vertexShader: 'void main() { gl_Position = vec4(position, 1.0); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
    });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), customMat);
    group.add(mesh);

    applyLodFade(group, uniforms);
    applyLodFade(group, uniforms);

    const key = customMat.customProgramCacheKey();
    expect(key.endsWith('|lodFade')).toBe(true);
    expect(key.endsWith('|lodFade|lodFade')).toBe(false);
    const fakeShader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: customMat.vertexShader,
      fragmentShader: customMat.fragmentShader,
    };
    customMat.onBeforeCompile(fakeShader as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
    expect(fakeShader.uniforms.uLodCenter).toBe(uniforms.uLodCenter);
    expect(fakeShader.vertexShader).toContain('varying vec2 vLodWorldXZ;');
    expect(fakeShader.fragmentShader).toContain('lodFade(vLodWorldXZ);');
  });
});
