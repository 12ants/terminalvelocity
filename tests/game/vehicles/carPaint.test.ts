import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liveriesOf, paintCar } from '@/game/vehicles/carPaint';

const COLORS = [0x112233, 0x445566, 0x778899, 0xaabbcc, 0xddeeff];
const PANELS = { bonnet: [0, 0, 8, 8], 'wing-left': [8, 0, 8, 8], 'door-left': [16, 0, 8, 8] };

function car(wear: THREE.Texture): { scene: THREE.Group; body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> } {
  const scene = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: wear }));
  body.userData.panels = PANELS;
  scene.add(body);
  return { scene, body };
}

describe('paintCar', () => {
  afterEach(() => vi.restoreAllMocks());

  it('fills the colour and the odd panels in behind the wear, and shares the sheet between cars alike', () => {
    const drawn: string[] = [];
    const context = {
      fillStyle: '',
      fillRect(...rect: number[]) { drawn.push(`${this.fillStyle} ${rect.join(',')}`); },
      drawImage() { drawn.push('wear'); },
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as null);
    const wear = new THREE.Texture({ width: 256, height: 256 } as HTMLImageElement);
    const model = { file: 'test.glb', colors: COLORS };

    const plain = car(wear);
    paintCar(plain.scene, model, 1);
    expect(drawn).toEqual(['#445566 0,0,256,256', 'wear']);
    expect(plain.body.material.map).not.toBe(wear);

    const alike = car(wear);
    paintCar(alike.scene, model, 1);
    expect(alike.body.material).toBe(plain.body.material);
    expect(drawn).toHaveLength(2);

    const patched = car(wear);
    paintCar(patched.scene, model, 5);
    expect(patched.body.material).not.toBe(plain.body.material);
    const odd = liveriesOf(model)[5].patches.filter(({ panel }) => panel in PANELS);
    // The base coat, a coat for each panel this car has, and the rust twice.
    expect(drawn.slice(2)).toHaveLength(1 + odd.length + 2);
  });
});
