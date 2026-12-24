/**
 * Pure deterministic generator for instanced rooftop attachments (chimneys on pitched
 * houses, HVAC mechanical units and skylights on flat roofs, and spire finials on church
 * pyramids). Keeps draw calls bounded to one InstancedMesh per detail kind.
 */
import { pointInFootprint } from '@/world/geo';
import { minAreaOrientedRect, polygonArea } from '@/world/orientedRect';
import { stableNumber } from '@/world/terrain/terrain';
import type { WorldBuilding } from '@/world/types';
import { courtyardsOf } from './courtyards';
import { PITCHED_EAVE_LIFT, pitchedRoofRise, planRoof, type RoofShape } from './roofShape';

export interface RooftopPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
}

export interface RooftopDetailsBatch {
  chimneys: RooftopPlacement[];
  hvac: RooftopPlacement[];
  skylights: RooftopPlacement[];
  finials: RooftopPlacement[];
}

export interface RooftopBuildingInput {
  building: WorldBuilding;
  baseY: number;
  roofShape: RoofShape;
  roofRise: number;
  capLift: number;
}

const MAX_CHIMNEYS = 160;
const MAX_HVAC = 220;
const MAX_SKYLIGHTS = 90;
const MAX_FINIALS = 24;

const SKYLIGHT_USE = /industrial|warehouse|school|university|commercial|retail|office|public|hospital/;

function buildingUse(building: WorldBuilding): string {
  return [
    building.appearance?.buildingKind,
    building.appearance?.buildingUse,
    building.properties.building,
    building.properties.type,
    building.properties.class,
  ].filter(Boolean).join(' ').toLowerCase();
}

/**
 * Generates rooftop attachment placements for near-tier buildings (passed nearest-first),
 * honouring an optional anchor/radius cutoff so distant near-tier blocks skip fine
 * rooftop geometry.
 */
export function collectRooftopDetails(
  inputs: readonly RooftopBuildingInput[],
  anchor?: { x: number; z: number; radius: number },
): RooftopDetailsBatch {
  const chimneys: RooftopPlacement[] = [];
  const hvac: RooftopPlacement[] = [];
  const skylights: RooftopPlacement[] = [];
  const finials: RooftopPlacement[] = [];
  const radiusSq = anchor ? anchor.radius * anchor.radius : Infinity;

  for (const input of inputs) {
    const { building, baseY, roofShape, roofRise, capLift } = input;
    const ring = building.rings[0];
    if (!ring || ring.length < 3 || building.height < 3) continue;
    // Skip thin floating skybridges.
    if ((building.minHeight ?? 0) >= 1.5) continue;

    const area = polygonArea(ring);
    if (area < 36) continue;
    const rect = minAreaOrientedRect(ring);
    if (anchor) {
      const dx = rect.center.x - anchor.x;
      const dz = rect.center.z - anchor.z;
      if (dx * dx + dz * dz > radiusSq) continue;
    }

    const widthIsLong = rect.halfWidth >= rect.halfDepth;
    const halfLong = widthIsLong ? rect.halfWidth : rect.halfDepth;
    const halfSpan = widthIsLong ? rect.halfDepth : rect.halfWidth;
    const cos = Math.cos(rect.angle);
    const sin = Math.sin(rect.angle);
    const alongX = widthIsLong ? cos : -sin;
    const alongZ = widthIsLong ? sin : cos;
    const acrossX = -alongZ;
    const acrossZ = alongX;
    const yaw = Math.atan2(alongZ, alongX);
    const roofY = baseY + building.height + capLift;

    if (roofShape === 'block') {
      // Stockholm's chimneys stand in rows along the walls between its houses.
      const roof = planRoof(building).block?.walls[0];
      roof?.party.forEach((shared, index) => {
        if (!shared || chimneys.length >= MAX_CHIMNEYS) return;
        const a = roof.deck[index];
        const b = roof.deck[(index + 1) % roof.deck.length];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 4 || stableNumber(`${building.id}:stack:${index}`) < 0.3) return;
        const ex = (b.x - a.x) / length;
        const ez = (b.z - a.z) / length;
        const t = length * (0.3 + stableNumber(`${building.id}:stack-at:${index}`) * 0.4);
        const height = 1.3 + stableNumber(`${building.id}:stack-h:${index}`) * 0.7;
        chimneys.push({
          x: a.x + ex * t - ez * 0.55,
          y: baseY + building.height + PITCHED_EAVE_LIFT + roofRise - 0.1 + height / 2,
          z: a.z + ez * t + ex * 0.55,
          yaw: Math.atan2(ez, ex),
          scaleX: 1.7,
          scaleY: height,
          scaleZ: 0.7,
        });
      });
      continue;
    }

    if (roofShape === 'pyramidal') {
      if (finials.length < MAX_FINIALS && roofRise > 3.5) {
        const apexY = baseY + building.height + PITCHED_EAVE_LIFT + roofRise;
        finials.push({
          x: rect.center.x,
          y: apexY,
          z: rect.center.z,
          yaw,
          scaleX: 1,
          scaleY: Math.min(2.4, Math.max(1.1, roofRise * 0.22)),
          scaleZ: 1,
        });
      }
      continue;
    }

    if (roofShape === 'gabled' || roofShape === 'hipped' || roofShape === 'mansard') {
      if (chimneys.length < MAX_CHIMNEYS && halfSpan >= 2.2) {
        const roll = stableNumber(`${building.id}:chimney`);
        if (roll < 0.72) {
          const u = (stableNumber(`${building.id}:chimney-u`) - 0.5) * halfLong * 0.7;
          const side = roll < 0.36 ? 1 : -1;
          const v = side * Math.min(halfSpan * 0.42, 1.4);
          const x = rect.center.x + alongX * u + acrossX * v;
          const z = rect.center.z + alongZ * u + acrossZ * v;
          if (pointInFootprint({ x, z }, building.rings)) {
            const rise = roofRise > 0 ? roofRise : pitchedRoofRise(halfSpan, roofShape);
            // Seat the chimney into the slope so its base never floats above the tiles.
            const slopeY = baseY + building.height + PITCHED_EAVE_LIFT + rise * Math.max(0.35, 1 - Math.abs(v) / halfSpan);
            const height = 1.25 + stableNumber(`${building.id}:chimney-h`) * 0.65;
            chimneys.push({
              x,
              y: slopeY - 0.25 + height / 2,
              z,
              yaw,
              scaleX: 0.62,
              scaleY: height,
              scaleZ: 0.52,
            });
          }
        }
      }
      continue;
    }

    if (roofShape !== 'flat') continue;
    if (building.height < 8 || area < 140 || halfSpan < 3.5) continue;

    // Round a yard the outline's middle is the yard, or a wing too thin for either.
    if (courtyardsOf(building).length) continue;

    const use = buildingUse(building);
    const wantsSkylight = skylights.length < MAX_SKYLIGHTS
      && area >= 220
      && (SKYLIGHT_USE.test(use) || stableNumber(`${building.id}:skylight`) < 0.16);
    if (wantsSkylight) {
      const skyX = rect.center.x;
      const skyZ = rect.center.z;
      if (pointInFootprint({ x: skyX, z: skyZ }, building.rings)) {
        const skyLong = Math.min(halfLong * 0.7, 7.5);
        const skySpan = Math.min(halfSpan * 0.48, 3.2);
        if (skyLong >= 2.2 && skySpan >= 1.4) {
          skylights.push({
            x: skyX,
            y: roofY + 0.24,
            z: skyZ,
            yaw,
            scaleX: skyLong,
            scaleY: 0.48,
            scaleZ: skySpan,
          });
        }
      }
    }

    if (hvac.length < MAX_HVAC) {
      const units = area >= 520 ? 3 : area >= 260 ? 2 : 1;
      for (let slot = 0; slot < units && hvac.length < MAX_HVAC; slot += 1) {
        const ru = stableNumber(`${building.id}:hvac-u:${slot}`);
        const rv = stableNumber(`${building.id}:hvac-v:${slot}`);
        // Keep HVAC units inset at least 2 m from roof edges so they never overhang notches.
        const maxU = Math.max(0.5, halfLong - 2.2);
        const maxV = Math.max(0.5, halfSpan - 2.2);
        let u = (ru - 0.5) * 2 * maxU;
        const v = (rv - 0.5) * 2 * maxV;
        if (wantsSkylight && Math.abs(u) < 4.5 && Math.abs(v) < 2.2) {
          u = u >= 0 ? Math.min(maxU, u + 4.5) : Math.max(-maxU, u - 4.5);
        }
        const x = rect.center.x + alongX * u + acrossX * v;
        const z = rect.center.z + alongZ * u + acrossZ * v;
        if (!pointInFootprint({ x, z }, building.rings)) continue;
        const w = 1.3 + stableNumber(`${building.id}:hvac-w:${slot}`) * 1.4;
        const d = 1.1 + stableNumber(`${building.id}:hvac-d:${slot}`) * 1.1;
        const h = 0.85 + stableNumber(`${building.id}:hvac-h:${slot}`) * 0.9;
        hvac.push({
          x,
          y: roofY + h / 2,
          z,
          yaw,
          scaleX: w,
          scaleY: h,
          scaleZ: d,
        });
      }
    }
  }

  return { chimneys, hvac, skylights, finials };
}
