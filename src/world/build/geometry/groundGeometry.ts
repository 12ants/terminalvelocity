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

/** The ground plane, coloured per vertex by how built-up the ground under it is
 * (groundTone.ts), and as sparing with its lawns (surfacePattern.ts). The plane is laid
 * flat by a -90 degree turn about x, so its local y runs along world -z. */
export function tonedGroundPlaneGeometry(density: DensityGrid | null, anchorX: number, anchorZ: number): THREE.PlaneGeometry {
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
): GroundSurfaceMaterial {
  const parameters = { color: 0xffffff, vertexColors: true, roughness: 1, dithering: GROUND_DITHERING };
  // The patterns are physically shaded only; no tier draws them with simple lighting.
  if (surfacePatterns) return withGroundSurface(withLampPools(new THREE.MeshStandardMaterial(parameters), lampPoolUniforms));
  return withLampPools(groundSurfaceMaterial(parameters, simpleLighting), lampPoolUniforms);
}

/**
 * One entry per landuse/leisure/landcover class the data sources actually emit — the
 * OpenMapTiles `landcover` and `landuse` layers and OSM's `landuse`/`leisure` tags,
 * which between them cover far more ground types than the handful this used to know
 * about — and per OSM tag under a class (WorldArea.cover), which is looked up first: a
 * `grass` is a park, a meadow, scrub or a flowerbed. Anything unrecognised falls back to a
 * neutral green; the point of naming this many is that a beach, a farm field, a rail yard
 * and a sports pitch stop all being the same shade of grass.
 */
const LANDUSE_COLORS: Record<string, number> = {
  park: 0x66905a, garden: 0x64885d, grass: 0x6f9363, meadow: 0x739363, grassland: 0x76935f,
  flowerbed: 0x5d8650, shrubbery: 0x587048,
  forest: 0x3d6648, wood: 0x416b4b, scrub: 0x5b7449, heath: 0x7f8355,
  recreation_ground: 0x66865c, village_green: 0x6c9060, dog_park: 0x6a8b5e,
  cemetery: 0x647662, grave_yard: 0x647662, allotments: 0x71865e,
  orchard: 0x5f8449, vineyard: 0x6d854a, farmland: 0x9d9a5e, farmyard: 0x94886a,
  pitch: 0x4f8158, track: 0x8a6a4f, golf_course: 0x5d8a55, playground: 0x7c8a63,
  stadium: 0x6f7f68, sports_centre: 0x6f7f68,
  wetland: 0x5c7360, marsh: 0x5c7360, sand: 0xc4b489, beach: 0xc9bb92,
  bare_rock: 0x8d8b83, rock: 0x8d8b83, scree: 0x8b8880, quarry: 0x8b8175, brownfield: 0x8a8472,
  bog: 0x5c7360, swamp: 0x5c7360,
  // `suburb` and `neighbourhood` are districts, not a cover; drawn the neutral green, they
  // laid a lawn over whole suburbs. What is in one is mostly houses and their gardens.
  residential: 0x9b9b86, suburb: 0x9b9b86, neighbourhood: 0x9b9b86, quarter: 0x9b9b86,
  commercial: 0x958b80, retail: 0x9d8b80,
  industrial: 0x88847d, railway: 0x777873, military: 0x87866d,
  school: 0x9a9a83, kindergarten: 0x9a9a83, university: 0x9a9a83, college: 0x9a9a83,
  education: 0x9a9a83, hospital: 0xa19790,
  cemetery_wall: 0x647662, ice: 0xd8e4e8, glacier: 0xd8e4e8,
};

const NEUTRAL_LANDUSE_COLOR = 0x78906a;

/** Small deterministic shade drift per polygon. Real OSM data blankets whole
 * neighbourhoods in a single landuse class, and without this those read as one
 * enormous flat sheet of colour with polygon seams the only thing breaking it up. */
const LANDUSE_TINT_RANGE = 0.055;

export function landuseColor(area: WorldArea): THREE.Color {
  const base = (area.cover !== undefined ? LANDUSE_COLORS[area.cover] : undefined) ?? LANDUSE_COLORS[area.kind] ?? NEUTRAL_LANDUSE_COLOR;
  const color = new THREE.Color(base);
  const drift = (stableNumber(area.id) - 0.5) * 2 * LANDUSE_TINT_RANGE;
  return color.offsetHSL(drift * 0.35, drift * 0.6, drift);
}