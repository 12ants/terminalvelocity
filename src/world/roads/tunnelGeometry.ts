/**
 * A tunnel's meshes from its plan (tunnelPlan.ts): the tube's walls and ceiling, the end
 * walls that close a dead end, the portals' headwalls and the cuttings' retaining walls,
 * the parapet along a cutting's top, and the lights.
 *
 * The inside of a tube is drawn unlit, in its own light. Lit by the scene it read as a
 * room with the sky for a roof: the sun reached a road a hundred metres under a hill
 * wherever the shadow map stopped, and the hemisphere ambient made the walls brighter at
 * noon than at midnight, when a real tunnel is lit the same at both. The portal and the
 * cutting are in the open air and are lit like everything else out there.
 */
import * as THREE from 'three';
import { buildLineRailingGeometryJob, type RailingLinePoint } from './bridgeRailings';
import type { TunnelPlan, TunnelWallLine } from './tunnelPlan';

/** A cutting shallower than this has no parapet: a kerb-high drop is not one to fence. */
const PARAPET_MIN_DROP = 1;
/** The lower band of a wall is darker, as road dirt leaves it, which is what reads as a
 * wall rather than a lit sheet at the speed a tunnel is driven through. */
const DIRT_BAND = 1.2;
/** How far a shoulder's floor reaches in under the road's edge, so no sliver of sky shows
 * between the two where the road's drawn edge falls short of its mapped width. */
const FLOOR_UNDER_ROAD = 0.3;
const DIRT_SHADE = 0.72;
const LIGHT_SIZE = new THREE.Vector3(0.5, 0.08, 1.4);
const WALLS_PER_YIELD = 16;

export interface TunnelGeometry {
  tubeWalls: THREE.BufferGeometry | null;
  cuttingWalls: THREE.BufferGeometry | null;
  ceilings: THREE.BufferGeometry | null;
  tubeFloors: THREE.BufferGeometry | null;
  cuttingFloors: THREE.BufferGeometry | null;
  endWalls: THREE.BufferGeometry | null;
  portals: THREE.BufferGeometry | null;
  parapets: THREE.BufferGeometry | null;
}

export type TunnelMaterialKind = 'wall' | 'ceiling' | 'floor' | 'end' | 'portal' | 'cutting' | 'cutting-floor';

class Builder {
  readonly positions: number[] = [];
  readonly colors: number[] = [];

  /** A quad a, b, c, d (counter-clockwise seen from the side it faces), shaded per corner. */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, shades: [number, number, number, number] = [1, 1, 1, 1]): void {
    const corners = [a, b, c, d];
    for (const slot of [0, 1, 2, 0, 2, 3]) {
      this.positions.push(corners[slot].x, corners[slot].y, corners[slot].z);
      const shade = shades[slot];
      this.colors.push(shade, shade, shade);
    }
  }

  build(): THREE.BufferGeometry | null {
    if (!this.positions.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return geometry;
  }
}

/** One quad of a wall between a lower edge (a to b) and an upper one, facing the road, with
 * its shades in the order lowerA, lowerB, upperB, upperA. The +1 side's face looks back
 * across the road toward -1, and the other way round: wound so its normal points at the
 * carriageway. */
function addWallQuad(
  builder: Builder,
  side: number,
  lowerA: THREE.Vector3,
  lowerB: THREE.Vector3,
  upperA: THREE.Vector3,
  upperB: THREE.Vector3,
  [shadeLowerA, shadeLowerB, shadeUpperB, shadeUpperA]: [number, number, number, number],
): void {
  if (side === 1) builder.quad(lowerA, upperA, upperB, lowerB, [shadeLowerA, shadeUpperA, shadeUpperB, shadeLowerB]);
  else builder.quad(lowerA, lowerB, upperB, upperA, [shadeLowerA, shadeLowerB, shadeUpperB, shadeUpperA]);
}

/** A wall line as quads from its floor to its top, facing the road: toward `-side`. */
function addWall(builder: Builder, wall: TunnelWallLine): void {
  for (let index = 1; index < wall.points.length; index += 1) {
    const a = wall.points[index - 1];
    const b = wall.points[index];
    const footA = new THREE.Vector3(a.x, wall.floor[index - 1], a.z);
    const footB = new THREE.Vector3(b.x, wall.floor[index], b.z);
    const headA = new THREE.Vector3(a.x, wall.top[index - 1], a.z);
    const headB = new THREE.Vector3(b.x, wall.top[index], b.z);
    // The band is a quad of its own: shaded across the whole wall in one, the dirt faded
    // over five metres and no band showed.
    const bandA = new THREE.Vector3(a.x, Math.min(wall.top[index - 1], wall.floor[index - 1] + DIRT_BAND), a.z);
    const bandB = new THREE.Vector3(b.x, Math.min(wall.top[index], wall.floor[index] + DIRT_BAND), b.z);
    const shadeA = DIRT_SHADE + (1 - DIRT_SHADE) * ((bandA.y - footA.y) / DIRT_BAND);
    const shadeB = DIRT_SHADE + (1 - DIRT_SHADE) * ((bandB.y - footB.y) / DIRT_BAND);
    addWallQuad(builder, wall.side, footA, footB, bandA, bandB, [DIRT_SHADE, DIRT_SHADE, shadeB, shadeA]);
    if (headA.y > bandA.y + 0.01 || headB.y > bandB.y + 0.01) {
      addWallQuad(builder, wall.side, bandA, bandB, headA, headB, [shadeA, shadeB, 1, 1]);
    }
  }
}

export function* buildTunnelGeometryJob(plan: TunnelPlan): Generator<void, TunnelGeometry, void> {
  const tube = new Builder();
  const cutting = new Builder();
  const ceilings = new Builder();
  const tubeFloors = new Builder();
  const cuttingFloors = new Builder();
  const ends = new Builder();
  const portals = new Builder();
  const parapetLines: RailingLinePoint[][] = [];

  for (let index = 0; index < plan.walls.length; index += 1) {
    if (index % WALLS_PER_YIELD === WALLS_PER_YIELD - 1) yield;
    const wall = plan.walls[index];
    addWall(wall.kind === 'tube' ? tube : cutting, wall);
    if (wall.kind === 'cutting') {
      parapetLines.push(wall.points.map((point, at) => ({ x: point.x, y: wall.top[at], z: point.z, lift: wall.top[at] - wall.floor[at] })));
    }
  }
  yield;

  for (const ceiling of plan.ceilings) {
    for (let index = 1; index < ceiling.points.length; index += 1) {
      const a = ceiling.points[index - 1];
      const b = ceiling.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      // Across toward the +1 side: (-dz, dx), as the plan's walls are offset.
      const acrossX = (-(b.z - a.z) / length) * ceiling.halfWidth;
      const acrossZ = ((b.x - a.x) / length) * ceiling.halfWidth;
      const ya = ceiling.heights[index - 1];
      const yb = ceiling.heights[index];
      // Seen from below: the -1 edge, then the +1 edge, running back.
      ceilings.quad(
        new THREE.Vector3(a.x + acrossX, ya, a.z + acrossZ),
        new THREE.Vector3(a.x - acrossX, ya, a.z - acrossZ),
        new THREE.Vector3(b.x - acrossX, yb, b.z - acrossZ),
        new THREE.Vector3(b.x + acrossX, yb, b.z + acrossZ),
      );
    }
  }
  yield;

  for (const floor of plan.floors) {
    const builder = floor.kind === 'tube' ? tubeFloors : cuttingFloors;
    for (let index = 1; index < floor.points.length; index += 1) {
      const a = floor.points[index - 1];
      const b = floor.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const unitX = -(b.z - a.z) / length;
      const unitZ = (b.x - a.x) / length;
      const ya = floor.heights[index - 1];
      const yb = floor.heights[index];
      // A strip each side, from under the road's edge to the wall: none under the road. On
      // real ground the road is cut onto the elevation grid, and a floor straight between
      // stations stood over most of its width.
      const inner = Math.max(0, floor.roadHalfWidth - FLOOR_UNDER_ROAD);
      for (const side of [-1, 1]) {
        const near = side * inner;
        const far = side * floor.halfWidth;
        const [left, right] = side < 0 ? [far, near] : [near, far];
        // Seen from above: the ceiling's quad wound the other way.
        builder.quad(
          new THREE.Vector3(a.x + unitX * left, ya, a.z + unitZ * left),
          new THREE.Vector3(a.x + unitX * right, ya, a.z + unitZ * right),
          new THREE.Vector3(b.x + unitX * right, yb, b.z + unitZ * right),
          new THREE.Vector3(b.x + unitX * left, yb, b.z + unitZ * left),
        );
      }
    }
  }
  yield;

  for (const end of plan.ends) {
    const left = new THREE.Vector3(end.centre.x - end.across.x * end.halfWidth, 0, end.centre.z - end.across.z * end.halfWidth);
    const right = new THREE.Vector3(end.centre.x + end.across.x * end.halfWidth, 0, end.centre.z + end.across.z * end.halfWidth);
    const at = (point: THREE.Vector3, y: number) => new THREE.Vector3(point.x, y, point.z);
    if (end.kind === 'end-wall') {
      ends.quad(at(left, end.floor), at(right, end.floor), at(right, end.ceiling), at(left, end.ceiling));
    } else if (end.top > end.ceiling + 1e-3) {
      portals.quad(at(left, end.ceiling), at(right, end.ceiling), at(right, end.top), at(left, end.top));
    }
  }

  // Each geometry's normals in a slice of its own, and the parapets in the railing's own
  // slices: built in one go with the rest, the cuttings round central Sydney's road tunnels took a
  // single slice of 160 ms.
  const tubeWalls = tube.build();
  yield;
  const cuttingWalls = cutting.build();
  yield;
  const ceilingGeometry = ceilings.build();
  const tubeFloorGeometry = tubeFloors.build();
  yield;
  const cuttingFloorGeometry = cuttingFloors.build();
  const endWalls = ends.build();
  const portalGeometry = portals.build();
  yield;
  const parapets = parapetLines.length ? yield* buildLineRailingGeometryJob(parapetLines, PARAPET_MIN_DROP) : null;
  return {
    tubeWalls,
    cuttingWalls,
    ceilings: ceilingGeometry,
    tubeFloors: tubeFloorGeometry,
    cuttingFloors: cuttingFloorGeometry,
    endWalls,
    portals: portalGeometry,
    parapets,
  };
}

export function buildTunnelGeometry(plan: TunnelPlan): TunnelGeometry {
  const job = buildTunnelGeometryJob(plan);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const TUNNEL_WALL_COLOR = 0xd9d4c4;
const TUNNEL_CEILING_COLOR = 0x37383b;
const TUNNEL_END_COLOR = 0x2b2c2e;
const TUNNEL_FLOOR_COLOR = 0x2e2f31;
const CONCRETE_COLOR = 0x9b978e;
const TUNNEL_LIGHT_COLOR = 0xfff1cf;

/** A fresh material per call: a build owns and disposes its own. */
export function createTunnelMaterial(kind: TunnelMaterialKind): THREE.Material {
  switch (kind) {
    case 'wall':
      return new THREE.MeshBasicMaterial({ color: TUNNEL_WALL_COLOR, vertexColors: true });
    case 'ceiling':
      return new THREE.MeshBasicMaterial({ color: TUNNEL_CEILING_COLOR });
    case 'floor':
      return new THREE.MeshBasicMaterial({ color: TUNNEL_FLOOR_COLOR });
    case 'cutting-floor':
      return new THREE.MeshStandardMaterial({ color: TUNNEL_FLOOR_COLOR, roughness: 0.95 });
    case 'end':
      // Either side may face the road: which end of a run it closes decides that.
      return new THREE.MeshBasicMaterial({ color: TUNNEL_END_COLOR, side: THREE.DoubleSide });
    case 'portal':
      return new THREE.MeshStandardMaterial({ color: CONCRETE_COLOR, roughness: 0.92, side: THREE.DoubleSide });
    case 'cutting':
      return new THREE.MeshStandardMaterial({ color: CONCRETE_COLOR, roughness: 0.92, vertexColors: true });
  }
}

/** The lights as one instanced mesh of small glowing fittings, or null with none. */
export function createTunnelLights(lights: TunnelPlan['lights']): THREE.InstancedMesh | null {
  if (!lights.length) return null;
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(LIGHT_SIZE.x, LIGHT_SIZE.y, LIGHT_SIZE.z),
    new THREE.MeshBasicMaterial({ color: TUNNEL_LIGHT_COLOR }),
    lights.length,
  );
  const matrix = new THREE.Matrix4();
  lights.forEach((light, index) => {
    // Laid along world z alone, every fitting on a road running any other way crossed it.
    matrix.makeRotationY(light.heading).setPosition(light.x, light.y, light.z);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}
