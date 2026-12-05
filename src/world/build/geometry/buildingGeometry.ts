/**
 * Building, roof and rooftop-detail geometry. Extracted from threeWorld.ts unchanged
 * (see docs/plans/2026-12-05-decompose-threeworld.md).
 */
import * as THREE from 'three';
import type { LocalPoint, WorldBuilding } from '@/world/types';
import { resolveRoofStyle } from '@/world/buildings/roofStyle';
import type { PitchedRoofData } from '@/world/buildings/roofShape';
import type { RooftopPlacement } from '@/world/buildings/rooftopDetails';

export function buildBuildingGeometry(building: WorldBuilding): THREE.ExtrudeGeometry {
  const points = building.rings[0] ?? [];
  const shape = new THREE.Shape();
  points.forEach((point, index) => {
    if (index === 0) shape.moveTo(point.x, -point.z);
    else shape.lineTo(point.x, -point.z);
  });
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: Math.max(3, building.height), bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export function buildRoofGeometry(building: WorldBuilding): THREE.ShapeGeometry {
  return areaGeometry(building.rings[0] ?? [], building.height + resolveRoofStyle(building).capLift);
}

/** Builds a world-Y BufferGeometry for a pitched roof without mutating the cached
 * PitchedRoofData positions array, so roofs can be merged by material across rebuilds. */
export function pitchedRoofGeometryAt(data: PitchedRoofData, baseY: number): THREE.BufferGeometry {
  let positions: Float32Array;
  if (baseY === 0) {
    positions = data.positions;
  } else {
    positions = new Float32Array(data.positions.length);
    for (let index = 0; index < data.positions.length; index += 3) {
      positions[index] = data.positions[index];
      positions[index + 1] = data.positions[index + 1] + baseY;
      positions[index + 2] = data.positions[index + 2];
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  return geometry;
}

export function createRooftopDetailMesh(
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  placements: readonly RooftopPlacement[],
  castShadow: boolean,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  placements.forEach((item, index) => {
    quat.setFromAxisAngle(up, -item.yaw);
    pos.set(item.x, item.y, item.z);
    scale.set(item.scaleX, item.scaleY, item.scaleZ);
    matrix.compose(pos, quat, scale);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

/** `holes` are cut out of the face — the islands in a water polygon, which the water
 * index already treats as land. ShapeGeometry sorts out each ring's winding itself. */
export function areaGeometry(
  ring: Array<{ x: number; z: number }>,
  y: number,
  holes: readonly (readonly LocalPoint[])[] = [],
): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  ring.forEach((point, index) => index === 0 ? shape.moveTo(point.x, -point.z) : shape.lineTo(point.x, -point.z));
  shape.closePath();
  for (const hole of holes) {
    if (hole.length < 3) continue;
    const path = new THREE.Path();
    hole.forEach((point, index) => index === 0 ? path.moveTo(point.x, -point.z) : path.lineTo(point.x, -point.z));
    path.closePath();
    shape.holes.push(path);
  }
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, y, 0);
  return geometry;
}