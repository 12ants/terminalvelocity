import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  createRevealFade, REVEAL_CELL_SIZE, REVEAL_MAP_CELLS, revealKindOf,
} from '@/world/render/revealFade';

const texel = (fade: ReturnType<typeof createRevealFade>, x: number, z: number, channel: number) => {
  const data = fade.uniforms.uRevealMap.value.image.data as Float32Array;
  const cx = ((Math.floor(x / REVEAL_CELL_SIZE) % REVEAL_MAP_CELLS) + REVEAL_MAP_CELLS) % REVEAL_MAP_CELLS;
  const cz = ((Math.floor(z / REVEAL_CELL_SIZE) % REVEAL_MAP_CELLS) + REVEAL_MAP_CELLS) % REVEAL_MAP_CELLS;
  return data[(cz * REVEAL_MAP_CELLS + cx) * 4 + channel];
};

const compile = (material: THREE.Material) => {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: '#include <common>\nvoid main() {\n  gl_Position = vec4(0.0);\n}',
    fragmentShader: '#include <common>\nvoid main() {\n  gl_FragColor = vec4(1.0);\n}',
  };
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
};

describe('reveal fade', () => {
  it('fades buildings, roads, sidewalks, skyline and props, and never the ground, water or sky', () => {
    expect(revealKindOf('world:buildings')).toBe('buildings');
    expect(revealKindOf('world:roof:brick')).toBe('buildings');
    expect(revealKindOf('world:skyline:1:2')).toBe('buildings');
    expect(revealKindOf('world:road-surface:asphalt')).toBe('roads');
    expect(revealKindOf('world:pavements')).toBe('roads');
    expect(revealKindOf('world:trees:crowns')).toBe('planted');
    expect(revealKindOf('world:street-lights')).toBe('planted');
    expect(revealKindOf('world:ground')).toBeNull();
    expect(revealKindOf('world:water-surface:1')).toBeNull();
    expect(revealKindOf('sky')).toBeNull();
  });

  it('starts a cell fading the first time, and keeps that moment through rebuilds', () => {
    const fade = createRevealFade();
    fade.setTime(10);
    fade.markCircle('roads', 100, 100, 1);
    expect(texel(fade, 100, 100, 1)).toBe(10);
    // The buildings' channel is its own.
    expect(texel(fade, 100, 100, 0)).toBeLessThan(0);
    fade.setTime(20);
    fade.markCircle('roads', 100, 100, 1);
    expect(texel(fade, 100, 100, 1)).toBe(10);
  });

  it('marks the cells a swapped-in mesh covers, once, by the kind its group is named', () => {
    const fade = createRevealFade();
    fade.setTime(5);
    const group = new THREE.Group();
    group.name = 'world:buildings';
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshStandardMaterial());
    mesh.position.set(-300, 0, 40);
    group.add(mesh);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshStandardMaterial());
    ground.name = 'world:ground';
    ground.position.set(500, 0, 500);
    const root = new THREE.Group();
    root.add(group, ground);
    fade.reveal(root);
    expect(texel(fade, -300, 40, 0)).toBe(5);
    expect(texel(fade, 500, 500, 0)).toBeLessThan(0);
    expect(compile(mesh.material).fragmentShader).toContain('revealBayer4');
    expect(compile(ground.material).fragmentShader).not.toContain('revealBayer4');
  });

  it('puts the fade at the top of main, declared before it, with the shared uniforms', () => {
    const fade = createRevealFade();
    const material = new THREE.MeshStandardMaterial();
    fade.patch(material, 'props');
    const shader = compile(material);
    expect(shader.uniforms.uRevealMap).toBe(fade.uniforms.uRevealMap);
    expect(shader.vertexShader.indexOf('varying vec2 vRevealXZ')).toBeLessThan(shader.vertexShader.indexOf('void main'));
    expect(shader.vertexShader).toContain('vRevealXZ = (modelMatrix');
    expect(shader.fragmentShader).toContain('.b;');
    expect(material.customProgramCacheKey()).toContain('reveal2');
    // Patching twice does not inject twice.
    fade.patch(material, 'props');
    expect(compile(material).fragmentShader.split('revealBayer4(vec2').length).toBe(2);
  });
});
