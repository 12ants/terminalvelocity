import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLampLightUniforms } from '@/world/render/shaderLighting';
import { getWindUniforms } from '@/world/render/wind';
import {
  createGrassLayer,
  createGrassTuftGeometry,
  createGrassTuftMaterial,
  GRASS_RING_UNIFORMS_KEY,
  GRASS_RINGS,
  type GrassUniforms,
} from '@/world/terrain/grassTufts';

/** Runs a material's onBeforeCompile against a stand-in for the shader three would hand it. */
function compiled(material: THREE.Material) {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: ['#include <common>', 'void main() {', '#include <beginnormal_vertex>', '#include <begin_vertex>', '#include <project_vertex>', '}'].join('\n'),
    fragmentShader: ['#include <common>', 'void main() {', '#include <normal_fragment_begin>', '#include <color_fragment>', '#include <lights_physical_fragment>', '#include <lights_fragment_end>', '}'].join('\n'),
  };
  material.onBeforeCompile(shader as never, null as never);
  return shader;
}

/** The world cell TUFT_VERTEX puts a slot on, as the shader does it. */
const cellOf = (slot: number, focus: number, spacing: number, slots: number) => {
  const first = Math.floor(focus / spacing) - Math.floor(slots / 2);
  return first + ((((slot - first) % slots) + slots) % slots);
};

describe('the tuft lattice', () => {
  it('is one triangle a blade, every vertex carrying its slot and its blade\'s corner', () => {
    const ring = GRASS_RINGS[0];
    const geometry = createGrassTuftGeometry(ring);
    const position = geometry.getAttribute('position');
    expect(position.count).toBe(ring.slots * ring.slots * ring.blades * 3);
    expect([position.getX(0), position.getY(0), position.getZ(0)]).toEqual([0, 0, 0]);
    expect([position.getX(position.count - 1), position.getY(position.count - 1), position.getZ(position.count - 1)])
      .toEqual([ring.slots - 1, ring.slots - 1, ring.blades * 3 - 1]);
    // A normal for three to see, so it does not shade the blades flat; the slots' own buffer.
    expect(geometry.getAttribute('normal')).toBe(position);
  });

  it('wraps each slot onto the cell of its residue nearest the player', () => {
    const slots = 8;
    for (const focus of [0, 3.3, -17.9, 1234.5]) {
      const cells = Array.from({ length: slots }, (_, slot) => cellOf(slot, focus, 1, slots));
      // Every cell of the square round the player, each once.
      const middle = Math.floor(focus);
      expect([...cells].sort((a, b) => a - b)).toEqual(Array.from({ length: slots }, (_, index) => middle - slots / 2 + index));
    }
  });
});

describe('createGrassTuftMaterial', () => {
  const shared: GrassUniforms = {
    uGrassField: { value: new THREE.Texture() },
    uGrassColor: { value: new THREE.Texture() },
    uGrassWindow: { value: new THREE.Vector4(64, 0, 0, 0) },
    uSurfaceNoise: { value: new THREE.Texture() },
  };

  it('places the blades in the vertex shader, lit straight up, in the colour it worked out', () => {
    const material = createGrassTuftMaterial(GRASS_RINGS[0], shared, createLampLightUniforms());
    const shader = compiled(material);
    expect(shader.vertexShader).toContain('vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
    expect(shader.vertexShader).not.toContain('#include <begin_vertex>');
    expect(shader.vertexShader).toContain('vec4 field = texture2D(uGrassField, fieldAt);');
    expect(shader.fragmentShader).toContain('diffuseColor.rgb *= vGrassColor;');
    expect(shader.fragmentShader).toContain('normal = normalize(vNormal);');
    // The field, the wind and the ring's own, shared by reference.
    expect(shader.uniforms.uGrassWindow).toBe(shared.uGrassWindow);
    expect(shader.uniforms.uWind).toBe(getWindUniforms().uWind);
    expect(shader.uniforms.uGrassRing).toBe(material.userData[GRASS_RING_UNIFORMS_KEY].uGrassRing);
    expect(material.side).toBe(THREE.DoubleSide);
  });

  it('shares one program between the rings', () => {
    const lamps = createLampLightUniforms();
    const [near, far] = GRASS_RINGS.map((ring) => createGrassTuftMaterial(ring, shared, lamps));
    expect(near.customProgramCacheKey()).toBe(far.customProgramCacheKey());
    expect(near.customProgramCacheKey()).toContain('grassTufts');
  });
});

describe('createGrassLayer', () => {
  const meshesOf = (layer: ReturnType<typeof createGrassLayer>) => {
    const meshes: THREE.Mesh[] = [];
    layer.group.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
    return meshes;
  };

  it('draws each ring as one mesh, out of every rebuild and every raycast', () => {
    const layer = createGrassLayer(createLampLightUniforms());
    const meshes = meshesOf(layer);
    expect(meshes.map((mesh) => mesh.name)).toEqual(GRASS_RINGS.map((ring) => `world:grass:${ring.name}`));
    for (const mesh of meshes) {
      expect(mesh.frustumCulled).toBe(false);
      const hits: THREE.Intersection[] = [];
      mesh.raycast(new THREE.Raycaster(new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, -1, 0)), hits);
      expect(hits).toHaveLength(0);
    }
    layer.dispose();
  });

  it('draws the rings only with grass round the player and a camera near enough to see it', () => {
    const layer = createGrassLayer(createLampLightUniforms());
    const camera = new THREE.PerspectiveCamera();
    const look = (x: number, y: number, z: number) => {
      camera.position.set(x, y, z);
      camera.updateMatrixWorld();
      layer.cull(camera);
      return layer.group.visible;
    };
    layer.setFocus(100, 100);
    let tuft = 0.2;
    layer.setGround((_x, _z, out) => { out.height = 5; out.tuft = tuft; out.density = 1; out.color.setRGB(0, 1, 0); });
    layer.fill(Infinity);
    expect(look(100, 7, 104)).toBe(true);
    // From the air, or left far behind.
    expect(look(100, 80, 104)).toBe(false);
    expect(look(160, 7, 104)).toBe(false);
    // On a road, a car park, a square: nothing to draw.
    tuft = 0;
    layer.refresh();
    layer.fill(Infinity);
    expect(look(100, 7, 104)).toBe(false);
    layer.dispose();
  });

  it('works nothing out and draws nothing while switched off', () => {
    const layer = createGrassLayer(createLampLightUniforms());
    let asked = 0;
    layer.setGround((_x, _z, out) => { asked += 1; out.height = 0; out.tuft = 0.2; out.density = 1; out.color.setRGB(0, 1, 0); });
    layer.setEnabled(false);
    layer.setFocus(10, 10);
    layer.fill(Infinity);
    expect(asked).toBe(0);
    expect(layer.group.visible).toBe(false);
    layer.setEnabled(true);
    layer.fill(Infinity);
    expect(asked).toBe(layer.field.size * layer.field.size);
    expect(layer.group.visible).toBe(true);
    layer.dispose();
  });
});
