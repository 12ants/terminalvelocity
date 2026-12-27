/**
 * Loading gta11's vehicle GLBs and reading the Sketchbook metadata baked into them.
 *
 * Sketchbook marks nodes with glTF extras (`userData.data`): `wheel` (with `steering`),
 * `rotor`, `aileron` (with `side`), `elevator`, `rudder`, and `collision` (with `shape`
 * box or sphere, sized by the node's scale). gta11 turns the collision nodes into Cannon
 * shapes; here they become colliders for this game's own rigid body, and are hidden just
 * as Sketchbook hides them. Everything is converted to metres on the way out, so nothing
 * downstream knows the asset was authored at another scale.
 */
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { gltfLoader } from '@/game/gltfLoaders';
import { box, collider, sphere, type Collider } from '@/physics/types';
import { rainedOn } from '@/world/render/shaderLighting';
import type { GtaVehicleKind } from './gtaVehicleCatalog';

interface GtaWheelNode {
  node: THREE.Object3D;
  /** Hub position in the body frame, metres. */
  position: THREE.Vector3;
  steered: boolean;
  /** The tyre's radius, metres, where the model says; its kind's own otherwise. */
  radius?: number;
}

export type GtaLampRole = 'head' | 'tail' | 'reverse';

/** Lenses the model draws itself: one mesh for the pair, lit by vehicleLightRig.ts. */
export interface GtaLampNode {
  mesh: THREE.Mesh;
  role: GtaLampRole;
}

export interface GtaEntrance {
  name: string;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

export interface GtaDoor {
  node: THREE.Object3D;
  closedRotation: THREE.Quaternion;
  side: number;
}

export interface GtaSeat extends GtaEntrance {
  driver: boolean;
  entrances: GtaEntrance[];
  door: GtaDoor | null;
}

export interface GtaVehicleMetadata {
  seats: GtaSeat[];
  /** The collision hull in the body frame, metres. The body frame is the GLB's origin. */
  colliders: Collider[];
  wheels: GtaWheelNode[];
  /** The model's own lamp lenses. Absent or empty, lenses are placed on its bounding box. */
  lamps?: GtaLampNode[];
  /** Where a boat carries its lamps, the port one of each pair: its box is no guide, being
   * widest where the fenders hang and longest where the stem is a point. */
  lampSpots?: { head: THREE.Vector3; nav: THREE.Vector3 };
  rotors: THREE.Object3D[];
  leftAileron: THREE.Object3D | null;
  rightAileron: THREE.Object3D | null;
  elevators: THREE.Object3D[];
  rudder: THREE.Object3D | null;
  /** Lowest point of the hull below the origin, metres (negative when below). What a
   * wheel-less vehicle rests on. */
  hullBottom: number;
}

const _position = new THREE.Vector3();

/**
 * Reads the metadata off one instance of a vehicle scene. `scene` must be unparented and
 * untransformed, which a fresh clone is. Hides the collision nodes as it goes.
 */
export function readGtaVehicleMetadata(scene: THREE.Object3D, scale: number): GtaVehicleMetadata {
  const metadata: GtaVehicleMetadata = {
    seats: [],
    colliders: [],
    wheels: [],
    rotors: [],
    leftAileron: null,
    rightAileron: null,
    elevators: [],
    rudder: null,
    hullBottom: 0,
  };
  scene.updateMatrixWorld(true);
  let bottom = Number.POSITIVE_INFINITY;
  scene.traverse((node) => {
    const data = node.userData?.data;
    if (typeof data !== 'string') return;
    // Measured through the hierarchy rather than read off `position`, which is only the
    // body frame for nodes parented straight to the root.
    const at = () => scene.worldToLocal(node.getWorldPosition(_position)).multiplyScalar(scale);
    switch (data) {
      case 'seat': {
        const transform = (object: THREE.Object3D): GtaEntrance => ({
          name: object.name,
          position: scene.worldToLocal(object.getWorldPosition(new THREE.Vector3())).multiplyScalar(scale),
          quaternion: scene.getWorldQuaternion(new THREE.Quaternion()).invert()
            .multiply(object.getWorldQuaternion(new THREE.Quaternion())),
        });
        const seat = transform(node);
        const references: string[] = typeof node.userData.entry_points === 'string'
          ? node.userData.entry_points.split(';').filter(Boolean) : [];
        const entrances = references.flatMap((name) => {
          const object = scene.getObjectByName(name);
          return object ? [transform(object)] : [];
        });
        const door = typeof node.userData.door_object === 'string' ? scene.getObjectByName(node.userData.door_object) : undefined;
        metadata.seats.push({ ...seat, driver: node.userData.seat_type === 'driver', entrances,
          door: door ? { node: door, closedRotation: door.quaternion.clone(), side: seat.position.x >= 0 ? -1 : 1 } : null });
        break;
      }
      case 'collision': {
        node.visible = false;
        const offset = at().clone();
        if (node.userData.shape === 'sphere') {
          // Sketchbook sizes a sphere by its x scale alone.
          const radius = node.scale.x * scale;
          metadata.colliders.push(collider(sphere(radius), offset));
          bottom = Math.min(bottom, offset.y - radius);
        } else if (node.userData.shape === 'box') {
          // Its boxes are a unit cube scaled, so the node scale is the half-extent.
          const half = node.scale.clone().multiplyScalar(scale);
          metadata.colliders.push(collider(box(half.x, half.y, half.z), offset));
          bottom = Math.min(bottom, offset.y - half.y);
        }
        break;
      }
      case 'wheel':
        metadata.wheels.push({ node, position: at().clone(), steered: node.userData.steering === 'true',
          ...(typeof node.userData.radius === 'number' ? { radius: node.userData.radius * scale } : {}) });
        break;
      case 'lamp':
        if (node instanceof THREE.Mesh) (metadata.lamps ??= []).push({ mesh: node, role: node.userData.lamp as GtaLampRole });
        break;
      case 'rotor':
        metadata.rotors.push(node);
        break;
      case 'aileron':
        if (node.userData.side === 'left') metadata.leftAileron = node;
        else metadata.rightAileron = node;
        break;
      case 'elevator':
        metadata.elevators.push(node);
        break;
      case 'rudder':
        metadata.rudder = node;
        break;
      // Seats, entrances, the camera and navmesh carry no geometry this game uses.
      case 'navmesh':
        node.visible = false;
        break;
      default:
        break;
    }
  });
  metadata.hullBottom = Number.isFinite(bottom) ? bottom : 0;
  return metadata;
}

/** The kinds that come from a file: a boat is built in code (boatModel.ts). */
export type FileVehicleKind = Exclude<GtaVehicleKind, 'boat'>;

const MODEL_URLS: Record<FileVehicleKind, string> = {
  sedan: new URL('../../assets/models/gta/car.glb', import.meta.url).href,
  helicopter: new URL('../../assets/models/gta/heli.glb', import.meta.url).href,
  airplane: new URL('../../assets/models/gta/airplane.glb', import.meta.url).href,
  winnebago: new URL('../../assets/models/vehicles/winnebago.glb', import.meta.url).href,
  // The ambient cars load through trafficVehicles.ts, never here; this only satisfies the
  // record. instantiateGtaVehicleScene is never called with 'traffic'.
  traffic: new URL('../../assets/models/vehicles/car_toyota_ae86.glb', import.meta.url).href,
};

const templates = new Map<FileVehicleKind, Promise<GLTF>>();

/** The decoded GLB for `kind`, fetched once per session however many are spawned. */
function loadTemplate(kind: FileVehicleKind): Promise<GLTF> {
  let pending = templates.get(kind);
  if (!pending) {
    pending = gltfLoader().loadAsync(MODEL_URLS[kind]).then((gltf) => {
      gltf.scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        // Not the camper: its cabin is lived in, and is the same model.
        if (kind !== 'winnebago') for (const material of [object.material].flat()) rainedOn(material);
      });
      // Carried on the scene, which `clone` copies them with: the Winnebago's moving
      // parts are posed from its clip (winnebagoClipParts.ts). The gta11 GLBs have none.
      gltf.scene.animations = gltf.animations;
      return gltf;
    });
    // A failed fetch is not cached: the next spawn tries again.
    pending.catch(() => templates.delete(kind));
    templates.set(kind, pending);
  }
  return pending;
}

/** A fresh, independent copy of the vehicle's scene. Geometry and materials are shared
 * with the template and every other copy, so removing one disposes nothing. */
export async function instantiateGtaVehicleScene(kind: FileVehicleKind): Promise<THREE.Object3D> {
  const gltf = await loadTemplate(kind);
  return gltf.scene.clone(true);
}
