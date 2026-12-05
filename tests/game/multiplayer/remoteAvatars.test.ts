import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemotePeer } from '@/game/multiplayer/multiplayerClient';
import { peerColor, RemoteAvatars } from '@/game/multiplayer/remoteAvatars';
import { INTERPOLATION_DELAY_MS, SnapshotBuffer } from '@/game/multiplayer/snapshotBuffer';
import type { BoxmanModel } from '@/game/player/boxmanModel';

function peer(id: string, mode = 'foot', kind: string | null = null): RemotePeer {
  const buffer = new SnapshotBuffer();
  buffer.push({ t: 0, x: 10, y: 2, z: -5, h: 1 });
  return { id, name: `P${id}`, mode, kind, buffer };
}

/** No GLB in a unit test: the body never loads and the pill stays. */
const noBody = () => new Promise<BoxmanModel>(() => {});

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
    const avatars = new RemoteAvatars(noBody);
    avatars.update(new Map([['p1', peer('p1')]]), INTERPOLATION_DELAY_MS, 1 / 60);
    const [drawn] = avatars.snapshot();
    expect(drawn).toMatchObject({ id: 'p1', name: 'Pp1', visible: true, x: 10, y: 2, z: -5 });
    expect(avatars.group.children[0].rotation.y).toBe(1);
  });

  it('puts a box of the vehicle the peer rides under them', () => {
    const avatars = new RemoteAvatars(noBody);
    avatars.update(new Map([['p1', peer('p1', 'vehicle', 'helicopter')]]), 0, 0);
    const boxes = avatars.group.children[0].children.filter((child) => child instanceof THREE.Mesh && child.visible);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].scale.z).toBeGreaterThan(5);
  });

  it('takes out a peer who left, and hides one with nothing to draw yet', () => {
    const avatars = new RemoteAvatars(noBody);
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
