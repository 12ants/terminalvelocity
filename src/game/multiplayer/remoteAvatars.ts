/**
 * The other players in the room, drawn: the boxman on foot, a plain box in whatever they
 * are riding, and their name over them.
 *
 * Deliberately not the real vehicle models. Those come with physics bodies, collision
 * hulls and per-kind loaders the local player owns; a remote player only needs to be seen,
 * and a tinted box in the vehicle's footprint reads as "someone driving" from any distance
 * the city lets you see them at. Remote bodies are not in the physics world, so nothing
 * collides with them.
 */
import * as THREE from 'three';
import { loadBoxmanModel, type BoxmanModel } from '@/game/player/boxmanModel';
import type { RemotePeer } from './multiplayerClient';
import type { Snapshot } from './snapshotBuffer';
import type { RemotePlayerSnapshot } from './multiplayerDebugBridge';

/** The vehicles with a real model a peer can show. The rest (bus, train, horse, the
 * walking-pace car) are boxes: their models come with the local player's physics. */
const MODEL_KINDS = new Set(['sedan', 'helicopter', 'airplane', 'winnebago']);

/** A vehicle's scene in metres with its origin where the local player's body is, or null
 * for a kind with no model here. The materials are the template's, shared with every other
 * copy, so a peer's ride must never dispose them. Imported on demand: the loaders pull in
 * the vehicle catalog and are not needed until a peer actually drives one. */
export async function loadVehicleScene(kind: string): Promise<THREE.Object3D | null> {
  if (!MODEL_KINDS.has(kind)) return null;
  const [{ instantiateGtaVehicleScene, readGtaVehicleMetadata }, { GTA_VEHICLES }] = await Promise.all([
    import('@/game/vehicles/gtaVehicleModel'),
    import('@/game/vehicles/gtaVehicleCatalog'),
  ]);
  const scene = await instantiateGtaVehicleScene(kind as 'sedan');
  if (kind === 'winnebago') {
    const { prepareWinnebagoScene } = await import('@/game/vehicles/winnebagoModel');
    return prepareWinnebagoScene(scene).scene;
  }
  const scale = GTA_VEHICLES[kind as 'sedan'].scale;
  // The GLB carries its physics hull as opaque boxes and spheres in the scene. The local
  // vehicle hides them as it reads its metadata; a peer's copy skipped that read, so the
  // hull showed as a solid block inside the car. Unparented and untransformed, as it needs.
  readGtaVehicleMetadata(scene, scale);
  scene.scale.setScalar(scale);
  const holder = new THREE.Group();
  holder.add(scene);
  return holder;
}

/** Box size (width, height, length), metres, of what a peer rides, by PlayerMode and,
 * in mode 'vehicle', by kind. */
const RIDE_BOXES: Record<string, [number, number, number]> = {
  car: [1.8, 1.4, 4.2],
  bus: [2.55, 3.2, 12],
  horse: [0.7, 1.7, 2.2],
  train: [3, 3.8, 20],
  sedan: [1.8, 1.4, 4.2],
  winnebago: [2.5, 3.2, 8],
  helicopter: [2.4, 2.8, 9],
  airplane: [10, 2.4, 8],
  traffic: [1.8, 1.4, 4.2],
};
const FOOT_MODES = new Set(['foot', 'blob']);
/** Below this a walker idles; above it runs, and sprints past the second. m/s. */
const RUN_SPEED = 0.6;
const SPRINT_SPEED = 5.5;
const LABEL_LIFT = 0.45;

/** A colour per peer, spread round the wheel by the golden angle so neighbours in join
 * order never look alike. */
export function peerColor(id: string): THREE.Color {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return new THREE.Color().setHSL((hash * 0.618034) % 1, 0.7, 0.55);
}

function rideBoxFor(mode: string, kind: string | null): [number, number, number] | null {
  if (FOOT_MODES.has(mode)) return null;
  return (mode === 'vehicle' && kind ? RIDE_BOXES[kind] : RIDE_BOXES[mode]) ?? RIDE_BOXES.car;
}

function createLabel(name: string, color: THREE.Color): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  if (context) {
    context.font = 'bold 30px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const width = Math.min(248, context.measureText(name).width + 28);
    context.fillStyle = 'rgba(10, 12, 16, 0.72)';
    context.beginPath();
    context.roundRect((256 - width) / 2, 10, width, 44, 12);
    context.fill();
    context.fillStyle = `#${color.getHexString()}`;
    context.fillText(name, 128, 33, 232);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Through walls on purpose: a friend's name is how you find them in a city of buildings,
  // and the tag is small enough not to read as an x-ray.
  const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true, sizeAttenuation: false });
  const sprite = new THREE.Sprite(material);
  // Without size attenuation the scale is in view-height units at unit distance: about a
  // fourteenth of the screen tall, readable at any range, even at the retro look's 448 lines.
  sprite.scale.set(0.34, 0.085, 1);
  sprite.renderOrder = 10;
  return sprite;
}

interface Avatar {
  id: string;
  root: THREE.Group;
  label: THREE.Sprite;
  name: string;
  color: THREE.Color;
  /** The placeholder pill, swapped for the boxman once it loads. */
  pill: THREE.Mesh;
  boxman: BoxmanModel | null;
  ride: THREE.Object3D | null;
  /** Whether `ride` is a box this avatar made (and must dispose), not a shared model. */
  rideOwned: boolean;
  rideKey: string | null;
  /** Vehicle models by kind, once loaded (null: none for it, or it failed). */
  models: Map<string, THREE.Object3D | null>;
  /** Last drawn spot, for the walker's pace. */
  lastX: number;
  lastZ: number;
  disposed: boolean;
}

const PILL_GEOMETRY = new THREE.CapsuleGeometry(0.3, 1.15, 4, 10).translate(0, 0.875, 0);
const BOX_GEOMETRY = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);

export class RemoteAvatars {
  readonly group = new THREE.Group();
  private readonly avatars = new Map<string, Avatar>();
  private readonly sample: Omit<Snapshot, 't'> = { x: 0, y: 0, z: 0, h: 0 };

  constructor(
    private readonly loadBody: () => Promise<BoxmanModel> = () => loadBoxmanModel(),
    private readonly loadVehicle: (kind: string) => Promise<THREE.Object3D | null> = loadVehicleScene,
  ) {
    this.group.name = 'remote-players';
  }

  get count(): number {
    return this.avatars.size;
  }

  /** Brings the scene in line with `peers` and draws each at local time `now`. */
  update(peers: ReadonlyMap<string, RemotePeer>, now: number, dt: number): void {
    for (const [id, avatar] of this.avatars) {
      if (!peers.has(id)) this.remove(avatar);
    }
    for (const peer of peers.values()) {
      const avatar = this.avatars.get(peer.id) ?? this.add(peer);
      if (avatar.name !== peer.name) this.rename(avatar, peer.name);
      if (!peer.buffer.sampleAt(now, this.sample)) {
        avatar.root.visible = false;
        continue;
      }
      avatar.root.visible = true;
      this.place(avatar, peer, dt);
    }
  }

  /** Where each peer is drawn, for the debug bridge. */
  snapshot(): RemotePlayerSnapshot[] {
    return [...this.avatars.values()].map(({ id, name, root }) => ({
      id, name, visible: root.visible, x: root.position.x, y: root.position.y, z: root.position.z,
    }));
  }

  dispose(): void {
    for (const avatar of this.avatars.values()) this.remove(avatar);
    this.group.removeFromParent();
  }

  private add(peer: RemotePeer): Avatar {
    const color = peerColor(peer.id);
    const root = new THREE.Group();
    root.name = `remote-player-${peer.id}`;
    const pill = new THREE.Mesh(PILL_GEOMETRY, new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
    pill.castShadow = true;
    root.add(pill);
    const label = createLabel(peer.name, color);
    root.add(label);
    this.group.add(root);
    const avatar: Avatar = {
      id: peer.id, root, label, name: peer.name, color, pill, boxman: null, ride: null, rideOwned: false, rideKey: null, models: new Map(),
      lastX: NaN, lastZ: NaN, disposed: false,
    };
    this.avatars.set(peer.id, avatar);
    this.loadBody().then((boxman) => {
      if (avatar.disposed) {
        boxman.dispose();
        return;
      }
      avatar.boxman = boxman;
      avatar.root.add(boxman.group);
      avatar.pill.visible = false;
    }, () => {
      // The pill stays: a peer drawn as a capsule is still a peer you can see.
    });
    return avatar;
  }

  private rename(avatar: Avatar, name: string): void {
    avatar.label.material.map?.dispose();
    avatar.label.material.dispose();
    avatar.root.remove(avatar.label);
    avatar.label = createLabel(name, avatar.color);
    avatar.root.add(avatar.label);
    avatar.name = name;
  }

  private remove(avatar: Avatar): void {
    avatar.disposed = true;
    this.avatars.delete(avatar.id);
    avatar.root.removeFromParent();
    avatar.label.material.map?.dispose();
    avatar.label.material.dispose();
    (avatar.pill.material as THREE.Material).dispose();
    if (avatar.ride && avatar.rideOwned) ((avatar.ride as THREE.Mesh).material as THREE.Material).dispose();
    avatar.boxman?.dispose();
  }

  /** Starts loading a peer's vehicle model once; the box stands in until it arrives. */
  private requestModel(avatar: Avatar, kind: string): void {
    avatar.models.set(kind, null);
    this.loadVehicle(kind).then((model) => {
      if (avatar.disposed || !model) return;
      model.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) node.castShadow = true;
      });
      avatar.models.set(kind, model);
    }, () => {
      // The box stays: a peer drawn as one is still a peer you can see.
    });
  }

  private place(avatar: Avatar, peer: RemotePeer, dt: number): void {
    const { x, y, z, h } = this.sample;
    avatar.root.position.set(x, y, z);
    avatar.root.rotation.set(0, h, 0);

    // The mode that goes with the position drawn, not the latest one received: the avatar
    // changes ride when the peer gets there, not 300 ms before.
    const mode = this.sample.m ?? peer.mode;
    const kind = this.sample.m === undefined ? peer.kind : this.sample.k ?? null;
    const box = rideBoxFor(mode, kind);
    const modelKind = mode === 'vehicle' && kind && MODEL_KINDS.has(kind) ? kind : null;
    if (modelKind && !avatar.models.has(modelKind)) this.requestModel(avatar, modelKind);
    const model = modelKind ? avatar.models.get(modelKind) ?? null : null;
    const rideKey = box ? (model ? `model:${modelKind}` : box.join('x')) : null;
    if (rideKey !== avatar.rideKey) {
      if (avatar.ride) {
        avatar.root.remove(avatar.ride);
        if (avatar.rideOwned) ((avatar.ride as THREE.Mesh).material as THREE.Material).dispose();
        avatar.ride = null;
        avatar.rideOwned = false;
      }
      if (box && model) {
        avatar.root.add(model);
        avatar.ride = model;
      } else if (box) {
        const ride = new THREE.Mesh(BOX_GEOMETRY, new THREE.MeshStandardMaterial({ color: avatar.color, roughness: 0.4, metalness: 0.2 }));
        ride.scale.set(box[0], box[1], box[2]);
        ride.castShadow = true;
        avatar.root.add(ride);
        avatar.ride = ride;
        avatar.rideOwned = true;
      }
      avatar.rideKey = rideKey;
    }
    const onFoot = box === null;
    avatar.pill.visible = onFoot && !avatar.boxman;
    if (avatar.boxman) avatar.boxman.group.visible = onFoot;
    avatar.label.position.y = (box ? box[1] : 1.75) + LABEL_LIFT;

    if (avatar.boxman && onFoot) {
      const speed = dt > 0 && Number.isFinite(avatar.lastX) ? Math.hypot(x - avatar.lastX, z - avatar.lastZ) / dt : 0;
      if (speed > SPRINT_SPEED) avatar.boxman.play('sprint', 1);
      else if (speed > RUN_SPEED) avatar.boxman.play('run', Math.min(1.2, Math.max(0.5, speed / 4)));
      else avatar.boxman.play('idle', 1);
      avatar.boxman.update(dt);
    }
    avatar.lastX = x;
    avatar.lastZ = z;
  }
}
