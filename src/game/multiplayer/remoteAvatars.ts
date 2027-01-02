/**
 * The other players in the room, drawn: the body they chose on foot, their real vehicle when they
 * drive one, their name over them, and their vehicle left standing when they get out.
 *
 * A vehicle is its own thing here, not a part of its driver: it is drawn from the driver's
 * body while they are in it, from the state's `c` (their parked vehicle) when they are not,
 * and it carries passengers, each drawn seated in it from the seat they claimed. The
 * solid placeholder boxes a vehicle used to be drawn as are gone for everything that has a
 * model: until the model loads nothing is drawn, rather than a block that never matched.
 * Only the train and the horse (no model a peer can load) still show a box.
 */
import * as THREE from 'three';
import { loadBoxmanModel, type BoxmanModel } from '@/game/player/boxmanModel';
import { CHARACTERS, DEFAULT_CHARACTER, type CharacterId } from '@/game/player/characterCatalog';
import { BUS_DIMENSIONS, BUS_SCALE } from '@/game/vehicles/busGeometry';
import { GTA_VEHICLES } from '@/game/vehicles/gtaVehicleCatalog';
import { boatOfVariant } from '@/game/vehicles/boatCatalog';
import { boatMetadata, createBoatScene } from '@/game/vehicles/boatModel';
import { instantiateGtaVehicleScene, readGtaVehicleMetadata, type FileVehicleKind, type Footwell } from '@/game/vehicles/gtaVehicleModel';
import { instantiateTrafficScene, prepareTrafficModel, trafficOfVariant } from '@/game/vehicles/trafficVehicles';
import { attachGtaVehicleLights, type GtaVehicleLights } from '@/game/vehicles/vehicleLightRig';
import { prepareRvScene, RV_LENGTH } from '@/game/vehicles/rvModel';
import type { RemotePeer } from './multiplayerClient';
import type { SeatClaim } from './protocol';
import type { Snapshot } from './snapshotBuffer';
import type { RemotePlayerSnapshot } from './multiplayerDebugBridge';
import { seatCapacity, seatPosition, standingClaims, type SeatClaimOf, type SeatPoint } from './vehicleSeats';

/** The vehicles with a real model a peer can show. The rest (train, horse, the walking-pace
 * car) are boxes: their models come with the local player's physics. */
const MODEL_KINDS = new Set(['bus', 'helicopter', 'airplane', 'rv', 'traffic', 'boat']);

/** A vehicle's scene in metres with its origin where the local player's body is, and where
 * its driver sits in that frame. */
export interface LoadedVehicle {
  scene: THREE.Object3D;
  driver: SeatPoint;
  /** Metres, for sizing the seats of an ambient car. */
  length: number;
  lights?: GtaVehicleLights;
}

const FALLBACK_DRIVER: SeatPoint = { x: 0.4, y: 0.7, z: 0.2 };

function driverOf(metadata: { seats: Array<{ driver: boolean; position: THREE.Vector3; footwell?: Footwell }> }): SeatPoint {
  const seat = metadata.seats.find((candidate) => candidate.driver) ?? metadata.seats[0];
  return seat ? { x: seat.position.x, y: seat.position.y, z: seat.position.z, footwell: seat.footwell } : FALLBACK_DRIVER;
}

/** The length of the ambient car or the boat a ride's `variant` names, for its seat count. */
function variantLength(kind: string | null, variant: number | null): number | undefined {
  if (kind === 'boat') return boatOfVariant(variant).model?.length;
  return kind === 'traffic' ? trafficOfVariant(variant).model?.length ?? 4.2 : undefined;
}

/** How many people the vehicle a ride shows carries. */
function rideCapacity(kind: string | null, variant: number | null): number {
  return seatCapacity(kind, variantLength(kind, variant));
}

/** The scene for a vehicle kind (and, for the ambient cars, which model), or null for a
 * kind with no model here. The materials are the template's, shared with every other copy,
 * so a peer's ride must never dispose them. */
export async function loadVehicleScene(kind: string, variant: number | null = null): Promise<LoadedVehicle | null> {
  if (!MODEL_KINDS.has(kind)) return null;
  if (kind === 'bus') {
    // The bus a ride is taken on: the garage's model, which stands in that bus's own frame.
    const holder = new THREE.Group();
    holder.add(await instantiateTrafficScene({ file: 'bus_sl_red.glb', label: 'SL bus', length: BUS_DIMENSIONS.length }));
    holder.children[0].scale.setScalar(BUS_SCALE);
    return { scene: holder, driver: FALLBACK_DRIVER, length: BUS_DIMENSIONS.length * BUS_SCALE };
  }
  if (kind === 'traffic') {
    const { model, paint } = trafficOfVariant(variant);
    if (!model) return null;
    const prepared = prepareTrafficModel(await instantiateTrafficScene(model, paint), model);
    const holder = new THREE.Group();
    holder.add(prepared.scene);
    const lights = attachGtaVehicleLights(holder, 'traffic', prepared.metadata, true);
    return { scene: holder, driver: driverOf(prepared.metadata), length: model.length, lights };
  }
  if (kind === 'boat') {
    const { model, paint } = boatOfVariant(variant);
    if (!model) return null;
    const metadata = boatMetadata(model);
    const holder = new THREE.Group();
    holder.add(createBoatScene(model, paint));
    return { scene: holder, driver: driverOf(metadata), length: model.length, lights: attachGtaVehicleLights(holder, 'boat', metadata, true) };
  }
  const gtaKind = kind as FileVehicleKind;
  const scene = await instantiateGtaVehicleScene(gtaKind);
  if (kind === 'rv') {
    const prepared = prepareRvScene(scene);
    const lights = attachGtaVehicleLights(prepared.scene, 'rv', prepared.metadata, true);
    return { scene: prepared.scene, driver: driverOf(prepared.metadata), length: RV_LENGTH, lights };
  }
  const scale = GTA_VEHICLES[gtaKind].scale;
  // The GLB carries its physics hull as opaque boxes and spheres in the scene. The local
  // vehicle hides them as it reads its metadata; a peer's copy skipped that read, so the
  // hull showed as a solid block inside the car. Unparented and untransformed, as it needs.
  const metadata = readGtaVehicleMetadata(scene, scale, GTA_VEHICLES[gtaKind].footwell);
  scene.scale.setScalar(scale);
  const holder = new THREE.Group();
  holder.add(scene);
  const lights = attachGtaVehicleLights(holder, gtaKind, metadata, true);
  return { scene: holder, driver: driverOf(metadata), length: 4.2, lights };
}

/** Box size (width, height, length), metres, of what a peer rides, by PlayerMode and,
 * in mode 'vehicle', by kind. */
const RIDE_BOXES: Record<string, [number, number, number]> = {
  car: [1.8, 1.4, 4.2],
  bus: [2.55, 3.2, 12],
  horse: [0.7, 1.7, 2.2],
  train: [3, 3.8, 20],
  rv: [2.6, 3.2, 9.6],
  helicopter: [2.4, 2.8, 9],
  airplane: [10, 2.4, 8],
  traffic: [1.8, 1.4, 4.2],
  boat: [2.1, 1, 5.5],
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

function rideBoxFor(mode: string, kind: string | null, variant: number | null = null): [number, number, number] | null {
  if (FOOT_MODES.has(mode)) return null;
  // A library model is as long as its entry says: a spawned bus is no saloon-sized box,
  // which other pages would run into only in its middle.
  if (mode === 'vehicle' && kind === 'traffic') return libraryBox(variant);
  if (mode === 'vehicle' && kind === 'boat') {
    const { model } = boatOfVariant(variant);
    if (model) return [model.beam, model.freeboard + model.draft, model.length];
  }
  return (mode === 'vehicle' && kind ? RIDE_BOXES[kind] : RIDE_BOXES[mode]) ?? RIDE_BOXES.car;
}

/** A box the size of library model `variant`: its length, with a bus's or a motorhome's
 * width and height once it is long enough to be one. */
function libraryBox(variant: number | null): [number, number, number] {
  const length = trafficOfVariant(variant).model?.length ?? RIDE_BOXES.traffic[2];
  if (length >= 8) return [RIDE_BOXES.bus[0], RIDE_BOXES.bus[1], length];
  if (length >= 5) return [2, 2.4, length];
  return [RIDE_BOXES.traffic[0], RIDE_BOXES.traffic[1], length];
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

/** Where a vehicle someone drives is this frame, as far as seats are concerned. */
export interface RidePose {
  /** The driver's id. */
  owner: string;
  name: string;
  kind: string;
  variant: number | null;
  x: number; y: number; z: number;
  h: number; p: number; l: number;
  driver: SeatPoint;
  capacity: number;
}

/** The part of this page's own player the avatars need: who is on the page, the vehicle it
 * drives (so peers riding in it can be drawn in it) and the seat it rides in. */
export interface LocalSeating {
  id: string;
  ride: RidePose | null;
  seat: SeatClaim | null;
}

/** Something of a peer's the local world is solid by this frame, as drawn: a driven or parked
 * vehicle, or a walker. A box of `w` x `hgt` x `len` metres on the ground at (x, y, z). */
export interface PeerSolid {
  /** The peer's id, with `:parked` for the vehicle it left. */
  id: string;
  /** The peer's id on its own: whom a shot at this solid hits. */
  peer: string;
  walker: boolean;
  x: number; y: number; z: number;
  h: number; p: number; l: number;
  w: number; hgt: number; len: number;
}

/** What the runtime reads back each frame: every driven vehicle, who holds which seat, and
 * what is solid. */
export interface RideBoard {
  rides: Map<string, RidePose>;
  seats: Map<string, SeatClaimOf>;
  solids: PeerSolid[];
}

/** Where seat `index` of a ride is in the world, which is where its sitter is drawn. The
 * runtime seats the local player by the same call, so every page agrees on the seat. */
export function seatWorldPosition(ride: RidePose, index: number, out: { x: number; y: number; z: number }) {
  EULER.set(ride.p, ride.h, ride.l, 'YXZ');
  const seat = seatPosition(ride.driver, index);
  OFFSET.set(seat.x, seat.y, seat.z).applyEuler(EULER);
  out.x = ride.x + OFFSET.x;
  out.y = ride.y + OFFSET.y;
  out.z = ride.z + OFFSET.z;
  return out;
}

const WALKER_BOX: [number, number, number] = [0.6, 1.7, 0.6];

/** A vehicle drawn for an avatar: the loaded model, or a box for the kinds with none. */
interface Slot {
  parent: THREE.Object3D;
  node: THREE.Object3D | null;
  key: string | null;
  boxOwned: boolean;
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
  /** The body last asked for: a load that lands after another choice is thrown away. */
  character: CharacterId | null;
  /** The vehicle the body is in; a child of `root`, so it moves with the sample. */
  drive: Slot;
  /** The vehicle left standing; its own root, at its own pose. */
  park: Slot;
  parkRoot: THREE.Group;
  /** Vehicle models by `kind#variant`, once loaded (null: none for it, or it failed). */
  models: Map<string, LoadedVehicle | null>;
  /** Last drawn spot, for the walker's pace. */
  lastX: number;
  lastZ: number;
  disposed: boolean;
}

const PILL_GEOMETRY = new THREE.CapsuleGeometry(0.3, 1.15, 4, 10).translate(0, 0.875, 0);
const BOX_GEOMETRY = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const EULER = new THREE.Euler(0, 0, 0, 'YXZ');
const OFFSET = new THREE.Vector3();

function modelKey(kind: string, variant: number | null): string {
  return kind === 'traffic' ? `traffic#${variant ?? 0}` : kind;
}

/** Sits `body`, placed at a seat as high as `seat`, for this frame. */
function sit(body: BoxmanModel, clip: 'driving' | 'sitting', seat: SeatPoint, dt: number): void {
  body.setGrounded(false);
  body.play(clip, 1);
  body.update(dt);
  if (seat.footwell) body.tuckLegs(seat.footwell, seat.y, 1);
}

export class RemoteAvatars {
  readonly group = new THREE.Group();
  /** Rewritten every update: what the runtime boards from and collides with. */
  readonly board: RideBoard = { rides: new Map(), seats: new Map(), solids: [] };
  private readonly avatars = new Map<string, Avatar>();
  private readonly sample: Omit<Snapshot, 't'> = { x: 0, y: 0, z: 0, h: 0 };

  constructor(
    private readonly loadBody: (character: CharacterId) => Promise<BoxmanModel> = (character) => loadBoxmanModel(CHARACTERS[character].url),
    private readonly loadVehicle: (kind: string, variant: number | null) => Promise<LoadedVehicle | null> = loadVehicleScene,
  ) {
    this.group.name = 'remote-players';
  }

  get count(): number {
    return this.avatars.size;
  }

  /** Brings the scene in line with `peers` and draws each at local time `now`. */
  update(peers: ReadonlyMap<string, RemotePeer>, now: number, dt: number, local: LocalSeating | null = null): void {
    for (const [id, avatar] of this.avatars) {
      if (!peers.has(id)) this.remove(avatar);
    }
    const { rides, seats, solids } = this.board;
    rides.clear();
    solids.length = 0;
    if (local?.ride) rides.set(local.id, local.ride);
    const passengers: Array<{ avatar: Avatar; peer: RemotePeer }> = [];
    for (const peer of peers.values()) {
      const avatar = this.avatars.get(peer.id) ?? this.add(peer);
      if (avatar.name !== peer.name) this.rename(avatar, peer.name);
      const sampled = peer.buffer.sampleAt(now, this.sample);
      if (!sampled) {
        avatar.root.visible = false;
        avatar.parkRoot.visible = false;
        continue;
      }
      // Not before the first state, which is what says who they are: a body fetched on the
      // way in would be the default, then thrown away.
      const character = peer.character ?? DEFAULT_CHARACTER;
      if (avatar.character !== character) this.wear(avatar, character);
      avatar.root.visible = true;
      this.drawParked(avatar, peer, now);
      if (peer.seat) {
        passengers.push({ avatar, peer });
        continue;
      }
      this.place(avatar, peer, dt);
    }

    // Who holds which seat, the same on every page (vehicleSeats.standingClaims). A claim
    // on a vehicle nobody is driving stands for nothing: its passenger is drawn where its
    // own state puts it, which is where it got out.
    const claims: SeatClaimOf[] = [];
    for (const { peer } of passengers) if (peer.seat) claims.push({ id: peer.id, owner: peer.seat.o, seat: peer.seat.i });
    if (local?.seat) claims.push({ id: local.id, owner: local.seat.o, seat: local.seat.i });
    const standing = standingClaims(claims, (owner) => rides.get(owner)?.capacity ?? 1);
    seats.clear();
    for (const [id, claim] of standing) seats.set(id, claim);

    for (const { avatar, peer } of passengers) {
      const claim = standing.get(peer.id);
      const ride = claim ? rides.get(claim.owner) : undefined;
      if (claim && ride) this.placeSeated(avatar, ride, claim.seat, dt);
      else {
        // The shared sample is the last peer's by now: this one's own again.
        peer.buffer.sampleAt(now, this.sample);
        this.place(avatar, peer, dt, true);
      }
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
    const parkRoot = new THREE.Group();
    parkRoot.name = `remote-vehicle-${peer.id}`;
    parkRoot.visible = false;
    this.group.add(root, parkRoot);
    const avatar: Avatar = {
      id: peer.id, root, label, name: peer.name, color, pill, boxman: null, character: null,
      drive: { parent: root, node: null, key: null, boxOwned: false },
      park: { parent: parkRoot, node: null, key: null, boxOwned: false },
      parkRoot, models: new Map(),
      lastX: NaN, lastZ: NaN, disposed: false,
    };
    this.avatars.set(peer.id, avatar);
    return avatar;
  }

  /** Puts `character` on the avatar; what it wears stays on until the new body is here. */
  private wear(avatar: Avatar, character: CharacterId): void {
    avatar.character = character;
    this.loadBody(character).then((boxman) => {
      if (avatar.disposed || avatar.character !== character) {
        boxman.dispose();
        return;
      }
      if (avatar.boxman) {
        avatar.boxman.group.removeFromParent();
        avatar.boxman.dispose();
      }
      avatar.boxman = boxman;
      avatar.root.add(boxman.group);
      avatar.pill.visible = false;
    }, () => {
      // The pill, or the last body, stays: a peer drawn as either is still one you can see.
    });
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
    avatar.parkRoot.removeFromParent();
    avatar.label.material.map?.dispose();
    avatar.label.material.dispose();
    (avatar.pill.material as THREE.Material).dispose();
    for (const slot of [avatar.drive, avatar.park]) this.clearSlot(slot);
    for (const loaded of avatar.models.values()) loaded?.lights?.dispose();
    avatar.models.clear();
    avatar.boxman?.dispose();
  }

  /** Starts loading a vehicle model once per avatar; nothing is drawn until it arrives. */
  private modelFor(avatar: Avatar, slot: Slot, kind: string, variant: number | null): LoadedVehicle | null {
    // Per slot: one scene can be under one parent, and a vehicle can be in both slots for
    // the moment a driver gets out.
    const key = `${slot === avatar.drive ? 'drive' : 'park'}:${modelKey(kind, variant)}`;
    if (avatar.models.has(key)) return avatar.models.get(key) ?? null;
    avatar.models.set(key, null);
    this.loadVehicle(kind, variant).then((model) => {
      if (avatar.disposed || !model) return;
      model.scene.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) node.castShadow = true;
      });
      avatar.models.set(key, model);
    }, () => {
      // Nothing is drawn: a peer whose vehicle will not load is still a peer you can see.
    });
    return null;
  }

  private clearSlot(slot: Slot): void {
    if (slot.node) {
      slot.node.removeFromParent();
      if (slot.boxOwned) ((slot.node as THREE.Mesh).material as THREE.Material).dispose();
    }
    slot.node = null;
    slot.key = null;
    slot.boxOwned = false;
  }

  /** Puts `kind` in `slot` and tips it by `pitch`/`roll`: the model once loaded, nothing
   * while it loads, a box for a ride with no model at all. Returns the model, if any. */
  private fillSlot(
    avatar: Avatar, slot: Slot, mode: string, kind: string | null, variant: number | null, pitch: number, roll: number,
  ): LoadedVehicle | null {
    const box = rideBoxFor(mode, kind, variant);
    const shown = mode === 'bus' ? mode : mode === 'vehicle' ? kind : null;
    const modelKind = shown && MODEL_KINDS.has(shown) ? shown : null;
    const model = modelKind ? this.modelFor(avatar, slot, modelKind, variant) : null;
    const key = !box ? null : modelKind ? (model ? `model:${modelKey(modelKind, variant)}` : 'loading') : box.join('x');
    if (key !== slot.key) {
      this.clearSlot(slot);
      if (model) {
        slot.parent.add(model.scene);
        slot.node = model.scene;
      } else if (box && !modelKind) {
        const ride = new THREE.Mesh(BOX_GEOMETRY, new THREE.MeshStandardMaterial({ color: avatar.color, roughness: 0.4, metalness: 0.2 }));
        ride.scale.set(box[0], box[1], box[2]);
        ride.castShadow = true;
        slot.parent.add(ride);
        slot.node = ride;
        slot.boxOwned = true;
      }
      slot.key = key;
    }
    // Under the yaw of the parent: the pose is yaw, then pitch, then roll (YXZ).
    slot.node?.rotation.set(pitch, 0, roll);
    return model;
  }

  /** Their vehicle, standing where they left it. */
  private drawParked(avatar: Avatar, peer: RemotePeer, now: number): void {
    if (!peer.parkedKind || !peer.parked.sampleAt(now, this.parkSample)) {
      avatar.parkRoot.visible = false;
      this.clearSlot(avatar.park);
      return;
    }
    const { x, y, z, h, p = 0, l = 0 } = this.parkSample;
    avatar.parkRoot.visible = true;
    avatar.parkRoot.position.set(x, y, z);
    avatar.parkRoot.rotation.set(0, h, 0);
    this.fillSlot(avatar, avatar.park, 'vehicle', peer.parkedKind, peer.parkedVariant, p, l);
    const [w, hgt, len] = rideBoxFor('vehicle', peer.parkedKind, peer.parkedVariant) ?? RIDE_BOXES.car;
    this.board.solids.push({ id: `${avatar.id}:parked`, peer: avatar.id, walker: false, x, y, z, h, p, l, w, hgt, len });
  }

  private readonly parkSample: Omit<Snapshot, 't'> = { x: 0, y: 0, z: 0, h: 0 };

  private place(avatar: Avatar, peer: RemotePeer, dt: number, fromPassenger = false): void {
    const { x, y, z, h } = this.sample;
    avatar.root.position.set(x, y, z);
    avatar.root.rotation.set(0, h, 0);

    // The mode that goes with the position drawn, not the latest one received: the avatar
    // changes ride when the peer gets there, not 300 ms before.
    const mode = fromPassenger ? 'foot' : this.sample.m ?? peer.mode;
    const kind = this.sample.m === undefined ? peer.kind : this.sample.k ?? null;
    const variant = this.sample.m === undefined ? peer.variant : this.sample.v ?? null;
    const box = rideBoxFor(mode, kind, variant);
    const drawn = this.fillSlot(avatar, avatar.drive, mode, kind, variant, this.sample.p ?? 0, this.sample.l ?? 0);
    // The bus drives itself: its rider is not at the wheel, and has no seats to give.
    const model = mode === 'bus' ? null : drawn;
    if (model && box) {
      this.board.rides.set(avatar.id, {
        owner: avatar.id, name: avatar.name, kind: kind!, variant, x, y, z, h,
        p: this.sample.p ?? 0, l: this.sample.l ?? 0, driver: model.driver, capacity: rideCapacity(kind, variant),
      });
    }
    const onFoot = box === null;
    const [w, hgt, len] = box ?? WALKER_BOX;
    // A passenger whose seat is not standing is drawn here as a walker, but is in a car on its own
    // page: a solid there would be a box inside the driver's real vehicle.
    if (!peer.seat) this.board.solids.push({
      id: avatar.id, peer: avatar.id, walker: onFoot, x, y, z, h: this.sample.h, p: this.sample.p ?? 0, l: this.sample.l ?? 0, w, hgt, len,
    });
    // A driver in a modelled vehicle sits in it, at the wheel; in a box there is nobody to see.
    const seated = !onFoot && !!model;
    avatar.pill.visible = onFoot && !avatar.boxman;
    if (avatar.boxman) {
      avatar.boxman.group.visible = onFoot || seated;
      avatar.boxman.group.position.set(0, 0, 0);
      if (seated) {
        const { driver } = model!;
        const { group } = avatar.boxman;
        group.rotation.set(this.sample.p ?? 0, 0, this.sample.l ?? 0);
        // The seat tips with the vehicle: an RV's is three metres ahead of its middle, and on a
        // slope its driver was left half a metre over or under it.
        group.position.set(driver.x, driver.y, driver.z).applyEuler(group.rotation);
        sit(avatar.boxman, 'driving', driver, dt);
      } else {
        avatar.boxman.group.rotation.set(0, 0, 0);
        avatar.boxman.setGrounded(true);
      }
    }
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

  /** A passenger, sat in seat `index` of `ride`'s vehicle as it is drawn this frame. */
  private placeSeated(avatar: Avatar, ride: RidePose, index: number, dt: number): void {
    seatWorldPosition(ride, index, avatar.root.position);
    avatar.root.rotation.set(ride.p, ride.h, ride.l, 'YXZ');
    this.clearSlot(avatar.drive);
    avatar.pill.visible = !avatar.boxman;
    if (avatar.boxman) {
      avatar.boxman.group.visible = true;
      avatar.boxman.group.position.set(0, 0, 0);
      avatar.boxman.group.rotation.set(0, 0, 0);
      sit(avatar.boxman, 'sitting', ride.driver, dt);
    }
    avatar.label.position.y = 1.75 + LABEL_LIFT;
    avatar.lastX = NaN;
    avatar.lastZ = NaN;
  }
}
