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
  const material = withLampPools(groundSurfaceMaterial(parameters, simpleLighting), lampPoolUniforms);
  return surfacePatterns ? withGroundSurface(material) : material;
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
  park: 0x677a5e, garden: 0x65775d, grass: 0x6d7d62, meadow: 0x727e62, grassland: 0x758062,
  flowerbed: 0x617357, shrubbery: 0x596850,
  forest: 0x455949, wood: 0x495e4d, scrub: 0x5c6a52, heath: 0x76785e,
  recreation_ground: 0x67775f, village_green: 0x6b7c61, dog_park: 0x697960,
  cemetery: 0x626e60, grave_yard: 0x626e60, allotments: 0x6f7961,
  orchard: 0x627355, vineyard: 0x6c7756, farmland: 0x8d8968, farmyard: 0x867e6b,
  pitch: 0x567159, track: 0x7d6857, golf_course: 0x61775a, playground: 0x787e69,
  stadium: 0x6d7568, sports_centre: 0x6d7568,
  wetland: 0x5b6a5f, marsh: 0x5b6a5f, sand: 0xb1a68c, beach: 0xb5ab92,
  bare_rock: 0x82807a, rock: 0x82807a, scree: 0x807e78, quarry: 0x817a72, brownfield: 0x807c70,
  bog: 0x5b6a5f, swamp: 0x5b6a5f,
  // `suburb` and `neighbourhood` are districts, not a cover; drawn the neutral green, they
  // laid a lawn over whole suburbs. What is in one is mostly houses and their gardens.
  residential: 0x8a8a7c, suburb: 0x8a8a7c, neighbourhood: 0x8a8a7c, quarter: 0x8a8a7c,
  commercial: 0x867f78, retail: 0x8b7f78,
  industrial: 0x7d7a75, railway: 0x70716d, military: 0x7d7d6c,
  school: 0x89897b, kindergarten: 0x89897b, university: 0x89897b, college: 0x89897b,
  education: 0x89897b, hospital: 0x8e8782,
  cemetery_wall: 0x626e60, ice: 0xc9d3d7, glacier: 0xc9d3d7,
};

const NEUTRAL_LANDUSE_COLOR = 0x727f69;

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