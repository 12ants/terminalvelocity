/**
 * Ground plane, landuse colours and draw-distance helpers. Extracted from threeWorld.ts
 * unchanged (see docs/plans/2026-12-05-decompose-threeworld.md).
 */
import * as THREE from 'three';
import type { LocalPoint, WorldArea } from '@/world/types';
import { stableNumber } from '@/world/terrain/terrain';
import {
  cityShare,
  densityAt,
  groundToneFor,
  type DensityGrid,
} from '@/world/terrain/groundTone';
import { openWaterNodesJob } from '@/world/terrain/waterLattice';
import { SURFACE_LAWN_ATTRIBUTE, lawnInTown, withGroundSurface } from '@/world/terrain/surfacePattern';
import { createLampLightUniforms, withLampPools } from '@/world/render/shaderLighting';
import {
  GROUND_DITHERING,
  groundSurfaceMaterial,
  type GroundSurfaceMaterial,
} from '@/world/render/worldMaterials';

/**
 * The furthest any tier draws its street detail and near buildings from (the balanced
 * tier's buildingDistance). Buildings are drawn in full only within half of it (the
 * near tier); past that they are the merged skyline (buildingSkyline.ts), out to the
 * tier's skylineDistance, which is what lets them reach as far as the roads do without
 * a draw call or two per building.
 */
export const MAX_BUILDING_DRAW_DISTANCE = 500;
export const MAX_TERRAIN_DRAW_DISTANCE = 1_200;

export function withinDrawDistance(point: LocalPoint, anchorX: number, anchorZ: number, maxDistance: number): boolean {
  const dx = point.x - anchorX;
  const dz = point.z - anchorZ;
  return dx * dx + dz * dz <= maxDistance * maxDistance;
}

/** True if any point of a road/area's geometry falls within maxDistance — a polyline or
 * polygon can span the cutoff, so (unlike a building) checking a single point isn't
 * enough to avoid clipping something that's still partly in range. */
export function anyPointWithinDrawDistance(points: readonly LocalPoint[], anchorX: number, anchorZ: number, maxDistance: number): boolean {
  return points.some((point) => withinDrawDistance(point, anchorX, anchorZ, maxDistance));
}

/**
 * A single untessellated quad spanning tens of kilometers (as ground/water fallback
 * previously were) breaks the logarithmic depth buffer: depth is written per-vertex
 * then interpolated *linearly* across a huge triangle, which doesn't match the log
 * curve and shows up as dense horizontal banding/z-fighting stripes. The camera's far
 * plane (2500) and fog already hide anything past a few thousand units, so the plane
 * only needs to reach just beyond that — segmented finely enough that each triangle's
 * depth range stays small and the linear-interpolation error stays sub-pixel.
 */
const GROUND_PLANE_SIZE = 6_000;
const GROUND_PLANE_SEGMENTS = 96;

export function groundPlaneGeometry(): THREE.PlaneGeometry {
  return new THREE.PlaneGeometry(GROUND_PLANE_SIZE, GROUND_PLANE_SIZE, GROUND_PLANE_SEGMENTS, GROUND_PLANE_SEGMENTS);
}

/** How far the plane drops under open water, metres. Lakes lie 2 cm over it, and across the
 * kilometre-long triangles of an open lake the depth buffer loses that: the ground came up
 * through the water in pale wedges. Above the fallback water sheet at -0.45. */
const OPEN_WATER_SINK = 0.3;

/** Plane vertices toned between two yields. All 9 409 in one go were a 16-24 ms slice, the
 * longest the surface build had left. */
const TONED_VERTICES_PER_YIELD = 1_500;

/** The ground plane, coloured per vertex by how built-up the ground under it is
 * (groundTone.ts), and as sparing with its lawns (surfacePattern.ts). The plane is laid
 * flat by a -90 degree turn about x, so its local y runs along world -z. `sunk` when any of
 * it drops under open `water`, and so cannot slide with the anchor. */
export function* tonedGroundPlaneGeometryJob(
  density: DensityGrid | null,
  anchorX: number,
  anchorZ: number,
  water: readonly WorldArea[] = [],
): Generator<void, { geometry: THREE.PlaneGeometry; sunk: boolean }, void> {
  const geometry = groundPlaneGeometry();
  const side = GROUND_PLANE_SEGMENTS + 1;
  const open = water.length
    ? yield* openWaterNodesJob({
      minX: anchorX - GROUND_PLANE_SIZE / 2,
      minZ: anchorZ - GROUND_PLANE_SIZE / 2,
      cellSize: GROUND_PLANE_SIZE / GROUND_PLANE_SEGMENTS,
      columns: side,
      rows: side,
    }, water)
    : null;
  let sunk = false;
  const positions = geometry.getAttribute('position');
  const colors = new Float32Array(positions.count * 3);
  const lawns = new Float32Array(positions.count);
  const color = new THREE.Color();
  for (let index = 0; index < positions.count; index += 1) {
    const builtUp = densityAt(density, anchorX + positions.getX(index), anchorZ - positions.getY(index));
    groundToneFor(builtUp, color);
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
    lawns[index] = lawnInTown(cityShare(builtUp));
    // The plane's vertices run row by row from its north-west corner, as the lattice's do.
    if (open?.[index]) {
      positions.setZ(index, -OPEN_WATER_SINK);
      sunk = true;
    }
    if (index % TONED_VERTICES_PER_YIELD === TONED_VERTICES_PER_YIELD - 1) yield;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute(SURFACE_LAWN_ATTRIBUTE, new THREE.BufferAttribute(lawns, 1));
  return { geometry, sunk };
}

/** The bare ground's material: white, so the vertex colours are its tone. The lamps light
 * the verge as well as the road: without their pools here, a pool would stop dead at the
 * kerb, as if painted onto the asphalt. */
export function groundMaterial(
  lampPoolUniforms: ReturnType<typeof createLampLightUniforms>,
  surfacePatterns: boolean,
  simpleLighting: boolean,
): GroundSurfaceMaterial {
  const parameters = { color: 0xffffff, vertexColors: true, roughness: 1, dithering: GROUND_DITHERING };
  const material = withLampPools(groundSurfaceMaterial(parameters, simpleLighting), lampPoolUniforms);
  return surfacePatterns ? withGroundSurface(material) : material;
}

/**
 * Muted landuse/leisure/landcover palette anchored close to the bare ground tones
 * (groundTone.ts) so parks, woods, yards, fields and rock read as gentle tonal shifts
 * across one continuous landscape rather than sharp patchwork polygons.
 */
const LANDUSE_COLORS: Record<string, number> = {
  park: 0x74886b, garden: 0x73856c, grass: 0x78896d, meadow: 0x7a8a6d, grassland: 0x7b896b,
  flowerbed: 0x708466, shrubbery: 0x6d7d63,
  forest: 0x647762, wood: 0x677964, scrub: 0x707e66, heath: 0x7f826a,
  recreation_ground: 0x75866c, village_green: 0x77896e, dog_park: 0x76876d,
  cemetery: 0x727e70, grave_yard: 0x727e70, allotments: 0x78846c,
  orchard: 0x718364, vineyard: 0x778466, farmland: 0x8a896e, farmyard: 0x878273,
  pitch: 0x6b846b, track: 0x837668, golf_course: 0x718669, playground: 0x7d8571,
  swimming_pool: 0x3b9ab2,
  stadium: 0x778073, sports_centre: 0x778073,
  wetland: 0x6f7c71, marsh: 0x6f7c71, sand: 0x9c9680, beach: 0x9f9984,
  bare_rock: 0x84837e, rock: 0x84837e, scree: 0x83817c, quarry: 0x847f77, brownfield: 0x838076,
  bog: 0x6f7c71, swamp: 0x6f7c71,
  residential: 0x85867d, suburb: 0x85867d, neighbourhood: 0x85867d, quarter: 0x85867d,
  commercial: 0x84807b, retail: 0x86807b,
  industrial: 0x807f7b, railway: 0x797a77, military: 0x808073,
  school: 0x85867d, kindergarten: 0x85867d, university: 0x85867d, college: 0x85867d,
  education: 0x85867d, hospital: 0x888480,
  cemetery_wall: 0x727e70, ice: 0xb6c1c4, glacier: 0xb6c1c4,
};

const NEUTRAL_LANDUSE_COLOR = 0x7a886f;

/** Very small deterministic shade drift per polygon so adjacent parcels stay unified
 * rather than breaking into sharp quilt seams. */
const LANDUSE_TINT_RANGE = 0.015;

export function landuseColor(area: WorldArea): THREE.Color {
  const base = (area.cover !== undefined ? LANDUSE_COLORS[area.cover] : undefined) ?? LANDUSE_COLORS[area.kind] ?? NEUTRAL_LANDUSE_COLOR;
  const color = new THREE.Color(base);
  const drift = (stableNumber(area.id) - 0.5) * 2 * LANDUSE_TINT_RANGE;
  return color.offsetHSL(drift * 0.35, drift * 0.6, drift);
}