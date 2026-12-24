/**
 * Where a deck's piers stand.
 *
 * A bridge used to stand off whatever it spans on its tag alone, held up by nothing: a span
 * that once lay flat on the water floated over it once grade separation lifted it. Piers go
 * under every stretch of deck that stands clear of the ground, at an even spacing, each one
 * moved a few metres to the nearest spot it can stand on, or left out.
 *
 * Two things a pier must never do, which are what decide "can stand on":
 *
 * - **Stand on a carriageway.** A deck exists to clear what runs under it, so a column in the
 *   road it crosses would block the very traffic the bridge was built over. The bridge's own
 *   road is the one exempt: every pier stands under its own deck.
 * - **Stand in the navigable channel.** Piers flank a waterway; the middle of it stays open.
 *   Along the deck, the channel is the middle CHANNEL_WIDTH of each stretch over water, and
 *   water narrower than that is all channel: a canal or a stream is crossed in one span.
 *
 * Pure: the caller hands in the ground, the water and the clearance tests, and draws and
 * collides with what comes back.
 */
import * as THREE from 'three';

import type { BridgeCollider } from './bridgeColliders';
import type { LocalPoint } from '@/world/types';

/** How far apart piers stand along a deck at street height: a short concrete span, metres. */
export const PIER_SPACING = 24;
/** The longest span, under the highest decks, metres. */
export const PIER_SPACING_HIGH = 60;
/** A deck's span as a multiple of its clearance, between those two. The higher a deck, the
 * dearer its piers and the longer its spans: at one spacing throughout, a motorway thirty
 * metres over the water stood on a thicket of poles, a row to each carriageway. */
const SPAN_PER_CLEARANCE = 2;
/** Underside clearance over the ground below which a deck sits on its abutments instead:
 * an approach ramp's foot, or a low culvert, has nothing to hold up. */
export const PIER_MIN_CLEARANCE = 1.2;
/** The open middle of every stretch of deck over water, metres along the deck. */
export const CHANNEL_WIDTH = 40;
/** How far a pier may move from its even place to find somewhere to stand, of its span. */
const PIER_SHIFT = 1 / 4;
/** Resolution the deck is walked at, metres. */
const STEP = 1;
/** Kept clear around a column, beyond its own radius, from a road's kerb. */
const KERB_MARGIN = 0.5;

interface PierColumn {
  x: number;
  z: number;
  /** Ground at the column's foot. */
  footY: number;
}

export interface BridgePier {
  x: number;
  z: number;
  /** Direction the deck runs here, as atan2(dx, dz): the cap lies across it. */
  heading: number;
  /** The deck's underside over the pier: where the cap's top meets it. */
  capY: number;
  /** Half the cap's length across the deck. */
  capHalfWidth: number;
  columnRadius: number;
  columns: PierColumn[];
}

export interface PierContext {
  groundAt(x: number, z: number): number;
  isWater(x: number, z: number): boolean;
  /** Whether a column of this radius can stand here: off every other road's carriageway
   * (with its margin) and out of every building. */
  isClear(x: number, z: number, radius: number): boolean;
}

/** One column under a deck this narrow, two under a wider one, three under a motorway. */
function columnCount(width: number): number {
  return width <= 10 ? 1 : width <= 20 ? 2 : 3;
}

/** Thicker under a wider, heavier deck, and thicker again the higher it holds one up. */
export function pierColumnRadius(width: number, height = 0): number {
  return Math.min(0.9, Math.max(0.4, 0.3 + width * 0.03)) + Math.min(0.6, Math.max(0, height - 12) * 0.03);
}

/** The span between piers under a deck whose underside is `clearance` over the ground. */
export function pierSpacingFor(clearance: number): number {
  return Math.min(PIER_SPACING_HIGH, Math.max(PIER_SPACING, clearance * SPAN_PER_CLEARANCE));
}

/**
 * The piers under one deck. `points`/`elevations`/`thickness` are the deck's own samples
 * (roadDeckSamples, deckThicknessProfile): the same arrays the slab is drawn from, so a cap
 * meets the underside that is actually there.
 */
export function placeBridgePiers(
  points: readonly LocalPoint[],
  elevations: readonly number[],
  thickness: readonly number[],
  width: number,
  context: PierContext,
): BridgePier[] {
  if (points.length < 2) return [];
  const cumulative = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulative.push(cumulative[index - 1]
      + Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }
  const total = cumulative[cumulative.length - 1];
  const count = Math.floor(total / STEP) + 1;
  if (count < 2) return [];

  // The deck walked at STEP: where it is, how high its underside stands over the ground
  // there, and whether that ground is water.
  const xs = new Float64Array(count);
  const zs = new Float64Array(count);
  const undersides = new Float64Array(count);
  const headings = new Float64Array(count);
  const clear = new Uint8Array(count);
  const spacings = new Float64Array(count);
  const wet = new Uint8Array(count);
  let segment = 0;
  for (let step = 0; step < count; step += 1) {
    const distance = step * STEP;
    while (segment < points.length - 2 && cumulative[segment + 1] < distance) segment += 1;
    const a = points[segment];
    const b = points[segment + 1];
    const span = cumulative[segment + 1] - cumulative[segment];
    const t = span > 1e-9 ? Math.min(1, Math.max(0, (distance - cumulative[segment]) / span)) : 0;
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const underside = elevations[segment] + (elevations[segment + 1] - elevations[segment]) * t
      - (thickness[segment] + (thickness[segment + 1] - thickness[segment]) * t);
    xs[step] = x;
    zs[step] = z;
    undersides[step] = underside;
    headings[step] = Math.atan2(b.x - a.x, b.z - a.z);
    const clearance = underside - context.groundAt(x, z);
    clear[step] = clearance >= PIER_MIN_CLEARANCE ? 1 : 0;
    spacings[step] = pierSpacingFor(clearance);
    wet[step] = context.isWater(x, z) ? 1 : 0;
  }

  // The channel: the middle of each stretch over water, or all of a narrow one.
  const channel = new Uint8Array(count);
  for (let start = 0; start < count;) {
    if (!wet[start]) { start += 1; continue; }
    let end = start;
    while (end + 1 < count && wet[end + 1]) end += 1;
    const length = (end - start) * STEP;
    const from = length <= CHANNEL_WIDTH ? start : Math.round((start + end) / 2 - CHANNEL_WIDTH / 2 / STEP);
    const to = length <= CHANNEL_WIDTH ? end : Math.round((start + end) / 2 + CHANNEL_WIDTH / 2 / STEP);
    for (let step = from; step <= to; step += 1) channel[step] = 1;
    start = end + 1;
  }

  const columns = columnCount(width);
  const inset = Math.max(1.2, width * 0.15);
  /** The pier at walked step `step`, or null if it cannot stand there. */
  const pierAt = (step: number): BridgePier | null => {
    if (!clear[step] || channel[step]) return null;
    const heading = headings[step];
    // The +offset side, as roadRibbonFrames has it.
    const normalX = -Math.cos(heading);
    const normalZ = Math.sin(heading);
    const radius = pierColumnRadius(width, undersides[step] - context.groundAt(xs[step], zs[step]));
    const placed: PierColumn[] = [];
    for (let column = 0; column < columns; column += 1) {
      const across = columns === 1 ? 0 : -(width / 2 - inset) + (column * (width - 2 * inset)) / (columns - 1);
      const x = xs[step] + normalX * across;
      const z = zs[step] + normalZ * across;
      const footY = context.groundAt(x, z);
      if (undersides[step] - footY < PIER_MIN_CLEARANCE || !context.isClear(x, z, radius + KERB_MARGIN)) return null;
      placed.push({ x, z, footY });
    }
    return {
      x: xs[step],
      z: zs[step],
      heading,
      capY: undersides[step],
      capHalfWidth: columns === 1 ? Math.min(width * 0.3, 2.5) : width / 2 - 0.3,
      columnRadius: radius,
      columns: placed,
    };
  };

  const piers: BridgePier[] = [];
  for (let start = 0; start < count;) {
    if (!clear[start]) { start += 1; continue; }
    let end = start;
    while (end + 1 < count && clear[end + 1]) end += 1;
    // A run of deck clear of the ground, between where it meets the ground at each end (its
    // abutments). Spans spread evenly over it, so the piers read as engineered rather than
    // as wherever a fixed interval ran out: evenly by spans rather than by metres, each
    // step of the walk being the share of a span it is at the height the deck has there,
    // so the spans lengthen up a ramp.
    let total = 0;
    for (let step = start; step < end; step += 1) total += STEP / spacings[step];
    const spans = Math.round(total);
    let previous = -Infinity;
    let ideal = start;
    let walked = 0;
    for (let span = 1; span < spans; span += 1) {
      const due = (span * total) / spans;
      while (ideal < end && walked + STEP / spacings[ideal] / 2 < due) {
        walked += STEP / spacings[ideal];
        ideal += 1;
      }
      const spacing = spacings[ideal];
      for (let shift = 0; shift <= (spacing * PIER_SHIFT) / STEP; shift += 1) {
        // Each side of the ideal in turn, nearest first, and never back onto the last pier.
        for (const step of shift === 0 ? [ideal] : [ideal + shift, ideal - shift]) {
          if (step < start || step > end || (step - previous) * STEP < spacing / 2) continue;
          const pier = pierAt(step);
          if (!pier) continue;
          piers.push(pier);
          previous = step;
          shift = Infinity;
          break;
        }
      }
    }
    start = end + 1;
  }
  return piers;
}

/** The cap under the deck: a beam this deep (along the deck) and this tall. */
const CAP_DEPTH = 1.1;
const CAP_HEIGHT = 0.6;
/** How far a column is sunk below the ground it stands on, so a foot on a sloping bank or a
 * mound's edge never shows daylight under it. */
const FOOT_SINK = 0.3;
/** Weathered concrete, a shade darker than the deck's own asphalt edge reads. */
const PIER_COLOR = 0x8c8880;

/** Where a column stops: the cap's underside. */
const columnTop = (pier: BridgePier) => pier.capY - CAP_HEIGHT;

export function createBridgePierMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: PIER_COLOR, roughness: 0.92 });
}

/**
 * A batch of piers as two instanced draws, columns and caps, in one group the build disposes
 * with the rest of its root. Unlit by the lamp map: a pier stands under its deck, where the
 * pools never reach anyway. `castShadow` is for the near batch only; see the road block in
 * threeWorld.ts.
 */
export function createBridgePierMeshes(
  piers: readonly BridgePier[],
  castShadow = true,
  material: THREE.Material = createBridgePierMaterial(),
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:bridge-piers';
  const columnCount = piers.reduce((sum, pier) => sum + pier.columns.length, 0);
  if (!columnCount) return group;

  // A unit cylinder standing on its base, so one matrix carries foot, height and radius. Open:
  // its foot is in the ground and its top in the cap, and the ends were half its triangles.
  // Eight sides, shaded round: a viaduct is five hundred of them, mostly far down the road.
  const columnGeometry = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  columnGeometry.translate(0, 0.5, 0);
  const columns = new THREE.InstancedMesh(columnGeometry, material, columnCount);
  columns.name = 'world:bridge-piers:columns';
  const caps = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, piers.length);
  caps.name = 'world:bridge-piers:caps';

  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  let column = 0;
  piers.forEach((pier, index) => {
    for (const { x, z, footY } of pier.columns) {
      const foot = footY - FOOT_SINK;
      matrix.compose(
        position.set(x, foot, z),
        rotation.identity(),
        scale.set(pier.columnRadius, Math.max(0.01, columnTop(pier) - foot), pier.columnRadius),
      );
      columns.setMatrixAt(column, matrix);
      column += 1;
    }
    // Local z along the deck (a Y rotation by the heading sends +z to (sin h, cos h)), so the
    // cap's length lies across it.
    matrix.compose(
      position.set(pier.x, pier.capY - CAP_HEIGHT / 2, pier.z),
      rotation.setFromAxisAngle(up, pier.heading),
      // Never narrower than the columns under it.
      scale.set(pier.capHalfWidth * 2, CAP_HEIGHT, Math.max(CAP_DEPTH, pier.columnRadius * 2 + 0.2)),
    );
    caps.setMatrixAt(index, matrix);
  });
  for (const mesh of [columns, caps]) {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** A static column for each pier column, so nothing drives or walks through one. The cap is
 * up under the deck, where nothing reaches it. */
export function bridgePierColliders(roadId: string, piers: readonly BridgePier[]): BridgeCollider[] {
  const colliders: BridgeCollider[] = [];
  piers.forEach((pier, index) => {
    pier.columns.forEach(({ x, z, footY }, column) => {
      const height = Math.max(0.01, columnTop(pier) - footY);
      colliders.push({
        id: `bridge:${roadId}:pier:${index}:${column}`,
        position: new THREE.Vector3(x, footY + height / 2, z),
        quaternion: new THREE.Quaternion(),
        halfExtents: new THREE.Vector3(pier.columnRadius, height / 2, pier.columnRadius),
      });
    });
  });
  return colliders;
}

