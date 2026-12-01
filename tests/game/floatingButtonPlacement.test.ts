import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { placeFloatingButton } from '@/game/floatingButtonPlacement';

const viewport = { width: 1280, height: 720 };
const button = { width: 120, height: 36 };
const MARGIN = 8;

/** The box the button's foot is kept in, for a button `button` across. */
const minX = button.width / 2 + MARGIN;
const maxX = viewport.width - minX;
const minY = button.height + MARGIN;
const maxY = viewport.height - MARGIN;

function place(ndcX: number, ndcY: number, w = 1) {
  return placeFloatingButton(ndcX * w, ndcY * w, w, viewport, button, MARGIN);
}

function expectInside(placed: { x: number; y: number }) {
  expect(placed.x).toBeGreaterThanOrEqual(minX);
  expect(placed.x).toBeLessThanOrEqual(maxX);
  expect(placed.y).toBeGreaterThanOrEqual(minY);
  expect(placed.y).toBeLessThanOrEqual(maxY);
}

describe('placeFloatingButton on screen', () => {
  it('stands on its anchor, whatever w the clip point carries', () => {
    const placed = place(0.25, -0.5, 7.5);
    expect(placed.x).toBeCloseTo(800);
    expect(placed.y).toBeCloseTo(540);
    expect(placed.edge).toBeNull();
  });

  it('is pulled in whole from an anchor at the very edge, without calling it off screen', () => {
    const placed = place(1, 1);
    expect(placed).toEqual({ x: maxX, y: minY, edge: null });
  });
});

describe('placeFloatingButton off screen', () => {
  it('is held at the edge the object is off, rather than hidden', () => {
    expect(place(3, 0).edge).toBe('right');
    expect(place(-3, 0).edge).toBe('left');
    expect(place(0, 3).edge).toBe('top');
    expect(place(0, -3).edge).toBe('bottom');
    for (const [x, y] of [[3, 0], [-3, 0], [0, 3], [0, -3], [40, 25], [-9, -60]]) expectInside(place(x, y));
  });

  it('slides along the edge from where it was as its object leaves the view', () => {
    const inside = place(0.999, 0.4);
    const outside = place(1.001, 0.4);
    expect(outside.edge).toBe('right');
    expect(Math.abs(outside.x - inside.x)).toBeLessThan(1);
    expect(Math.abs(outside.y - inside.y)).toBeLessThan(1);
  });

  it('keeps the side an object is on when it passes behind the camera', () => {
    // Out to the right and passing the camera's plane, front to back: the same edge all the
    // way, where a divide by the negative w would mirror it to the left.
    for (const w of [0.5, 0.01, 0, -0.01, -0.5, -2]) {
      expect(placeFloatingButton(2, 0.2, w, viewport, button, MARGIN).edge).toBe('right');
    }
    expect(placeFloatingButton(-2, 0.2, -1, viewport, button, MARGIN).edge).toBe('left');
    expect(placeFloatingButton(0.1, -2, -1, viewport, button, MARGIN).edge).toBe('bottom');
  });

  it('goes to the foot of the screen for an object straight behind', () => {
    const placed = placeFloatingButton(0, 0, -3, viewport, button, MARGIN);
    expect(placed.edge).toBe('bottom');
    expect(placed.x).toBeCloseTo(viewport.width / 2);
    expect(placed.y).toBeCloseTo(maxY);
  });

  it('is kept whole on a screen narrower than the button', () => {
    const tiny = placeFloatingButton(5, 5, 1, { width: 60, height: 30 }, button, MARGIN);
    expect(Number.isFinite(tiny.x)).toBe(true);
    expect(Number.isFinite(tiny.y)).toBe(true);
  });
});

describe('placeFloatingButton through a real camera', () => {
  const camera = new THREE.PerspectiveCamera(60, viewport.width / viewport.height, 0.1, 1000);
  camera.position.set(0, 2, 0);
  camera.lookAt(0, 2, -10);
  camera.updateMatrixWorld();
  const clip = new THREE.Vector4();
  const placeWorld = (x: number, y: number, z: number) => {
    clip.set(x, y, z, 1).applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    return placeFloatingButton(clip.x, clip.y, clip.w, viewport, button, MARGIN);
  };

  it('agrees with Vector3.project for a point in view', () => {
    const point = new THREE.Vector3(1.5, 2.6, -8);
    const placed = placeWorld(point.x, point.y, point.z);
    const ndc = point.clone().project(camera);
    expect(placed.x).toBeCloseTo((ndc.x + 1) / 2 * viewport.width);
    expect(placed.y).toBeCloseTo((1 - ndc.y) / 2 * viewport.height);
    expect(placed.edge).toBeNull();
  });

  it('puts a car behind and to the right of the camera on the right edge', () => {
    expect(placeWorld(3, 1.9, 2).edge).toBe('right');
    expect(placeWorld(-3, 1.9, 2).edge).toBe('left');
  });
});
