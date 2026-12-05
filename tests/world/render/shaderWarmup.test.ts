import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';
import { createShaderWarmup } from '@/world/render/shaderWarmup';

describe('createShaderWarmup', () => {
  it('compiles every layer of a world holding each kind of surface, a slice at a time', () => {
    const compiled: THREE.Object3D[] = [];
    const warmup = createShaderWarmup((object) => compiled.push(object), DEFAULT_RENDER_OPTIONS);
    let ticks = 0;
    while (warmup.pump()) ticks += 1;
    expect(ticks).toBeGreaterThan(1);

    const names = new Set<string>();
    for (const layer of compiled) layer.traverse((object) => names.add(object.name));
    for (const name of [
      'world:roads', 'world:railings:blocks', 'world:railings:beams', 'world:parks', 'world:water', 'world:buildings-layer', 'world:roofs',
    ]) expect(names, name).toContain(name);
    expect([...names].some((name) => name.startsWith('terminalvelocity-facades:'))).toBe(true);
    warmup.dispose();
  });

  it('compiles the skyline\'s program first, before the world that builds it last', () => {
    const compiled: THREE.Object3D[] = [];
    const warmup = createShaderWarmup((object) => compiled.push(object), DEFAULT_RENDER_OPTIONS);
    warmup.pump();
    expect(compiled).toHaveLength(1);
    expect(((compiled[0] as THREE.Mesh).material as THREE.Material).name).toBe('world:skyline');
    warmup.dispose();
  });

  it('stops compiling once disposed', () => {
    const compiled: THREE.Object3D[] = [];
    const warmup = createShaderWarmup((object) => compiled.push(object), DEFAULT_RENDER_OPTIONS);
    warmup.dispose();
    expect(warmup.pump()).toBe(false);
    expect(compiled).toHaveLength(0);
  });
});
