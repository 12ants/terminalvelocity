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
import type { LocalPoint } from '@/world/types';
import { FACADE_SUN_RESPONSE, type FacadeProfile } from './buildingFacade';
import { blankFacadeLayout, solveFacadeLayout, type FacadeLayout } from './facadeLayout';
import { ORNAMENT_BITS, ORNAMENT_METRICS, SHOPFRONT_METRICS } from './facadeOrnament';
import { litWindowFor, type NackaFacadeBuilding } from './facadeRecords';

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
 * its window grid, its frames, its lit window and its shop. The skyline draws the window
 * grid the near tier's facade would, so a building crossing the facade radius keeps its
 * rhythm of windows rather than trading it for a generic one.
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
  /** Linear working-space colours, as THREE.Color holds them. */
  wallColor: THREE.Color;
  frameColor: THREE.Color;
}

/** Everything the skyline needs of one building, resolved by the caller from the same
 * caches the near tier draws from, so a building keeps its colours and roof across the
 * switch between the two. */
export interface SkylineBuilding {
  ring: readonly LocalPoint[];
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
  pitched: { positions: Float32Array; normals: Float32Array; colors: Float32Array } | null;
  /** Its walls as its facade lays them out (the Matched look, skylineWallsOf). Absent, the
   * footprint's own edges take the generic module (the Simple look). */
  walls?: readonly SkylineWall[];
  /** Its id, which picks the one lit window of a Simple building as the facade's does. */
  id?: string;
  /** What its lit window glows, linear; absent is SKYLINE_LIT_COLOR. */
  litColor?: THREE.Color;
}

/** Walls run this far into the ground, so a box on a slope or a mound shows no gap
 * under its downhill side. */
const WALL_SINK = 0.4;
/** The Simple look's window module: a storey and a bay, and the window in it, about the
 * city's residential average (buildingFacade.ts' profiles). */
export const SKYLINE_BAY_WIDTH = 3.2;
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
  windowColor: '#ffeaad',
  doorColor: '#000000',
  litRatio: 0,
};
/** The warm lamp most lit windows are (buildingFacade.ts' residential windowColor). */
const SKYLINE_LIT_COLOR = new THREE.Color('#ffeaad');
/** How a facade's frames are painted (buildingFacade.ts): the dressing's stone where the
 * period has light frames, the wall darkened where it has not. */
const TRIM_STONE = new THREE.Color('#E6DECB');
const DARK_FRAME = 0.34;
const LIGHT_FRAME = 0.92;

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
  index: number[];
}

/** Every attribute of one vertex; the grid, window and colours are the wall's. */
function pushVertex(
  out: Buffers,
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
  albedo: THREE.Color,
  along: number, up: number,
  wall: SkylineWall | null,
  lit: THREE.Color,
  kind: number,
): number {
  out.positions.push(x, y, z);
  out.normals.push(nx, ny, nz);
  out.colors.push(albedo.r, albedo.g, albedo.b);
  out.pos.push(along, up);
  if (wall) {
    out.grid.push(wall.startX, wall.startY, wall.columns, wall.rows);
    out.window.push(wall.windowWidth, wall.windowHeight, wall.spacingX, wall.spacingY);
    out.extra.push(wall.litColumn + 1, wall.shopTop, kind, 0);
    out.frame.push(wall.frameColor.r, wall.frameColor.g, wall.frameColor.b);
  } else {
    out.grid.push(0, 0, 0, 0);
    out.window.push(1, 1, 1, 1);
    out.extra.push(0, 0, kind, 0);
    out.frame.push(0, 0, 0);
  }
  out.lit.push(lit.r, lit.g, lit.b);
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

/**
 * The Simple look's walls: the footprint's own edges, each with as many whole modules of
 * the generic grid as fit, and the building's one lit window where the facade would put
 * it (litWindowFor, by id).
 */
export function genericSkylineWalls(building: Pick<SkylineBuilding, 'ring' | 'height' | 'minHeight' | 'wallColor' | 'id'>): SkylineWall[] {
  const { ring, height, wallColor } = building;
  const minHeight = building.minHeight && building.minHeight > 0 ? Math.min(building.minHeight, height - 0.5) : 0;
  const spanHeight = Math.max(0.5, height - minHeight);
  const outwardSign = signedArea(ring) > 0 ? 1 : -1;
  const frameColor = frameFor(wallColor);
  const walls: SkylineWall[] = [];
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
      wallColor,
      frameColor,
    });
  }
  if (building.id) {
    const lit = litWindowFor(building.id, walls.map((wall) => ({ layout: { columns: wall.columns, rows: wall.rows } as FacadeLayout })));
    if (lit) walls[lit.wallIndex].litColumn = lit.column;
  }
  return walls;
}

/**
 * The Matched look's walls: a facade record's own (buildFacadeRecord), with the grid,
 * frames, lit window and shop band it draws. A party wall is blank, as it is up close.
 */
export function skylineWallsOf(record: NackaFacadeBuilding): SkylineWall[] {
  return record.walls.map((wall) => {
    const dx = Math.cos(wall.yaw) * wall.width / 2;
    const dz = Math.sin(wall.yaw) * wall.width / 2;
    const wallColor = new THREE.Color(wall.profile.wallColor);
    const ornament = wall.ornament;
    let frameColor: THREE.Color;
    if (ornament && (ornament.bits & ORNAMENT_BITS.lightFrames)) {
      const trim = ornament.trimTone >= 0
        ? wallColor.clone().lerp(TRIM_STONE, ornament.trimTone)
        : wallColor.clone().multiplyScalar(1 + ornament.trimTone);
      frameColor = trim.multiplyScalar(LIGHT_FRAME);
    } else {
      frameColor = frameFor(wallColor);
    }
    const blank = wall.shared === true;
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
  const top = baseY + height;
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
    for (const [x, y, z, along] of corners) pushVertex(out, x, y, z, nx, 0, nz, wall.wallColor, along, y - wallOriginY, wall, lit, WALL);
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
      out.index.push(pushVertex(out, point.x, y, point.z, 0, -1, 0, soffitColor, 0, 0, null, SKYLINE_LIT_COLOR, ROOF));
    }
  }
}

function addFlatRoof(out: Buffers, building: SkylineBuilding): void {
  const { ring, baseY, height, roofColor, capLift } = building;
  const contour = ring.map((point) => new THREE.Vector2(point.x, point.z));
  const triangles = THREE.ShapeUtils.triangulateShape(contour, []);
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
      out.index.push(pushVertex(out, point.x, y, point.z, 0, 1, 0, roofColor, 0, 0, null, SKYLINE_LIT_COLOR, ROOF));
    }
  }
}

const pitchedColor = new THREE.Color();

function addPitchedRoof(out: Buffers, building: SkylineBuilding): void {
  const { positions, normals, colors } = building.pitched!;
  for (let index = 0; index < positions.length; index += 3) {
    pitchedColor.setRGB(colors[index], colors[index + 1], colors[index + 2]);
    out.index.push(pushVertex(
      out,
      positions[index], positions[index + 1] + building.baseY, positions[index + 2],
      normals[index], normals[index + 1], normals[index + 2],
      pitchedColor, 0, 0, null, SKYLINE_LIT_COLOR, ROOF,
    ));
  }
}

/**
 * One cell's buildings as a single indexed geometry: walls, then roofs. Besides
 * `position`, `normal` and `color` (the wall's or the roof's albedo), each vertex carries
 * its wall's facade: `aSkyPos` (along the wall from its start, up from the base),
 * `aSkyGrid` (the grid's origin, columns, rows), `aSkyWindow` (window size and spacing),
 * `aSkyExtra` (lit column + 1, shop top, 1 on a roof), `aSkyFrame` and `aSkyLit`.
 * `faceBuildings`, given, is filled with each triangle's building, as an index into
 * `buildings`, for a mesh that answers the inspector per building; `roofs: false` leaves the
 * roofs out, for buildings whose roofs are drawn on their own. Null when there is nothing
 * to draw.
 */
export function buildSkylineGeometry(
  buildings: readonly SkylineBuilding[],
  options: { faceBuildings?: number[]; roofs?: boolean } = {},
): THREE.BufferGeometry | null {
  const { faceBuildings, roofs = true } = options;
  const out: Buffers = { positions: [], normals: [], colors: [], pos: [], grid: [], window: [], extra: [], frame: [], lit: [], index: [] };
  buildings.forEach((building, buildingIndex) => {
    if (building.ring.length < 3 || !(building.height > 0)) return;
    const before = out.index.length;
    addWalls(out, building);
    addUndersideCap(out, building);
    if (!roofs) {
      // Nothing.
    } else if (building.pitched) addPitchedRoof(out, building);
    else addFlatRoof(out, building);
    if (faceBuildings) for (let face = before; face < out.index.length; face += 3) faceBuildings.push(buildingIndex);
  });
  if (!out.index.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(out.normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(out.colors, 3));
  geometry.setAttribute('aSkyPos', new THREE.Float32BufferAttribute(out.pos, 2));
  geometry.setAttribute('aSkyGrid', new THREE.Float32BufferAttribute(out.grid, 4));
  geometry.setAttribute('aSkyWindow', new THREE.Float32BufferAttribute(out.window, 4));
  geometry.setAttribute('aSkyExtra', new THREE.Float32BufferAttribute(out.extra, 4));
  geometry.setAttribute('aSkyFrame', new THREE.Float32BufferAttribute(out.frame, 3));
  geometry.setAttribute('aSkyLit', new THREE.Float32BufferAttribute(out.lit, 3));
  const vertices = out.positions.length / 3;
  geometry.setIndex(vertices > 65_535 ? new THREE.Uint32BufferAttribute(out.index, 1) : new THREE.Uint16BufferAttribute(out.index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

const glsl = (value: number) => value.toFixed(4);

const SKYLINE_VERTEX_SHADER = `
  attribute vec2 aSkyPos;
  attribute vec4 aSkyGrid;
  attribute vec4 aSkyWindow;
  attribute vec4 aSkyExtra;
  attribute vec3 aSkyFrame;
  attribute vec3 aSkyLit;
  varying vec3 vAlbedo;
  varying vec2 vSkyPos;
  varying vec4 vSkyGrid;
  varying vec4 vSkyWindow;
  varying vec4 vSkyExtra;
  varying vec3 vSkyFrame;
  varying vec3 vSkyLit;
  varying vec3 vWorldNormal;
  varying vec3 vViewPosition;
  varying float vFogDepth;
  varying vec2 vWorldXZ;

  #include <common>
  #include <logdepthbuf_pars_vertex>

  void main() {
    vAlbedo = color;
    vSkyPos = aSkyPos;
    vSkyGrid = aSkyGrid;
    vSkyWindow = aSkyWindow;
    vSkyExtra = aSkyExtra;
    vSkyFrame = aSkyFrame;
    vSkyLit = aSkyLit;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec3 transformed = vec3(position);
    #include <project_vertex>
    vViewPosition = mvPosition.xyz;
    vFogDepth = -mvPosition.z;
    vWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;
    #include <logdepthbuf_vertex>
  }
`;

const SM = SHOPFRONT_METRICS;

const SKYLINE_FRAGMENT_SHADER = `
  uniform vec3 fogColor;
  uniform float fogDensity;
  uniform float uWindowGlow;
  uniform float uWallSunResponse;
  ${LOD_FADE_PARS_GLSL}

  varying vec3 vAlbedo;
  varying vec2 vSkyPos;
  varying vec4 vSkyGrid;
  varying vec4 vSkyWindow;
  varying vec4 vSkyExtra;
  varying vec3 vSkyFrame;
  varying vec3 vSkyLit;
  varying vec3 vWorldNormal;
  varying vec3 vViewPosition;
  varying float vFogDepth;
  varying vec2 vWorldXZ;

  #include <common>
  #include <lights_pars_begin>
  #include <logdepthbuf_pars_fragment>
${SCENE_LIGHTING_PARS_GLSL}

  const float BELT_HALF = ${glsl(ORNAMENT_METRICS.belt / 2)};
  const float FASCIA = ${glsl(SM.fascia)};
  const float FASCIA_MIN = ${glsl(SM.fasciaMin)};
  const float FASCIA_FLOOR = ${glsl(SM.fasciaFloor)};
  const float PIER = ${glsl(SM.pier)};
  const float RISER = 0.45;
  const float FRAME = 0.06;

  /**
   * A roof as the near tier's MeshStandardMaterial roofs are lit: Lambert under the scene's
   * own hemisphere and directional lights, read from Three's light uniforms, so the two
   * meet without a seam in the fade's band, where they share the pixels of one roof.
   */
  vec3 shadeRoof(vec3 albedo, vec3 worldNormal) {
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
        irradiance += saturate(dot(normal, sun.direction)) * sun.color;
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
    vec3 wall = vAlbedo;
    vec3 albedo = wall;
    vec3 emissive = vec3(0.0);
    bool roof = vSkyExtra.z > 0.5;
    if (!roof) {
      float x = vSkyPos.x;
      float y = vSkyPos.y;
      float pixelX = fwidth(x);
      float pixelY = fwidth(y);
      float ww = vSkyWindow.x;
      float wh = vSkyWindow.y;
      float sx = vSkyWindow.z;
      float sy = vSkyWindow.w;
      float columns = vSkyGrid.z;
      float rows = vSkyGrid.w;
      float rx = x - vSkyGrid.x;
      float ry = y - vSkyGrid.y;
      // Cells centred on their own window, as the facade shader lays them.
      float cellX = floor((rx + (sx - ww) * 0.5) / sx);
      float cellY = floor((ry + (sy - wh) * 0.5) / sy);
      float u = rx - cellX * sx - ww * 0.5;
      float v = ry - cellY * sy - wh * 0.5;
      float shopTop = vSkyExtra.y;
      bool inColumns = cellX >= 0.0 && cellX < columns;
      // The facade's unlit glazing: dark, with a little of the sky it faces.
      vec3 darkGlass = mix(mix(wall * 0.12, vec3(0.08, 0.12, 0.16), 0.55), uSkyColor * 0.5, 0.35);
      float glowScale = mix(0.12, 1.0, uNightFactor);
      // A shopfront owns its storey: the grid's ground row is not drawn over it.
      bool shopStorey = shopTop > 0.0 && vSkyGrid.y + cellY * sy < shopTop;
      if (inColumns && cellY >= 0.0 && cellY < rows && !shopStorey) {
        float hw = ww * 0.5;
        float hh = wh * 0.5;
        float opening = bandMask(u + hw, ww, pixelX) * bandMask(v + hh, wh, pixelY);
        float pane = opening * bandMask(u + hw - FRAME, ww - FRAME * 2.0, pixelX) * bandMask(v + hh - FRAME, wh - FRAME * 2.0, pixelY);
        float lit = (vSkyExtra.x > 0.5 && abs(cellX - (vSkyExtra.x - 1.0)) < 0.5 && abs(cellY - (rows - 1.0)) < 0.5) ? 1.0 : 0.0;
        albedo = mix(albedo, vSkyFrame, opening - pane);
        albedo = mix(albedo, mix(darkGlass, vSkyLit, lit), pane);
        emissive += vSkyLit * uWindowGlow * glowScale * lit * pane;
      }
      if (shopTop > 0.0 && y < shopTop) {
        // shopfrontLevels() in facadeOrnament.ts: the sign band, and the display glass
        // under it in bays between piers on the window grid's columns.
        float fasciaTop = shopTop - BELT_HALF - 0.04;
        float fascia = min(FASCIA, max(FASCIA_MIN, fasciaTop - FASCIA_FLOOR));
        float fasciaBottom = fasciaTop - fascia;
        float glassTop = fasciaBottom - 0.08;
        albedo = mix(albedo, wall * 0.42, bandMask(y - fasciaBottom, fascia, pixelY));
        float seam = mod(rx + (sx - ww) * 0.5, sx);
        float fromSeam = min(seam, sx - seam);
        float bay = inColumns ? above(fromSeam, PIER * 0.5, pixelX) : 0.0;
        float glass = bay * bandMask(y - RISER, glassTop - RISER, pixelY);
        vec3 display = mix(mix(darkGlass, vec3(0.3, 0.3, 0.28), 0.3), vSkyLit, 0.08 * uNightFactor);
        albedo = mix(albedo, display, glass);
        emissive += vSkyLit * uWindowGlow * glowScale * 0.25 * glass * uNightFactor;
      }
    }
    // The walls lit as the facades are (shadeSurface, side-lit by FACADE_SUN_RESPONSE); a
    // roof as the near tier's roofs are.
    vec3 color = (roof ? shadeRoof(albedo, vWorldNormal) : shadeSurfaceWith(albedo, vWorldNormal, 1.0, vViewPosition, uWallSunResponse)) + emissive;
    gl_FragColor = vec4(color, 1.0);
    // Fogged as each tier's own is: a facade before its tone mapping, a MeshStandardMaterial
    // roof after (Three's fog_fragment comes after colorspace_fragment). Mixed in linear light,
    // the haze lifted a dark roof into a pale one beside the same roof up close.
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    if (!roof) gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    if (roof) gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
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
        uWallSunResponse: { value: FACADE_SUN_RESPONSE },
        uLodSide: { value: side },
      }]),
      // Shared by reference, not merged (merge clones): every material on either side of
      // the edge reads the one edge.
      ...lod,
    },
    vertexColors: true,
    fog: true,
    lights: true,
  });
  material.name = side < 0 ? 'world:skyline:near' : 'world:skyline';
  return material;
}
