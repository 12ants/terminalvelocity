import { render } from '@testing-library/react';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createPlaceTagLayer } from '@/game/placeTagLayer';
import { HudPlaceTags } from '@/ui/components/HudPlaceTags';
import type { WorldLabel } from '@/world/types';

const cafe: WorldLabel = { id: 'a', text: 'Sundbergs', point: { x: 0, z: -40 }, category: 'POI', detail: 'cafe' };

function setUp(shown = true) {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  camera.position.set(0, 4.5, 0);
  camera.updateMatrixWorld();
  const { container, rerender } = render(<HudPlaceTags ref={null} shown={shown} />);
  const element = container.querySelector<HTMLElement>('.hud-place-tags')!;
  const layer = createPlaceTagLayer(element);
  const frame = () => {
    layer.refresh([cafe], { x: 0, z: 0 }, null, camera, () => 0);
    layer.place(camera, 400, 400);
  };
  const up = () => element.querySelectorAll<HTMLElement>('[data-shown]');
  return { camera, frame, layer, up, setShown: (on: boolean) => rerender(<HudPlaceTags ref={null} shown={on} />) };
}

describe('createPlaceTagLayer', () => {
  it('puts a name over its place on screen', () => {
    const { frame, up } = setUp();
    frame();
    expect(up()).toHaveLength(1);
    expect(up()[0].textContent).toBe('Sundbergscafé · 40 m');
    // Straight ahead at the camera's own height is the middle of the screen.
    expect(up()[0].style.transform).toBe('translate(200.0px, 200.0px)');
  });

  it('hides the name as soon as its place is behind the camera', () => {
    const { camera, frame, layer, up } = setUp();
    frame();
    camera.rotation.y = Math.PI;
    camera.updateMatrixWorld();
    layer.place(camera, 400, 400);
    expect(up()).toHaveLength(0);
  });

  it('does nothing while hidden, and shows no old places when shown again', () => {
    const { camera, frame, layer, setShown, up } = setUp();
    frame();
    setShown(false);
    frame();
    expect(up()).toHaveLength(0);
    setShown(true);
    layer.place(camera, 400, 400);
    expect(up()).toHaveLength(0);
    frame();
    expect(up()).toHaveLength(1);
  });

  it('holds what is looked for at the side of the screen while it is behind the camera', () => {
    const { camera, layer, up } = setUp();
    const look = { places: [{ id: 'gas', name: 'Ingo', x: 0, z: 40 }], pickedId: null };
    const lookFrame = (targets: typeof look | null) => {
      layer.refresh([cafe], { x: 0, z: 0 }, null, camera, () => 0, targets);
      layer.place(camera, 400, 400);
    };
    lookFrame(look);
    // Instead of the café, which is in view.
    expect(up()).toHaveLength(1);
    expect(up()[0].textContent).toBe('Ingo40 m');
    expect(up()[0].dataset.edge).toBe('right');
    camera.rotation.y = Math.PI;
    camera.updateMatrixWorld();
    lookFrame(look);
    expect(up()[0].dataset.edge).toBeUndefined();
    camera.rotation.y = 0;
    camera.updateMatrixWorld();
    lookFrame(null);
    expect(up()[0].textContent).toBe('Sundbergscafé · 40 m');
    expect(up()[0].dataset.edge).toBeUndefined();
    expect(up()[0].hasAttribute('data-pinned')).toBe(false);
  });
});
