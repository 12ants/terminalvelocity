/**
 * Sports pitch markings and field furniture (soccer goals, tennis nets, basketball hoops)
 * derived from mapped `pitch`, `stadium`, and `track` polygons plus sports POIs.
 *
 * Pure planning and geometry builders: no WebGL context required.
 */
import * as THREE from 'three';

import { pointInFootprint, ringBounds } from '@/world/geo';
import { pullGroundSurface } from '@/world/render/depthBias';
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
const LINE_COLOR = 0xf4f2ea;
/** Which way a line's own side lies from its middle (x, z, in metres to its edge) and which
 * side the vertex is on, -1 or 1: what the shader widens a distant line by. */
const LINE_SIDE_ATTRIBUTE = 'lineSide';
/** Half the height, in pixels, of the smallest picture lines are widened for. Lower than any
 * real one: a ribbon wider than it need be costs a few clear pixels, a narrower one breaks up. */
const LINE_HALF_SCREEN = 120;
/** How far a line may be widened, in its own widths, so that one seen edge on past the pitch
 * is not spread over the whole of it. */
const LINE_MAX_WIDENING = 60;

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
  sides: number[],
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
  pts.forEach(([x, z], corner) => {
    positions.push(x, heightAt(x, z) + LINE_LIFT, z);
    normals.push(0, 1, 0);
    sides.push(nx, nz, corner % 2 === 0 ? 1 : -1);
  });
  // Counter-clockwise seen from above: the paint is single-sided, and wound the other way
  // it faces the ground and every line on the pitch is culled.
  indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
}

/** Builds one merged BufferGeometry containing crisp court and pitch line markings. */
export function buildPitchMarkingsGeometry(
  pitches: readonly PlannedPitch[],
  heightAt: (x: number, z: number) => number,
): THREE.BufferGeometry | null {
  if (!pitches.length) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const sides: number[] = [];
  const indices: number[] = [];

  for (const pitch of pitches) {
    const toWorld = (u: number, v: number): LocalPoint => ({
      x: pitch.rect.center.x + pitch.alongX * u + pitch.acrossX * v,
      z: pitch.rect.center.z + pitch.alongZ * u + pitch.acrossZ * v,
    });
    const line = (u0: number, v0: number, u1: number, v1: number, halfWidth = LINE_HALF_WIDTH) => {
      const a = toWorld(u0, v0);
      const b = toWorld(u1, v1);
      pushSegment(positions, normals, sides, indices, a.x, a.z, b.x, b.z, heightAt, halfWidth);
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
  geometry.setAttribute(LINE_SIDE_ATTRIBUTE, new THREE.Float32BufferAttribute(sides, 3));
  const vertexCount = positions.length / 3;
  geometry.setIndex(
    vertexCount > 65_535
      ? new THREE.Uint32BufferAttribute(indices, 1)
      : new THREE.Uint16BufferAttribute(indices, 1),
  );
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * The lines' paint. A line is 16 cm wide, less than a pixel from a few dozen metres off, and
 * drawn as it is it came out as a row of dots. So the vertex shader widens it along the ground
 * to at least a couple of pixels, and the fragment shader draws of that the line's own width,
 * or a pixel where it is thinner, softened at the edges and fainter the thinner it is.
 *
 * It blends, so it is drawn with the roads and not before them: its render order has to be
 * under theirs, or a road over a pitch would have the lines on it.
 */
export function createPitchLineMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: LINE_COLOR, roughness: 0.9, transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    pullGroundSurface(shader);
    shader.vertexShader = `attribute vec3 ${LINE_SIDE_ATTRIBUTE};
varying float vLineAcross;
vec2 lineOnScreen( vec3 at ) {
  vec4 clip = projectionMatrix * modelViewMatrix * vec4( at, 1.0 );
  return vec2( clip.x * projectionMatrix[1][1] / projectionMatrix[0][0], clip.y ) / max( clip.w, 0.1 ) * ${LINE_HALF_SCREEN.toFixed(1)};
}
${shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  // Along the ground's own slope, or a widened line would go into the bank beside it.
  vec3 lineAcross = vec3( ${LINE_SIDE_ATTRIBUTE}.x, 0.0, ${LINE_SIDE_ATTRIBUTE}.y );
  lineAcross.y = -dot( normal.xz, lineAcross.xz ) / max( normal.y, 0.2 );
  vec3 lineAlong = vec3( -lineAcross.z, 0.0, lineAcross.x );
  lineAlong.y = -dot( normal.xz, lineAlong.xz ) / max( normal.y, 0.2 );
  vec3 lineMiddle = position - lineAcross * ${LINE_SIDE_ATTRIBUTE}.z;
  vec2 screenMiddle = lineOnScreen( lineMiddle );
  vec2 screenAcross = lineOnScreen( lineMiddle + lineAcross ) - screenMiddle;
  vec2 screenAlong = lineOnScreen( lineMiddle + lineAlong ) - screenMiddle;
  // Half the line's width in pixels, square to the way it runs on the screen.
  float halfPixels = abs( screenAcross.x * screenAlong.y - screenAcross.y * screenAlong.x ) / max( length( screenAlong ), 1e-5 );
  float widening = clamp( ( max( halfPixels, 0.5 ) + 1.0 ) / max( halfPixels, 1e-4 ), 1.0, ${LINE_MAX_WIDENING.toFixed(1)} );
  vLineAcross = ${LINE_SIDE_ATTRIBUTE}.z * widening;
  transformed = lineMiddle + lineAcross * vLineAcross;`)}`;
    shader.fragmentShader = `varying float vLineAcross;
${shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  // One is the line's edge; a pixel is this much of that.
  float linePixel = max( length( vec2( dFdx( vLineAcross ), dFdy( vLineAcross ) ) ), 1e-5 );
  float lineShare = min( 1.0, 2.0 / linePixel );
  // The root of its share, not the share: the paint is what a pitch is known by from afar.
  diffuseColor.a *= clamp( ( max( 1.0, linePixel * 0.5 ) - abs( vLineAcross ) ) / linePixel + 0.5, 0.0, 1.0 ) * sqrt( lineShare );`)}`;
  };
  material.customProgramCacheKey = () => 'pitchLines';
  return material;
}

/** What a goal is drawn from and collides as (propProfiles.ts), in metres. */
export const GOAL_SHAPE = { height: 2.44, depth: 1.6, postRadius: 0.06 } as const;
/** The same of a basket: how far in front of its pole the board and the ring stand, their
 * middles' heights, and the board's size. */
export const HOOP_SHAPE = {
  poleHeight: 3.4, poleRadius: 0.09,
  boardOut: 0.42, boardY: 3.25, boardDepth: 0.08, boardHeight: 1.05, boardWidth: 1.8,
  ringOut: 0.72, ringY: 3.02, ringRadius: 0.24, ringTube: 0.028,
} as const;

/** A placement on the ground it stands on. */
export type StandingEquipment = PitchEquipmentPlacement & { y: number };
export interface PitchEquipment {
  goals: StandingEquipment[];
  nets: StandingEquipment[];
  hoops: StandingEquipment[];
}

/** The equipment within `radius` of `anchor`, in the order its instances are drawn in. */
export function pitchEquipmentWithin(
  pitches: readonly PlannedPitch[],
  anchor: LocalPoint,
  radius: number,
  groundAt: (x: number, z: number) => number,
): PitchEquipment {
  const equipment: PitchEquipment = { goals: [], nets: [], hoops: [] };
  for (const pitch of pitches) {
    for (const item of pitch.equipment) {
      if ((item.x - anchor.x) ** 2 + (item.z - anchor.z) ** 2 > radius * radius) continue;
      const list = item.kind === 'soccer-goal' ? equipment.goals : item.kind === 'tennis-net' ? equipment.nets : equipment.hoops;
      list.push({ ...item, y: groundAt(item.x, item.z) });
    }
  }
  return equipment;
}

/** Instanced goal frames, tennis nets, and basketball hoops. */
export function createPitchEquipmentGroup({ goals, nets, hoops }: PitchEquipment): THREE.Group | null {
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
    const postGeo = new THREE.CylinderGeometry(GOAL_SHAPE.postRadius, GOAL_SHAPE.postRadius, 1, 6);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.45 });
    const frames = new THREE.InstancedMesh(postGeo, frameMat, goals.length * 3);
    frames.name = 'world:pitch-props:goals';
    frames.castShadow = true;
    const netGeo = new THREE.BoxGeometry(1, 1, 1);
    const netMat = new THREE.MeshStandardMaterial({ color: 0xdce2e6, roughness: 0.9, transparent: true, opacity: 0.35 });
    const goalNets = new THREE.InstancedMesh(netGeo, netMat, goals.length);
    goalNets.name = 'world:pitch-props:goal-nets';

    const { height: goalHeight, depth: goalDepth } = GOAL_SHAPE;
    const crossQuat = new THREE.Quaternion();
    const rotX90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);

    goals.forEach((goal, i) => {
      const y = goal.y;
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
      quat.setFromAxisAngle(up, -net.yaw);
      pos.set(net.x, net.y + 0.5, net.z);
      scale.set(1, 1, net.width);
      matrix.compose(pos, quat, scale);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }

  if (hoops.length) {
    const poleGeo = new THREE.CylinderGeometry(0.08, HOOP_SHAPE.poleRadius, HOOP_SHAPE.poleHeight, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b4248, roughness: 0.65 });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, hoops.length);
    poles.name = 'world:pitch-props:hoop-poles';
    poles.castShadow = true;

    const boardGeo = new THREE.BoxGeometry(HOOP_SHAPE.boardDepth, HOOP_SHAPE.boardHeight, HOOP_SHAPE.boardWidth);
    const boardMat = new THREE.MeshStandardMaterial({ color: 0xf2f0ea, roughness: 0.45 });
    const boards = new THREE.InstancedMesh(boardGeo, boardMat, hoops.length);
    boards.name = 'world:pitch-props:hoop-boards';
    boards.castShadow = true;

    const rimGeo = new THREE.TorusGeometry(HOOP_SHAPE.ringRadius, HOOP_SHAPE.ringTube, 5, 10);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd94b26, roughness: 0.5 });
    const rims = new THREE.InstancedMesh(rimGeo, rimMat, hoops.length);
    rims.name = 'world:pitch-props:hoop-rims';

    hoops.forEach((hoop, i) => {
      const y = hoop.y;
      const cos = Math.cos(hoop.yaw);
      const sin = Math.sin(hoop.yaw);
      quat.setFromAxisAngle(up, -hoop.yaw);
      scale.set(1, 1, 1);

      pos.set(hoop.x, y + HOOP_SHAPE.poleHeight / 2, hoop.z);
      matrix.compose(pos, quat, scale);
      poles.setMatrixAt(i, matrix);

      pos.set(hoop.x + cos * HOOP_SHAPE.boardOut, y + HOOP_SHAPE.boardY, hoop.z + sin * HOOP_SHAPE.boardOut);
      matrix.compose(pos, quat, scale);
      boards.setMatrixAt(i, matrix);

      pos.set(hoop.x + cos * HOOP_SHAPE.ringOut, y + HOOP_SHAPE.ringY, hoop.z + sin * HOOP_SHAPE.ringOut);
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
