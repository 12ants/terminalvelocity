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
  park: 0x799360, garden: 0x778e63, grass: 0x7f9362, meadow: 0x829562, grassland: 0x859460,
  flowerbed: 0x768f5b, shrubbery: 0x617e57,
  forest: 0x587759, wood: 0x5a785a, scrub: 0x657e5b, heath: 0x7f826a,
  recreation_ground: 0x7a9062, village_green: 0x7c9364, dog_park: 0x7b9163,
  cemetery: 0x727e70, grave_yard: 0x727e70, allotments: 0x808d63,
  orchard: 0x798f58, vineyard: 0x828f5b, farmland: 0x918f67, farmyard: 0x878273,
  pitch: 0x6b846b, track: 0x837668, golf_course: 0x75915e, playground: 0x7d8571,
  swimming_pool: 0x3b9ab2,
  stadium: 0x778073, sports_centre: 0x778073,
  wetland: 0x66796c, marsh: 0x66796c, sand: 0xa39a79, beach: 0xa69d7d,
  bare_rock: 0x84837e, rock: 0x84837e, scree: 0x83817c, quarry: 0x847f77, brownfield: 0x838076,
  bog: 0x66796c, swamp: 0x66796c,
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
  const named = area.cover !== undefined && LANDUSE_COLORS[area.cover] !== undefined ? area.cover : area.kind;
  const color = leanToRegion(named, new THREE.Color(LANDUSE_COLORS[named] ?? NEUTRAL_LANDUSE_COLOR));
  if (groundCareOf(named)) muteColor(color, GROUND_MUTING);
  const drift = (stableNumber(area.id) - 0.5) * 2 * LANDUSE_TINT_RANGE;
  return color.offsetHSL(drift * 0.35, drift * 0.6, drift);
}