import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { disposeModel } from '@/world/render/disposeModel';

describe('disposeModel', () => {
  it('gives back geometries, materials, pictures and bones, each once', () => {
    const close = vi.fn();
    const texture = new THREE.Texture({ width: 4, height: 4, close } as unknown as HTMLImageElement);
    const material = new THREE.MeshStandardMaterial({ map: texture, emissiveMap: texture });
    const plain = new THREE.MeshBasicMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [material, plain]);
    const body = new THREE.SkinnedMesh(new THREE.BoxGeometry(), material);
    body.bind(new THREE.Skeleton([new THREE.Bone()]));
    body.skeleton.computeBoneTexture();
    const heard: string[] = [];
    for (const [name, thing] of Object.entries({ geometry: mesh.geometry, texture, material, plain, bones: body.skeleton.boneTexture! })) {
      (thing as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => heard.push(name));
    }
    disposeModel(new THREE.Group().add(mesh, body));
    expect(heard.sort()).toEqual(['bones', 'geometry', 'material', 'plain', 'texture']);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
