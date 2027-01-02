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
import { GROUND_MUTING, muteColor } from '@/world/mutedPalette';
import type { GroundBlendUniforms } from '@/world/terrain/groundBlend';
import { groundCareOf, leanToRegion } from '@/world/terrain/regionalGround';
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

/** Plane vertices toned between two yields. All 9 409 in one go were a 16-24 ms slice, the
 * longest the surface build had left. */
const TONED_VERTICES_PER_YIELD = 1_500;

/** The ground plane, coloured per vertex by how built-up the ground under it is
 * (groundTone.ts), and as sparing with its lawns (surfacePattern.ts). The plane is laid
 * flat by a -90 degree turn about x, so its local y runs along world -z. */
export function* tonedGroundPlaneGeometryJob(
  density: DensityGrid | null,
  anchorX: number,
  anchorZ: number,
): Generator<void, THREE.PlaneGeometry, void> {
  const geometry = groundPlaneGeometry();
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
    if (index % TONED_VERTICES_PER_YIELD === TONED_VERTICES_PER_YIELD - 1) yield;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute(SURFACE_LAWN_ATTRIBUTE, new THREE.BufferAttribute(lawns, 1));
  return geometry;
}

/** The bare ground's material: white, so the vertex colours are its tone. The lamps light
 * the verge as well as the road: without their pools here, a pool would stop dead at the
 * kerb, as if painted onto the asphalt. */
export function groundMaterial(
  lampPoolUniforms: ReturnType<typeof createLampLightUniforms>,
  surfacePatterns: boolean,
  simpleLighting: boolean,
  ground: GroundBlendUniforms | null = null,
): GroundSurfaceMaterial {
  const parameters = { color: 0xffffff, vertexColors: true, roughness: 1, dithering: GROUND_DITHERING };
  const material = withLampPools(groundSurfaceMaterial(parameters, simpleLighting), lampPoolUniforms);
  return surfacePatterns ? withGroundSurface(material, ground) : material;
}

/**
 * Muted landuse/leisure/landcover palette anchored close to the bare ground tones
 * (groundTone.ts) so parks, woods, yards, fields and rock read as gentle tonal shifts
 * across one continuous landscape rather than sharp patchwork polygons.
 *
 * What parts the kinds is temperature, not lightness: open grass leans to the yellow of the
 * sun on it and woods to the blue of their own shade, so a wood reads as deeper than the
 * meadow before it at the same tone.
 */
const LANDUSE_COLORS: Record<string, number> = {
  park: 0x739656, garden: 0x70915a, grass: 0x7c985a, meadow: 0x829b59, grassland: 0x869859,
  flowerbed: 0x6f9352, shrubbery: 0x577e4d,
  forest: 0x4c7350, wood: 0x4e7552, scrub: 0x5e7d54, heath: 0x7d8364,
  recreation_ground: 0x76945a, village_green: 0x78965c, dog_park: 0x77935b,
  cemetery: 0x6b7e68, grave_yard: 0x6b7e68, allotments: 0x7f915d,
  orchard: 0x749152, vineyard: 0x809255, farmland: 0x959160, farmyard: 0x8c826e,
  pitch: 0x628862, track: 0x917460, golf_course: 0x6e9456, playground: 0xc2ab7e,
  swimming_pool: 0x3b9ab2,
  stadium: 0x72806e, sports_centre: 0x72806e,
  wetland: 0x5d7867, marsh: 0x5d7867, sand: 0xb0a27a, beach: 0xb4a67f,
  bare_rock: 0x83827d, rock: 0x83827d, scree: 0x817f7a, quarry: 0x877f73, brownfield: 0x857f72,
  bog: 0x5d7867, swamp: 0x5d7867,
  residential: 0x87877c, suburb: 0x87877c, neighbourhood: 0x87877c, quarter: 0x87877c,
  commercial: 0x8a8278, retail: 0x8e8378,
  industrial: 0x7b7c7a, railway: 0x737574, military: 0x7d7f71,
  school: 0x88877a, kindergarten: 0x88877a, university: 0x88877a, college: 0x88877a,
  education: 0x88877a, hospital: 0x8b8680,
  cemetery_wall: 0x6b7e68, ice: 0xb6c1c4, glacier: 0xb6c1c4,
};

const NEUTRAL_LANDUSE_COLOR = 0x788a6a;

/** Small deterministic shade drift per polygon so adjacent parcels stay unified
 * while still reading as distinct yards and clearings. */
const LANDUSE_TINT_RANGE = 0.025;

export function landuseColor(area: WorldArea): THREE.Color {
  const named = area.cover !== undefined && LANDUSE_COLORS[area.cover] !== undefined ? area.cover : area.kind;
  const color = leanToRegion(named, new THREE.Color(LANDUSE_COLORS[named] ?? NEUTRAL_LANDUSE_COLOR));
  if (groundCareOf(named)) muteColor(color, GROUND_MUTING);
  const drift = (stableNumber(area.id) - 0.5) * 2 * LANDUSE_TINT_RANGE;
  return color.offsetHSL(drift * 0.35, drift * 0.6, drift);
}