/**
 * The skyline: every building past the near tier, merged into one mesh per square cell
 * of the city.
 *
 * Near buildings are drawn one mesh per roof (and a facade batch per profile), which is
 * what lets them be inspected, cast shadows and carry doorsteps, and is also a draw call
 * or two each. That was why buildings stopped at a few hundred metres while the roads,
 * one merged mesh per style, carried on to the horizon: past the near tier there was
 * nothing, and at night the boxes between the facades and the cut were unlit slabs.
 *
 * A skyline cell is a box per footprint, its roof (pitched where the near tier pitches it)
 * and, drawn in the shader, the window grid the building's own facade has (the Matched
 * look, skylineWallsOf) or a generic one (the Simple look, genericSkylineWalls), all in one
 * geometry under one material shared for the world's lifetime and lit as the facades are,
 * so the switch between the two tiers is a loss of ornament, not a different building
 * (and is dissolved, not cut: lodFade.ts). A cell is built once per snapshot when it comes
 * into range and kept while it stays there, so a camera turn or a step down the street
 * costs nothing. It casts no shadow: the shadow map covers a couple of hundred metres
 * around the player, well inside the near tier.
 *
 * Pure apart from the material, like facadeRecords.ts: threeWorld decides which cells to
 * build and when to show them.
 */
import * as THREE from 'three';

import { createLodFadeUniforms, LOD_FADE_PARS_GLSL, type LodFadeUniforms } from '@/world/render/lodFade';
import { createSceneLightingUniforms, SCENE_LIGHTING_PARS_GLSL } from '@/world/render/shaderLighting';
import { CLOUD_SHADOW_GLSL, CLOUD_SHADOW_UNIFORMS } from '@/world/render/cloudShadow';
import { HAZE_GLSL, SKY_COLOR_UNIFORMS } from '@/world/render/skyColor';
import { WET_SURFACE_GLSL, WET_UNIFORMS, WET_WALL_GLSL } from '@/world/render/wetness';
import type { LocalPoint, WorldBuilding } from '@/world/types';
import {
  FACADE_SUN_RESPONSE,
  GROUND_PLINTH_HEIGHT,
  ROOM_VARIETY_GLSL,
  WINDOW_GROUND_CLEARANCE,
  windowNoiseKey,
  type FacadeProfile,
} from './buildingFacade';
import { DOOR_PALETTE, doorSwatchIndex } from './doorStyle';
import { blankFacadeLayout, solveFacadeLayout, type FacadeLayout } from './facadeLayout';
import { JOINERY_COLORS, PAINT_ZONES, PAINT_ZONES_GLSL, paintUniformColors, type FacadeFinish } from './facadeFinish';
import { ORNAMENT_BITS, ORNAMENT_METRICS, packOrnament, SHOPFRONT_METRICS, SIGN_PALETTE } from './facadeOrnament';
import type { PitchedRoofData } from './roofShape';
import { litWindowFor, solveBaseFacadeGrid, type TerminalVelocityFacadeBuilding } from './facadeRecords';
import { WALL_WEAR_GLSL } from '@/world/render/wear';
import { surfaceWearUniform } from '@/world/render/wearTextures';

/** Side of a skyline cell, metres. Small enough that the near tier's edge (whole cells
 * at a time) is not a visible square, large enough that a cell is a worthwhile batch:
 * a few dozen buildings in a dense quarter. */
export const SKYLINE_CELL_METERS = 128;

/** Cell coordinates are offset into a positive range before they are packed: a negative
 * row would otherwise wrap onto the end of the previous one. */
const CELL_OFFSET = 1 << 12;
const CELL_STRIDE = 1 << 13;

/** The cell a point lies in. */
export function skylineCellOf(x: number, z: number): { cx: number; cz: number } {
  return { cx: Math.floor(x / SKYLINE_CELL_METERS), cz: Math.floor(z / SKYLINE_CELL_METERS) };
}

/** A flat integer key for a cell, as the spatial indexes key theirs: the map is read
 * several times a second for every cell in range, and a string key allocates each time.
 * Distinct for any cell within ±4096 cells (±524km) of the origin, ten times the reach
 * any origin is played over before the game moves to another (game/worldOrigin.ts). */
export function skylineCellKey(cx: number, cz: number): number {
  return (cx + CELL_OFFSET) * CELL_STRIDE + (cz + CELL_OFFSET);
}

/** Squared distance from (x, z) to the nearest point of a cell, 0 inside it: a cell is in
 * range as soon as any part of it is, so the one under the player always is. */
export function skylineCellDistanceSq(cx: number, cz: number, x: number, z: number): number {
  const minX = cx * SKYLINE_CELL_METERS;
  const minZ = cz * SKYLINE_CELL_METERS;
  const dx = Math.max(minX - x, 0, x - (minX + SKYLINE_CELL_METERS));
  const dz = Math.max(minZ - z, 0, z - (minZ + SKYLINE_CELL_METERS));
  return dx * dx + dz * dz;
}

/**
 * One wall of a building as its own facade lays it out (facadeRecords.ts): where it runs,
 * its window grid, its frames, its lit window, door, ground slope, plinth, cornice, and
 * shopfront. The skyline draws the matching window grid and facade features so a building
 * crossing the LOD fade band keeps its appearance rather than jumping through the dither.
 */
export interface SkylineWall {
  /** Its ends; `along` in the shader runs from `start`. */
  start: LocalPoint;
  end: LocalPoint;
  /** Out of the footprint, unit length. */
  outwardX: number;
  outwardZ: number;
  /** The facade's grid (FacadeLayout): the first window's lower-left from the wall's start
   * and the building's base, and its columns and rows. */
  startX: number;
  startY: number;
  columns: number;
  rows: number;
  windowWidth: number;
  windowHeight: number;
  spacingX: number;
  spacingY: number;
  /** The column of the building's one lit window, on its top row, when it is on this wall;
   * -1 otherwise (LIT_WINDOW_BUILDING_SHARE). */
  litColumn: number;
  /** Top of a shopfront's storey over the base, 0 for a wall with none. */
  shopTop: number;
  /** Packed shopfront code (`signSwatch * 4 + shopScheme`), 0 when no shopfront. */
  shopCode?: number;
  /** The facade's second colour (facadeFinish.ts' PAINT_ZONES_GLSL): zone + 8 * paint, 0 for none. */
  paintCode?: number;
  /** Window frame width matching buildingFacade (`0.055 + floor(seed * 4) * 0.012`). */
  frameWidth?: number;
  /** Whole-texel wall seed key for deterministic room-variety tinting. */
  wallSeedKey?: number;
  /** Door opening along this wall (width 0 when absent). */
  doorCenterX?: number;
  doorBottom?: number;
  doorWidth?: number;
  doorTop?: number;
  /** Linear door leaf colour multiplied by styleShade. */
  doorColor?: THREE.Color;
  /** Ground rise over building base at start and end of wall (0 on flat ground). */
  groundStart?: number;
  groundEnd?: number;
  /** Plinth and cornice heights matching the near facade shader. */
  plinthHeight?: number;
  corniceHeight?: number;
  /** Signed trim tone matching vOrnament.y. */
  trimTone?: number;
  /** Linear working-space colours, as THREE.Color holds them. */
  wallColor: THREE.Color;
  frameColor: THREE.Color;
}

/** Everything the skyline needs of one building, resolved by the caller from the same
 * caches the near tier draws from, so a building keeps its colours and roof across the
 * switch between the two. */
export interface SkylineBuilding {
  ring: readonly LocalPoint[];
  /** Its open yards (courtyards.ts), which a flat lid leaves out. */
  yards?: readonly (readonly LocalPoint[])[];
  /** Ground under it (threeWorld's baseYFor). */
  baseY: number;
  /** The lowest ground under any corner, which the walls are carried down to; absent is
   * `baseY`. */
  footing?: number;
  /** Wall top above the base. */
  height: number;
  /** Height above baseY where an elevated part starts; absent or 0 means grounded. */
  minHeight?: number;
  /** Linear working-space colours, as THREE.Color holds them. */
  wallColor: THREE.Color;
  roofColor: THREE.Color;
  /** How far a flat cap stands over the wall top (RoofStyle.capLift). */
  capLift: number;
  /** A pitched roof's triangles in the building's frame (y from its base), or null for
   * a flat cap. */
  pitched: Pick<PitchedRoofData, 'positions' | 'normals' | 'colors' | 'bodyFloats' | 'soffits'> | null;
  /** Its walls as its facade lays them out (Matched or Simple shared base grid). Absent,
   * the footprint's own edges take the generic module. */
  walls?: readonly SkylineWall[];
  /** Its id, which picks the one lit window of a Simple building as the facade's does. */
  id?: string;
  /** What its lit window glows, linear; absent is SKYLINE_LIT_COLOR. */
  litColor?: THREE.Color;
}

/** Walls run this far into the ground, so a box on a slope or a mound shows no gap
 * under its downhill side. */
export const WALL_SINK = 0.4;
/** The fallback generic window module when no WorldBuilding is supplied. */
const SKYLINE_BAY_WIDTH = 3.2;
const SKYLINE_FLOOR_HEIGHT = 3.1;
const GENERIC_PROFILE: FacadeProfile = {
  firstFloorHeight: 1.6,
  roofPadding: 0.8,
  sidePadding: 1.0,
  windowWidth: 1.3,
  windowHeight: 1.55,
  windowSpacingX: SKYLINE_BAY_WIDTH,
  windowSpacingY: SKYLINE_FLOOR_HEIGHT,
  wallColor: '#808080',
  windowColor: '#FFD98A',
  doorColor: '#000000',
  litRatio: 0,
};
/** The warm lamp most lit windows are (facadePalette.ts's stockholm-dusk litWindow). */
const SKYLINE_LIT_COLOR = new THREE.Color('#FFD98A');
/** How a facade's frames are painted (buildingFacade.ts): the dressing's stone where the
 * period has light frames, the wall darkened where it has not. */
const TRIM_STONE = new THREE.Color('#E6DECB');
const DEFAULT_DOOR_COLOR = new THREE.Color('#3B312B');
const DARK_FRAME = 0.34;
const LIGHT_FRAME = 0.92;
const DEFAULT_FRAME_WIDTH = 0.06;

const ROOF = 1;
const WALL = 0;

interface Buffers {
  positions: number[];
  normals: number[];
  colors: number[];
  pos: number[];
  grid: number[];
  window: number[];
  extra: number[];
  frame: number[];
  lit: number[];
  door: number[];
  ground: number[];
  trim: number[];
  index: number[];
}

/** Every attribute of one vertex; the grid, window and colours are the wall's. */
function pushVertex(
  out: Buffers,
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
  albedo: THREE.Color,
  along: number, up: number,
  wallLength: number, wallHeight: number,
  wall: SkylineWall | null,
  lit: THREE.Color,
  kind: number,
): number {
  out.positions.push(x, y, z);
  out.normals.push(nx, ny, nz);
  out.colors.push(albedo.r, albedo.g, albedo.b);
  out.pos.push(along, up, wallLength, wallHeight);
  if (wall) {
    out.grid.push(wall.startX, wall.startY, wall.columns, wall.rows);
    out.window.push(wall.windowWidth, wall.windowHeight, wall.spacingX, wall.spacingY);
    // The kind's slot is a wall's paint too, below zero so that it is never taken for a roof.
    out.extra.push(wall.litColumn + 1, wall.shopTop, kind === WALL ? -(wall.paintCode ?? 0) : kind, wall.shopCode ?? 0);
    out.frame.push(wall.frameColor.r, wall.frameColor.g, wall.frameColor.b, wall.frameWidth ?? DEFAULT_FRAME_WIDTH);
    out.lit.push(lit.r, lit.g, lit.b, wall.wallSeedKey ?? 0);
    out.door.push(wall.doorCenterX ?? 0, wall.doorBottom ?? 0, wall.doorWidth ?? 0, wall.doorTop ?? 0);
    out.ground.push(wall.groundStart ?? 0, wall.groundEnd ?? 0, wall.plinthHeight ?? 0, wall.corniceHeight ?? 0);
    const doorCol = wall.doorColor ?? DEFAULT_DOOR_COLOR;
    out.trim.push(doorCol.r, doorCol.g, doorCol.b, wall.trimTone ?? 0);
  } else {
    out.grid.push(0, 0, 0, 0);
    out.window.push(1, 1, 1, 1);
    out.extra.push(0, 0, kind, 0);
    out.frame.push(0, 0, 0, DEFAULT_FRAME_WIDTH);
    out.lit.push(lit.r, lit.g, lit.b, 0);
    out.door.push(0, 0, 0, 0);
    out.ground.push(0, 0, 0, 0);
    out.trim.push(0, 0, 0, 0);
  }
  return out.positions.length / 3 - 1;
}

/** Signed area of a ring in the x/z plane, positive when it winds counter-clockwise
 * looking down the +y axis onto it. */
function signedArea(ring: readonly LocalPoint[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

const frameFor = (wallColor: THREE.Color, out = new THREE.Color()) => out.copy(wallColor).multiplyScalar(DARK_FRAME);

const paintCodeOf = (finish: FacadeFinish | undefined): number =>
  finish ? PAINT_ZONES.indexOf(finish.zone) + 8 * finish.paint : 0;

function frameColorFor(wallColor: THREE.Color, lightFrames: boolean, trimTone: number, finish?: FacadeFinish): THREE.Color {
  if (finish && finish.joinery !== null) return new THREE.Color(JOINERY_COLORS[finish.joinery]);
  if (!lightFrames) return frameFor(wallColor);
  const trim = trimTone >= 0
    ? wallColor.clone().lerp(TRIM_STONE, trimTone)
    : wallColor.clone().multiplyScalar(1 + trimTone);
  return trim.multiplyScalar(LIGHT_FRAME);
}

/**
 * Fast Simple-look walls powered by `solveBaseFacadeGrid`: zero spatial or ornament
 * queries, yet matches near facades' exact canonical ring winding, window archetype and
 * variant scales, storey grid, frame width and colour (`B_LIGHT_FRAMES`), lit window
 * placement, and nominal plinth/cornice bands.
 */
export function simpleSkylineWalls(building: WorldBuilding): { walls: SkylineWall[]; litColor: THREE.Color } | null {
  const base = solveBaseFacadeGrid(building);
  if (!base) return null;
  const { resolved, lightFrames, trimTone, basePlinth, baseCornice, litWall } = base;
  const wallColor = new THREE.Color(resolved.profile.wallColor);
  const frameColor = frameColorFor(wallColor, lightFrames, trimTone, base.finish);
  const litColor = new THREE.Color(resolved.profile.windowColor);
  const walls: SkylineWall[] = base.walls.map((wall, wallIndex) => {
    const hasGrid = wall.layout.columns > 0 && wall.layout.rows > 0;
    const topClear = hasGrid ? building.height - wall.layout.endY : building.height;
    const corniceHeight = Math.min(baseCornice, Math.max(0, topClear - 0.06), building.height * 0.18);
    const plinthHeight = Math.min(basePlinth, Math.max(0, (hasGrid ? wall.layout.startY : building.height) - 0.06), building.height * 0.25);
    return {
      start: wall.start,
      end: wall.end,
      outwardX: wall.outwardX,
      outwardZ: wall.outwardZ,
      startX: wall.layout.startX,
      startY: wall.layout.startY,
      columns: wall.layout.columns,
      rows: wall.layout.rows,
      windowWidth: resolved.profile.windowWidth,
      windowHeight: resolved.profile.windowHeight,
      spacingX: resolved.profile.windowSpacingX,
      spacingY: resolved.profile.windowSpacingY,
      litColumn: litWall && litWall.wallIndex === wallIndex ? litWall.column : -1,
      shopTop: 0,
      shopCode: 0,
      paintCode: paintCodeOf(base.finish),
      frameWidth: 0.055 + Math.floor(wall.seed * 4) * 0.012,
      wallSeedKey: windowNoiseKey(wall.seed),
      plinthHeight,
      corniceHeight: corniceHeight >= 0.15 ? corniceHeight : 0,
      trimTone,
      wallColor,
      frameColor,
    };
  });
  return { walls, litColor };
}

/**
 * Fallback generic walls for hand-crafted SkylineBuilding fixtures or elevated minHeight
 * parts where no full WorldBuilding record is used.
 */
export function genericSkylineWalls(building: Pick<SkylineBuilding, 'ring' | 'yards' | 'height' | 'minHeight' | 'wallColor' | 'id'>): SkylineWall[] {
  const { height, wallColor } = building;
  const minHeight = building.minHeight && building.minHeight > 0 ? Math.min(building.minHeight, height - 0.5) : 0;
  const spanHeight = Math.max(0.5, height - minHeight);
  const frameColor = frameFor(wallColor);
  const walls: SkylineWall[] = [];
  for (const ring of [building.ring, ...(building.yards ?? [])]) {
    // A yard's walls face into it.
    const outwardSign = signedArea(ring) > 0 === (ring === building.ring) ? 1 : -1;
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-3) continue;
      const layout = solveFacadeLayout(length, spanHeight, GENERIC_PROFILE) ?? blankFacadeLayout(length);
      walls.push({
        start: a,
        end: b,
        outwardX: ((b.z - a.z) / length) * outwardSign,
        outwardZ: (-(b.x - a.x) / length) * outwardSign,
        startX: layout.startX,
        startY: layout.startY,
        columns: layout.columns,
        rows: layout.rows,
        windowWidth: GENERIC_PROFILE.windowWidth,
        windowHeight: GENERIC_PROFILE.windowHeight,
        spacingX: GENERIC_PROFILE.windowSpacingX,
        spacingY: GENERIC_PROFILE.windowSpacingY,
        litColumn: -1,
        shopTop: 0,
        shopCode: 0,
        frameWidth: DEFAULT_FRAME_WIDTH,
        wallSeedKey: 0,
        wallColor,
        frameColor,
      });
    }
  }
  if (building.id) {
    const lit = litWindowFor(building.id, walls.map((wall) => ({ layout: { columns: wall.columns, rows: wall.rows } as FacadeLayout })));
    if (lit) walls[lit.wallIndex].litColumn = lit.column;
  }
  return walls;
}

function doorStyleIndexFor(kind: NonNullable<TerminalVelocityFacadeBuilding['walls'][number]['door']>['style']['kind']): number {
  switch (kind) {
    case 'glazed': return 1;
    case 'double': return 2;
    case 'shopfront': return 3;
    case 'service': return 4;
    default: return 0;
  }
}

/**
 * The Matched look's walls: a facade record's own (buildFacadeRecord), with the grid,
 * frames, lit window, door, ground slope, plinth, cornice, and shopfront it draws. A
 * party wall is blank, as it is up close.
 */
export function skylineWallsOf(record: TerminalVelocityFacadeBuilding): SkylineWall[] {
  return record.walls.map((wall) => {
    const dx = Math.cos(wall.yaw) * wall.width / 2;
    const dz = Math.sin(wall.yaw) * wall.width / 2;
    const wallColor = new THREE.Color(wall.profile.wallColor);
    const ornament = wall.ornament;
    const trimTone = ornament?.trimTone ?? 0;
    const frameColor = frameColorFor(wallColor, Boolean(ornament && (ornament.bits & ORNAMENT_BITS.lightFrames)), trimTone, wall.finish);
    const blank = wall.shared === true;
    const shopCode = ornament?.shopfront ? packOrnament(ornament)[3] : 0;
    let doorColor: THREE.Color | undefined;
    if (wall.door) {
      const swatchIdx = doorSwatchIndex(wall.door.style);
      const baseDoor = new THREE.Color(swatchIdx >= 0 ? DOOR_PALETTE[swatchIdx] : wall.profile.doorColor);
      const styleShade = 0.82 + doorStyleIndexFor(wall.door.style.kind) * 0.045;
      doorColor = baseDoor.multiplyScalar(styleShade);
    }
    return {
      start: { x: wall.centerX - dx, z: wall.centerZ - dz },
      end: { x: wall.centerX + dx, z: wall.centerZ + dz },
      outwardX: wall.outwardX,
      outwardZ: wall.outwardZ,
      startX: wall.layout.startX,
      startY: wall.layout.startY,
      columns: blank ? 0 : wall.layout.columns,
      rows: blank ? 0 : wall.layout.rows,
      windowWidth: wall.profile.windowWidth,
      windowHeight: wall.profile.windowHeight,
      spacingX: wall.profile.windowSpacingX,
      spacingY: wall.profile.windowSpacingY,
      litColumn: wall.litWindow ?? -1,
      shopTop: ornament?.shopfront ? ornament.groundTop : 0,
      shopCode,
      paintCode: paintCodeOf(wall.finish),
      frameWidth: 0.055 + Math.floor(wall.seed * 4) * 0.012,
      wallSeedKey: windowNoiseKey(wall.seed),
      ...(wall.door ? {
        doorCenterX: wall.door.centerX,
        doorBottom: wall.door.bottom,
        doorWidth: wall.door.width,
        doorTop: wall.door.bottom + wall.door.height,
        doorColor,
      } : {}),
      ...(wall.ground ? { groundStart: wall.ground.start, groundEnd: wall.ground.end } : {}),
      plinthHeight: ornament?.plinthHeight ?? 0,
      corniceHeight: ornament?.corniceHeight ?? 0,
      trimTone,
      wallColor,
      frameColor,
    };
  });
}

function addWalls(out: Buffers, building: SkylineBuilding): void {
  const { baseY, height } = building;
  const minHeight = building.minHeight && building.minHeight > 0 ? Math.min(building.minHeight, height - 0.5) : 0;
  // Elevated parts (skybridges, overhangs) start cleanly at baseY + minHeight rather than
  // sinking below ground.
  const bottom = minHeight > 0
    ? baseY + minHeight
    : Math.min(baseY, building.footing ?? baseY) - WALL_SINK;
  const wallOriginY = baseY + minHeight;
  const wallHeight = Math.max(0.5, height - minHeight);
  // Raise flat-roofed skyline wall tops up to the roof cap (baseY + height + capLift) to
  // close the 3.5-4.7cm slit visible under flat roofs across the LOD fade band.
  const top = building.pitched ? baseY + height : baseY + height + building.capLift;
  const lit = building.litColor ?? SKYLINE_LIT_COLOR;
  const walls = minHeight > 0 ? genericSkylineWalls(building) : (building.walls ?? genericSkylineWalls(building));
  for (const wall of walls) {
    const { start: a, end: b } = wall;
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 1e-3) continue;
    const nx = wall.outwardX;
    const nz = wall.outwardZ;
    const corners: Array<[number, number, number, number]> = [
      [a.x, bottom, a.z, 0],
      [b.x, bottom, b.z, length],
      [b.x, top, b.z, length],
      [a.x, top, a.z, 0],
    ];
    const first = out.positions.length / 3;
    for (const [x, y, z, along] of corners) {
      pushVertex(out, x, y, z, nx, 0, nz, wall.wallColor, along, y - wallOriginY, length, wallHeight, wall, lit, WALL);
    }
    // Wound so its front faces along the outward normal: corners 0, 1, 2 face
    // (b - a) x up, which is (-dz, 0, dx); flipped when the outward normal is the other way.
    const facesOut = (-(b.z - a.z)) * nx + (b.x - a.x) * nz > 0;
    const order = facesOut ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const corner of order) out.index.push(first + corner);
  }
}

const soffitColor = new THREE.Color();

/** Solid downward-facing underside cap for an elevated part so looking up under a
 * skybridge or overhang never sees into hollow walls. */
function addUndersideCap(out: Buffers, building: SkylineBuilding): void {
  const minHeight = building.minHeight && building.minHeight > 0 ? Math.min(building.minHeight, building.height - 0.5) : 0;
  if (!(minHeight > 0)) return;
  const { ring, baseY, wallColor } = building;
  const contour = ring.map((point) => new THREE.Vector2(point.x, point.z));
  const triangles = THREE.ShapeUtils.triangulateShape(contour, []);
  const y = baseY + minHeight;
  soffitColor.copy(wallColor).multiplyScalar(0.62);
  for (const [i0, i1, i2] of triangles) {
    const p0 = ring[i0];
    const p1 = ring[i1];
    const p2 = ring[i2];
    const upward = (p2.x - p0.x) * (p1.z - p0.z) - (p2.z - p0.z) * (p1.x - p0.x) > 0;
    const corners = upward ? [p0, p2, p1] : [p0, p1, p2];
    for (const point of corners) {
      out.index.push(pushVertex(out, point.x, y, point.z, 0, -1, 0, soffitColor, 0, 0, 0, 0, null, SKYLINE_LIT_COLOR, ROOF));
    }
  }
}

function addFlatRoof(out: Buffers, building: SkylineBuilding): void {
  const { baseY, height, roofColor, capLift, yards = [] } = building;
  const contours = [building.ring, ...yards].map((outline) => outline.map((point) => new THREE.Vector2(point.x, point.z)));
  // Drops each contour's closing point, so the corners are read back off the contours.
  const triangles = THREE.ShapeUtils.triangulateShape(contours[0], contours.slice(1));
  const ring = contours.flatMap((contour) => contour.map((point) => ({ x: point.x, z: point.y })));
  const y = baseY + height + capLift;
  for (const [i0, i1, i2] of triangles) {
    const p0 = ring[i0];
    const p1 = ring[i1];
    const p2 = ring[i2];
    // Facing up: the cross product's y is (p2 - p0) x (p1 - p0) in x/z, and a triangle
    // wound the other way round is flipped rather than left facing the ground.
    const upward = (p2.x - p0.x) * (p1.z - p0.z) - (p2.z - p0.z) * (p1.x - p0.x) > 0;
    const corners = upward ? [p0, p1, p2] : [p0, p2, p1];
    for (const point of corners) {
      out.index.push(pushVertex(out, point.x, y, point.z, 0, 1, 0, roofColor, 0, 0, 0, 0, null, SKYLINE_LIT_COLOR, ROOF));
    }
  }
}

const pitchedColor = new THREE.Color();

function addPitchedRoof(out: Buffers, building: SkylineBuilding): void {
  const { positions, normals, colors, bodyFloats, soffits } = building.pitched!;
  // Emit underside soffit backfaces first so overhanging eaves match near pitched roofs'
  // DoubleSide material without turning backface culling off on walls.
  for (let tri = 0; soffits && tri + 8 < bodyFloats; tri += 9) {
    for (const offset of [0, 6, 3]) {
      const idx = tri + offset;
      pitchedColor.setRGB(colors[idx], colors[idx + 1], colors[idx + 2]);
      out.index.push(pushVertex(
        out,
        positions[idx], positions[idx + 1] + building.baseY, positions[idx + 2],
        -normals[idx], -normals[idx + 1], -normals[idx + 2],
        pitchedColor, 0, 0, 0, 0, null, SKYLINE_LIT_COLOR, ROOF,
      ));
    }
  }
  for (let index = 0; index < bodyFloats; index += 3) {
    pitchedColor.setRGB(colors[index], colors[index + 1], colors[index + 2]);
    out.index.push(pushVertex(
      out,
      positions[index], positions[index + 1] + building.baseY, positions[index + 2],
      normals[index], normals[index + 1], normals[index + 2],
      pitchedColor, 0, 0, 0, 0, null, SKYLINE_LIT_COLOR, ROOF,
    ));
  }
}

/**
 * One cell's buildings as a single indexed geometry: walls, then roofs (12 vertex
 * attributes total, well under WebGL2's 16-attribute guarantee).
 */
/** One cell's geometry, built one building at a time by `addSkylineBuilding` so a cell
 * with more buildings than fit in a frame's budget can be spread across several (see
 * `beginSkylineGeometry`/`finishSkylineGeometry` in threeWorld.ts's `buildSkylineCell`) —
 * a single dense central-Stockholm cell cost up to 58 ms built whole. */
export interface SkylineGeometryBuild {
  out: Buffers;
  faceBuildings: number[];
}

export function beginSkylineGeometry(): SkylineGeometryBuild {
  return {
    out: {
      positions: [], normals: [], colors: [], pos: [], grid: [], window: [], extra: [],
      frame: [], lit: [], door: [], ground: [], trim: [], index: [],
    },
    faceBuildings: [],
  };
}

/** Adds one building's walls, underside and roof to a geometry build in progress. */
export function addSkylineBuilding(
  build: SkylineGeometryBuild,
  buildingIndex: number,
  building: SkylineBuilding,
  roofs = true,
): void {
  if (building.ring.length < 3 || !(building.height > 0)) return;
  const { out, faceBuildings } = build;
  const before = out.index.length;
  addWalls(out, building);
  addUndersideCap(out, building);
  if (!roofs) {
    // Nothing.
  } else if (building.pitched) addPitchedRoof(out, building);
  else addFlatRoof(out, building);
  for (let face = before; face < out.index.length; face += 3) faceBuildings.push(buildingIndex);
}

/** Turns a finished geometry build into a mesh-ready buffer geometry, or null if every
 * building in it was skipped (too few ring points, non-positive height). */
export function finishSkylineGeometry(build: SkylineGeometryBuild): THREE.BufferGeometry | null {
  const out = build.out;
  if (!out.index.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(out.normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(out.colors, 3));
  geometry.setAttribute('aSkyPos', new THREE.Float32BufferAttribute(out.pos, 4));
  geometry.setAttribute('aSkyGrid', new THREE.Float32BufferAttribute(out.grid, 4));
  geometry.setAttribute('aSkyWindow', new THREE.Float32BufferAttribute(out.window, 4));
  geometry.setAttribute('aSkyExtra', new THREE.Float32BufferAttribute(out.extra, 4));
  geometry.setAttribute('aSkyFrame', new THREE.Float32BufferAttribute(out.frame, 4));
  geometry.setAttribute('aSkyLit', new THREE.Float32BufferAttribute(out.lit, 4));
  geometry.setAttribute('aSkyDoor', new THREE.Float32BufferAttribute(out.door, 4));
  geometry.setAttribute('aSkyGround', new THREE.Float32BufferAttribute(out.ground, 4));
  geometry.setAttribute('aSkyTrim', new THREE.Float32BufferAttribute(out.trim, 4));
  const vertices = out.positions.length / 3;
  geometry.setIndex(vertices > 65_535 ? new THREE.Uint32BufferAttribute(out.index, 1) : new THREE.Uint16BufferAttribute(out.index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** Builds a whole cell's geometry in one call: callers with no need to spread the work
 * across slices (tests, shaderWarmup's dummy cell, the near tier's facade-cap fallback). */
export function buildSkylineGeometry(
  buildings: readonly SkylineBuilding[],
  options: { faceBuildings?: number[]; roofs?: boolean } = {},
): THREE.BufferGeometry | null {
  const { faceBuildings, roofs = true } = options;
  const build = beginSkylineGeometry();
  buildings.forEach((building, buildingIndex) => addSkylineBuilding(build, buildingIndex, building, roofs));
  if (faceBuildings) faceBuildings.push(...build.faceBuildings);
  return finishSkylineGeometry(build);
}

const glsl = (value: number) => value.toFixed(4);
const glslColor = (hex: string) => {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};

const SKYLINE_VERTEX_SHADER = `
  attribute vec4 aSkyPos;
  attribute vec4 aSkyGrid;
  attribute vec4 aSkyWindow;
  attribute vec4 aSkyExtra;
  attribute vec4 aSkyFrame;
  attribute vec4 aSkyLit;
  attribute vec4 aSkyDoor;
  attribute vec4 aSkyGround;
  attribute vec4 aSkyTrim;
  varying vec3 vAlbedo;
  varying vec4 vSkyPos;
  varying vec4 vSkyGrid;
  varying vec4 vSkyWindow;
  varying vec4 vSkyExtra;
  varying vec4 vSkyFrame;
  varying vec4 vSkyLit;
  varying vec4 vSkyDoor;
  varying vec4 vSkyGround;
  varying vec4 vSkyTrim;
  varying vec3 vWorldNormal;
  varying vec3 vViewPosition;
  varying vec2 vWorldXZ;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  #include <shadowmap_pars_vertex>

  void main() {
    vAlbedo = color;
    vSkyPos = aSkyPos;
    vSkyGrid = aSkyGrid;
    vSkyWindow = aSkyWindow;
    vSkyExtra = aSkyExtra;
    vSkyFrame = aSkyFrame;
    vSkyLit = aSkyLit;
    vSkyDoor = aSkyDoor;
    vSkyGround = aSkyGround;
    vSkyTrim = aSkyTrim;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec3 transformed = vec3(position);
    vec3 transformedNormal = normalMatrix * normal;
    #include <project_vertex>
    vViewPosition = mvPosition.xyz;
    vWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;
    #include <worldpos_vertex>
    #include <shadowmap_vertex>
    #include <logdepthbuf_vertex>
  }
`;

const SM = SHOPFRONT_METRICS;

const SKYLINE_FRAGMENT_SHADER = `
  uniform vec3 fogColor;
  uniform float fogDensity;
  uniform float uWindowGlow;
  uniform float uWindowVariety;
  uniform float uWallSunResponse;
  uniform float uReceiveShadow;
  uniform vec3 uSignPalette[${SIGN_PALETTE.length}];
  ${PAINT_ZONES_GLSL}
  ${LOD_FADE_PARS_GLSL}
  ${ROOM_VARIETY_GLSL}

  varying vec3 vAlbedo;
  varying vec4 vSkyPos;
  varying vec4 vSkyGrid;
  varying vec4 vSkyWindow;
  varying vec4 vSkyExtra;
  varying vec4 vSkyFrame;
  varying vec4 vSkyLit;
  varying vec4 vSkyDoor;
  varying vec4 vSkyGround;
  varying vec4 vSkyTrim;
  varying vec3 vWorldNormal;
  varying vec3 vViewPosition;
  varying vec2 vWorldXZ;

  #include <common>
  #include <packing>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  #include <logdepthbuf_pars_fragment>
${SCENE_LIGHTING_PARS_GLSL}${CLOUD_SHADOW_GLSL}${WET_SURFACE_GLSL}${WALL_WEAR_GLSL}${WET_WALL_GLSL}${HAZE_GLSL}

  const float BELT_HALF = ${glsl(ORNAMENT_METRICS.belt / 2)};
  const float FASCIA = ${glsl(SM.fascia)};
  const float FASCIA_MIN = ${glsl(SM.fasciaMin)};
  const float FASCIA_FLOOR = ${glsl(SM.fasciaFloor)};
  const float PIER = ${glsl(SM.pier)};
  const float SHOP_DOOR_MARGIN = ${glsl(SM.doorMargin)};
  const float RISER_BAYS = ${glsl(SM.riser.bays)};
  const float RISER_GLAZED = ${glsl(SM.riser.glazed)};
  const float RISER_ARCHED = ${glsl(SM.riser.arched)};
  const float GROUND_CLEARANCE = ${glsl(WINDOW_GROUND_CLEARANCE)};
  const float GROUND_PLINTH = ${glsl(GROUND_PLINTH_HEIGHT)};
  const vec3 TRIM_STONE = ${glslColor('#E6DECB')};
  const vec3 PLINTH_STONE = ${glslColor('#6E6A65')};
  const vec3 SHOP_FRAME = ${glslColor('#2A2622')};
  const vec3 SHOP_LIGHT = ${glslColor('#C6D2C4')};
  const vec3 GRIME = ${glslColor('#2B2925')};
  const float SHOP_GLOW = 0.6;

  /**
   * A roof as the near tier's MeshStandardMaterial roofs are lit: Lambert under the scene's
   * own hemisphere and directional lights, read from Three's light uniforms, so the two
   * meet without a seam in the fade's band, where they share the pixels of one roof.
   */
  vec3 shadeRoof(vec3 albedo, vec3 worldNormal, float shadowMask) {
    vec3 normal = normalize((viewMatrix * vec4(worldNormal, 0.0)).xyz);
    vec3 irradiance = vec3(0.0);
    #if NUM_HEMI_LIGHTS > 0
      #pragma unroll_loop_start
      for (int i = 0; i < NUM_HEMI_LIGHTS; i++) {
        irradiance += getHemisphereLightIrradiance(hemisphereLights[i], normal);
      }
      #pragma unroll_loop_end
    #endif
    #if NUM_DIR_LIGHTS > 0
      IncidentLight sun;
      #pragma unroll_loop_start
      for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
        getDirectionalLightInfo(directionalLights[i], sun);
        irradiance += saturate(dot(normal, sun.direction)) * sun.color * shadowMask;
      }
      #pragma unroll_loop_end
    #endif
    return albedo * irradiance * RECIPROCAL_PI;
  }

  /** The facade shader's own: 1 inside [0, size], anti-aliased over a pixel. */
  float bandMask(float value, float size, float scale) {
    float aa = max(scale, 1e-5);
    return smoothstep(-aa, aa, min(value, size - value));
  }
  float above(float value, float edge, float scale) {
    float aa = max(scale, 1e-5);
    return smoothstep(edge - aa, edge + aa, value);
  }

  void main() {
    lodFade(vWorldXZ);
    // First, and once: the haze has a building before it has the block behind it, and what
    // is all haze needs no windows. The derivatives before it: past a return they are undefined.
    float pixelX = fwidth(vSkyPos.x);
    float pixelY = fwidth(vSkyPos.y);
    #include <logdepthbuf_fragment>
    float fogDepth = -vViewPosition.z;
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * fogDepth * fogDepth);
    // The sky's colour where the sky is behind: these are what stands up into it.
    gl_FragColor = vec4(0.0);
    vec3 haze = hazeBehind(fogColor, fogFactor, lampWorldPosition(vViewPosition) - cameraPosition);
    if (fogFactor > 0.985) {
      gl_FragColor = vec4(haze, 1.0);
      return;
    }
    vec3 wall = vAlbedo;
    vec3 albedo = wall;
    vec3 emissive = vec3(0.0);
    bool roof = vSkyExtra.z > 0.5;
    if (!roof) {
      float x = vSkyPos.x;
      float y = vSkyPos.y;
      float wallLength = max(vSkyPos.z, 0.001);
      float wallTop = vSkyPos.w;
      float trimTone = vSkyTrim.w;
      int paintCode = int(0.5 - vSkyExtra.z);
      albedo = paintZones(wall, paintCode & 7, paintCode >> 3, vec2(x, y), vSkyGrid, vSkyWindow, vec2(pixelX, pixelY));
      vec3 trim = trimTone >= 0.0
        ? mix(wall, TRIM_STONE, trimTone)
        : wall * (1.0 + trimTone);

      // Ground slope, plinth, and top cornice matching FACADE_FRAGMENT_SHADER.
      float groundStart = vSkyGround.x;
      float groundEnd = vSkyGround.y;
      float groundHere = mix(groundStart, groundEnd, clamp(x / wallLength, 0.0, 1.0));
      float plinthTop = max(vSkyGround.z, groundHere + GROUND_PLINTH * smoothstep(0.0, GROUND_PLINTH, groundHere));
      float corniceHeight = vSkyGround.w;
      float corniceBottom = wallTop - corniceHeight;
      if (plinthTop > 0.0) {
        vec3 plinth = mix(wall, PLINTH_STONE, 0.65) * 0.85;
        plinth = mix(plinth, mix(wall, PLINTH_STONE, 0.5) * 1.08, above(y, plinthTop - 0.06, pixelY));
        albedo = mix(albedo, plinth, 1.0 - above(y, plinthTop, pixelY));
      }
      if (corniceHeight > 0.0) {
        float t = (y - corniceBottom) / corniceHeight;
        float tPixel = pixelY / corniceHeight;
        vec3 cornice = mix(trim * 0.5, trim, above(t, 0.17, tPixel));
        cornice = mix(cornice, trim * 1.08, above(t, 0.86, tPixel));
        albedo = mix(albedo, cornice, above(y, corniceBottom, pixelY));
      }
      #ifdef WEATHERED_FACADES
      albedo = wornWall(albedo, x, y, groundHere, wallTop, floor(vSkyLit.w + 0.5), 0.0, 1.0);
      #endif

      float ww = vSkyWindow.x;
      float wh = vSkyWindow.y;
      float sx = vSkyWindow.z;
      float sy = vSkyWindow.w;
      // Rounded for the same reason as the facade's (buildingFacade.ts).
      float columns = floor(vSkyGrid.z + 0.5);
      float rows = floor(vSkyGrid.w + 0.5);
      float rx = x - vSkyGrid.x;
      float ry = y - vSkyGrid.y;
      // Cells centred on their own window, as the facade shader lays them.
      float cellX = floor((rx + (sx - ww) * 0.5) / sx);
      float cellY = floor((ry + (sy - wh) * 0.5) / sy);
      float u = rx - cellX * sx - ww * 0.5;
      float v = ry - cellY * sy - wh * 0.5;
      float shopTop = vSkyExtra.y;
      int shopCode = int(vSkyExtra.w + 0.5);
      int shopScheme = shopCode - (shopCode / 4) * 4;
      bool hasShop = shopTop > 0.0 && shopScheme > 0;
      bool inColumns = cellX >= 0.0 && cellX < columns;

      bool hasDoor = vSkyDoor.z > 0.01;
      float doorCenterX = vSkyDoor.x;
      float doorBottom = vSkyDoor.y;
      float doorHalf = vSkyDoor.z * 0.5;
      float doorTop = vSkyDoor.w;
      bool onDoor = hasDoor && abs(x - doorCenterX) <= doorHalf && y >= doorBottom && y <= doorTop;

      // The facade's unlit glazing: dark, with a little of the sky it faces.
      vec3 darkGlass = mix(mix(wall * 0.12, vec3(0.08, 0.12, 0.16), 0.55), uSkyColor * 0.5, 0.35);
      float glowScale = mix(0.12, 1.0, uNightFactor);

      // Shopfront parity: bounded uSignPalette fascia, scheme riser/glassHalf, door margin,
      // and cool green-grey night glass matching FACADE_FRAGMENT_SHADER's far range.
      if (hasShop && y < shopTop - BELT_HALF && !onDoor) {
        float fasciaTop = shopTop - BELT_HALF - 0.04;
        float fascia = clamp(fasciaTop - FASCIA_FLOOR, FASCIA_MIN, FASCIA);
        float fasciaBottom = fasciaTop - fascia;
        float glassTop = fasciaBottom - 0.08;
        float bayHalf = (sx - PIER) * 0.5;
        float firstCentre = vSkyGrid.x + ww * 0.5;
        float shopLeft = firstCentre - bayHalf - PIER * 0.5;
        float shopWidth = (columns - 1.0) * sx + bayHalf * 2.0 + PIER;
        int signIndex = clamp(shopCode / 4, 0, ${SIGN_PALETTE.length - 1});
        if (columns > 0.0) {
          float along = bandMask(x - shopLeft, shopWidth, pixelX);
          vec3 board = mix(uSignPalette[signIndex], GRIME, 0.45);
          albedo = mix(albedo, board, along * bandMask(y - fasciaBottom, fascia, pixelY));
        }
        float bayCentre = firstCentre + cellX * sx;
        bool bayClear = inColumns
          && (!hasDoor || abs(bayCentre - doorCenterX) >= bayHalf + doorHalf + SHOP_DOOR_MARGIN);
        if (bayClear && y < fasciaBottom) {
          float riser = shopScheme == 1 ? RISER_BAYS : (shopScheme == 2 ? RISER_GLAZED : RISER_ARCHED);
          float glassHalf = shopScheme == 2 ? sx * 0.5 - 0.05 : bayHalf;
          float au = abs(u);
          float riserMask = (1.0 - above(au, glassHalf, pixelX)) * (1.0 - above(y, riser, pixelY));
          vec3 riserColor = shopScheme == 3 ? trim * 0.9 : SHOP_FRAME * 1.4;
          albedo = mix(albedo, riserColor, riserMask);
          float glass = (1.0 - above(au, glassHalf, pixelX)) * bandMask(y - riser, glassTop - riser, pixelY);
          if (glass > 0.0) {
            float frameW = 0.06;
            float pane = (1.0 - above(au, glassHalf - frameW, pixelX))
              * bandMask(y - riser - frameW, glassTop - riser - frameW * 2.0, pixelY);
            vec3 glassColor = mix(mix(darkGlass, GRIME, 0.3), vec3(0.14), 0.3);
            albedo = mix(albedo, SHOP_FRAME, glass - pane);
            albedo = mix(albedo, glassColor, pane);
            emissive += SHOP_LIGHT * 0.12 * SHOP_GLOW * glowScale * pane * uNightFactor;
          }
        }
      }

      // A shopfront owns its storey: the grid's ground row is not drawn over it.
      bool shopStorey = shopTop > 0.0 && vSkyGrid.y + cellY * sy < shopTop;
      if (inColumns && cellY >= 0.0 && cellY < rows && !shopStorey && !onDoor) {
        float cellLeft = vSkyGrid.x + cellX * sx;
        float cellBottom = vSkyGrid.y + cellY * sy;
        bool cellOverlapsDoor = hasDoor
          && cellLeft < doorCenterX + doorHalf
          && cellLeft + ww > doorCenterX - doorHalf
          && cellBottom < doorTop
          && cellBottom + wh > doorBottom;
        float cellGround = max(
          mix(groundStart, groundEnd, clamp(cellLeft / wallLength, 0.0, 1.0)),
          mix(groundStart, groundEnd, clamp((cellLeft + ww) / wallLength, 0.0, 1.0)));
        bool buried = cellGround > 0.0 && cellBottom < cellGround + GROUND_CLEARANCE;
        if (!cellOverlapsDoor && !buried) {
          float hw = ww * 0.5;
          float hh = wh * 0.5;
          float frameWidth = vSkyFrame.w;
          float opening = bandMask(u + hw, ww, pixelX) * bandMask(v + hh, wh, pixelY);
          float pane = opening
            * bandMask(u + hw - frameWidth, ww - frameWidth * 2.0, pixelX)
            * bandMask(v + hh - frameWidth, wh - frameWidth * 2.0, pixelY);
          float lit = (vSkyExtra.x > 0.5 && abs(cellX - (vSkyExtra.x - 1.0)) < 0.5 && abs(cellY - (rows - 1.0)) < 0.5) ? 1.0 : 0.0;
          vec3 litColor = vSkyLit.rgb;
          if (lit > 0.5) {
            float noiseKey = floor(vSkyLit.w + 0.5);
            float roomVal = roomVarietyHash(noiseKey, cellX, cellY);
            litColor = mix(litColor, vec3(0.78, 0.86, 1.0), step(0.82, roomVal) * uWindowVariety);
            litColor *= 1.0 - step(roomVal, 0.12) * 0.4 * uWindowVariety;
          }
          albedo = mix(albedo, vSkyFrame.rgb, opening - pane);
          albedo = mix(albedo, mix(darkGlass, litColor, lit), pane);
          emissive += litColor * uWindowGlow * glowScale * lit * pane;
        }
      }

      if (onDoor) {
        albedo = vSkyTrim.rgb;
      }

      // Ground contact shadow matching FACADE_FRAGMENT_SHADER's bottom 0.6m darkening.
      float groundContact = 1.0 - smoothstep(0.0, 0.6, y);
      albedo *= 1.0 - groundContact * 0.3;
      #ifdef WEATHERED_FACADES
      if (uWetness > 0.0) albedo *= wetWall(vWorldNormal, x, y, floor(vSkyLit.w + 0.5), max(pixelX, pixelY));
      #endif
    } else if (uWetness > 0.0) {
      albedo *= wetBodyTint(vWorldNormal);
    }
    float shadowMask = (uReceiveShadow > 0.5 ? getShadowMask() : 1.0) * cloudSunlight(lampWorldPosition(vViewPosition));
    // The walls lit as the facades are (shadeSurface, side-lit by FACADE_SUN_RESPONSE); a
    // roof as the near tier's roofs are.
    vec3 color = (roof
      ? shadeRoof(albedo, vWorldNormal, shadowMask)
      : shadeSurfaceWith(albedo, vWorldNormal, shadowMask, vViewPosition, uWallSunResponse, wallNightShare(vSkyPos.y))) + emissive;
    if (roof && uWetness > 0.0) {
      color += wetBodyShine(vWorldNormal, normalize(cameraPosition - lampWorldPosition(vViewPosition)));
    }
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Last, as the near tier's walls and roofs are: the colour comes graded (skyFog.ts).
    // Mixed in linear light, the haze lifted a dark roof into a pale one beside the same
    // roof up close.
    gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, fogFactor);
  }
`;

/** What a skyline material is: a ShaderMaterial on the scene lighting contract
 * (shaderLighting.ts' createSceneLightingUniforms), lit and fogged as the facades are. */
export type SkylineMaterial = THREE.ShaderMaterial;

/**
 * The material skyline cells are drawn with, lit as the facades are (shadeSurface, their
 * side-lit walls, their glass, frames and lit window), so a building past the near tier
 * reads as the same building at a distance rather than as a box with its own idea of a
 * window. A ShaderMaterial on the scene lighting contract: threeWorld hands it the hour
 * (applySceneLighting) and the lamp map (applyLampLight) with the facades'.
 *
 * `lod` is the near tier's edge both sides of the cross-fade read (lodFade.ts), and
 * `side` which side this one is: 1 drawn past the edge (a skyline cell the near tier also
 * covers), -1 drawn inside it (the near tier's buildings that ran out of facade budget),
 * and 0 not on it at all (a cell only the skyline covers).
 */
export function createSkylineMaterial(lod: LodFadeUniforms = createLodFadeUniforms(), side: 1 | 0 | -1 = 0): SkylineMaterial {
  const material = new THREE.ShaderMaterial({
    vertexShader: SKYLINE_VERTEX_SHADER,
    fragmentShader: SKYLINE_FRAGMENT_SHADER,
    uniforms: {
      ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog, THREE.UniformsLib.lights, {
        ...createSceneLightingUniforms(),
        uWindowGlow: { value: 0.8 },
        uWindowVariety: { value: 1 },
        uWallSunResponse: { value: FACADE_SUN_RESPONSE },
        uReceiveShadow: { value: 0 },
        uSignPalette: { value: SIGN_PALETTE.map((hex) => new THREE.Color(hex)) },
        uPaint: { value: paintUniformColors() },
        uLodSide: { value: side },
      }]),
      // Shared by reference, not merged (merge clones): every material on either side of
      // the edge reads the one edge.
      ...lod,
      ...WET_UNIFORMS,
      ...CLOUD_SHADOW_UNIFORMS,
      ...SKY_COLOR_UNIFORMS,
      uSurfaceWear: surfaceWearUniform(),
    },
    vertexColors: true,
    fog: true,
    lights: true,
  });
  material.name = side < 0 ? 'world:skyline:near' : 'world:skyline';
  return material;
}
