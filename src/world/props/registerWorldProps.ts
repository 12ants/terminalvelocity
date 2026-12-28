/**
 * Turns each batch of instanced street furniture into physics props.
 *
 * Deliberately outside the batch builders themselves. Those functions have one job — turn
 * placements into instanced geometry — and they are the most heavily exercised code in
 * threeWorld; threading a physics registry through their internals would put collision
 * concerns in the middle of every one of them. Instead each builder's output is read back
 * here, which works because their indexing is a documented, regular property of how they
 * are written: every part mesh in a batch carries the same number of instances per item,
 * laid out item-major.
 *
 * The one exception is trees, whose meshes each hold only some of them (treePartsOf), so
 * their instance indices run independently. That is reconstructed explicitly below.
 */
import * as THREE from 'three';
import { createPropRegistry, type PropEntry, type PropPieceSpec, type WorldProp } from './propRegistry';
import type { RailingBatch, RailingPart } from '@/world/roads/railingMeshes';
import { streetLightPieces } from './streetLightMeshes';
import {
  benchColliders,
  busStopColliders,
  goalColliders,
  hoopColliders,
  mailboxColliders,
  mastColliders,
  noSignColliders,
  noSignPieces,
  parkFenceColliders,
  smallFurnitureColliders,
  streetLightColliders,
  trafficSignalColliders,
  treeColliders,
  type PropKind,
} from './propProfiles';
import { box, collider, type Collider } from '@/physics/types';
import { LAMP_SHAPES, type LampPlacement } from './streetLights';
import type { MailboxPlacement } from './mailboxes';
import type { NoSignPlacement } from './noSigns';
import type { FencePlacement } from './parkFences';
import type { PitchEquipment, StandingEquipment } from '@/world/terrain/sportsPitches';
import type { BusStopPlacement } from '@/world/roads/busStops';
import { treePartsOf } from '@/world/build/geometry/treeMeshes';
import type { TreePlacement } from '@/world/terrain/vegetation';
import type { TrafficSignal } from '@/world/roads/trafficLights';
import type { WorldObject } from '@/world/types';
import { withinLocalRadius } from '@/world/geo';
import { objectYaw } from './streetFurniture';

/** Anything past this from the street layer's anchor is not given a collision frame.
 * Nothing can reach it before the layer is built again round the player anyway, and trees
 * alone run to thousands per snapshot. */
export const PROP_REGISTRATION_RADIUS = 320;

/** Anything with a place in the world. `y` is optional because most batches are planted
 * on the ground and never had one; a placement that carries it (a lamp on a bridge deck)
 * gets its collision frame at the height it is actually drawn at rather than at zero. */
type Placed = { id?: string; x: number; z: number; y?: number };

function instancedChildren(group: THREE.Object3D): THREE.InstancedMesh[] {
  return group.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh);
}

function withinRadius(item: Placed, anchorX: number, anchorZ: number): boolean {
  return withinLocalRadius(item, { x: anchorX, z: anchorZ }, PROP_REGISTRATION_RADIUS);
}

/**
 * Ids for a generated batch: the kind and where the item stands, never its index in the
 * batch. The batch is kept nearest-first from wherever the street layer was built round
 * (threeWorld.ts), and that point follows the player, so an index in the id named a
 * different lamp after each rebuild and a lamp knocked over stood up again on the next one
 * (propLayer.ts remembers poses by id). Two of a kind cannot stand on one spot, but a
 * mapped tree duplicated across a tile seam can: the later one takes a suffix.
 */
export function placedIds(kind: string) {
  const seen = new Map<string, number>();
  return (item: Placed): string => {
    const id = `${kind}:${item.x.toFixed(2)}:${item.z.toFixed(2)}`;
    const count = seen.get(id) ?? 0;
    seen.set(id, count + 1);
    return count ? `${id}:${count}` : id;
  };
}

/**
 * The common case: every mesh in `group` holds the same number of instances per item,
 * laid out item-major, so item `i` owns indices `i * perItem` upwards in each of them.
 */
function collectUniform<T extends Placed>(
  meshes: readonly THREE.InstancedMesh[],
  items: readonly T[],
  describe: (item: T, index: number) => Omit<PropEntry, 'parts'> | null,
): WorldProp[] {
  if (!meshes.length || !items.length) return [];
  // One value per mesh, not one per item per mesh: it depends only on the batch.
  const instancesPerItem = meshes.map((mesh) => Math.max(1, Math.floor(mesh.count / items.length)));
  const registry = createPropRegistry();
  for (let index = 0; index < items.length; index += 1) {
    const base = describe(items[index], index);
    if (!base) continue;
    const parts: PropEntry['parts'] = [];
    for (let meshIndex = 0; meshIndex < meshes.length; meshIndex += 1) {
      const mesh = meshes[meshIndex];
      const perItem = instancesPerItem[meshIndex];
      for (let slot = 0; slot < perItem; slot += 1) {
        const instance = index * perItem + slot;
        if (instance < mesh.count) parts.push({ mesh, index: instance, slot });
      }
    }
    if (parts.length) registry.add({ ...base, parts });
  }
  return registry.finalize();
}

/**
 * The batches that follow one layout: a fixed number of instances per placement, in
 * placement order, and a collision frame that is the same for every instance of the kind.
 * They differed only in the kind's name and its collider factory, so they are one factory
 * rather than a body each that have to be kept in step by hand.
 */
function uniformProps<T extends Placed & { yaw: number }>(
  kind: PropKind,
  colliders: (item: T) => Collider[],
  pieces?: (item: T) => PropPieceSpec[],
) {
  return (
    group: THREE.Object3D,
    items: readonly T[],
    anchorX: number,
    anchorZ: number,
  ): WorldProp[] => {
    const idOf = placedIds(kind);
    return collectUniform(instancedChildren(group), items, (item) => withinRadius(item, anchorX, anchorZ) ? {
      id: item.id ?? idOf(item),
      kind,
      x: item.x, y: item.y ?? 0, z: item.z, yaw: item.yaw,
      colliders: colliders(item),
      ...(pieces ? { pieces: pieces(item) } : {}),
    } : null);
  };
}

// A lamp's column is as tall as its style draws it: an eight-meter arm column with a
// 4.6m collision frame fell over like a much lighter post, and pivoted half way up.
export const streetLightProps = uniformProps<LampPlacement>('street-light',
  (lamp) => streetLightColliders(LAMP_SHAPES[lamp.style].poleHeight),
  (lamp) => streetLightPieces(lamp.style, lamp.facing - lamp.yaw));
export const trafficSignalProps = uniformProps<TrafficSignal>('traffic-signal', () => trafficSignalColliders());
export const mailboxProps = uniformProps<MailboxPlacement>('mailbox', mailboxColliders);
export const busStopProps = uniformProps<BusStopPlacement>('bus-stop', busStopColliders);
export const noSignProps = uniformProps<NoSignPlacement>('no-sign', noSignColliders, noSignPieces);

export const parkFenceProps = uniformProps<FencePlacement>('park-fence', (fence) => parkFenceColliders(fence.length));

/** The goals and baskets of a pitch (sportsPitches.ts), whose yaw is from +x toward +z, the other
 * way round from a prop's. Tennis nets are drawn only. */
export function pitchEquipmentProps(group: THREE.Object3D, { goals, hoops }: PitchEquipment, anchorX: number, anchorZ: number): WorldProp[] {
  const meshes = instancedChildren(group);
  const propsOf = (kind: 'goal' | 'hoop', items: readonly StandingEquipment[], colliders: (item: StandingEquipment) => Collider[]) => {
    const idOf = placedIds(kind);
    return collectUniform(
      meshes.filter((mesh) => mesh.name.startsWith(`world:pitch-props:${kind}`)),
      items,
      (item) => withinRadius(item, anchorX, anchorZ)
        ? { id: idOf(item), kind, x: item.x, y: item.y, z: item.z, yaw: -item.yaw, colliders: colliders(item) }
        : null,
    );
  };
  return [...propsOf('goal', goals, (goal) => goalColliders(goal.width)), ...propsOf('hoop', hoops, hoopColliders)];
}

export function treeProps(
  group: THREE.Object3D,
  trees: readonly TreePlacement[],
  anchorX: number,
  anchorZ: number,
): WorldProp[] {
  const meshes = new Map(instancedChildren(group).map((mesh) => [mesh.name, mesh]));
  /** How far each batch has been given out: they are all in the order of the trees. */
  const next = new Map<string, number>();

  const registry = createPropRegistry();
  const idOf = placedIds('tree');
  for (let index = 0; index < trees.length; index += 1) {
    const tree = trees[index];
    const parts: PropEntry['parts'] = [];
    for (const part of treePartsOf(tree)) {
      const at = next.get(part) ?? 0;
      next.set(part, at + 1);
      const mesh = meshes.get(`world:trees:${part}`);
      if (mesh && at < mesh.count) parts.push({ mesh, index: at });
    }
    if (!withinRadius(tree, anchorX, anchorZ)) continue;
    if (!parts.length) continue;
    registry.add({
      id: idOf(tree),
      kind: 'tree',
      x: tree.x,
      // Trees stand on top of whatever landuse polygon they grow out of.
      y: tree.y,
      z: tree.z,
      yaw: tree.yaw,
      colliders: treeColliders(tree.height),
      parts,
    });
  }
  return registry.finalize();
}

/** Each part of a kind uses the same filtered object order, so a dislodged bin's lid
 * must claim the same instance index as its body. */
interface ObjectDefinition {
  /** Mirrors one entry of createObjectInstances' own definition list, including the
   * order of `kinds` — the mesh is named after the first of them. */
  kinds: readonly string[];
  propKind: PropKind;
  colliders: () => Collider[];
}

const OBJECT_DEFINITIONS: readonly ObjectDefinition[] = [
  { kinds: ['fountain', 'drinking_water'], propKind: 'fountain', colliders: () => smallFurnitureColliders(1.25, 0.58) },
  { kinds: ['bench'], propKind: 'bench', colliders: benchColliders },
  { kinds: ['street_lamp'], propKind: 'street-light', colliders: () => streetLightColliders(4.2) },
  { kinds: ['waste_basket'], propKind: 'small-furniture', colliders: () => smallFurnitureColliders(0.27, 0.89) },
  { kinds: ['flagpole', 'mast'], propKind: 'mast', colliders: () => mastColliders(8) },
  { kinds: ['bollard'], propKind: 'small-furniture', colliders: () => smallFurnitureColliders(0.11, 0.9) },
  { kinds: ['cycle_barrier', 'gate', 'lift_gate'], propKind: 'small-furniture', colliders: () => [collider(box(0.85, 0.46, 0.08), new THREE.Vector3(0, 0.46, 0))] },
  { kinds: ['recycling'], propKind: 'small-furniture', colliders: () => [collider(box(1.25, 0.72, 0.62), new THREE.Vector3(0, 0.72, 0))] },
  { kinds: ['information'], propKind: 'small-furniture', colliders: () => [collider(box(0.68, 0.98, 0.1), new THREE.Vector3(0, 0.98, 0))] },
  { kinds: ['picnic_site', 'bbq'], propKind: 'bench', colliders: () => [collider(box(0.95, 0.4, 0.78), new THREE.Vector3(0, 0.4, 0))] },
  { kinds: ['monument'], propKind: 'fountain', colliders: () => [collider(box(0.75, 1.7, 0.75), new THREE.Vector3(0, 1.7, 0))] },
  { kinds: ['playground'], propKind: 'bus-stop', colliders: () => [collider(box(1.3, 0.95, 0.85), new THREE.Vector3(0, 0.95, 0))] },
  { kinds: ['charging_station'], propKind: 'small-furniture', colliders: () => [collider(box(0.24, 0.72, 0.18), new THREE.Vector3(0, 0.72, 0))] },
  { kinds: ['shelter'], propKind: 'bus-stop', colliders: () => [collider(box(1.5, 1.2, 1.1), new THREE.Vector3(0, 1.2, 0))] },
];

export function mappedObjectProps(
  group: THREE.Object3D,
  objects: readonly WorldObject[],
  anchorX: number,
  anchorZ: number,
  groundAt: (x: number, z: number) => number = () => 0,
): WorldProp[] {
  const meshes = instancedChildren(group);
  const props: WorldProp[] = [];
  for (const definition of OBJECT_DEFINITIONS) {
    const name = `world:objects:${definition.kinds[0]}`;
    const parts = meshes.filter((mesh) => mesh.name === name || mesh.name.startsWith(`${name}:`));
    if (!parts.length) continue;
    const batch = objects
      .filter((object) => definition.kinds.includes(object.kind))
      .map((object) => ({ id: object.id, x: object.point.x, z: object.point.z, yaw: objectYaw(object) }));
    // The object's own yaw, the one createObjectInstances turned the mesh by: a bench's
    // collision frame lying square to the bench it belongs to is an invisible wall
    // across the pavement and a seat nobody can touch.
    props.push(...collectUniform(parts, batch, (item) => withinRadius(item, anchorX, anchorZ) ? {
      id: `object:${item.id}`,
      kind: definition.propKind,
      x: item.x, y: groundAt(item.x, item.z), z: item.z, yaw: item.yaw,
      colliders: definition.colliders(),
    } : null));
  }
  return props;
}

export const parkedCarColliders = (): Collider[] => [collider(box(2.12, 0.72, 0.9), new THREE.Vector3(0, 0.72, 0))];

/** Static collision frames for instanced parked sedans within PROP_REGISTRATION_RADIUS. */
export function parkedCarProps(
  group: THREE.Object3D,
  cars: readonly { id: string; x: number; y: number; z: number; yaw: number }[],
  anchorX: number,
  anchorZ: number,
): WorldProp[] {
  return collectUniform(instancedChildren(group), cars, (car) => withinRadius(car, anchorX, anchorZ) ? {
    id: `parked-car:${car.id}`,
    kind: 'fountain',
    x: car.x,
    y: car.y,
    z: car.z,
    // createParkedCarInstances rotates local +X to (cos(yaw), sin(yaw)) via -car.yaw around +Y.
    yaw: -car.yaw,
    colliders: parkedCarColliders(),
  } : null);
}

/** Static collision frames for instanced playground equipment within PROP_REGISTRATION_RADIUS. */
export function playgroundEquipmentProps(
  group: THREE.Object3D,
  items: readonly { id: string; kind: 'tower' | 'swings' | 'seesaw' | 'sandbox'; x: number; y: number; z: number; yaw: number }[],
  anchorX: number,
  anchorZ: number,
): WorldProp[] {
  const meshes = instancedChildren(group);
  const props: WorldProp[] = [];
  for (const kind of ['tower', 'swings', 'seesaw', 'sandbox'] as const) {
    const parts = meshes.filter((mesh) => mesh.name.startsWith(`world:playgrounds:${kind}:`));
    if (!parts.length) continue;
    const batch = items.filter((item) => item.kind === kind);
    const halfExtents = kind === 'tower'
      ? new THREE.Vector3(0.95, 1.15, 0.95)
      : kind === 'swings'
        ? new THREE.Vector3(1.5, 1.15, 0.7)
        : kind === 'seesaw'
          ? new THREE.Vector3(1.3, 0.45, 0.3)
          : new THREE.Vector3(1.15, 0.25, 1.15);
    props.push(...collectUniform(parts, batch, (item) => withinRadius(item, anchorX, anchorZ) ? {
      id: `playground:${item.id}`,
      kind: 'bus-stop',
      x: item.x,
      y: item.y,
      z: item.z,
      yaw: -item.yaw,
      colliders: [collider(box(halfExtents.x, halfExtents.y, halfExtents.z), new THREE.Vector3(0, halfExtents.y, 0))],
    } : null));
  }
  return props;
}

/**
 * A bridge railing's sections (railingMeshes.ts), one breakable prop each: collided with
 * as the boxes it is drawn as, and knocked off as a panel, or as a guardrail's post and its
 * beams. Named by where the section stands, like every generated batch here, so a section
 * knocked off a bridge is still lying where it fell after the street layer is rebuilt.
 */
export function railingProps(batch: RailingBatch, anchorX: number, anchorZ: number): WorldProp[] {
  const idOf = placedIds('railing');
  return collectUniform(instancedChildren(batch.group), batch.items, (item) => {
    if (!withinRadius(item, anchorX, anchorZ)) return null;
    const drawn = item.parts.filter((part) => part.half.lengthSq() > 0);
    const boxOf = (part: RailingPart, from: THREE.Vector3) => collider(
      box(part.half.x, part.half.y, part.half.z),
      part.centre.clone().sub(from),
      part.quaternion.clone(),
    );
    const piece = (name: string, own: RailingPart[], kick: PropPieceSpec['kick']): PropPieceSpec => ({
      name,
      parts: own.map((part) => ({ mesh: part.mesh, slot: part.slot })),
      origin: own[0].centre.clone(),
      colliders: own.map((part) => boxOf(part, own[0].centre)),
      kick,
    });
    const posts = drawn.filter((part) => part.mesh === 'world:railings:posts');
    const pieces = item.look.style === 'railing'
      ? [piece('panel', drawn, { along: 0.5, up: 0.5, spin: 1.5 })]
      : [
        // None on a short section round a corner (railingMeshes.ts' postsOf).
        ...posts.length ? [piece('post', posts, { along: 0, up: 0, spin: 0 })] : [],
        piece('beams', drawn.filter((part) => part.mesh === 'world:railings:beams'), { along: 1, up: 0.8, spin: 2 }),
      ];
    return {
      id: idOf(item),
      kind: 'railing',
      x: item.x, y: item.y, z: item.z, yaw: item.yaw,
      colliders: drawn.map((part) => boxOf(part, _origin)),
      pieces,
    };
  });
}

const _origin = new THREE.Vector3();
