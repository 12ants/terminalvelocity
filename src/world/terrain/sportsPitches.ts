/**
 * Sports pitch markings and field furniture (soccer goals, tennis nets, basketball hoops)
 * derived from mapped `pitch`, `stadium`, and `track` polygons plus sports POIs.
 *
 * Pure planning and geometry builders: no WebGL context required.
 */
import * as THREE from 'three';

import { pointInFootprint, ringBounds } from '@/world/geo';
import { minAreaOrientedRect, polygonArea, type OrientedRect } from '@/world/orientedRect';
import type { LocalPoint, WorldArea, WorldObject } from '@/world/types';

export type SportKind = 'soccer' | 'tennis' | 'basketball' | 'track';

export interface PitchEquipmentPlacement {
  kind: 'soccer-goal' | 'tennis-net' | 'basketball-hoop';
  x: number;
  z: number;
  /** Direction the equipment faces (inward along the pitch length), radians from +X. */
  yaw: number;
  /** Width of the goal/net opening in metres. */
  width: number;
}

export interface PlannedPitch {
  areaId: string;
  sport: SportKind;
  rect: OrientedRect;
  /** Unit axis along the pitch length and width. */
  alongX: number;
  alongZ: number;
  acrossX: number;
  acrossZ: number;
  halfLong: number;
  halfSpan: number;
  equipment: PitchEquipmentPlacement[];
}

const PITCH_KINDS = new Set(['pitch', 'stadium', 'track']);
const MIN_PITCH_AREA = 80;
const MIN_RECT_FILL = 0.78;
const LINE_HALF_WIDTH = 0.08;
const LINE_LIFT = 0.04;

function sportFromPoi(poi: WorldObject): SportKind | null {
  const tag = [poi.kind, poi.properties.subclass, poi.properties.class, poi.properties.sport]
    .filter(Boolean).join(' ').toLowerCase();
  if (/tennis/.test(tag) && !/table_tennis/.test(tag)) return 'tennis';
  if (/basketball/.test(tag)) return 'basketball';
  if (/soccer|football/.test(tag)) return 'soccer';
  if (/athletics|running|track/.test(tag)) return 'track';
  return null;
}

function inferSport(area: WorldArea, length: number, width: number, poiSport: SportKind | null): SportKind | null {
  if (area.kind === 'track' || area.cover === 'track') return 'track';
  if (poiSport) return poiSport;
  if (length >= 45 && width >= 25) return 'soccer';
  if (length >= 18 && length <= 42 && width >= 8 && width <= 22) {
    return length / width >= 1.75 ? 'tennis' : 'basketball';
  }
  if (length >= 15 && length <= 36 && width >= 9 && width <= 20) return 'basketball';
  return null;
}

/** Plans markings and equipment placements for all mapped sports pitches in `areas`. */
export function planSportsPitches(
  areas: readonly WorldArea[],
  objects: readonly WorldObject[],
): PlannedPitch[] {
  const sportPois = objects
    .map((object) => ({ object, sport: sportFromPoi(object) }))
    .filter((entry): entry is { object: WorldObject; sport: SportKind } => entry.sport !== null);

  const plans: PlannedPitch[] = [];
  for (const area of areas) {
    if (!PITCH_KINDS.has(area.kind) && !(area.cover && PITCH_KINDS.has(area.cover))) continue;
    const outer = area.rings[0];
    if (!outer || outer.length < 4) continue;
    const areaSqM = polygonArea(outer);
    if (areaSqM < MIN_PITCH_AREA) continue;
    const rect = minAreaOrientedRect(outer);
    const rectArea = 4 * rect.halfWidth * rect.halfDepth;
    if (!(rectArea > 0) || areaSqM / rectArea < MIN_RECT_FILL) continue;

    const widthIsLong = rect.halfWidth >= rect.halfDepth;
    const halfLong = widthIsLong ? rect.halfWidth : rect.halfDepth;
    const halfSpan = widthIsLong ? rect.halfDepth : rect.halfWidth;
    const cos = Math.cos(rect.angle);
    const sin = Math.sin(rect.angle);
    const alongX = widthIsLong ? cos : -sin;
    const alongZ = widthIsLong ? sin : cos;
    const acrossX = -alongZ;
    const acrossZ = alongX;

    let poiSport: SportKind | null = null;
    if (sportPois.length) {
      const box = ringBounds(outer);
      for (const candidate of sportPois) {
        const { x, z } = candidate.object.point;
        if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) continue;
        if (pointInFootprint(candidate.object.point, area.rings)) {
          poiSport = candidate.sport;
          break;
        }
      }
    }

    const sport = inferSport(area, halfLong * 2, halfSpan * 2, poiSport);
    if (!sport) continue;

    const equipment: PitchEquipmentPlacement[] = [];
    const marginLong = Math.min(2.2, halfLong * 0.08);
    const playHalfLong = Math.max(4, halfLong - marginLong);
    const yawPos = Math.atan2(alongZ, alongX);
    const yawNeg = yawPos + Math.PI;

    if (sport === 'soccer') {
      const goalWidth = Math.min(7.32, halfSpan * 0.45);
      for (const side of [-1, 1] as const) {
        equipment.push({
          kind: 'soccer-goal',
          x: rect.center.x + alongX * (side * playHalfLong),
          z: rect.center.z + alongZ * (side * playHalfLong),
          yaw: side > 0 ? yawNeg : yawPos,
          width: goalWidth,
        });
      }
    } else if (sport === 'tennis') {
      equipment.push({
        kind: 'tennis-net',
        x: rect.center.x,
        z: rect.center.z,
        yaw: yawPos,
        width: Math.min(10.97, Math.max(6, halfSpan * 1.65)),
      });
    } else if (sport === 'basketball') {
      for (const side of [-1, 1] as const) {
        equipment.push({
          kind: 'basketball-hoop',
          x: rect.center.x + alongX * (side * (playHalfLong - 0.6)),
          z: rect.center.z + alongZ * (side * (playHalfLong - 0.6)),
          yaw: side > 0 ? yawNeg : yawPos,
          width: 1.8,
        });
      }
    }

    plans.push({
      areaId: area.id,
      sport,
      rect,
      alongX,
      alongZ,
      acrossX,
      acrossZ,
      halfLong,
      halfSpan,
      equipment,
    });
  }
  return plans;
}

/** Emits a crisp terrain-following white paint quad along a segment from A to B. */
function pushSegment(
  positions: number[],
  normals: number[],
  indices: number[],
  ax: number, az: number,
  bx: number, bz: number,
  heightAt: (x: number, z: number) => number,
  halfWidth = LINE_HALF_WIDTH,
): void {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 0.05) return;
  const nx = (-dz / len) * halfWidth;
  const nz = (dx / len) * halfWidth;
  const base = positions.length / 3;
  const pts: Array<[number, number]> = [
    [ax + nx, az + nz],
    [ax - nx, az - nz],
    [bx + nx, bz + nz],
    [bx - nx, bz - nz],
  ];
  for (const [x, z] of pts) {
    positions.push(x, heightAt(x, z) + LINE_LIFT, z);
    normals.push(0, 1, 0);
  }
  indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
}

/** Builds one merged BufferGeometry containing crisp court and pitch line markings. */
export function buildPitchMarkingsGeometry(
  pitches: readonly PlannedPitch[],
  heightAt: (x: number, z: number) => number,
): THREE.BufferGeometry | null {
  if (!pitches.length) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  for (const pitch of pitches) {
    const toWorld = (u: number, v: number): LocalPoint => ({
      x: pitch.rect.center.x + pitch.alongX * u + pitch.acrossX * v,
      z: pitch.rect.center.z + pitch.alongZ * u + pitch.acrossZ * v,
    });
    const line = (u0: number, v0: number, u1: number, v1: number, halfWidth = LINE_HALF_WIDTH) => {
      const a = toWorld(u0, v0);
      const b = toWorld(u1, v1);
      pushSegment(positions, normals, indices, a.x, a.z, b.x, b.z, heightAt, halfWidth);
    };
    const box = (u0: number, v0: number, u1: number, v1: number) => {
      line(u0, v0, u1, v0);
      line(u1, v0, u1, v1);
      line(u1, v1, u0, v1);
      line(u0, v1, u0, v0);
    };
    const circle = (cu: number, cv: number, radius: number, segments = 20) => {
      for (let i = 0; i < segments; i += 1) {
        const a0 = (i / segments) * Math.PI * 2;
        const a1 = ((i + 1) / segments) * Math.PI * 2;
        line(
          cu + Math.cos(a0) * radius, cv + Math.sin(a0) * radius,
          cu + Math.cos(a1) * radius, cv + Math.sin(a1) * radius,
        );
      }
    };

    const marginU = Math.min(2.2, pitch.halfLong * 0.08);
    const marginV = Math.min(1.6, pitch.halfSpan * 0.08);
    const hu = Math.max(3, pitch.halfLong - marginU);
    const hv = Math.max(2, pitch.halfSpan - marginV);

    if (pitch.sport === 'soccer') {
      box(-hu, -hv, hu, hv);
      line(0, -hv, 0, hv);
      circle(0, 0, Math.min(9.15, hv * 0.28), 24);
      const penDepth = Math.min(16.5, hu * 0.32);
      const penHalfW = Math.min(20.16, hv * 0.58);
      const sixDepth = Math.min(5.5, penDepth * 0.35);
      const sixHalfW = Math.min(9.16, penHalfW * 0.45);
      for (const side of [-1, 1]) {
        const end = side * hu;
        const penIn = side * (hu - penDepth);
        const sixIn = side * (hu - sixDepth);
        line(end, -penHalfW, penIn, -penHalfW);
        line(penIn, -penHalfW, penIn, penHalfW);
        line(penIn, penHalfW, end, penHalfW);
        line(end, -sixHalfW, sixIn, -sixHalfW);
        line(sixIn, -sixHalfW, sixIn, sixHalfW);
        line(sixIn, sixHalfW, end, sixHalfW);
      }
    } else if (pitch.sport === 'tennis') {
      const courtU = Math.min(11.88, hu);
      const courtV = Math.min(5.48, hv);
      const singlesV = courtV * 0.75;
      const serviceU = courtU * 0.54;
      box(-courtU, -courtV, courtU, courtV);
      line(-courtU, -singlesV, courtU, -singlesV);
      line(-courtU, singlesV, courtU, singlesV);
      line(-serviceU, -singlesV, -serviceU, singlesV);
      line(serviceU, -singlesV, serviceU, singlesV);
      line(-serviceU, 0, serviceU, 0);
      line(0, -courtV, 0, courtV);
    } else if (pitch.sport === 'basketball') {
      const courtU = Math.min(14, hu);
      const courtV = Math.min(7.5, hv);
      box(-courtU, -courtV, courtU, courtV);
      line(0, -courtV, 0, courtV);
      circle(0, 0, Math.min(1.8, courtV * 0.28), 16);
      const keyDepth = Math.min(5.8, courtU * 0.4);
      const keyHalfW = Math.min(2.45, courtV * 0.35);
      for (const side of [-1, 1]) {
        const end = side * courtU;
        const inner = side * (courtU - keyDepth);
        line(end, -keyHalfW, inner, -keyHalfW);
        line(inner, -keyHalfW, inner, keyHalfW);
        line(inner, keyHalfW, end, keyHalfW);
      }
    } else if (pitch.sport === 'track') {
      // Four concentric oval running-track lane lines inside the stadium footprint.
      const lanes = 4;
      const laneStep = Math.min(1.25, hv * 0.08);
      for (let lane = 0; lane < lanes; lane += 1) {
        const inset = lane * laneStep;
        const r = Math.max(2, hv - inset);
        const straight = Math.max(1, hu - r - inset);
        line(-straight, -r, straight, -r, 0.06);
        line(-straight, r, straight, r, 0.06);
        for (const side of [-1, 1]) {
          const cx = side * straight;
          const startAngle = side > 0 ? -Math.PI / 2 : Math.PI / 2;
          const steps = 12;
          for (let s = 0; s < steps; s += 1) {
            const a0 = startAngle + (s / steps) * Math.PI;
            const a1 = startAngle + ((s + 1) / steps) * Math.PI;
            line(
              cx + Math.cos(a0) * r, Math.sin(a0) * r,
              cx + Math.cos(a1) * r, Math.sin(a1) * r,
              0.06,
            );
          }
        }
      }
    }
  }

  if (indices.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  const vertexCount = positions.length / 3;
  geometry.setIndex(
    vertexCount > 65_535
      ? new THREE.Uint32BufferAttribute(indices, 1)
      : new THREE.Uint16BufferAttribute(indices, 1),
  );
  geometry.computeBoundingSphere();
  return geometry;
}

/** Instanced goal frames, tennis nets, and basketball hoops for pitches within range. */
export function createPitchEquipmentGroup(
  pitches: readonly PlannedPitch[],
  anchor: LocalPoint,
  radius: number,
  groundAt: (x: number, z: number) => number,
): THREE.Group | null {
  const radiusSq = radius * radius;
  const goals: PitchEquipmentPlacement[] = [];
  const nets: PitchEquipmentPlacement[] = [];
  const hoops: PitchEquipmentPlacement[] = [];

  for (const pitch of pitches) {
    for (const item of pitch.equipment) {
      const dx = item.x - anchor.x;
      const dz = item.z - anchor.z;
      if (dx * dx + dz * dz > radiusSq) continue;
      if (item.kind === 'soccer-goal') goals.push(item);
      else if (item.kind === 'tennis-net') nets.push(item);
      else hoops.push(item);
    }
  }

  if (!goals.length && !nets.length && !hoops.length) return null;
  const group = new THREE.Group();
  group.name = 'world:pitch-props';
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  if (goals.length) {
    // Two posts + one crossbar per goal in one white metal InstancedMesh (3 instances per goal)
    // and one translucent net box per goal.
    const postGeo = new THREE.CylinderGeometry(0.06, 0.06, 1, 6);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.45 });
    const frames = new THREE.InstancedMesh(postGeo, frameMat, goals.length * 3);
    frames.name = 'world:pitch-props:goals';
    frames.castShadow = true;
    const netGeo = new THREE.BoxGeometry(1, 1, 1);
    const netMat = new THREE.MeshStandardMaterial({ color: 0xdce2e6, roughness: 0.9, transparent: true, opacity: 0.35 });
    const goalNets = new THREE.InstancedMesh(netGeo, netMat, goals.length);
    goalNets.name = 'world:pitch-props:goal-nets';

    const goalHeight = 2.44;
    const goalDepth = 1.6;
    const crossQuat = new THREE.Quaternion();
    const rotX90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

    goals.forEach((goal, i) => {
      const y = groundAt(goal.x, goal.z);
      const halfW = goal.width * 0.5;
      const cos = Math.cos(goal.yaw);
      const sin = Math.sin(goal.yaw);
      const sideX = -sin;
      const sideZ = cos;
      quat.setFromAxisAngle(up, -goal.yaw);

      // Left post
      pos.set(goal.x + sideX * halfW, y + goalHeight * 0.5, goal.z + sideZ * halfW);
      scale.set(1, goalHeight, 1);
      matrix.compose(pos, quat, scale);
      frames.setMatrixAt(i * 3, matrix);

      // Right post
      pos.set(goal.x - sideX * halfW, y + goalHeight * 0.5, goal.z - sideZ * halfW);
      matrix.compose(pos, quat, scale);
      frames.setMatrixAt(i * 3 + 1, matrix);

      // Crossbar spanning across side axis (local Z rotated to local Y)
      crossQuat.copy(quat).multiply(rotX90);
      pos.set(goal.x, y + goalHeight, goal.z);
      scale.set(1, goal.width, 1);
      matrix.compose(pos, crossQuat, scale);
      frames.setMatrixAt(i * 3 + 2, matrix);

      // Net volume behind goal line (-along direction)
      pos.set(goal.x - cos * (goalDepth * 0.5), y + goalHeight * 0.5, goal.z - sin * (goalDepth * 0.5));
      scale.set(goalDepth, goalHeight - 0.08, goal.width - 0.08);
      matrix.compose(pos, quat, scale);
      goalNets.setMatrixAt(i, matrix);
    });
    frames.instanceMatrix.needsUpdate = true;
    goalNets.instanceMatrix.needsUpdate = true;
    group.add(frames, goalNets);
  }

  if (nets.length) {
    const netGeo = new THREE.BoxGeometry(0.08, 0.95, 1);
    const netMat = new THREE.MeshStandardMaterial({ color: 0xe6e8e4, roughness: 0.85, transparent: true, opacity: 0.72 });
    const mesh = new THREE.InstancedMesh(netGeo, netMat, nets.length);
    mesh.name = 'world:pitch-props:tennis-nets';
    mesh.castShadow = true;
    nets.forEach((net, i) => {
      const y = groundAt(net.x, net.z);
      quat.setFromAxisAngle(up, -net.yaw);
      pos.set(net.x, y + 0.5, net.z);
      scale.set(1, 1, net.width);
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  if (hoops.length) {
    const poleGeo = new THREE.CylinderGeometry(0.08, 0.09, 3.4, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.65 });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, hoops.length);
    poles.name = 'world:pitch-props:hoop-poles';
    poles.castShadow = true;

    const boardGeo = new THREE.BoxGeometry(0.08, 1.05, 1.8);
    const boardMat = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.45 });
    const boards = new THREE.InstancedMesh(boardGeo, boardMat, hoops.length);
    boards.name = 'world:pitch-props:hoop-boards';
    boards.castShadow = true;

    const rimGeo = new THREE.TorusGeometry(0.24, 0.028, 5, 10);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd94b26, roughness: 0.5 });
    const rims = new THREE.InstancedMesh(rimGeo, rimMat, hoops.length);
    rims.name = 'world:pitch-props:hoop-rims';

    hoops.forEach((hoop, i) => {
      const y = groundAt(hoop.x, hoop.z);
      const cos = Math.cos(hoop.yaw);
      const sin = Math.sin(hoop.yaw);
      quat.setFromAxisAngle(up, -hoop.yaw);
      scale.set(1, 1, 1);

      pos.set(hoop.x, y + 1.7, hoop.z);
      matrix.compose(pos, quat, scale);
      poles.setMatrixAt(i, matrix);

      pos.set(hoop.x + cos * 0.42, y + 3.25, hoop.z + sin * 0.42);
      matrix.compose(pos, quat, scale);
      boards.setMatrixAt(i, matrix);

      pos.set(hoop.x + cos * 0.72, y + 3.02, hoop.z + sin * 0.72);
      matrix.compose(pos, quat, scale);
      rims.setMatrixAt(i, matrix);
    });
    poles.instanceMatrix.needsUpdate = true;
    boards.instanceMatrix.needsUpdate = true;
    rims.instanceMatrix.needsUpdate = true;
    group.add(poles, boards, rims);
  }

  return group;
}
