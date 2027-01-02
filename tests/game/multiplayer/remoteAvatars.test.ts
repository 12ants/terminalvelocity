import * as THREE from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemotePeer } from '@/game/multiplayer/multiplayerClient';
import { peerColor, RemoteAvatars, type LoadedVehicle } from '@/game/multiplayer/remoteAvatars';
import { INTERPOLATION_DELAY_MS, SnapshotBuffer } from '@/game/multiplayer/snapshotBuffer';
import type { BoxmanModel } from '@/game/player/boxmanModel';
import { DEFAULT_CHARACTER } from '@/game/player/characterCatalog';

function peer(id: string, mode = 'foot', kind: string | null = null): RemotePeer {
  const buffer = new SnapshotBuffer();
  buffer.push({ t: 0, x: 10, y: 2, z: -5, h: 1 });
  return {
    id, name: `P${id}`, mode, kind, lng: null, lat: null, buffer,
    variant: null, parked: new SnapshotBuffer(), parkedKind: null, parkedVariant: null, seat: null, character: null,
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

  it('puts on the body each peer says it wears, the default for one that does not, and swaps it', async () => {
    const body = () => ({ group: new THREE.Group(), play: vi.fn(), update: vi.fn(), setGrounded: vi.fn(), tuckLegs: vi.fn(), dispose: vi.fn() }) as unknown as BoxmanModel;
    const made: Record<string, BoxmanModel> = {};
    const avatars = new RemoteAvatars((id) => { made[id] = body(); return Promise.resolve(made[id]); }, noVehicle);
    const [quiet, signe] = [peer('p1'), { ...peer('p2'), character: 'signe' as const }];
    const peers = new Map<string, RemotePeer>([['p1', quiet], ['p2', signe]]);
    avatars.update(peers, INTERPOLATION_DELAY_MS, 0);
    await settle();
    expect(Object.keys(made)).toEqual([DEFAULT_CHARACTER, 'signe']);
    expect(avatars.group.children.some((root) => root.children.includes(made.signe.group))).toBe(true);
    peers.set('p2', { ...signe, character: 'amir' });
    avatars.update(peers, INTERPOLATION_DELAY_MS, 0);
    await settle();
    expect(made.signe.dispose).toHaveBeenCalledTimes(1);
    expect(made.signe.group.parent).toBeNull();
    expect(made.amir.group.parent).not.toBeNull();
    avatars.dispose();
  });

  const loaded = (): LoadedVehicle => ({ scene: new THREE.Group(), driver: { x: 0.4, y: 0.7, z: 0.2 }, length: 4.2 });
  const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };

  it('sits a driver in the seat as the vehicle tips it, legs over its floor, and not drawn as one who stands', async () => {
    const body = { group: new THREE.Group(), play: vi.fn(), update: vi.fn(), setGrounded: vi.fn(), tuckLegs: vi.fn(), dispose: vi.fn() };
    const model = { ...loaded(), driver: { x: 0, y: 0, z: 3, footwell: { floor: -0.2 } } };
    const avatars = new RemoteAvatars(() => Promise.resolve(body as unknown as BoxmanModel), () => Promise.resolve(model));
    const driver = peer('p1', 'vehicle', 'traffic');
    driver.buffer = new SnapshotBuffer();
    driver.buffer.push({ t: 0, x: 0, y: 0, z: 0, h: 0, p: -0.3 });
    const peers = new Map([['p1', driver]]);
    avatars.update(peers, INTERPOLATION_DELAY_MS, 0);
    await settle();
    avatars.update(peers, INTERPOLATION_DELAY_MS, 0);
    expect(body.group.position.y).toBeCloseTo(3 * Math.sin(0.3), 5);
    expect(body.setGrounded).toHaveBeenLastCalledWith(false);
    expect(body.tuckLegs).toHaveBeenLastCalledWith({ floor: -0.2 }, 0, 1);
    avatars.dispose();
  });

  it('draws nothing solid for a vehicle with a model, not even while it loads', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    avatars.update(new Map([['p1', peer('p1', 'vehicle', 'helicopter')]]), 0, 0);
    const solids = avatars.group.children[0].children.filter((child) => child instanceof THREE.Mesh && child.visible && child.scale.z > 2);
    expect(solids).toHaveLength(0);
  });

  it('still shows a box for a ride with no model to load', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    avatars.update(new Map([['p1', peer('p1', 'train')]]), 0, 0);
    const boxes = avatars.group.children[0].children.filter((child) => child instanceof THREE.Mesh && child.visible);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].scale.z).toBeGreaterThan(5);
  });

  it('shows the vehicle model once it has loaded', async () => {
    const model = loaded();
    const avatars = new RemoteAvatars(noBody, () => Promise.resolve(model));
    const peers = new Map([['p1', peer('p1', 'vehicle', 'traffic')]]);
    avatars.update(peers, 0, 0);
    await settle();
    avatars.update(peers, 0, 0);
    expect(avatars.group.children[0].children).toContain(model.scene);
    expect(avatars.board.rides.get('p1')).toMatchObject({ kind: 'traffic', capacity: 4 });
    expect(() => avatars.dispose()).not.toThrow();
  });

  it('shows a bus rider as the bus model, with nobody at the wheel and no seats to claim', async () => {
    const model = loaded();
    const asked: string[] = [];
    const avatars = new RemoteAvatars(noBody, (kind) => { asked.push(kind); return Promise.resolve(model); });
    const peers = new Map([['p1', peer('p1', 'bus')]]);
    avatars.update(peers, 0, 0);
    await settle();
    avatars.update(peers, 0, 0);
    expect(asked).toEqual(['bus']);
    expect(avatars.group.children[0].children).toContain(model.scene);
    expect(avatars.board.rides.has('p1')).toBe(false);
  });

  it('asks for the ambient car model the peer is in', () => {
    const asked: Array<[string, number | null]> = [];
    const avatars = new RemoteAvatars(noBody, (kind, variant) => { asked.push([kind, variant]); return Promise.resolve(null); });
    avatars.update(new Map([['p1', { ...peer('p1', 'vehicle', 'traffic'), variant: 3 }]]), 0, 0);
    expect(asked).toEqual([['traffic', 3]]);
  });

  it('leaves the vehicle standing where it was left when the peer is on foot', async () => {
    const model = loaded();
    const avatars = new RemoteAvatars(noBody, () => Promise.resolve(model));
    const walker = peer('p1');
    walker.parkedKind = 'traffic';
    walker.parked.push({ t: 0, x: 40, y: 1, z: 2, h: 0.5, p: 0, l: 0 });
    const peers = new Map([['p1', walker]]);
    avatars.update(peers, 0, 0);
    await settle();
    avatars.update(peers, 0, 0);
    const parkRoot = avatars.group.children[1];
    expect(parkRoot.visible).toBe(true);
    expect(parkRoot.position.x).toBe(40);
    expect(parkRoot.children).toContain(model.scene);
    walker.parkedKind = null;
    avatars.update(peers, 0, 0);
    expect(parkRoot.visible).toBe(false);
  });

  it('seats a passenger in the driver’s vehicle as it is drawn, not where the passenger last said it was', async () => {
    const avatars = new RemoteAvatars(noBody, () => Promise.resolve(loaded()));
    const driver = peer('drv', 'vehicle', 'traffic');
    const rider = peer('rdr');
    rider.buffer = new SnapshotBuffer();
    rider.buffer.push({ t: 0, x: 500, y: 0, z: 500, h: 0 });
    rider.seat = { o: 'drv', i: 1 };
    const peers = new Map([['drv', driver], ['rdr', rider]]);
    avatars.update(peers, 0, 0);
    await settle();
    avatars.update(peers, 0, 0);
    const seated = avatars.group.children.find((child) => child.name === 'remote-player-rdr')!;
    // Driver at (10, 2, -5) heading 1; seat 1 is the mirror of x = 0.4 at z = 0.2.
    const seatX = -0.4;
    const seatZ = 0.2;
    expect(seated.position.x).toBeCloseTo(10 + seatX * Math.cos(1) + seatZ * Math.sin(1));
    expect(seated.position.z).toBeCloseTo(-5 - seatX * Math.sin(1) + seatZ * Math.cos(1));
    expect(avatars.board.seats.get('rdr')).toMatchObject({ owner: 'drv', seat: 1 });
  });

  it('draws a passenger where it says it is when the vehicle it claimed is not being driven', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    const rider = peer('rdr');
    rider.seat = { o: 'ghost', i: 1 };
    avatars.update(new Map([['rdr', rider]]), 0, 0);
    expect(avatars.snapshot()[0]).toMatchObject({ x: 10, z: -5 });
  });

  it('gives a walker a solid, but not a passenger whose seat is not standing', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    const walker = peer('p1');
    const rider = peer('p2');
    rider.seat = { o: 'ghost', i: 1 };
    avatars.update(new Map([['p1', walker], ['p2', rider]]), 0, 0);
    expect(avatars.board.solids.map((solid) => [solid.id, solid.walker])).toEqual([['p1', true]]);
  });

  it('changes ride when the drawn position reaches the car, not when the state arrives', () => {
    const avatars = new RemoteAvatars(noBody, noVehicle);
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 1000, x: 0, y: 0, z: 0, h: 0, m: 'foot', k: null });
    buffer.push({ t: 1100, x: 1, y: 0, z: 0, h: 0, m: 'train', k: null });
    // The latest state says vehicle, but the moment drawn is still between the two.
    const arrived: RemotePeer = { ...peer('p1', 'train'), buffer };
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
    expect(avatars.group.children).toHaveLength(2); // the peer, and the roots its parked vehicle would stand in
  });

  it('tells neighbouring peers apart by colour', () => {
    expect(peerColor('a1').getHex()).not.toBe(peerColor('b2').getHex());
  });
});
