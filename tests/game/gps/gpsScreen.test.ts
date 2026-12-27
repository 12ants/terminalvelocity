import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGpsScreen, goalOf, toScreen } from '@/game/gps/gpsScreen';
import type { LookTarget } from '@/game/lookFor';
import type { WorldData } from '@/world/types';

const target = (id: string, x: number, z: number) => ({ id, name: id, x, z }) as LookTarget;

describe('goalOf', () => {
  const places = [target('far', 0, 500), target('near', 0, 100)];
  it('is the one picked, else the nearest, else none', () => {
    expect(goalOf({ places, pickedId: 'far' }, 0, 0)?.id).toBe('far');
    expect(goalOf({ places, pickedId: null }, 0, 0)?.id).toBe('near');
    expect(goalOf({ places: [], pickedId: null }, 0, 0)).toBeNull();
  });
});

describe('toScreen', () => {
  // North is -z and east +x; forward is (sin, cos).
  const NORTH = Math.PI;
  const EAST = Math.PI / 2;
  it('keeps what is ahead up and what is to the right on the right', () => {
    const ahead = toScreen(0, -10, NORTH, 1);
    expect(ahead.x).toBeCloseTo(0);
    expect(ahead.y).toBeCloseTo(-10);
    expect(toScreen(10, 0, NORTH, 1).x).toBeCloseTo(10);
    expect(toScreen(10, 0, EAST, 1).y).toBeCloseTo(-10);
    expect(toScreen(0, 10, EAST, 1).x).toBeCloseTo(10);
  });
});

describe('the GPS on screen', () => {
  const calls: string[] = [];
  let pen: Array<{ x: number; y: number }> = [];
  beforeEach(() => {
    calls.length = 0;
    pen = [];
    const ctx = new Proxy({}, {
      get: (_, name: string) => (...args: number[]) => {
        calls.push(name);
        if (name === 'lineTo') pen.push({ x: args[0], y: args[1] });
      },
      set: () => true,
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as null);
  });
  afterEach(() => vi.restoreAllMocks());

  const device = () => {
    const element = document.createElement('div');
    element.innerHTML = '<canvas data-gps-map></canvas><strong data-gps-name></strong><span data-gps-note></span>';
    return element;
  };
  const world = () => ({
    water: [], roads: [{ kind: 'primary', points: [{ x: 0, z: 0 }, { x: 0, z: -90 }] }],
  }) as unknown as WorldData;
  const look = { places: [target('Kaknästornet', 0, -400)], pickedId: null };

  it('says where it leads and how far, straight there or along the way', () => {
    const element = device();
    const gps = createGpsScreen(element)!;
    const data = world();
    gps.update(0, data, 0, 0, 0, null);
    expect(element.textContent).toContain('No goal set');
    gps.update(200, data, 0, 0, 0, look);
    expect(element.textContent).toContain('Kaknästornet');
    expect(element.textContent).toContain('400 m');
    gps.setRoute([{ x: 0, z: 0 }, { x: 300, z: 0 }, { x: 300, z: -400 }, { x: 0, z: -400 }]);
    gps.update(400, data, 0, 0, 0, look);
    expect(element.textContent).toContain('1.0 km');
  });

  it('draws ten times a second at most, the streets only when it has to, and nothing while hidden', () => {
    const element = device();
    const gps = createGpsScreen(element)!;
    const data = world();
    const streets = () => pen.filter(({ x, y }) => x === 0 && y === -90).length;
    gps.update(0, data, 0, 0, 0, null);
    expect(streets()).toBe(1);
    const drawn = calls.length;
    gps.update(50, data, 5, 0, 0, null);
    expect(calls).toHaveLength(drawn);
    gps.update(100, data, 5, 0, 1, null);
    expect(calls.length).toBeGreaterThan(drawn);
    expect(streets()).toBe(1);
    gps.update(200, data, 300, 0, 1, null);
    expect(streets()).toBe(2);
    gps.setSpan('near');
    gps.update(300, data, 300, 0, 1, null);
    expect(streets()).toBe(2);
    gps.update(400, world(), 0, 0, 1, null);
    expect(streets()).toBe(3);
    element.hidden = true;
    const before = calls.length;
    gps.update(900, data, 0, 0, 0, null);
    expect(calls).toHaveLength(before);
  });
});
