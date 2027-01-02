/**
 * The places the player can walk into (world/places): built round the player from the
 * snapshot's `places`, made solid near them, and played in. The runtime calls `update` once
 * a frame with the clock the world animates by, asks `spotAt` what E would do where the
 * walker stands, and `use` when E is pressed there.
 *
 * Built one place a frame, nearest first, and dropped once far: a place is a few
 * milliseconds to build, and a snapshot can hold dozens.
 */
import * as THREE from 'three';
import { createBody, type RigidBody } from '@/physics/rigidBody';
import { box, CATEGORY_ALL, CATEGORY_BUILDINGS, CATEGORY_PROPS, collider } from '@/physics/types';
import type { PhysicsWorld } from '@/physics/world';
import { doorstepTreadAt, type DoorstepSurface } from '@/world/buildings/doorstep';
import { insidePlace, placeLayout, type PlaceLayout, type PlaceSolid, type PlaceSpot } from '@/world/places/placeLayout';
import { boxSpan, buildPlaceModelJob, placeExteriorSteps, placeGround, placeResolver, type PlaceGround, type PlaceModel } from '@/world/places/placeMesh';
import { rectToLocal, rectToWorld } from '@/world/places/placeRect';
import { DOORSTEP_STEP_REACH } from '@/world/threeWorld';
import type { WorldPlace } from '@/world/types';
import { doorOpenness, initialPlaceState, placeMemoryOf, pressSpot, spotPrompt, tubeLevel, type PlaceState, type PlaceUse, type TakeItems } from './placeState';
import type { PlaceMemory } from './placeSave';

/** Places are built within this of the player, and dropped past the release. Past the
 * near buildings' distance a low shop is under the fog in all but the clearest light. */
const BUILD_REACH = 420;
const RELEASE_REACH = 500;
/** The fittings inside are drawn within this, seen through the windows; past it the
 * windows are dark, which at that distance they would look anyway. */
const INSIDE_REACH = 80;
/** Walls and fittings are solid within this, and stop being past the release. */
const SOLID_REACH = 160;
const SOLID_RELEASE = 200;
/** The tubes are set every frame within this, where they can be seen to flicker. */
const LIGHT_REACH = 420;
/** A place in a new snapshot this close to a built one of its kind is the same place: a
 * tile seam's copy of its building can move its rectangle a metre. */
const SAME_PLACE = 3;
/** Milliseconds a frame spends building a place's model (buildPlaceModelJob): at least one
 * slice a frame, then on while this lasts. */
const BUILD_BUDGET_MS = 1.5;
/** A place in a new snapshot moved further than this from where it was built is built again
 * where it now is. */
const REBUILD_SHIFT = 0.25;
/** How far over or under a spot's floor the walker may stand and still use it: not from
 * the roof, nor from the street under a canopy's spot when standing on the canopy. */
const SPOT_HEIGHT_REACH = 1.2;

interface Built {
  place: WorldPlace;
  layout: PlaceLayout;
  ground: PlaceGround;
  model: PlaceModel;
  stepSurface: DoorstepSurface | null;
  doorGroundY: number;
  bodies: RigidBody[] | null;
  doorBodies: RigidBody[];
  /** The door opening the door's bodies stand for. */
  doorBodiesAt: number | null;
  /** Ground the model was built on changed: built again when there is a frame for it. */
  stale: boolean;
  cut: boolean;
  /** Its tubes are all out and have been set so: nothing to set again until the power. */
  dark: boolean;
  /** What its lanterns were last set by: the state, and how many spots it had searched. */
  lanternsFor: PlaceState | null;
  lanternsSearched: number;
}

export interface PlaceSpotTarget {
  placeId: string;
  spot: PlaceSpot;
  prompt: string;
}

export interface PlaceLayerUpdate {
  places: readonly WorldPlace[] | undefined;
  /** The clock the world animates by. */
  t: number;
  /** Where the player is: what is built, solid and cut away is decided round it. */
  player: { x: number; y: number; z: number };
  groundAt: (x: number, z: number) => number;
  /** The ground model the heights come from: a new one has every place's ground checked. */
  terrain: unknown;
  /** How dark the hour is, 0 by day to 1 at night, for the lights on what can be searched. */
  night: number;
}

export interface PlaceSummary {
  id: string;
  kind: WorldPlace['kind'];
  use: string;
  name: string | null;
  x: number;
  z: number;
  floorY: number;
  /** The middle of the doorway, on the street side, and the way out of the door. */
  door: { x: number; z: number; outwardX: number; outwardZ: number; open: number; state: string };
  power: boolean;
  solid: boolean;
  inside: boolean;
  spots: Array<{ id: string; kind: string; x: number; z: number }>;
}

export interface PlaceLayer {
  group: THREE.Group;
  update(input: PlaceLayerUpdate): void;
  /** The nearest spot within reach of a walker with feet at (x, y, z), and its prompt. */
  spotAt(x: number, y: number, z: number, t: number): PlaceSpotTarget | null;
  /** Presses E at `target`. */
  use(target: PlaceSpotTarget, t: number, take: TakeItems): PlaceUse;
  /** Every place as a new game finds it: what the player did in them is dropped, and asked of
   * the memory again. */
  forget(): void;
  /** Whether (x, y, z) is in a place's room. */
  insideAt(x: number, y: number, z: number): boolean;
  /** World height of a built place's exterior step tread under (x, z) reachable from `feetY`, or null. */
  stepSurfaceAt(x: number, z: number, feetY: number): number | null;
  /** The snapshot's places, built or not, nearest the player first, for the dev bridge. */
  summary(): PlaceSummary[];
  dispose(): void;
}

function distanceTo(place: WorldPlace, x: number, z: number): number {
  return Math.hypot(place.shop.center.x - x, place.shop.center.z - z);
}

interface Pending {
  place: WorldPlace;
  previous: Built | null;
  layout: PlaceLayout;
  ground: PlaceGround;
  job: Generator<void, PlaceModel, void>;
}

/** Where what the player did in the places is kept between sessions (placeSave.ts): read
 * when a place is first met, written each time E changes it. */
export interface PlaceMemoryStore {
  read(id: string): PlaceMemory | undefined;
  write(id: string, memory: PlaceMemory): void;
}

const defaultNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function createPlaceLayer(
  physics: PhysicsWorld | null,
  { budgetMs = BUILD_BUDGET_MS, now = defaultNow, memory = null }: { budgetMs?: number; now?: () => number; memory?: PlaceMemoryStore | null } = {},
): PlaceLayer {
  const group = new THREE.Group();
  group.name = 'world:places';
  const built = new Map<string, Built>();
  const states = new Map<string, PlaceState>();
  let current: readonly WorldPlace[] = [];
  let lastPlaces: readonly WorldPlace[] | undefined;
  let lastTerrain: unknown = null;
  let lastPlayer = { x: 0, y: 0, z: 0 };
  let groundAt: (x: number, z: number) => number = () => 0;
  const up = new THREE.Vector3(0, 1, 0);

  const stateOf = (place: WorldPlace, layout: PlaceLayout): PlaceState => {
    let state = states.get(place.id);
    if (!state) {
      state = initialPlaceState(place.id, layout, memory?.read(place.id));
      states.set(place.id, state);
    }
    return state;
  };

  const bodyFor = (entry: { place: WorldPlace; layout: PlaceLayout; ground: PlaceGround }, solid: PlaceSolid, id: string): RigidBody => {
    const resolve = placeResolver(entry.place, entry.layout, entry.ground);
    const { bottom, top } = boxSpan(solid, resolve);
    const world = rectToWorld(entry.place.shop, solid.x, solid.z);
    // The camera's boom stops at walls, not at the roof or a shelf: from over the walls of a
    // cut-away room it looks down at the player among the shelves.
    const category = solid.kind === 'wall' || solid.kind === 'floor' ? CATEGORY_BUILDINGS : CATEGORY_PROPS;
    return createBody({
      id,
      type: 'static',
      position: new THREE.Vector3(world.x, (bottom + top) / 2, world.z),
      quaternion: new THREE.Quaternion().setFromAxisAngle(up, -entry.place.shop.angle),
      colliders: [collider(box(Math.max(solid.w, 0.05) / 2, Math.max(top - bottom, 0.05) / 2, Math.max(solid.d, 0.05) / 2))],
      userData: { layer: 'places', placeId: entry.place.id, category, mask: CATEGORY_ALL },
    });
  };

  const addBodies = (entry: Built) => {
    if (!physics || entry.bodies) return;
    entry.bodies = entry.layout.solids.map((solid, index) => bodyFor(entry, solid, `place:${entry.place.id}:${index}`));
    for (const body of entry.bodies) physics.addBody(body);
  };

  const removeDoorBodies = (entry: Built) => {
    if (physics) for (const body of entry.doorBodies) physics.removeBody(body);
    entry.doorBodies = [];
    entry.doorBodiesAt = null;
  };

  const removeBodies = (entry: Built) => {
    if (physics && entry.bodies) for (const body of entry.bodies) physics.removeBody(body);
    entry.bodies = null;
    removeDoorBodies(entry);
  };

  /** The door's leaves as solids where the door is going: shut, ajar or open. */
  const syncDoorBodies = (entry: Built, state: PlaceState) => {
    if (!physics || !entry.bodies) return;
    if (entry.doorBodiesAt === state.doorTo) return;
    removeDoorBodies(entry);
    const door = entry.layout.door;
    for (const [index, leaf] of entry.model.leaves.entries()) {
      const solid: PlaceSolid = {
        kind: 'wall', base: 'floor', x: leaf.closedX + leaf.slide * state.doorTo, y: door.height / 2,
        z: entry.place.shop.halfDepth - 0.11, w: door.width / 2, h: door.height, d: 0.12,
      };
      entry.doorBodies.push(bodyFor(entry, solid, `place:${entry.place.id}:door:${index}`));
    }
    for (const body of entry.doorBodies) physics.addBody(body);
    entry.doorBodiesAt = state.doorTo;
  };

  const disposeEntry = (id: string) => {
    const entry = built.get(id);
    if (!entry) return;
    removeBodies(entry);
    group.remove(entry.model.group);
    entry.model.dispose();
    built.delete(id);
  };

  /** The place being built, a slice a frame. */
  let pending: Pending | null = null;

  const startBuild = (place: WorldPlace, previous: Built | null) => {
    const layout = placeLayout(place);
    const ground = placeGround(place, groundAt);
    pending = { place, previous, layout, ground, job: buildPlaceModelJob(place, layout, ground) };
  };

  const doorOutsideGround = (place: WorldPlace, layout: PlaceLayout, sample: (x: number, z: number) => number): number => {
    const outside = rectToWorld(place.shop, layout.door.x, place.shop.halfDepth + 0.15);
    return sample(outside.x, outside.z);
  };

  /** A built model in the scene, in place of what was there of the place before. */
  const finishBuild = ({ place, previous, layout, ground }: Pending, model: PlaceModel) => {
    group.add(model.group);
    const { surface: stepSurface } = placeExteriorSteps(place, layout, ground);
    const doorGroundY = doorOutsideGround(place, layout, ground.groundAt);
    const entry: Built = {
      place, layout, ground, model, stepSurface, doorGroundY,
      bodies: null, doorBodies: [], doorBodiesAt: null, stale: false, cut: false, dark: false, lanternsFor: null, lanternsSearched: 0,
    };
    if (previous) {
      const hadBodies = !!previous.bodies;
      removeBodies(previous);
      group.remove(previous.model.group);
      previous.model.dispose();
      if (hadBodies) addBodies(entry);
    }
    built.set(place.id, entry);
  };

  /** A new snapshot's places: the same places keep what is built of them and their state. */
  const adopt = (places: readonly WorldPlace[]) => {
    current = places;
    const byId = new Map(places.map((place) => [place.id, place]));
    // A model half built for a place the snapshot no longer has is dropped: nothing of it
    // is in the scene yet, nor on the GPU.
    if (pending && !byId.has(pending.place.id)) pending = null;
    for (const [id, entry] of [...built]) {
      const same = byId.get(id) ?? places.find((place) => place.kind === entry.place.kind
        && distanceTo(place, entry.place.shop.center.x, entry.place.shop.center.z) < SAME_PLACE && !built.has(place.id));
      if (!same) {
        disposeEntry(id);
        continue;
      }
      if (same.id !== id) {
        built.delete(id);
        built.set(same.id, entry);
        const state = states.get(id);
        if (state) states.set(same.id, state);
      }
      const shift = Math.hypot(same.shop.center.x - entry.place.shop.center.x, same.shop.center.z - entry.place.shop.center.z);
      if (shift > REBUILD_SHIFT || same.shop.angle !== entry.place.shop.angle
        || same.shop.halfWidth !== entry.place.shop.halfWidth || same.shop.halfDepth !== entry.place.shop.halfDepth) {
        entry.stale = true;
      }
      entry.place = same;
    }
  };

  const entryNear = (x: number, z: number) => [...built.values()]
    .filter((entry) => distanceTo(entry.place, x, z) < SOLID_REACH)
    .sort((a, b) => distanceTo(a.place, x, z) - distanceTo(b.place, x, z));

  return {
    group,
    update({ places, t, player, groundAt: ground, terrain, night }) {
      groundAt = ground;
      lastPlayer = player;
      if (places !== lastPlaces) {
        lastPlaces = places;
        adopt(places ?? []);
      }
      if (terrain !== lastTerrain) {
        lastTerrain = terrain;
        for (const entry of built.values()) {
          const fresh = placeGround(entry.place, groundAt);
          const freshDoorGround = doorOutsideGround(entry.place, entry.layout, groundAt);
          if (
            Math.abs(fresh.floorY - entry.ground.floorY) > 0.02
            || Math.abs(fresh.canopyY - entry.ground.canopyY) > 0.02
            || Math.abs(freshDoorGround - entry.doorGroundY) > 0.02
          ) entry.stale = true;
        }
      }
      // Drop the far; build (or build again) the nearest that needs it, one a frame.
      for (const [id, entry] of [...built]) {
        if (distanceTo(entry.place, player.x, player.z) > RELEASE_REACH) disposeEntry(id);
      }
      if (!pending) {
        let next: { place: WorldPlace; previous: Built | null; distance: number } | null = null;
        for (const place of current) {
          const distance = distanceTo(place, player.x, player.z);
          if (distance > BUILD_REACH || (next && distance >= next.distance)) continue;
          const entry = built.get(place.id);
          if (entry && !entry.stale) continue;
          next = { place, previous: entry ?? null, distance };
        }
        if (next) startBuild(next.place, next.previous);
      }
      const building = pending as Pending | null;
      if (building) {
        const deadline = now() + budgetMs;
        let step = building.job.next();
        while (!step.done && now() < deadline) step = building.job.next();
        if (step.done) {
          pending = null;
          // Built again over one released meanwhile: there is nothing to replace.
          if (building.previous && built.get(building.place.id) !== building.previous) building.previous = null;
          finishBuild(building, step.value);
        }
      }

      for (const entry of built.values()) {
        const distance = distanceTo(entry.place, player.x, player.z);
        const state = stateOf(entry.place, entry.layout);
        if (distance < SOLID_REACH) addBodies(entry);
        else if (distance > SOLID_RELEASE) removeBodies(entry);
        syncDoorBodies(entry, state);
        entry.model.inside.visible = distance < INSIDE_REACH;
        const open = doorOpenness(state, t);
        for (const leaf of entry.model.leaves) leaf.object.position.x = leaf.closedX + leaf.slide * open;
        if (distance < LIGHT_REACH && (state.power || !entry.dark)) {
          entry.layout.tubes.forEach((tube, index) => entry.model.setTube(index, tubeLevel(entry.place.id, index, tube, state, t)));
          entry.model.commitTubes();
          entry.dark = !state.power;
        }
        if (entry.lanternsFor !== state || entry.lanternsSearched !== state.searched.size) {
          entry.lanternsFor = state;
          entry.lanternsSearched = state.searched.size;
          entry.model.setSearched(state.searched);
        }
        entry.model.setLootView(night, distance);
        const cut = insidePlace(entry.place, player.x, player.z, 0.3) && player.y < entry.ground.floorY + entry.layout.ceiling;
        if (cut !== entry.cut) {
          entry.cut = cut;
          entry.model.setCutaway(cut);
        }
      }
    },
    spotAt(x, y, z, t) {
      let best: PlaceSpotTarget | null = null;
      let bestDistance = Infinity;
      for (const entry of entryNear(x, z)) {
        if (distanceTo(entry.place, x, z) > 60) break;
        const local = rectToLocal(entry.place.shop, x, z);
        const resolve = placeResolver(entry.place, entry.layout, entry.ground);
        const state = stateOf(entry.place, entry.layout);
        // Asked once a place rather than per spot: whether the walker is within its walls.
        let indoors: boolean | null = null;
        for (const spot of entry.layout.spots) {
          const distance = Math.hypot(local.x - spot.x, local.z - spot.z);
          if (distance > spot.reach || distance >= bestDistance) continue;
          if (Math.abs(y - resolve.baseOf(spot)) > SPOT_HEIGHT_REACH) continue;
          // Everything on the floor but the door is used from in the room: a reach of a
          // stride and a half put the switch and the till by the shopfront in reach of
          // someone standing on the pavement outside the wall.
          if (spot.base === 'floor' && spot.kind !== 'door' && !(indoors ??= insidePlace(entry.place, x, z))) continue;
          const prompt = spotPrompt(spot, entry.layout, state, t);
          if (!prompt) continue;
          best = { placeId: entry.place.id, spot, prompt };
          bestDistance = distance;
        }
      }
      return best;
    },
    use(target, t, take) {
      const entry = built.get(target.placeId);
      if (!entry) return { line: null, took: [] };
      const state = stateOf(entry.place, entry.layout);
      const result = pressSpot(entry.place.id, entry.place.kind, target.spot, entry.layout, state, t, take);
      syncDoorBodies(entry, state);
      memory?.write(entry.place.id, placeMemoryOf(state));
      return result;
    },
    forget() {
      states.clear();
    },
    insideAt(x, y, z) {
      for (const entry of built.values()) {
        if (insidePlace(entry.place, x, z) && y > entry.ground.floorY - 0.5 && y < entry.ground.floorY + entry.layout.ceiling) return true;
      }
      return false;
    },
    stepSurfaceAt(x, z, feetY) {
      let best: number | null = null;
      for (const entry of built.values()) {
        if (!entry.stepSurface) continue;
        if (distanceTo(entry.place, x, z) > 60) continue;
        const tread = doorstepTreadAt(entry.stepSurface, x, z);
        if (tread !== null && tread <= feetY + DOORSTEP_STEP_REACH && (best === null || tread > best)) {
          best = tread;
        }
      }
      return best;
    },
    summary() {
      return [...current]
        .sort((a, b) => distanceTo(a, lastPlayer.x, lastPlayer.z) - distanceTo(b, lastPlayer.x, lastPlayer.z))
        .map((place) => {
          const entry = built.get(place.id);
          const layout = entry?.layout ?? placeLayout(place);
          const ground = entry?.ground ?? placeGround(place, groundAt);
          const state = states.get(place.id) ?? initialPlaceState(place.id, layout, memory?.read(place.id));
          const door = rectToWorld(place.shop, layout.door.x, place.shop.halfDepth + 0.6);
          return {
            id: place.id,
            kind: place.kind,
            use: place.use,
            name: place.name ?? null,
            x: place.shop.center.x,
            z: place.shop.center.z,
            floorY: ground.floorY,
            door: {
              x: door.x, z: door.z, outwardX: -Math.sin(place.shop.angle), outwardZ: Math.cos(place.shop.angle),
              open: doorOpenness(state, Number.POSITIVE_INFINITY), state: layout.door.state,
            },
            power: state.power,
            solid: !!entry?.bodies,
            inside: insidePlace(place, lastPlayer.x, lastPlayer.z),
            spots: layout.spots.map((spot) => {
              const at = rectToWorld(place.shop, spot.x, spot.z);
              return { id: spot.id, kind: spot.kind, x: at.x, z: at.z };
            }),
          };
        });
    },
    dispose() {
      pending = null;
      for (const id of [...built.keys()]) disposeEntry(id);
    },
  };
}
