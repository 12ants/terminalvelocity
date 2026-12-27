/**
 * Balconies with depth: which walls carry them, where, and the three instanced draws
 * that stand them out from the facade.
 *
 * The facade shader paints French balconies across a window, flat on the wall. Seen
 * along a street, a slab block with no balconies standing out of it reads as a cliff.
 * Real ones cast a shadow down the wall below them and break the block's outline.
 *
 * Three kinds, by period:
 *
 * - `slab`: the post-war lamellhus and tower. A concrete slab and a solid parapet,
 *   often painted, stacked up the whole block in alternate columns or pairs.
 * - `funkis`: 1930s. A thinner slab and a light parapet, in one or two stacks.
 * - `iron`: the stone city and jugend. A shallow stone slab with a wrought-iron railing,
 *   on the first floors over the street.
 *
 * Like the rest of the ornament, a balcony is admitted only where the wall has room:
 * never on the ground storey, over the entrance's stack, over a shopfront's fascia, or
 * where it would stand into a neighbour.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { WINDOW_SILL_HEIGHT, type FacadeLayout } from './facadeLayout';
import type { FacadeOrnament, OrnamentStyle } from './facadeOrnament';
import type { FacadeProfile } from './buildingFacade';
import type { FacadeDoorRecord } from './doorPlacement';
import type { TerminalVelocityFacadeBuilding, TerminalVelocityFacadeWall } from './facadeRecords';
import { WALL_OUTWARD_STANDOFF } from './facadeQuad';
import { withLodFade, type LodFadeUniforms } from '@/world/render/lodFade';
import { parsedColor } from '@/world/render/parsedColor';
import { withFacadeWear } from '@/world/render/wear';

type BalconyKind = 'slab' | 'funkis' | 'iron';

export interface BalconyRecord {
  kind: BalconyKind;
  /** First window column of each balcony, and how many columns it spans. */
  bays: ReadonlyArray<{ column: number; span: number }>;
  /** Window rows carrying them, inclusive. Row 0 is the ground storey and never does. */
  fromRow: number;
  toRow: number;
  /** Index into BALCONY_PALETTE[kind]. */
  swatch: number;
}

/** Metres. `margin` is how far a balcony runs past its window on either side. */
export const BALCONY_METRICS: Readonly<Record<BalconyKind, {
  depth: number;
  thickness: number;
  parapet: number;
  margin: number;
}>> = {
  slab: { depth: 1.35, thickness: 0.18, parapet: 1.0, margin: 0.45 },
  funkis: { depth: 0.95, thickness: 0.12, parapet: 0.95, margin: 0.3 },
  iron: { depth: 0.55, thickness: 0.14, parapet: 0.95, margin: 0.2 },
};

/**
 * Parapet colours. The million programme painted its balcony fronts (rust, teal,
 * ochre) as often as it left them white. Funkis parapets are rendered white or are thin
 * dark steel, and a stone-city railing is black iron or verdigris.
 */
export const BALCONY_PALETTE: Readonly<Record<BalconyKind, readonly string[]>> = {
  slab: ['#E6E2D8', '#B4532E', '#3D6C71', '#D2AC45', '#7E898A', '#E6E2D8'],
  funkis: ['#EEEBE3', '#DAD4C6', '#2D3A40'],
  iron: ['#1D2023', '#24272A', '#2E4A40'],
};

/** What the slab under each kind is made of. */
const SLAB_COLORS: Readonly<Record<BalconyKind, string>> = {
  slab: '#BDB8AE',
  funkis: '#D9D4C8',
  iron: '#BFB8A8',
};

/** Chance a building of each period has balconies at all. */
const BALCONY_CHANCE: Readonly<Partial<Record<OrnamentStyle, number>>> = {
  modern: 0.7,
  functionalist: 0.55,
  jugend: 0.35,
  classic: 0.3,
};

const KIND_BY_STYLE: Readonly<Partial<Record<OrnamentStyle, BalconyKind>>> = {
  modern: 'slab',
  functionalist: 'funkis',
  jugend: 'iron',
  classic: 'iron',
};

/** Balconies drawn at most, taken in the caller's (nearest-first) building order. A
 * long slab block alone carries a hundred; three draws of a few thousand boxes are
 * nothing, but the cap keeps a dense suburb's count from running away. */
export const MAX_BALCONIES = 2400;

/** Clear ground kept in front of a balcony, beyond its own depth. */
const NEIGHBOUR_CLEARANCE = 0.4;
/** Kept between a balcony and the entrance's door frame, either side. */
const DOOR_CLEARANCE = 0.5;
/** Kept between two balconies side by side. */
const BAY_GAP = 0.3;

interface BalconyWall {
  width: number;
  height: number;
  profile: FacadeProfile;
  layout: FacadeLayout;
  door?: FacadeDoorRecord;
  ornament?: FacadeOrnament;
  shared?: true;
}

type Pattern = 'alternate' | 'pairs' | 'stacks' | 'centre';

function patternFor(kind: BalconyKind, roll: number): Pattern {
  if (kind === 'slab') return roll < 0.45 ? 'alternate' : roll < 0.75 ? 'pairs' : 'stacks';
  if (kind === 'funkis') return roll < 0.6 ? 'stacks' : 'alternate';
  return roll < 0.65 ? 'centre' : 'alternate';
}

function patternBays(pattern: Pattern, columns: number, phase: number): Array<{ column: number; span: number }> {
  const bays: Array<{ column: number; span: number }> = [];
  if (pattern === 'centre') {
    // One over the middle window, or one across the middle two.
    if (columns % 2 === 1) bays.push({ column: (columns - 1) / 2, span: 1 });
    else bays.push({ column: columns / 2 - 1, span: 2 });
    return bays;
  }
  if (pattern === 'pairs') {
    // Two windows to a balcony, a window between pairs: a living room and a bedroom.
    for (let column = phase % 3; column + 1 < columns; column += 3) bays.push({ column, span: 2 });
    return bays;
  }
  const step = pattern === 'alternate' ? 2 : 3;
  for (let column = phase % step; column < columns; column += step) bays.push({ column, span: 1 });
  return bays;
}

/** Where a bay of `span` columns starting at `column` runs along the wall, margins in. */
export function balconyExtent(
  wall: Pick<BalconyWall, 'layout' | 'profile'>,
  kind: BalconyKind,
  bay: { column: number; span: number },
): { centerX: number; width: number } {
  const { layout, profile } = wall;
  const left = layout.startX + bay.column * profile.windowSpacingX;
  const right = left + (bay.span - 1) * profile.windowSpacingX + profile.windowWidth;
  // Two balconies side by side keep a gap, however wide the margin would make them.
  const reach = Math.min(BALCONY_METRICS[kind].margin, (profile.windowSpacingX - profile.windowWidth - BAY_GAP) / 2);
  const margin = Math.max(0.08, reach);
  return { centerX: (left + right) / 2, width: right - left + margin * 2 };
}

/** The floor level of a window row above the wall's base: its sill, less the sill height. */
export function balconyFloor(wall: Pick<BalconyWall, 'layout' | 'profile'>, row: number): number {
  return wall.layout.startY + row * wall.profile.windowSpacingY - WINDOW_SILL_HEIGHT;
}

/**
 * The balconies a wall carries, or null. `unit` is the building's stable hash, so every
 * wall of a building agrees on kind, pattern and colour. `clearAhead(centerX, depth)`
 * says whether the ground in front of the wall at that point along it is free of other
 * buildings for that depth.
 */
export function resolveBalconies(input: {
  style: OrnamentStyle;
  wall: BalconyWall;
  wallIndex: number;
  storeyGrid: boolean;
  unit: (key: string) => number;
  clearAhead?: (centerX: number, depth: number) => boolean;
}): BalconyRecord | null {
  const { style, wall, unit } = input;
  const kind = KIND_BY_STYLE[style];
  const chance = BALCONY_CHANCE[style] ?? 0;
  if (!kind || !input.storeyGrid || wall.shared || unit('balconies') >= chance) return null;
  // Not every wall: a slab block's balconies face its garden, and its entrance side
  // stays plain more often than not.
  if (unit(`balcony-wall:${input.wallIndex}`) >= (kind === 'iron' ? 0.6 : 0.7)) return null;
  const { layout } = wall;
  if (layout.rows < 2 || layout.columns < 1 || wall.width < 6) return null;

  // The slab's top is the floor of the row above; it has to clear the ground storey's
  // dressing (and a shopfront's fascia and sign) with its whole thickness.
  const metrics = BALCONY_METRICS[kind];
  const groundTop = wall.ornament?.groundTop ?? 0;
  let fromRow = wall.ornament?.shopfront ? 2 : 1;
  while (fromRow < layout.rows && balconyFloor(wall, fromRow) - metrics.thickness < groundTop - 1e-6) fromRow += 1;
  // The top storey keeps its balcony on a slab (the roof overhangs it) but not on a
  // stone-city front, where the cornice is.
  const lastRow = kind === 'iron' ? Math.max(1, layout.rows - 2) : layout.rows - 1;
  const toRow = kind === 'iron'
    ? Math.min(lastRow, fromRow + (unit('balcony-rows') < 0.5 ? 0 : 1))
    : lastRow;
  if (fromRow > toRow) return null;
  // The parapet of the top balcony stays under the wall top.
  if (balconyFloor(wall, toRow) + metrics.parapet > wall.height - 0.2) return null;

  const pattern = patternFor(kind, unit('balcony-pattern'));
  const phase = Math.floor(unit('balcony-phase') * 6);
  const door = wall.door;
  const bays = patternBays(pattern, layout.columns, phase).filter((bay) => {
    const { centerX, width } = balconyExtent(wall, kind, bay);
    if (centerX - width / 2 < 0.1 || centerX + width / 2 > wall.width - 0.1) return false;
    // The entrance's stack is the stairwell: its windows are landings, not flats.
    if (door && Math.abs(centerX - door.centerX) < width / 2 + door.width / 2 + DOOR_CLEARANCE) return false;
    return input.clearAhead?.(centerX, metrics.depth + NEIGHBOUR_CLEARANCE) ?? true;
  });
  if (!bays.length) return null;
  return {
    kind,
    bays,
    fromRow,
    toRow,
    swatch: Math.min(BALCONY_PALETTE[kind].length - 1, Math.floor(unit('balcony-colour') * BALCONY_PALETTE[kind].length)),
  };
}

interface BalconyPlacement {
  wall: TerminalVelocityFacadeWall;
  kind: BalconyKind;
  centerX: number;
  /** Floor level above the wall's base. */
  floor: number;
  width: number;
  swatch: number;
}

/** Every balcony of `buildings`, in building order, at most `limit`. */
export function collectBalconies(buildings: readonly TerminalVelocityFacadeBuilding[], limit = MAX_BALCONIES): BalconyPlacement[] {
  const placements: BalconyPlacement[] = [];
  for (const building of buildings) {
    for (const wall of building.walls) {
      const record = wall.balconies;
      if (!record) continue;
      for (let row = record.fromRow; row <= record.toRow; row += 1) {
        const floor = balconyFloor(wall, row);
        for (const bay of record.bays) {
          if (placements.length >= limit) return placements;
          const { centerX, width } = balconyExtent(wall, record.kind, bay);
          placements.push({ wall, kind: record.kind, centerX, floor, width, swatch: record.swatch });
        }
      }
    }
  }
  return placements;
}

/** A unit slab: x across, y down from its top at 0, z out from the wall at 0. */
function slabGeometry(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(1, 1, 1).translate(0, -0.5, 0.5);
}

/** A unit parapet on a unit slab: a front and two cheeks, each a few centimetres thick
 * once scaled to a real balcony. */
function parapetGeometry(): THREE.BufferGeometry {
  const thick = 0.035;
  const parts = [
    new THREE.BoxGeometry(1, 1, thick).translate(0, 0.5, 1 - thick / 2),
    new THREE.BoxGeometry(thick, 1, 1 - thick).translate(-0.5 + thick / 2, 0.5, (1 - thick) / 2),
    new THREE.BoxGeometry(thick, 1, 1 - thick).translate(0.5 - thick / 2, 0.5, (1 - thick) / 2),
  ];
  const merged = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return merged;
}

/** Balusters across a unit railing's front. Fine enough to read as ironwork, few enough
 * to stay geometry rather than a texture that would shimmer at distance. */
const RAILING_BALUSTERS = 9;

/** A unit railing: a top and bottom rail and balusters across the front, a rail and a
 * post down each cheek. */
function railingGeometry(): THREE.BufferGeometry {
  const rail = 0.05;
  const post = 0.022;
  const parts: THREE.BufferGeometry[] = [
    new THREE.BoxGeometry(1, rail, 0.06).translate(0, 1 - rail / 2, 0.97),
    new THREE.BoxGeometry(1, rail * 0.6, 0.04).translate(0, 0.12, 0.97),
    new THREE.BoxGeometry(post, rail, 0.94).translate(-0.5 + post / 2, 1 - rail / 2, 0.47),
    new THREE.BoxGeometry(post, rail, 0.94).translate(0.5 - post / 2, 1 - rail / 2, 0.47),
  ];
  for (let index = 0; index <= RAILING_BALUSTERS; index += 1) {
    const x = -0.5 + post / 2 + (index / RAILING_BALUSTERS) * (1 - post);
    parts.push(new THREE.BoxGeometry(post, 1, 0.04).translate(x, 0.5, 0.97));
  }
  for (const side of [-1, 1]) {
    parts.push(new THREE.BoxGeometry(post, 1, 0.06).translate(side * (0.5 - post / 2), 0.5, 0.5));
  }
  const merged = mergeGeometries(parts)!;
  for (const part of parts) part.dispose();
  return merged;
}

/**
 * Stands every balcony of `buildings` out from its wall: one draw for the slabs, one for
 * the solid parapets, one for the iron railings. Colours are per instance.
 */
export function addBalconies(
  buildings: readonly TerminalVelocityFacadeBuilding[],
  group: THREE.Group,
  meshes: THREE.InstancedMesh[],
  materials: Map<string, THREE.MeshStandardMaterial>,
  castShadow: boolean,
  lodFade?: LodFadeUniforms,
): void {
  const placements = collectBalconies(buildings);
  if (!placements.length) return;
  const materialFor = (key: string, roughness: number, metalness = 0) => {
    let material = materials.get(key);
    if (!material) {
      material = withFacadeWear(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness }), { fixed: true, rust: metalness > 0 ? 0.5 : 0 });
      if (lodFade) withLodFade(material, lodFade);
      materials.set(key, material);
    }
    return material;
  };
  const solid = placements.filter((placement) => placement.kind !== 'iron');
  const iron = placements.filter((placement) => placement.kind === 'iron');
  const batches: Array<{
    name: string;
    geometry: THREE.BufferGeometry;
    material: THREE.MeshStandardMaterial;
    items: BalconyPlacement[];
    /** Size of the unit geometry, and its colour, for each placement. */
    size: (placement: BalconyPlacement) => [number, number, number];
    color: (placement: BalconyPlacement) => string;
  }> = [
    {
      name: 'terminalvelocity-facades:balcony-slabs',
      geometry: slabGeometry(),
      material: materialFor('balcony-slab', 0.92),
      items: placements,
      size: (placement) => {
        const metrics = BALCONY_METRICS[placement.kind];
        return [placement.width, metrics.thickness, metrics.depth];
      },
      color: (placement) => SLAB_COLORS[placement.kind],
    },
    {
      name: 'terminalvelocity-facades:balcony-parapets',
      geometry: parapetGeometry(),
      material: materialFor('balcony-parapet', 0.8),
      items: solid,
      size: (placement) => {
        const metrics = BALCONY_METRICS[placement.kind];
        return [placement.width, metrics.parapet, metrics.depth];
      },
      color: (placement) => BALCONY_PALETTE[placement.kind][placement.swatch],
    },
    {
      name: 'terminalvelocity-facades:balcony-railings',
      geometry: railingGeometry(),
      material: materialFor('balcony-railing', 0.55, 0.4),
      items: iron,
      size: (placement) => {
        const metrics = BALCONY_METRICS[placement.kind];
        return [placement.width, metrics.parapet, metrics.depth];
      },
      color: (placement) => BALCONY_PALETTE[placement.kind][placement.swatch],
    },
  ];

  const matrix = new THREE.Matrix4();
  const along = new THREE.Vector3();
  const up = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (const batch of batches) {
    if (!batch.items.length) {
      batch.geometry.dispose();
      continue;
    }
    const mesh = new THREE.InstancedMesh(batch.geometry, batch.material, batch.items.length);
    mesh.name = batch.name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    batch.items.forEach((placement, index) => {
      const { wall } = placement;
      const [width, height, depth] = batch.size(placement);
      const alongX = Math.cos(wall.yaw);
      const alongZ = Math.sin(wall.yaw);
      const offset = placement.centerX - wall.width / 2;
      const baseY = wall.centerY - wall.height / 2;
      matrix.makeBasis(
        along.set(alongX, 0, alongZ).multiplyScalar(width),
        up.set(0, height, 0),
        out.set(wall.outwardX, 0, wall.outwardZ).multiplyScalar(depth),
      );
      // From the facade quad's face, not the footprint line it stands just proud of.
      matrix.setPosition(
        wall.centerX + alongX * offset + wall.outwardX * WALL_OUTWARD_STANDOFF,
        baseY + placement.floor,
        wall.centerZ + alongZ * offset + wall.outwardZ * WALL_OUTWARD_STANDOFF,
      );
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, parsedColor(batch.color(placement)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    meshes.push(mesh);
    group.add(mesh);
  }
}
