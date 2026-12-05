import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemotePeer } from '@/game/multiplayer/multiplayerClient';
import { peerColor, RemoteAvatars } from '@/game/multiplayer/remoteAvatars';
import { INTERPOLATION_DELAY_MS, SnapshotBuffer } from '@/game/multiplayer/snapshotBuffer';
import type { BoxmanModel } from '@/game/player/boxmanModel';

function peer(id: string, mode = 'foot', kind: string | null = null): RemotePeer {
  const buffer = new SnapshotBuffer();
  buffer.push({ t: 0, x: 10, y: 2, z: -5, h: 1 });
  return {
    id, name: `P${id}`, mode, kind, lng: null, lat: null, buffer,
    variant: null, parked: new SnapshotBuffer(), parkedKind: null, parkedVariant: null, seat: null,
  };
}

/** No GLB in a unit test: the body never loads and the pill stays. */
const noBody = () => new Promise<BoxmanModel>(() => {});
const noVehicle = () => Promise.resolve(null);

// The shared setup's canvas stub has no text measuring or paths; the name tag needs both.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: () => ({ width: 40 }),
    beginPath: () => {},
    roundRect: () => {},
    fill: () => {},
    fillText: () => {},
  } as unknown as CanvasRenderingContext2D);
});

describe('RemoteAvatars', () => {
  it('stands each peer where its buffer says, facing its heading', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    avatars.update(new Map([['p1', peer('p1')]]), INTERPOLATION_DELAY_MS, 1 / 60);
    const [drawn] = avatars.snapshot();
    expect(drawn).toMatchObject({ id: 'p1', name: 'Pp1', visible: true, x: 10, y: 2, z: -5 });
    expect(avatars.group.children[0].rotation.y).toBe(1);
  });

  it('puts a box of the vehicle the peer rides under them', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    avatars.update(new Map([['p1', peer('p1', 'vehicle', 'helicopter')]]), 0, 0);
    const boxes = avatars.group.children[0].children.filter((child) => child instanceof THREE.Mesh && child.visible);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].scale.z).toBeGreaterThan(5);
  });

  it('swaps the box for the vehicle model once it has loaded', async () => {
    const model = new THREE.Group();
    const avatars = new RemoteAvatars(noBody, () => Promise.resolve(model));
    const peers = new Map([['p1', peer('p1', 'vehicle', 'sedan')]]);
    avatars.update(peers, 0, 0);
    await Promise.resolve();
    await Promise.resolve();
    avatars.update(peers, 0, 0);
    const root = avatars.group.children[0];
    expect(root.children).toContain(model);
    expect(root.children.filter((child) => child instanceof THREE.Mesh && child.visible && child.scale.z > 2)).toHaveLength(0);
    expect(() => avatars.dispose()).not.toThrow();
  });

  it('changes ride when the drawn position reaches the car, not when the state arrives', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 1000, x: 0, y: 0, z: 0, h: 0, m: 'foot', k: null });
    buffer.push({ t: 1100, x: 1, y: 0, z: 0, h: 0, m: 'vehicle', k: 'airplane' });
    // The latest state says vehicle, but the moment drawn is still between the two.
    const arrived: RemotePeer = { ...peer('p1', 'vehicle', 'airplane'), buffer };
    avatars.update(new Map([['p1', arrived]]), 1050 + INTERPOLATION_DELAY_MS, 0);
    expect(avatars.group.children[0].children.some((child) => child instanceof THREE.Mesh && child.scale.z > 5)).toBe(false);
    avatars.update(new Map([['p1', arrived]]), 1110 + INTERPOLATION_DELAY_MS, 0);
    expect(avatars.group.children[0].children.some((child) => child instanceof THREE.Mesh && child.scale.z > 5)).toBe(true);
  });

  it('takes out a peer who left, and hides one with nothing to draw yet', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    const silent: RemotePeer = { ...peer('p2'), buffer: new SnapshotBuffer() };
    avatars.update(new Map([['p1', peer('p1')], ['p2', silent]]), 0, 0);
    expect(avatars.snapshot().map((p) => p.visible)).toEqual([true, false]);
    avatars.update(new Map([['p2', silent]]), 0, 0);
    expect(avatars.count).toBe(1);
    expect(avatars.group.children).toHaveLength(1);
  });

  it('tells neighbouring peers apart by colour', () => {
    expect(peerColor('a1').getHex()).not.toBe(peerColor('b2').getHex());
  });
});
