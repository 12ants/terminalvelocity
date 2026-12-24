/**
 * A sculpture at every artwork the map knows.
 *
 * OpenStreetMap maps where public art stands, and often what it is called, but never what
 * it looks like, so each one is made up: a form, a material, a size and a plinth chosen
 * from where it stands and its name. The same point is therefore the same sculpture on
 * every visit, on every rebuild and at every level of complexity, which only decides how
 * finely it is modelled and how much ornament it carries (artworkForms.ts).
 *
 * Two halves, because a street build needs them at different times. The plan (what stands
 * where, how wide and how tall) is a few hashes and comes first, so the furniture placed
 * after it keeps clear. The geometry comes later and one work at a time, so an intricate
 * piece never shares its slice of a frame with another.
 */
import * as THREE from 'three';

import { box, collider, type Collider } from '@/physics/types';
import { withinLocalRadius } from '@/world/geo';
import { INSPECTION_USER_DATA_KEY, sanitizeInspectionProperties, type WorldInspectionRecord } from '@/world/inspection';
import type { ArtworkComplexity } from '@/world/render/renderOptions';
import { isInsideAnyBuilding, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import { getRoadFamily } from '@/world/roads/roadStyle';
import type { WorldBuilding, WorldData, WorldObject, WorldRoad } from '@/world/types';

import { ARTWORK_FORMS, plinthSide, rollFrom, sculptArtwork, type ArtworkForm, type SculptedArtwork } from './artworkForms';
import type { PavementOccupancy } from './pavementOccupancy';
import { createPropRegistry, type WorldProp } from './propRegistry';
import { PROP_REGISTRATION_RADIUS } from './registerWorldProps';

const ARTWORK_KINDS: ReadonlySet<string> = new Set(['artwork', 'statue', 'sculpture']);

export const isArtwork = (object: WorldObject): boolean => ARTWORK_KINDS.has(object.kind);

export interface ArtworkPlan {
  object: WorldObject;
  /** What every choice about it is rolled from. */
  seed: string;
  x: number;
  z: number;
  yaw: number;
  form: ArtworkForm;
  /** The widest it reaches from its middle, plinth included, metres. */
  radius: number;
  /** Ground to top, metres. */
  height: number;
  /** Zero for a work that stands straight on the ground. */
  plinthHeight: number;
}

/** Names that say what the work is of. Swedish first, since that is what the map has here;
 * whole words or endings only, so that "Manhattan" is not a man. */
const NAMED_FORMS: ReadonlyArray<readonly [RegExp, ArtworkForm]> = [
  [/(häst|hästar|älg|älgen|björn|björnen|lejon|lejonet|hund|hunden|katt|katter|kattter|ren|hjort|tjur|varg|räv|horse|moose|bear|lion|dog|cat|deer|bull)$/iu, 'animal'],
  [/(^|\s)(byst|staty|flicka|flickan|pojke|pojken|kvinna|kvinnan|man|mannen|mor|moder|barn|dykare|dykaren|dansare|dansande|eva|adam|bust|girl|boy|woman|dancer|diver)($|\s)/iu, 'figure'],
  [/(port|porten|portal|båge|bågen|valv|gate|arch)$/iu, 'arch'],
  [/(^|\s)(skruv|skruven|spiral|spiralen|vind|vinden|screw|twist)($|\s)/iu, 'twist'],
  [/(^|\s)(sol|solen|måne|månen|planet|planeten|glob|globen|jorden|sun|moon|globe)($|\s)/iu, 'rings'],
  [/(sten|stenar|stenen|stone|stones|totem)$/iu, 'totem'],
  [/(^|\s)(kristall|kristaller|is|crystal|berg|katedral|bergskatedral)($|\s)/iu, 'crystals'],
];

/** How far round it each work needs to itself, widest first. One that has not even the last
 * stands where it is mapped all the same, at that size. */
const ROOM = [1.6, 1.2, 0.85, 0.55] as const;
/** Two copies of one point from neighbouring tiles land within this, metres. */
const SAME_WORK_DISTANCE = 0.8;

const roll = (seed: string, purpose: string) => rollFrom(`${seed}:${purpose}`);

function nameOf(object: WorldObject): string {
  return typeof object.properties.name === 'string' ? object.properties.name.trim() : '';
}

function formFor(seed: string, name: string): ArtworkForm {
  for (const [pattern, form] of NAMED_FORMS) if (pattern.test(name)) return form;
  return ARTWORK_FORMS[Math.floor(roll(seed, 'form') * ARTWORK_FORMS.length) % ARTWORK_FORMS.length];
}

function clearOfWalls(x: number, z: number, buildings: WorldBuilding[], radius: number): boolean {
  const slant = radius * Math.SQRT1_2;
  return !([[radius, 0], [-radius, 0], [0, radius], [0, -radius], [slant, slant], [-slant, slant], [slant, -slant], [-slant, -slant]] as const)
    .some(([dx, dz]) => isInsideAnyBuilding(x + dx, z + dz, buildings));
}

/**
 * What stands at each mapped artwork. A point inside a building is a painting in a lobby or
 * a frieze in a station and gets nothing; so does one on a carriageway, where a sculpture
 * would be a wall across the lane.
 */
export function planArtworks(
  objects: readonly WorldObject[],
  surroundings: { roads?: readonly WorldRoad[]; buildings?: WorldBuilding[] } = {},
): ArtworkPlan[] {
  const works = objects.filter(isArtwork);
  if (!works.length) return [];
  const buildings = surroundings.buildings ?? [];
  const carriageways = (surroundings.roads ?? []).filter((road) => getRoadFamily(road.kind) !== 'path');
  const plans: ArtworkPlan[] = [];
  for (const object of works) {
    const { x, z } = object.point;
    if (plans.some((other) => Math.hypot(other.x - x, other.z - z) < SAME_WORK_DISTANCE)) continue;
    if (buildings.length && isInsideAnyBuilding(x, z, buildings)) continue;
    if (carriageways.length && isPointOnAnyRoad(x, z, carriageways, 0)) continue;
    // Not the object's id: that names the tile the point came from, and a point in two
    // tiles' buffers would change shape with whichever of them loaded first.
    const name = nameOf(object);
    const seed = `${name}@${Math.round(x / 2)}:${Math.round(z / 2)}`;
    const room = ROOM.find((radius) => (!buildings.length || clearOfWalls(x, z, buildings, radius + 0.3))
      && (!carriageways.length || !isPointOnAnyRoad(x, z, carriageways, radius + 0.3))) ?? ROOM[ROOM.length - 1];
    const form = formFor(seed, name);
    // Wide works need the room; the rest take a share of it, so a square is not a row of
    // equally big sculptures.
    const radius = room * (0.72 + 0.28 * roll(seed, 'size'));
    const plinthHeight = form === 'arch' || roll(seed, 'plinth') < 0.18 ? 0 : 0.25 + roll(seed, 'plinth-height') * 0.75;
    const proportion = PROPORTIONS[form];
    const body = Math.min(4.6, Math.max(1.1, radius * (proportion[0] + (proportion[1] - proportion[0]) * roll(seed, 'height'))));
    plans.push({
      object, seed, x, z, form, radius, plinthHeight,
      yaw: roll(seed, 'yaw') * Math.PI * 2,
      height: plinthHeight + body,
    });
  }
  return plans;
}

/** Each form's height over its radius, least and most: a figure is a slim thing and a
 * reclining blob is not, whatever room the two have. */
const PROPORTIONS: Readonly<Record<ArtworkForm, readonly [number, number]>> = {
  totem: [2.6, 3.8], twist: [2.8, 4], knot: [1.7, 2.1], rings: [1.8, 2.1], figure: [2.6, 3.4], animal: [1.5, 1.9],
  biomorph: [1.7, 2.6], blades: [2.4, 3.4], arch: [1.7, 2.3], crystals: [2.1, 3], lattice: [1.8, 2], ribbon: [1.7, 2.1],
};

export function occupyArtworks(occupancy: PavementOccupancy, plans: readonly ArtworkPlan[]): void {
  for (const plan of plans) occupancy.occupy(plan.x, plan.z, plan.radius, 'object', { top: plan.height });
}

/** The same box whatever the complexity, so the setting never moves a wall: the plinth as it
 * is drawn, and a core of the work, since an outline's corners are mostly air. An arch is
 * its two feet, to be walked through. */
export function artworkColliders(plan: ArtworkPlan): Collider[] {
  const body = plan.height - plan.plinthHeight;
  if (plan.form === 'arch') {
    const foot = plan.radius * 0.22;
    return [-1, 1].map((side) => collider(
      box(foot, body * 0.35, foot),
      new THREE.Vector3(side * plan.radius * 0.76, body * 0.35, 0),
    ));
  }
  const core = plan.radius * 0.55;
  const parts = [collider(box(core, body / 2, core), new THREE.Vector3(0, plan.plinthHeight + body / 2, 0))];
  if (plan.plinthHeight > 0) {
    const side = plinthSide(plan.form, plan.radius);
    parts.push(collider(box(side, plan.plinthHeight / 2, side), new THREE.Vector3(0, plan.plinthHeight / 2, 0)));
  }
  return parts;
}

/** Collision frames for the works near the anchor. Masonry, as a monument is, so they are
 * never moved and need no drawn part to move with them. */
export function artworkProps(
  plans: readonly ArtworkPlan[],
  anchorX: number,
  anchorZ: number,
  groundAt: (x: number, z: number) => number,
): WorldProp[] {
  const registry = createPropRegistry();
  for (const plan of plans) {
    if (!withinLocalRadius(plan, { x: anchorX, z: anchorZ }, PROP_REGISTRATION_RADIUS)) continue;
    registry.add({
      id: `artwork:${plan.seed}`, kind: 'fountain',
      x: plan.x, y: groundAt(plan.x, plan.z), z: plan.z, yaw: plan.yaw,
      colliders: artworkColliders(plan), parts: [],
    });
  }
  return registry.finalize();
}

/** Side of the square whose works are drawn as one mesh, metres: a museum's garden is a
 * draw call rather than a dozen, and one behind the camera is still culled. */
const CELL_METERS = 96;

/** Shared by every work of a build: colour is a vertex's own, and so are how rough and how
 * metallic it is, so granite and polished steel are the one program and the one draw. */
function createArtworkMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFinish;\nvarying vec2 vFinish;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFinish;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= vFinish.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vFinish.y;');
  };
  material.customProgramCacheKey = () => `${key()}|artwork-finish`;
  return material;
}

/** What the last build modelled. The street layer is built again every few hundred metres,
 * mostly over the same works; only those still in reach are kept. */
let modelled: ReadonlyMap<string, SculptedArtwork> = new Map();

/** Models every plan, a work between yields, and merges them a cell at a time. */
export function* createArtworkGroup(
  plans: readonly ArtworkPlan[],
  complexity: Exclude<ArtworkComplexity, 'off'>,
  source: WorldData['source'],
  groundAt: (x: number, z: number) => number,
): Generator<void, THREE.Group> {
  const group = new THREE.Group();
  group.name = 'world:artworks';
  const cells = new Map<string, ArtworkPlan[]>();
  for (const plan of plans) {
    const key = `${Math.floor(plan.x / CELL_METERS)},${Math.floor(plan.z / CELL_METERS)}`;
    const cell = cells.get(key);
    if (cell) cell.push(plan);
    else cells.set(key, [plan]);
  }
  if (!cells.size) return group;
  const material = createArtworkMaterial();
  const kept = new Map<string, SculptedArtwork>();
  for (const cell of cells.values()) {
    const originX = cell[0].x;
    const originZ = cell[0].z;
    const originY = groundAt(originX, originZ);
    const works: SculptedArtwork[] = [];
    let vertices = 0;
    for (const plan of cell) {
      yield;
      const key = `${complexity}|${plan.seed}|${plan.radius}`;
      const work = modelled.get(key) ?? (yield* sculptArtwork(plan, complexity));
      kept.set(key, work);
      works.push(work);
      vertices += work.position.length / 3;
    }
    yield;
    const position = new Float32Array(vertices * 3);
    const normal = new Float32Array(vertices * 3);
    const color = new Float32Array(vertices * 3);
    const finish = new Float32Array(vertices * 2);
    const faces: WorldInspectionRecord[] = [];
    let at = 0;
    works.forEach((work, index) => {
      const plan = cell[index];
      const cos = Math.cos(plan.yaw);
      const sin = Math.sin(plan.yaw);
      const dx = plan.x - originX;
      const dy = groundAt(plan.x, plan.z) - originY;
      const dz = plan.z - originZ;
      color.set(work.color, at * 3);
      finish.set(work.finish, at * 2);
      const count = work.position.length / 3;
      for (let vertex = 0; vertex < count; vertex += 1) {
        const from = vertex * 3;
        const to = (at + vertex) * 3;
        const x = work.position[from];
        const z = work.position[from + 2];
        position[to] = x * cos + z * sin + dx;
        position[to + 1] = work.position[from + 1] + dy;
        position[to + 2] = z * cos - x * sin + dz;
        const nx = work.normal[from];
        const nz = work.normal[from + 2];
        normal[to] = nx * cos + nz * sin;
        normal[to + 1] = work.normal[from + 1];
        normal[to + 2] = nz * cos - nx * sin;
      }
      at += count;
      const record: WorldInspectionRecord = {
        id: plan.object.id, category: 'object', title: nameOf(plan.object) || plan.object.kind, source,
        properties: sanitizeInspectionProperties({ kind: plan.object.kind, form: plan.form, ...plan.object.properties }),
      };
      for (let face = 0; face < count / 3; face += 1) faces.push(record);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
    geometry.setAttribute('aFinish', new THREE.BufferAttribute(finish, 2));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'world:artworks:cell';
    mesh.position.set(originX, originY, originZ);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData[INSPECTION_USER_DATA_KEY] = faces;
    group.add(mesh);
  }
  modelled = kept;
  return group;
}
