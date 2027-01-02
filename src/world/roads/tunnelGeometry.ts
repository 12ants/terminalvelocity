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
 *
 * Its own light is baked into the tube's vertices (`tubeLight`): a pool under each fitting
 * and a brighter entrance zone inside each portal, as a road tunnel is lit to let eyes
 * coming in out of daylight adjust. Lit evenly it read as a painted box; a vertex every two
 * metres along the walls is enough to draw a pool twelve metres apart.
 */
import * as THREE from 'three';
import { buildLineRailingGeometryJob, type RailingLinePoint } from './bridgeRailings';
import { TUNNEL_SHOULDER, TUNNEL_WALL_THICKNESS, type TunnelCeiling, type TunnelPlan, type TunnelWallLine } from './tunnelPlan';
import { lampStrike } from '@/world/props/lampLightMap';
import { createSpatialGrid } from '@/world/spatialGrid';
import { createGroundCuts } from '@/world/terrain/groundCuts';
import type { LocalPoint } from '@/world/types';

/** A cutting shallower than this has no parapet: a kerb-high drop is not one to fence. */
const PARAPET_MIN_DROP = 1;
/** On asphalt it starts only over a drop of this, metres. Where a cutting comes up in the
 * middle of a junction its wall runs out under the lanes, and the parapet's first metres
 * reached over them: at Sergels torg one stuck out past its traffic island into the road. */
const PARAPET_DROP_ON_ASPHALT = 1.5;
/** The lower band of a wall is darker, as road dirt leaves it, which is what reads as a
 * wall rather than a lit sheet at the speed a tunnel is driven through. */
const DIRT_BAND = 1.2;
/** How far a shoulder's floor reaches in under the road's edge, so no sliver of sky shows
 * between the two where the road's drawn edge falls short of its mapped width. */
const FLOOR_UNDER_ROAD = 0.3;
/** How far in under the road a shoulder's floor goes on from there, sinking this much. */
const FLOOR_TUCK_REACH = 2;
const FLOOR_TUCK_DROP = 0.4;
const DIRT_SHADE = 0.72;
/** How far a wall's face goes on down past the road's kerb: the floor beside it lies under
 * the lower kerb, and between the two a line of what is under the world ran along the foot. */
const WALL_SKIRT = 0.5;
/** How far a wall's top goes on in under the ground behind it, metres, and sinks there. */
const COPING_TUCK_REACH = 0.3;
const COPING_TUCK_DROP = 0.03;
/** A cutting's wall that begins higher than this has an end of its own, metres. */
const STEP_MAX = 0.8;
/** Two walls whose ends are this near are one wall going on, metres. */
const SAME_END = 0.6;
/** How far on from a wall's end the ground is asked for, metres. */
const PAST_END = 0.3;
const LIGHT_SIZE = new THREE.Vector3(0.5, 0.08, 1.4);
const WALLS_PER_YIELD = 16;
/** Where two tubes meet underground, how far the later one's ceiling is drawn under the
 * other's. At one height the two fought for the same depth pixels and the junction's roof
 * flickered between them; lowered, it only ever hides the top of its own walls. */
const CEILING_YIELD = 0.08;
/** Another ceiling within this of a vertex's height is the same roof, a junction's. A
 * tube passing over or under is a storey off. */
const CEILING_JOIN_BAND = 1;
/** How far in from a ceiling's ends a point has to be to lie under it: two ways that meet
 * end to end share a line across the roof, and neither steps down at it. */
const CEILING_END_INSET = 0.25;
const CEILING_CELL = 32;
/** Ceiling segments between two yields, each paying its own grid lookup in ceilingYield:
 * a few long ceilings at a busy junction were a 40-60 ms slice, never once yielding, since
 * the old count was by ceiling rather than by the segments inside them. */
const CEILING_SEGMENTS_PER_YIELD = 64;

/** The tube's own light, as a shade multiplying its colour: what is left between two
 * fittings, what one adds right under it, and the reach of its pool along the road and
 * across it (the spreads of a gaussian, metres). A fitting lights a band across the whole
 * tube, walls and roof, rather than a spot round itself: from the middle of the road a
 * round pool was too far from either wall to show on it. Bands twelve metres apart at this
 * reach overlap into a ripple rather than stripes on a dark wall. */
const TUBE_AMBIENT = 0.72;
const LIGHT_GAIN = 0.3;
const LIGHT_ALONG = 3.2;
const LIGHT_ACROSS = 12;
/** The entrance zone: how much brighter the tube is at a portal's mouth, fading out over
 * this many metres in. */
const ENTRANCE_GAIN = 0.2;
const ENTRANCE_DEPTH = 40;
/** The most the light lifts a surface: the walls' cream is near white already, and at
 * twice it under a fitting by a portal they were white boxes with no tunnel in them. */
const MAX_TUBE_SHADE = 1;
/** Where the light starts to roll off toward MAX_TUBE_SHADE rather than run into it. Clamped
 * flat, every wall at a junction under two ways' fittings and a portal's entrance zone was
 * the one shade, cream near white, the pools gone from it. */
const TUBE_SHADE_KNEE = 0.86;
/** Cell of the grid the fittings are looked up in, metres: past a cell either side a
 * fitting adds nothing that shows. */
const LIGHT_CELL = 16;
/** What is left of the light at the end of a mouth-only tunnel's throat: near black, the
 * end wall there one with the dark a tunnel goes on into rather than a board across it. */
const THROAT_DARK = 0.05;
/** How far to the side of a throat's line, past its walls, a vertex is still in it: room for
 * a curve over its depth. */
const THROAT_SLACK = 3;
/** Vertices lit between two yields: a central snapshot's tubes have tens of thousands. */
const LIT_PER_YIELD = 2_000;

export interface TunnelGeometry {
  tubeWalls: THREE.BufferGeometry | null;
  cuttingWalls: THREE.BufferGeometry | null;
  ceilings: THREE.BufferGeometry | null;
  tubeFloors: THREE.BufferGeometry | null;
  cuttingFloors: THREE.BufferGeometry | null;
  endWalls: THREE.BufferGeometry | null;
  portals: THREE.BufferGeometry | null;
  parapets: THREE.BufferGeometry | null;
  /** A rail tunnel's throat (TunnelEnd.throat): its walls, ceiling and floor, drawn apart from
   * the lit tubes' since its only light is the daylight it lets in. */
  throatWalls: THREE.BufferGeometry | null;
  throatCeilings: THREE.BufferGeometry | null;
  throatFloors: THREE.BufferGeometry | null;
}

export type TunnelMaterialKind = 'wall' | 'ceiling' | 'floor' | 'end' | 'portal' | 'cutting' | 'cutting-floor'
  | 'throat-wall' | 'throat-ceiling' | 'throat-floor';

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

  /** Every vertex's shade multiplied by `shade` at its position, LIT_PER_YIELD at a time. */
  *lightJob(shade: (x: number, y: number, z: number) => number): Generator<void, void, void> {
    for (let at = 0, lit = 0; at < this.positions.length; at += 3, lit += 1) {
      if (lit === LIT_PER_YIELD) {
        lit = 0;
        yield;
      }
      const factor = shade(this.positions[at], this.positions[at + 1], this.positions[at + 2]);
      this.colors[at] *= factor;
      this.colors[at + 1] *= factor;
      this.colors[at + 2] *= factor;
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

/** Where a cutting begins there is no wall to see yet, only its top, level with the pavement
 * either side: a pale stripe down the middle of it. Up to the first of these rises over the
 * road, metres, it is the shade of the paving, and from the second the concrete's own. */
const FLUSH_RISE = [0.3, 0.8] as const;
/** The paving's grey as a share of the concrete's (pavements.ts, DECK_CONCRETE_COLOR), linear. */
const FLUSH_SHADE = 0.58;

/** The top of a cutting's wall, out to where the ground is cut (TUNNEL_WALL_THICKNESS):
 * with none, the sky showed through a slit behind the wall along every ramp. `opened` says
 * where the ground is cut for a cutting: there is none there to go in under. */
function addCoping(
  builder: Builder,
  { roadId, points, top, floor, side }: TunnelWallLine,
  opened: (x: number, z: number) => boolean,
  besideAnother: (x: number, z: number, roadId: string) => boolean,
): void {
  const shades = top.map((height, index) => FLUSH_SHADE
    + (1 - FLUSH_SHADE) * THREE.MathUtils.smoothstep(height - floor[index], FLUSH_RISE[0], FLUSH_RISE[1]));
  const outer = points.map((point, index) => {
    const before = points[Math.max(0, index - 1)];
    const after = points[Math.min(points.length - 1, index + 1)];
    const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
    const at = (out: number) => {
      const reach = (side * out) / length;
      return { x: point.x - (after.z - before.z) * reach, z: point.z + (after.x - before.x) * reach };
    };
    // As far as the wall of another road close behind it and no further: a slab stood out over
    // the lower one's lanes where two stand back to back.
    let out = TUNNEL_WALL_THICKNESS;
    const past = (reach: number) => { const { x, z } = at(reach); return besideAnother(x, z, roadId); };
    if (past(out)) {
      let clear = 0;
      for (let step = 0; step < 5; step += 1) {
        const middle = (clear + out) / 2;
        if (past(middle)) out = middle;
        else clear = middle;
      }
    }
    const { x, z } = at(out);
    return new THREE.Vector3(x, top[index], z);
  });
  // And on in under the ground behind it: the two are cut at different points of one line,
  // and the sky glinted through between them all along a wall.
  const tucked = outer.map(({ x, y, z }, index) => {
    const reach = COPING_TUCK_REACH / TUNNEL_WALL_THICKNESS;
    const under = new THREE.Vector3(x + (x - points[index].x) * reach, y - COPING_TUCK_DROP, z + (z - points[index].z) * reach);
    // Two walls back to back in a middle strip: it came out over the other road's lanes.
    return opened(under.x, under.z) || besideAnother(under.x, under.z, roadId) ? new THREE.Vector3(x, y, z) : under;
  });
  for (let index = 1; index < points.length; index += 1) {
    const a = new THREE.Vector3(points[index - 1].x, top[index - 1], points[index - 1].z);
    const b = new THREE.Vector3(points[index].x, top[index], points[index].z);
    // Seen from above, whichever side of the road it is on.
    const [from, to] = [shades[index - 1], shades[index]];
    if (side === 1) {
      builder.quad(a, outer[index - 1], outer[index], b, [from, from, to, to]);
      builder.quad(outer[index - 1], tucked[index - 1], tucked[index], outer[index], [from, from, to, to]);
    } else {
      builder.quad(outer[index - 1], a, b, outer[index], [from, from, to, to]);
      builder.quad(tucked[index - 1], outer[index - 1], outer[index], tucked[index], [from, from, to, to]);
    }
  }
}

/** The step at a cutting wall's first and last point, across the shoulder to the kerb: the ground
 * begins there a hand over the shoulder, with nothing under its edge. None where another wall
 * goes on from the point, or where the cutting itself does (`opened`): the next way's wall can
 * begin a metre on, and two of them stood across the shoulder at Bergshamra. */
function addStepsAtEnds(builder: Builder, wall: TunnelWallLine, goesOn: (point: LocalPoint) => boolean, opened: (x: number, z: number) => boolean): void {
  const { points, floor, top, side } = wall;
  for (const [end, next] of [[0, 1], [points.length - 1, points.length - 2]]) {
    const point = points[end];
    if (top[end] - floor[end] > STEP_MAX || goesOn(point)) continue;
    const onward = end === 0 ? 1 : -1;
    const length = Math.hypot(points[next].x - point.x, points[next].z - point.z) || 1;
    const kerb = {
      x: point.x + ((points[next].z - point.z) / length) * onward * side * TUNNEL_SHOULDER,
      z: point.z - ((points[next].x - point.x) / length) * onward * side * TUNNEL_SHOULDER,
    };
    const pastX = (onto: number) => point.x + (kerb.x - point.x) * onto - ((points[next].x - point.x) / length) * PAST_END;
    const pastZ = (onto: number) => point.z + (kerb.z - point.z) * onto - ((points[next].z - point.z) / length) * PAST_END;
    if (opened(pastX(0.5), pastZ(0.5))) continue;
    const at = ({ x, z }: LocalPoint, y: number) => new THREE.Vector3(x, y, z);
    const foot = floor[end] - WALL_SKIRT;
    // Both ways round: it is seen from the cutting, whichever way the line runs.
    builder.quad(at(point, foot), at(kerb, foot), at(kerb, top[end]), at(point, top[end]));
    builder.quad(at(kerb, foot), at(point, foot), at(point, top[end]), at(kerb, top[end]));
  }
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
    const under = (foot: THREE.Vector3) => new THREE.Vector3(foot.x, foot.y - WALL_SKIRT, foot.z);
    addWallQuad(builder, wall.side, under(footA), under(footB), footA, footB, [DIRT_SHADE, DIRT_SHADE, DIRT_SHADE, DIRT_SHADE]);
    addWallQuad(builder, wall.side, footA, footB, bandA, bandB, [DIRT_SHADE, DIRT_SHADE, shadeB, shadeA]);
    if (headA.y > bandA.y + 0.01 || headB.y > bandB.y + 0.01) {
      addWallQuad(builder, wall.side, bandA, bandB, headA, headB, [shadeA, shadeB, 1, 1]);
    }
  }
}

interface CeilingSegment {
  ceiling: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  ya: number;
  yb: number;
  /** Along the ceiling from its start, at a and b, and its whole length. */
  fromAlong: number;
  toAlong: number;
  length: number;
  halfWidth: number;
}

/**
 * How far to draw a vertex of ceiling `at` down: CEILING_YIELD where it lies under an
 * earlier ceiling of another road at the same height, as one tube's roof does over the
 * junction where another meets it, and nothing elsewhere. The earlier one keeps its height,
 * so of any two only one gives way.
 */
function ceilingYield(ceilings: readonly TunnelCeiling[]): (at: number, x: number, y: number, z: number) => number {
  const segments: CeilingSegment[] = [];
  ceilings.forEach((ceiling, at) => {
    let along = 0;
    const start = segments.length;
    for (let index = 1; index < ceiling.points.length; index += 1) {
      const a = ceiling.points[index - 1];
      const b = ceiling.points[index];
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      segments.push({
        ceiling: at, ax: a.x, az: a.z, bx: b.x, bz: b.z,
        ya: ceiling.heights[index - 1], yb: ceiling.heights[index],
        fromAlong: along, toAlong: along + span, length: 0, halfWidth: ceiling.halfWidth,
      });
      along += span;
    }
    for (let index = start; index < segments.length; index += 1) segments[index].length = along;
  });
  if (segments.length === 0) return () => 0;
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx) - segment.halfWidth,
    maxX: Math.max(segment.ax, segment.bx) + segment.halfWidth,
    minZ: Math.min(segment.az, segment.bz) - segment.halfWidth,
    maxZ: Math.max(segment.az, segment.bz) + segment.halfWidth,
  }), { cellMeters: CEILING_CELL });
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return (at, x, y, z) => {
    box.minX = box.maxX = x;
    box.minZ = box.maxZ = z;
    const roadId = ceilings[at].roadId;
    let under = false;
    grid.forEachNear(box, (segment) => {
      if (under || segment.ceiling >= at || ceilings[segment.ceiling].roadId === roadId) return;
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-12) return;
      const t = Math.min(1, Math.max(0, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq));
      const along = segment.fromAlong + (segment.toAlong - segment.fromAlong) * t;
      if (along < CEILING_END_INSET || along > segment.length - CEILING_END_INSET) return;
      if (Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z) > segment.halfWidth) return;
      under = Math.abs(segment.ya + (segment.yb - segment.ya) * t - y) < CEILING_JOIN_BAND;
    });
    return under ? CEILING_YIELD : 0;
  };
}

/**
 * The tube's light at a point, as a shade: the ambient, a pool round each fitting, and the
 * entrance zone inside each portal. Only a tube's inside asks: a cutting is in daylight.
 */
export function tubeLight(plan: Pick<TunnelPlan, 'lights' | 'ends'>): (x: number, y: number, z: number) => number {
  // The fittings on a grid keyed by an integer cell over their own extent, asked of every
  // vertex of every tube: a string key per cell looked at was most of a 40 ms slice.
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const light of plan.lights) {
    minX = Math.min(minX, light.x);
    minZ = Math.min(minZ, light.z);
    maxX = Math.max(maxX, light.x);
    maxZ = Math.max(maxZ, light.z);
  }
  const columns = plan.lights.length ? Math.floor((maxX - minX) / LIGHT_CELL) + 1 : 0;
  const rows = plan.lights.length ? Math.floor((maxZ - minZ) / LIGHT_CELL) + 1 : 0;
  const cells = new Map<number, number[]>();
  for (let at = 0; at < plan.lights.length; at += 1) {
    const light = plan.lights[at];
    const key = Math.floor((light.z - minZ) / LIGHT_CELL) * columns + Math.floor((light.x - minX) / LIGHT_CELL);
    const cell = cells.get(key);
    if (cell) cell.push(at);
    else cells.set(key, [at]);
  }
  // The portals on a grid of their own, over their own extent, a cell the entrance zone's
  // depth: a central snapshot has a few hundred, and each vertex looked at every one.
  const portals = plan.ends.filter((end) => end.kind === 'portal');
  let portalMinX = Infinity, portalMinZ = Infinity, portalMaxX = -Infinity, portalMaxZ = -Infinity;
  for (const portal of portals) {
    portalMinX = Math.min(portalMinX, portal.centre.x);
    portalMinZ = Math.min(portalMinZ, portal.centre.z);
    portalMaxX = Math.max(portalMaxX, portal.centre.x);
    portalMaxZ = Math.max(portalMaxZ, portal.centre.z);
  }
  const portalColumns = portals.length ? Math.floor((portalMaxX - portalMinX) / ENTRANCE_DEPTH) + 1 : 0;
  const portalRows = portals.length ? Math.floor((portalMaxZ - portalMinZ) / ENTRANCE_DEPTH) + 1 : 0;
  const portalCells = new Map<number, typeof portals>();
  for (const portal of portals) {
    const key = Math.floor((portal.centre.z - portalMinZ) / ENTRANCE_DEPTH) * portalColumns + Math.floor((portal.centre.x - portalMinX) / ENTRANCE_DEPTH);
    const cell = portalCells.get(key);
    if (cell) cell.push(portal);
    else portalCells.set(key, [portal]);
  }
  const spreadAlong = 2 * LIGHT_ALONG * LIGHT_ALONG;
  const spreadAcross = 2 * LIGHT_ACROSS * LIGHT_ACROSS;
  return (x, y, z) => {
    // The fittings as a union of pools, each lighting what the others leave dark: summed,
    // two ways' rows of fittings over one junction lit it twice over.
    let dark = 1;
    const column = Math.floor((x - minX) / LIGHT_CELL);
    const row = Math.floor((z - minZ) / LIGHT_CELL);
    for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r += 1) {
      for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c += 1) {
        const cell = cells.get(r * columns + c);
        if (!cell) continue;
        for (const at of cell) {
          const light = plan.lights[at];
          const ox = x - light.x, oz = z - light.z;
          // Along the road is +z turned by the fitting's heading.
          const along = ox * Math.sin(light.heading) + oz * Math.cos(light.heading);
          const falloff = (along * along) / spreadAlong;
          // Past three spreads a fitting adds under a thousandth: no exp for it.
          if (falloff > 9) continue;
          const across = ox * Math.cos(light.heading) - oz * Math.sin(light.heading);
          dark *= 1 - Math.exp(-falloff - (across * across + (light.y - y) ** 2) / spreadAcross);
        }
      }
    }
    let entrance = 0;
    const portalColumn = Math.floor((x - portalMinX) / ENTRANCE_DEPTH);
    const portalRow = Math.floor((z - portalMinZ) / ENTRANCE_DEPTH);
    for (let r = Math.max(0, portalRow - 1); r <= Math.min(portalRows - 1, portalRow + 1); r += 1) {
      for (let c = Math.max(0, portalColumn - 1); c <= Math.min(portalColumns - 1, portalColumn + 1); c += 1) {
        const cell = portalCells.get(r * portalColumns + c);
        if (!cell) continue;
        for (const portal of cell) {
          const distance = Math.hypot(portal.centre.x - x, portal.centre.z - z);
          if (distance < ENTRANCE_DEPTH) entrance = Math.max(entrance, 1 - distance / ENTRANCE_DEPTH);
        }
      }
    }
    return rollOff(TUBE_AMBIENT + LIGHT_GAIN * (1 - dark) + ENTRANCE_GAIN * entrance * entrance);
  };
}

/**
 * How much of a mouth-only tunnel's daylight reaches a point: all of it at a portal, fading
 * to THROAT_DARK at its throat's end wall, and 1 anywhere not in a throat.
 */
export function throatShade(ends: TunnelPlan['ends']): (x: number, y: number, z: number) => number {
  const throats = ends.flatMap((end) => (end.kind === 'portal' && end.throat ? [{ end, ...end.throat }] : []));
  if (!throats.length) return () => 1;
  return (x, y, z) => {
    let shade = 1;
    for (const { end, depth, inward } of throats) {
      const ox = x - end.centre.x;
      const oz = z - end.centre.z;
      const into = ox * inward.x + oz * inward.z;
      if (into < -0.5 || into > depth + 1) continue;
      if (Math.abs(ox * end.across.x + oz * end.across.z) > end.halfWidth + THROAT_SLACK) continue;
      if (y < end.floor - 2 || y > end.ceiling + 2) continue;
      // Smoothstep in: an even fade left a visible line where it began at the portal.
      const t = Math.min(1, Math.max(0, into / depth));
      shade = Math.min(shade, 1 - (1 - THROAT_DARK) * t * t * (3 - 2 * t));
    }
    return shade;
  };
}

/** `shade` as it is up to TUBE_SHADE_KNEE, and over it bent toward MAX_TUBE_SHADE, which it
 * never reaches: brighter still reads brighter, just less so. */
function rollOff(shade: number): number {
  if (shade <= TUBE_SHADE_KNEE) return shade;
  const room = MAX_TUBE_SHADE - TUBE_SHADE_KNEE;
  return TUBE_SHADE_KNEE + room * (1 - Math.exp(-(shade - TUBE_SHADE_KNEE) / room));
}

/** How far a portal's headwall comes down under the ceiling at the opening: the lintel the
 * tube's ceiling and walls end behind, rather than on an edge of their own. */
const PORTAL_LINTEL = 0.3;
/** How far the frame's jambs reach under the road at the opening's foot. */
const PORTAL_FOOT = 0.2;

/**
 * A portal as the face round its opening: the headwall from the lintel up to the ground,
 * and a jamb either side from under the road up to the lintel, all across the frame's
 * width. The walls of the cutting outside and of the tube inside meet the portal on lines
 * of their own, and wherever they were a few centimetres off one another, or of different
 * widths where two ways meet, the sky showed down the side of the opening. Behind a wall
 * that does line up the frame is hidden.
 */
function addPortalFrame(builder: Builder, end: TunnelPlan['ends'][number]): void {
  const wall = end.halfWidth;
  const [ceilingMinus, ceilingPlus] = end.edgeCeilings ?? [end.ceiling, end.ceiling];
  const [topMinus, topPlus] = end.edgeTops ?? [end.top, end.top];
  const [outerMinus, outerPlus] = end.frameHalfWidths ?? [wall, wall];
  const point = (offset: number, y: number) => new THREE.Vector3(
    end.centre.x + end.across.x * offset, y, end.centre.z + end.across.z * offset,
  );
  // Straight across the opening, between the corners the tube's walls and ceiling end at,
  // and level past them: run on at the opening's slope, a frame wider than the tube would
  // stand its lintel off the wall tops it is meant to meet.
  const lintel = (offset: number) => {
    const t = Math.min(1, Math.max(0, (offset / wall + 1) / 2));
    return ceilingMinus + (ceilingPlus - ceilingMinus) * t - PORTAL_LINTEL;
  };
  const tops = new Map<number, number>([[-outerMinus, topMinus], [-wall, topMinus], [0, end.top], [wall, topPlus], [outerPlus, topPlus]]);
  const breaks = [...tops.keys()].sort((a, b) => a - b);
  for (let index = 1; index < breaks.length; index += 1) {
    const [a, b] = [breaks[index - 1], breaks[index]];
    if (b - a < 1e-6) continue;
    builder.quad(
      point(a, lintel(a)), point(b, lintel(b)),
      point(b, Math.max(lintel(b), tops.get(b)!)), point(a, Math.max(lintel(a), tops.get(a)!)),
    );
  }
  const foot = end.floor - PORTAL_FOOT;
  for (const [side, outer] of [[-1, outerMinus], [1, outerPlus]] as const) {
    if (outer - wall < 1e-6) continue;
    const inner = side * wall;
    const far = side * outer;
    builder.quad(point(inner, foot), point(far, foot), point(far, lintel(far)), point(inner, lintel(inner)));
  }
}

/** Across the road toward the `+1` side, `reach` long, at both ends of the segment ending at
 * `index`: the walls' own directions, or square to the segment where none are given. */
function acrossEnds({ points, across }: TunnelCeiling, index: number, length: number, reach: number): [LocalPoint, LocalPoint] {
  const a = points[index - 1];
  const b = points[index];
  const square = { x: -(b.z - a.z) / length, z: (b.x - a.x) / length };
  return [across?.[index - 1] ?? square, across?.[index] ?? square].map(({ x, z }) => ({ x: x * reach, z: z * reach })) as [LocalPoint, LocalPoint];
}

/** `line` without the ends of it that lie on `asphalt` over a drop too small to fence there. */
export function offTheAsphalt(line: readonly RailingLinePoint[], asphalt: (x: number, z: number) => boolean): readonly RailingLinePoint[] {
  const open = ({ x, z, lift }: RailingLinePoint) => lift < PARAPET_DROP_ON_ASPHALT && asphalt(x, z);
  let from = 0;
  let to = line.length;
  while (from < to && open(line[from])) from += 1;
  while (to > from && open(line[to - 1])) to -= 1;
  return from === 0 && to === line.length ? line : line.slice(from, to);
}

/** `onRoad` says where a road runs at a height: no parapet stands on one. `asphalt` says
 * where there is carriageway at all, a junction's corners included. */
export function* buildTunnelGeometryJob(
  plan: TunnelPlan,
  onRoad: (x: number, y: number, z: number) => boolean = () => false,
  asphalt: (x: number, z: number) => boolean = () => false,
): Generator<void, TunnelGeometry, void> {
  const tube = new Builder();
  const cutting = new Builder();
  const ceilings = new Builder();
  const tubeFloors = new Builder();
  const throatWalls = new Builder();
  const throatCeilings = new Builder();
  const throatFloors = new Builder();
  // A mouth-only way's tube is all throat.
  const throatRoads = new Set(plan.ends.filter((end) => end.throat).map((end) => end.roadId));
  const cuttingFloors = new Builder();
  const ends = new Builder();
  const portals = new Builder();
  const parapetLines: Array<readonly RailingLinePoint[]> = [];

  const cuts = createGroundCuts(plan.cuttings);
  const opened = (x: number, z: number) => cuts?.contains(x, z) ?? false;
  const shoulders = plan.floors.flatMap(({ roadId, kind, points, halfWidth }) => (kind === 'cutting' ? points.slice(1).map((b, index) => ({ roadId, a: points[index], b, halfWidth })) : []));
  const shoulderGrid = createSpatialGrid(shoulders, ({ a, b, halfWidth }) => ({
    minX: Math.min(a.x, b.x) - halfWidth, maxX: Math.max(a.x, b.x) + halfWidth, minZ: Math.min(a.z, b.z) - halfWidth, maxZ: Math.max(a.z, b.z) + halfWidth,
  }), { cellMeters: 16 });
  /** Whether (x, z) is between the walls of a cutting that is not `own`'s. */
  const besideAnother = (x: number, z: number, own: string) => {
    let found = false;
    shoulderGrid.forEachNear({ minX: x, maxX: x, minZ: z, maxZ: z }, ({ roadId, a, b, halfWidth }) => {
      if (found || roadId === own) return;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1);
      found = t >= 0 && t <= 1 && Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < halfWidth;
    });
    return found;
  };
  yield;
  const wallEnds = plan.walls.flatMap((wall) => (wall.lip ? [] : [{ wall, point: wall.points[0] }, { wall, point: wall.points[wall.points.length - 1] }]));
  yield;

  for (let index = 0; index < plan.walls.length; index += 1) {
    if (index % WALLS_PER_YIELD === WALLS_PER_YIELD - 1) yield;
    const wall = plan.walls[index];
    addWall(wall.kind === 'cutting' ? cutting : throatRoads.has(wall.roadId) ? throatWalls : tube, wall);
    if (wall.kind === 'cutting' && !wall.lip) {
      addCoping(cutting, wall, opened, besideAnother);
      if (!wall.across) addStepsAtEnds(cutting, wall, (point) => wallEnds.some((end) => end.wall !== wall && Math.hypot(end.point.x - point.x, end.point.z - point.z) < SAME_END), opened);
      const line = wall.points.map((point, at) => ({ x: point.x, y: wall.top[at], z: point.z, lift: wall.top[at] - wall.floor[at] }));
      parapetLines.push(offTheAsphalt(line, asphalt));
    }
  }
  yield;

  const yieldsAt = ceilingYield(plan.ceilings);
  let ceilingSegments = 0;
  for (let at = 0; at < plan.ceilings.length; at += 1) {
    const ceiling = plan.ceilings[at];
    const roof = throatRoads.has(ceiling.roadId) ? throatCeilings : ceilings;
    const drop = (x: number, y: number, z: number) => y - yieldsAt(at, x, y, z);
    for (let index = 1; index < ceiling.points.length; index += 1) {
      // By segment, not by ceiling: a junction's few ceilings can carry most of a tube's
      // length between them, each vertex paying its own grid lookup (ceilingYield).
      ceilingSegments += 1;
      if (ceilingSegments >= CEILING_SEGMENTS_PER_YIELD) {
        ceilingSegments = 0;
        yield;
      }
      const a = ceiling.points[index - 1];
      const b = ceiling.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const [acrossA, acrossB] = acrossEnds(ceiling, index, length, ceiling.halfWidth);
      const ya = ceiling.heights[index - 1];
      const yb = ceiling.heights[index];
      // Each edge at its own wall's top (TunnelCeiling.edgeHeights).
      const [minus, plus] = ceiling.edgeHeights ?? [ceiling.heights, ceiling.heights];
      // Seen from below: the -1 edge, then the +1 edge, running back. In two halves, so
      // the line of fittings down its middle has vertices to light.
      const vertex = (x: number, y: number, z: number) => new THREE.Vector3(x, drop(x, y, z), z);
      roof.quad(
        vertex(a.x + acrossA.x, plus[index - 1], a.z + acrossA.z),
        vertex(a.x, ya, a.z),
        vertex(b.x, yb, b.z),
        vertex(b.x + acrossB.x, plus[index], b.z + acrossB.z),
      );
      roof.quad(
        vertex(a.x, ya, a.z),
        vertex(a.x - acrossA.x, minus[index - 1], a.z - acrossA.z),
        vertex(b.x - acrossB.x, minus[index], b.z - acrossB.z),
        vertex(b.x, yb, b.z),
      );
    }
  }
  yield;

  for (const floor of plan.floors) {
    const builder = floor.kind === 'cutting' ? cuttingFloors : throatRoads.has(floor.roadId) ? throatFloors : tubeFloors;
    for (let index = 1; index < floor.points.length; index += 1) {
      const a = floor.points[index - 1];
      const b = floor.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const [unitA, unitB] = acrossEnds(floor, index, length, 1);
      // A strip each side, from under the road's edge to the wall: none under the road. On
      // real ground the road is cut onto the elevation grid, and a floor straight between
      // stations stood over most of its width.
      const inner = Math.max(0, floor.roadHalfWidth - FLOOR_UNDER_ROAD);
      for (const side of [-1, 1]) {
        const near = side * inner;
        const far = side * floor.halfWidth;
        const drop = floor.drops?.[side < 0 ? 0 : 1];
        const dropA = drop?.[index - 1] ?? 0;
        const dropB = drop?.[index] ?? 0;
        const ya = floor.heights[index - 1] - dropA;
        const yb = floor.heights[index] - dropB;
        const edge = floor.edgeHeights?.[side < 0 ? 0 : 1] ?? floor.heights;
        const nearA = new THREE.Vector3(a.x + unitA.x * near, ya, a.z + unitA.z * near);
        const nearB = new THREE.Vector3(b.x + unitB.x * near, yb, b.z + unitB.z * near);
        const farA = new THREE.Vector3(a.x + unitA.x * far, edge[index - 1] - dropA, a.z + unitA.z * far);
        const farB = new THREE.Vector3(b.x + unitB.x * far, edge[index] - dropB, b.z + unitB.z * far);
        // Seen from above: the ceiling's quad wound the other way.
        if (side < 0) builder.quad(farA, nearA, nearB, farB);
        else builder.quad(nearA, farA, farB, nearB);
        // And on down under the road: where a way is drawn narrower than it is mapped, at a
        // taper or a bend, the sea lay in a wedge between its edge and the shoulder.
        const under = side * Math.max(0, inner - FLOOR_TUCK_REACH);
        const underA = new THREE.Vector3(a.x + unitA.x * under, ya - FLOOR_TUCK_DROP, a.z + unitA.z * under);
        const underB = new THREE.Vector3(b.x + unitB.x * under, yb - FLOOR_TUCK_DROP, b.z + unitB.z * under);
        if (side < 0) builder.quad(nearA, underA, underB, nearB);
        else builder.quad(underA, nearA, nearB, underB);
      }
    }
  }
  yield;

  for (const corner of plan.corners) {
    const throat = throatRoads.has(corner.roadId);
    const [node, a, b] = corner.points;
    const floorBuilder = corner.kind === 'cutting' ? cuttingFloors : throat ? throatFloors : tubeFloors;
    const [nodeY, aY, bY] = corner.floor;
    floorBuilder.quad(
      new THREE.Vector3(node.x, nodeY, node.z), new THREE.Vector3(a.x, aY, a.z),
      new THREE.Vector3((a.x + b.x) / 2, (aY + bY) / 2, (a.z + b.z) / 2), new THREE.Vector3(b.x, bY, b.z),
    );
    if (!corner.ceiling) continue;
    const [nodeTop, aTop, bTop] = corner.ceiling;
    (throat ? throatCeilings : ceilings).quad(
      new THREE.Vector3(node.x, nodeTop, node.z), new THREE.Vector3(b.x, bTop, b.z),
      new THREE.Vector3((a.x + b.x) / 2, (aTop + bTop) / 2, (a.z + b.z) / 2), new THREE.Vector3(a.x, aTop, a.z),
    );
  }

  for (const end of plan.ends) {
    const left = new THREE.Vector3(end.centre.x - end.across.x * end.halfWidth, 0, end.centre.z - end.across.z * end.halfWidth);
    const right = new THREE.Vector3(end.centre.x + end.across.x * end.halfWidth, 0, end.centre.z + end.across.z * end.halfWidth);
    const at = (point: THREE.Vector3, y: number) => new THREE.Vector3(point.x, y, point.z);
    if (end.kind === 'end-wall') {
      ends.quad(at(left, end.floor), at(right, end.floor), at(right, end.ceiling), at(left, end.ceiling));
    } else {
      addPortalFrame(portals, end);
    }
  }

  yield;
  const tubeLit = tubeLight(plan);
  const throat = throatShade(plan.ends);
  const lit = (x: number, y: number, z: number) => tubeLit(x, y, z) * throat(x, y, z);
  yield* tube.lightJob(lit);
  yield* ceilings.lightJob(lit);
  yield* tubeFloors.lightJob(lit);
  yield* ends.lightJob(throat);
  yield* throatWalls.lightJob(throat);
  yield* throatCeilings.lightJob(throat);
  yield* throatFloors.lightJob(throat);
  yield;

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
  const parapets = parapetLines.length ? yield* buildLineRailingGeometryJob(parapetLines, PARAPET_MIN_DROP, onRoad) : null;
  yield;
  const throatWallGeometry = throatWalls.build();
  const throatCeilingGeometry = throatCeilings.build();
  const throatFloorGeometry = throatFloors.build();
  return {
    tubeWalls,
    cuttingWalls,
    ceilings: ceilingGeometry,
    tubeFloors: tubeFloorGeometry,
    cuttingFloors: cuttingFloorGeometry,
    endWalls,
    portals: portalGeometry,
    parapets,
    throatWalls: throatWallGeometry,
    throatCeilings: throatCeilingGeometry,
    throatFloors: throatFloorGeometry,
  };
}

export function buildTunnelGeometry(plan: TunnelPlan): TunnelGeometry {
  const job = buildTunnelGeometryJob(plan);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** A tiled cream, a step under white: at 0xd9d4c4 a tube's walls by a portal, in its
 * entrance zone and under a fitting, drew at the colour itself and read as white boards
 * either side of a dark road, the pools gone flat against them. */
const TUNNEL_WALL_COLOR = 0xb8b1a0;
const TUNNEL_CEILING_COLOR = 0x37383b;
const TUNNEL_END_COLOR = 0x2b2c2e;
/** The shoulders are the road's own asphalt (roadStyle.ts): darker, they were a black strip
 * along the foot of every wall, in jagged teeth where two ways' shoulders overlapped. The
 * tube's is warmed as its lamps warm the road there (TUNNEL_ROAD_LIGHT). */
const TUNNEL_FLOOR_COLOR = 0x4a4b47;
const CUTTING_FLOOR_COLOR = 0x46494a;
const CONCRETE_COLOR = 0x9b978e;
const TUNNEL_LIGHT_COLOR = 0xfff1cf;

/** A fresh material per call: a build owns and disposes its own. */
export function createTunnelMaterial(kind: TunnelMaterialKind): THREE.Material {
  switch (kind) {
    case 'wall':
      return new THREE.MeshBasicMaterial({ color: TUNNEL_WALL_COLOR, vertexColors: true });
    case 'ceiling':
      return new THREE.MeshBasicMaterial({ color: TUNNEL_CEILING_COLOR, vertexColors: true });
    case 'floor':
      return new THREE.MeshBasicMaterial({ color: TUNNEL_FLOOR_COLOR, vertexColors: true });
    case 'cutting-floor':
      return new THREE.MeshStandardMaterial({ color: CUTTING_FLOOR_COLOR, roughness: 0.95 });
    case 'end':
      // Either side may face the road: which end of a run it closes decides that.
      // Shaded by the vertex where it closes a rail tunnel's throat (throatShade).
      return new THREE.MeshBasicMaterial({ color: TUNNEL_END_COLOR, side: THREE.DoubleSide, vertexColors: true });
    case 'portal':
      return new THREE.MeshStandardMaterial({ color: CONCRETE_COLOR, roughness: 0.92, side: THREE.DoubleSide });
    case 'cutting':
      return new THREE.MeshStandardMaterial({ color: CONCRETE_COLOR, roughness: 0.92, vertexColors: true });
    // Lit by the scene: a throat has no fittings, and drawn in a tube's own light its first
    // metres glowed at midnight as at noon.
    case 'throat-wall':
      return new THREE.MeshStandardMaterial({ color: CONCRETE_COLOR, roughness: 0.95, vertexColors: true });
    case 'throat-ceiling':
      return new THREE.MeshStandardMaterial({ color: TUNNEL_CEILING_COLOR, roughness: 0.95, vertexColors: true });
    case 'throat-floor':
      return new THREE.MeshStandardMaterial({ color: TUNNEL_FLOOR_COLOR, roughness: 0.95, vertexColors: true });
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

/** Metres between two of a cutting wall's lights, each wall's offset by half from the
 * other's, so the road between gets a pool every half spacing, alternating sides. */
const CUTTING_LIGHT_SPACING = 18;
/** A wall lower than this carries no light: over a kerb-high drop the street's own lamps,
 * which keep clear of a cutting only by its margin, reach the road. */
const CUTTING_LIGHT_MIN_DROP = 2;
/** How high a fitting is mounted over the road, at most, and how far under the wall's top
 * at least: a wall a little over CUTTING_LIGHT_MIN_DROP high carries it near its top. */
const CUTTING_LIGHT_MOUNT = 4.2;
const CUTTING_LIGHT_TOP_MARGIN = 0.35;
/** Where a fitting's pool falls, out from the wall over the road. */
const CUTTING_LIGHT_THROW = 3;
const CUTTING_LIGHT_SIZE = new THREE.Vector3(0.18, 0.22, 0.9);
const CUTTING_LIGHT_LIT = 0xffe2b0;
const CUTTING_LIGHT_DARK = 0x3a3b3d;
/** How much brighter than its colour a lit lens draws, as the street lamps' do, so it reads
 * as a light rather than a pale box through the tone mapping. */
const CUTTING_LIGHT_GAIN = 1.6;

/** A light on a cutting's wall: the fitting, turned along the road by `heading` as the
 * tube's are, and where its light lands on the road (`pool`). */
export interface CuttingLight {
  x: number;
  y: number;
  z: number;
  heading: number;
  pool: { x: number; y: number; z: number };
}

/**
 * The lights along the cutting walls of a plan, which no street lamp stands beside: the
 * furniture keeps clear of a cutting (threeWorld.ts's keepOut), and an approach in one was
 * black at night. One every CUTTING_LIGHT_SPACING along each wall high enough to mount one
 * on, the two sides staggered.
 */
export function cuttingLights(walls: readonly TunnelWallLine[]): CuttingLight[] {
  const lights: CuttingLight[] = [];
  for (const wall of walls) {
    if (wall.kind !== 'cutting' || wall.points.length < 2) continue;
    let walked = 0;
    let next = wall.side > 0 ? CUTTING_LIGHT_SPACING / 4 : (CUTTING_LIGHT_SPACING * 3) / 4;
    for (let index = 1; index < wall.points.length; index += 1) {
      const a = wall.points[index - 1];
      const b = wall.points[index];
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      if (span < 1e-6) continue;
      const tx = (b.x - a.x) / span;
      const tz = (b.z - a.z) / span;
      // Toward the road: the wall stands at `side` along (-tz, tx) from the centreline.
      const inX = (tz * wall.side);
      const inZ = (-tx * wall.side);
      while (next <= walked + span) {
        const t = (next - walked) / span;
        const floor = wall.floor[index - 1] + (wall.floor[index] - wall.floor[index - 1]) * t;
        const top = wall.top[index - 1] + (wall.top[index] - wall.top[index - 1]) * t;
        next += CUTTING_LIGHT_SPACING;
        if (top - floor < CUTTING_LIGHT_MIN_DROP) continue;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        lights.push({
          x: x + inX * CUTTING_LIGHT_SIZE.x / 2,
          y: floor + Math.min(CUTTING_LIGHT_MOUNT, top - floor - CUTTING_LIGHT_TOP_MARGIN),
          z: z + inZ * CUTTING_LIGHT_SIZE.x / 2,
          heading: Math.atan2(tx, tz),
          pool: { x: x + inX * CUTTING_LIGHT_THROW, y: floor, z: z + inZ * CUTTING_LIGHT_THROW },
        });
      }
      walked += span;
    }
  }
  return lights;
}

/** The fittings' lens: dark by day, lit as the street lamps are lit (setCuttingLightNight).
 * One for the world's lifetime, which every build's fittings share. */
export function createCuttingLightMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: CUTTING_LIGHT_DARK });
}

/** Switches the fittings on with the street lamps' strike curve, so the two come on together. */
export function setCuttingLightNight(material: THREE.MeshBasicMaterial, nightFactor: number): void {
  const lit = new THREE.Color(CUTTING_LIGHT_LIT).multiplyScalar(CUTTING_LIGHT_GAIN);
  material.color.set(CUTTING_LIGHT_DARK).lerp(lit, lampStrike(nightFactor));
}

/** The fittings as one instanced mesh, or null with none. */
export function createCuttingLightMesh(lights: readonly CuttingLight[], material: THREE.Material): THREE.InstancedMesh | null {
  if (!lights.length) return null;
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(CUTTING_LIGHT_SIZE.x, CUTTING_LIGHT_SIZE.y, CUTTING_LIGHT_SIZE.z),
    material,
    lights.length,
  );
  const matrix = new THREE.Matrix4();
  lights.forEach((light, index) => {
    matrix.makeRotationY(light.heading).setPosition(light.x, light.y, light.z);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}
