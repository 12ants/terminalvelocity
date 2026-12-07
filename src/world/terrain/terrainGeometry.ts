/**
 * The mesh for a landuse mound.
 *
 * This is deliberately a separate module from terrain.ts, and it is deliberately the only
 * place that draws the ground: what is rendered here is *sampled from*
 * `terrainRampProfile`, the same function `terrainHeightAt` solves the physics against.
 * The two agreeing is therefore structural rather than a matter of two files happening to
 * carry the same formula — which they did not, when the bank was one flat quad and the
 * profile was a smoothstep. That disagreement peaked at about a tenth of the mound's
 * height a quarter of the way up the slope: 10cm on a wood, and three quarters of a metre
 * with the height slider at maximum, felt as a wheel hovering or sinking at every landuse
 * boundary in the world.
 */
import * as THREE from 'three';
import {
  areaTerrainHeight,
  DEFAULT_TERRAIN_SETTINGS,
  insetRing,
  ringWinding,
  TERRAIN_BANK_BANDS,
  terrainRampProfile,
  terrainRampWidth,
  type TerrainSettings,
} from './terrain';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ElevationSampler } from './elevation';
import { drapeOnLatticeJob } from './latticeDrape';
import { SURFACE_EDGE_ATTRIBUTE } from './surfacePattern';
import type { LocalPoint, WorldArea } from '@/world/types';

/** Landuse kinds that keep a crisp architectural/marked boundary instead of feathering
 * into the surrounding ground. */
const CRISP_EDGE_KINDS: ReadonlySet<string> = new Set([
  'pitch', 'track', 'stadium', 'sports_centre', 'playground', 'flowerbed',
]);

/** Transition skirt width in metres for soft-edged landuse polygons when terrain relief is
 * off (one single band, so zero extra triangles compared to the existing low-bank skirt). */
const SOFT_EDGE_WIDTH = 4.5;

/**
 * How many bands the bank is cut into.
 *
 * The profile is a smoothstep, so a single quad per edge is a chord across a curve and
 * misses it by up to 9.6% of the mound's height. Four bands bring that to 3.5% — about 4cm
 * on the tallest wood — with the chord above the smoothstep on the lower half of the bank
 * and below it on the upper. Each band costs two triangles per ring segment on a layer
 * that casts no shadows. Shared with terrain.ts, whose terrainBankEnvelope is how a road
 * clears both this chord and the smoothstep the physics stands on.
 */
const SKIRT_BANDS = TERRAIN_BANK_BANDS;

/**
 * Up to this height a mound laid on real ground gets one straight bank instead of the
 * bands. Cut on the elevation grid every band edge is a row of crossings, and the banks
 * were three quarters of a hilly build's landuse vertices, nearly all of them on the
 * residential and commercial blankets a few centimetres high. One chord stands above the
 * banded one by at most 6.1% of the height (9.6% against 3.5%, see terrainBankEnvelope),
 * under 2cm here, which the road over it clears by ROAD_TERRAIN_CLEARANCE's 3cm anyway.
 */
const LOW_BANK_HEIGHT = 0.3;

/**
 * A landuse polygon as a mound: its full mapped height across the middle, sloping down to
 * meet the ground plane exactly on its own outline.
 *
 * It used to be a flat-topped prism with a 5cm chamfer, which is a wall. That was fine
 * while nothing could touch it, but a wall is what a car actually hits at the edge of a
 * wood, and it is the reason the physics ground had a vertical metre-high step running
 * around every forest in the map. Sloping the sides inward costs nothing — the footprint
 * is unchanged, so no polygon grows into its neighbour — and gives every landuse edge a
 * bank a vehicle can drive up. See terrainRampWidth for how far in the slope reaches and
 * why it is capped.
 */
export function buildParkGeometry(
  park: WorldArea,
  settings: TerrainSettings = DEFAULT_TERRAIN_SETTINGS,
): THREE.BufferGeometry {
  const parts = parkGeometryParts(park, settings);
  const geometry = new THREE.BufferGeometry();
  if (!parts) return geometry;
  const positions = [...parts.top.positions, ...parts.banks.positions];
  const uvs = [...parts.top.uvs, ...parts.banks.uvs];
  const edges = [...parts.top.edges, ...parts.banks.edges];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute(SURFACE_EDGE_ATTRIBUTE, new THREE.Float32BufferAttribute(edges, 1));
  geometry.computeVertexNormals();
  return geometry;
}

interface TriangleSoup {
  positions: number[];
  uvs: number[];
  edges: number[];
}

/** The mound as two triangle soups, its flat top and its banks, over flat ground. */
function parkGeometryParts(
  park: WorldArea,
  settings: TerrainSettings,
  lowBanks = false,
): { top: TriangleSoup; banks: TriangleSoup; topRing: LocalPoint[]; topY: number } | null {
  const ring = park.rings[0] ?? [];
  if (ring.length < 3) return null;
  const height = areaTerrainHeight(park, settings);
  const softEdge = !CRISP_EDGE_KINDS.has(park.cover ?? park.kind);
  // With relief off, widen the single-band inset on soft-edged landuse so the edge shader
  // has a 3-4.5 m transition zone without adding extra bands or changing relief physics.
  const baseRamp = terrainRampWidth(ring, height, settings);
  const ramp = !settings.enabled && settings.slope > 0 && softEdge
    ? Math.max(baseRamp, terrainRampWidth(ring, 1, { ...settings, slope: SOFT_EDGE_WIDTH }))
    : baseRamp;

  // Contour lines up the bank: the outline itself at ground level, then one ring per band
  // inset by its share of the ramp and lifted to the height the profile gives there. With
  // no ramp there is one step and every ring coincides, which is the old vertical prism.
  const bands = ramp > 0 && !(lowBanks && height <= LOW_BANK_HEIGHT) && settings.enabled ? SKIRT_BANDS : 1;
  const contours: Array<{ ring: LocalPoint[]; y: number; edge: number }> = [];
  for (let band = 0; band <= bands; band += 1) {
    const fraction = band / bands;
    contours.push({
      ring: fraction > 0 && ramp > 0 ? insetRing(ring, ramp * fraction) : ring,
      y: height * terrainRampProfile(fraction),
      edge: softEdge && ramp > 0 ? fraction : 1,
    });
  }

  // OSM rings arrive wound both ways, and the two halves of the mound need that answer
  // differently. The skirt is built from the ring itself, so its quads have to be ordered
  // by the ring's own winding; the cap is not, because ShapeUtils.triangulateShape
  // normalises the contour it is given and always hands back an upward-facing fan.
  const skirtFacesOut = ringWinding(ring) === -1;
  const top: TriangleSoup = { positions: [], uvs: [], edges: [] };
  const banks: TriangleSoup = { positions: [], uvs: [], edges: [] };
  // UVs in world metres, matching what ExtrudeGeometry's own generator produced for the
  // top face — the grass normal map is tiled against them.
  const emit = (soup: TriangleSoup, point: LocalPoint, y: number, edge: number) => {
    soup.positions.push(point.x, y, point.z);
    soup.uvs.push(point.x, -point.z);
    soup.edges.push(edge);
  };

  const cap = contours[contours.length - 1];
  const faces = THREE.ShapeUtils.triangulateShape(
    cap.ring.map((point) => new THREE.Vector2(point.x, -point.z)),
    [],
  );
  for (const face of faces) {
    for (const index of face) emit(top, cap.ring[index], cap.y, 1);
  }

  for (let band = 0; band < bands; band += 1) {
    const lower = contours[band];
    const upper = contours[band + 1];
    for (let index = 0; index < ring.length; index += 1) {
      const next = (index + 1) % ring.length;
      if (skirtFacesOut) {
        emit(banks, lower.ring[index], lower.y, lower.edge);
        emit(banks, lower.ring[next], lower.y, lower.edge);
        emit(banks, upper.ring[next], upper.y, upper.edge);
        emit(banks, lower.ring[index], lower.y, lower.edge);
        emit(banks, upper.ring[next], upper.y, upper.edge);
        emit(banks, upper.ring[index], upper.y, upper.edge);
      } else {
        emit(banks, lower.ring[index], lower.y, lower.edge);
        emit(banks, upper.ring[next], upper.y, upper.edge);
        emit(banks, lower.ring[next], lower.y, lower.edge);
        emit(banks, lower.ring[index], lower.y, lower.edge);
        emit(banks, upper.ring[index], upper.y, upper.edge);
        emit(banks, upper.ring[next], upper.y, upper.edge);
      }
    }
  }
  return { top, banks, topRing: cap.ring, topY: cap.y };
}

function soupGeometry(soup: TriangleSoup): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(soup.positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(soup.uvs, 2));
  geometry.setAttribute(SURFACE_EDGE_ATTRIBUTE, new THREE.Float32BufferAttribute(soup.edges, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The mound laid on real ground (elevation.ts), cut on the elevation grid's own triangles
 * so it stands exactly its relief over the ground mesh (latticeDrape.ts).
 *
 * The top is not cut from its own triangulation where it can be helped. That fan is long
 * slivers corner to corner across the polygon, and cut on the lattice every sliver edge
 * leaves a row of crossings: the parks of one hilly snapshot came to 1.3 million vertices.
 * Every cell wholly inside the top is the lattice's own two triangles at the top's height,
 * sharing their corners with the cells round them; only the cells the outline runs through
 * are cut from the fan.
 */
export function* buildDrapedParkGeometryJob(
  park: WorldArea,
  settings: TerrainSettings,
  sampler: ElevationSampler,
  within?: { minX: number; maxX: number; minZ: number; maxZ: number },
): Generator<void, THREE.BufferGeometry, void> {
  const parts = parkGeometryParts(park, settings, true);
  if (!parts) return new THREE.BufferGeometry();
  const inside = interiorCells(parts.topRing, sampler, within);
  const pieces: THREE.BufferGeometry[] = [];
  if (inside) pieces.push(yield* latticeCellsGeometryJob(inside, parts.topY, sampler));
  yield;
  const top = soupGeometry(parts.top);
  pieces.push(yield* drapeOnLatticeJob(top, sampler, {
    absolute: false,
    within,
    skipCell: inside ? (column, row) => inside.has(column, row) : undefined,
  }));
  top.dispose();
  const banks = quadGeometry(parts.banks);
  pieces.push(yield* drapeOnLatticeJob(banks, sampler, { absolute: false, within }));
  banks.dispose();
  // A polygon wholly outside `within` leaves nothing to merge, and mergeGeometries throws
  // on an empty list rather than returning null.
  const kept = pieces.filter((piece) => piece.getAttribute('position')?.count);
  if (kept.length <= 1) {
    for (const piece of pieces) if (piece !== kept[0]) piece.dispose();
    return kept[0] ?? new THREE.BufferGeometry();
  }
  const merged = mergeGeometries(kept, false) ?? new THREE.BufferGeometry();
  for (const piece of pieces) piece.dispose();
  return merged;
}

/**
 * The banks' soup as indexed quads: each band segment is two triangles on one plane, so
 * its four corners are shared and the crossings the drape cuts along its diagonal are
 * written once (latticeDrape.ts keeps a source edge's crossings for both triangles on it).
 * Corners are matched within each six-corner quad, which is how parkGeometryParts writes
 * them; normals are the quad's own face normal, as the soup's computeVertexNormals gave.
 */
function quadGeometry(soup: TriangleSoup): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const edges: number[] = [];
  const indices: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const corners: number[] = [];
  for (let quad = 0; quad + 18 <= soup.positions.length; quad += 18) {
    a.fromArray(soup.positions, quad);
    b.fromArray(soup.positions, quad + 3);
    c.fromArray(soup.positions, quad + 6);
    const normal = b.sub(a).cross(c.sub(a)).normalize();
    corners.length = 0;
    const first = positions.length / 3;
    for (let corner = 0; corner < 6; corner += 1) {
      const at = quad + corner * 3;
      let index = -1;
      for (let known = first; known < positions.length / 3; known += 1) {
        if (positions[known * 3] === soup.positions[at] && positions[known * 3 + 1] === soup.positions[at + 1]
          && positions[known * 3 + 2] === soup.positions[at + 2]) {
          index = known;
          break;
        }
      }
      if (index < 0) {
        index = positions.length / 3;
        positions.push(soup.positions[at], soup.positions[at + 1], soup.positions[at + 2]);
        uvs.push(soup.uvs[(at / 3) * 2], soup.uvs[(at / 3) * 2 + 1]);
        normals.push(normal.x, normal.y, normal.z);
        edges.push(soup.edges[at / 3]);
      }
      indices.push(index);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute(SURFACE_EDGE_ATTRIBUTE, new THREE.Float32BufferAttribute(edges, 1));
  geometry.setIndex(indices);
  return geometry;
}

/** Lattice cells wholly inside a ring, as a row-major bitmap over the ring's box. */
interface CellSet {
  column0: number;
  row0: number;
  columns: number;
  rows: number;
  bits: Uint8Array;
  count: number;
  has(column: number, row: number): boolean;
}

/**
 * The cells no edge of `ring` passes through whose centre is inside it: wholly inside,
 * then. An edge marks every cell its segment meets; the rest of each row is inside or out
 * by the crossings of the row's centre line.
 */
function interiorCells(
  ring: readonly LocalPoint[],
  sampler: ElevationSampler,
  within?: { minX: number; maxX: number; minZ: number; maxZ: number },
): CellSet | null {
  if (ring.length < 3) return null;
  const inverse = 1 / sampler.cellSize;
  let minU = Infinity; let maxU = -Infinity; let minV = Infinity; let maxV = -Infinity;
  for (const point of ring) {
    const u = (point.x - sampler.minX) * inverse;
    const v = (point.z - sampler.minZ) * inverse;
    if (u < minU) minU = u; if (u > maxU) maxU = u;
    if (v < minV) minV = v; if (v > maxV) maxV = v;
  }
  let column0 = Math.max(0, Math.floor(minU));
  let row0 = Math.max(0, Math.floor(minV));
  let column1 = Math.min(sampler.columns - 2, Math.floor(maxU));
  let row1 = Math.min(sampler.rows - 2, Math.floor(maxV));
  if (within) {
    column0 = Math.max(column0, Math.floor((within.minX - sampler.minX) * inverse));
    row0 = Math.max(row0, Math.floor((within.minZ - sampler.minZ) * inverse));
    column1 = Math.min(column1, Math.ceil((within.maxX - sampler.minX) * inverse) - 1);
    row1 = Math.min(row1, Math.ceil((within.maxZ - sampler.minZ) * inverse) - 1);
  }
  const columns = column1 - column0 + 1;
  const rows = row1 - row0 + 1;
  if (columns < 1 || rows < 1) return null;
  // 0 unknown, 1 crossed by the outline, 2 inside.
  const bits = new Uint8Array(columns * rows);
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const au = (a.x - sampler.minX) * inverse - column0;
    const av = (a.z - sampler.minZ) * inverse - row0;
    const bu = (b.x - sampler.minX) * inverse - column0;
    const bv = (b.z - sampler.minZ) * inverse - row0;
    const c0 = Math.max(0, Math.floor(Math.min(au, bu)));
    const c1 = Math.min(columns - 1, Math.floor(Math.max(au, bu)));
    const r0 = Math.max(0, Math.floor(Math.min(av, bv)));
    const r1 = Math.min(rows - 1, Math.floor(Math.max(av, bv)));
    for (let row = r0; row <= r1; row += 1) {
      for (let column = c0; column <= c1; column += 1) {
        if (segmentMeetsCell(au, av, bu, bv, column, row)) bits[row * columns + column] = 1;
      }
    }
  }
  const crossings: number[] = [];
  let count = 0;
  for (let row = 0; row < rows; row += 1) {
    const v = row0 + row + 0.5;
    crossings.length = 0;
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const av = (a.z - sampler.minZ) * inverse;
      const bv = (b.z - sampler.minZ) * inverse;
      if ((av > v) === (bv > v)) continue;
      const au = (a.x - sampler.minX) * inverse;
      const bu = (b.x - sampler.minX) * inverse;
      crossings.push(au + ((v - av) / (bv - av)) * (bu - au) - column0);
    }
    crossings.sort((x, y) => x - y);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      const from = Math.max(0, Math.ceil(crossings[pair] - 0.5));
      const to = Math.min(columns - 1, Math.floor(crossings[pair + 1] - 0.5));
      for (let column = from; column <= to; column += 1) {
        const at = row * columns + column;
        if (bits[at] === 0) {
          bits[at] = 2;
          count += 1;
        }
      }
    }
  }
  if (count === 0) return null;
  return {
    column0, row0, columns, rows, bits, count,
    has(column, row) {
      const c = column - column0;
      const r = row - row0;
      return c >= 0 && c < columns && r >= 0 && r < rows && bits[r * columns + c] === 2;
    },
  };
}

/** Whether segment a→b (cell units) meets the unit cell at (column, row): Liang–Barsky. */
function segmentMeetsCell(au: number, av: number, bu: number, bv: number, column: number, row: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const du = bu - au;
  const dv = bv - av;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return clip(-du, au - column) && clip(du, column + 1 - au) && clip(-dv, av - row) && clip(dv, row + 1 - av) && t0 <= t1;
}

const LATTICE_CELLS_PER_SLICE = 2_000;

/** The lattice's own triangles over a set of cells, at `relief` over the ground, sharing
 * every corner. Same attributes as the mound: position, uv in world metres, and the
 * ground's own leaning normal. Outer cells overlapping `sampler.inner` are emitted on
 * `inner`'s sub-cells so park tops stay parallel to the nested ground mesh. */
function* latticeCellsGeometryJob(
  cells: CellSet,
  relief: number,
  sampler: ElevationSampler,
): Generator<void, THREE.BufferGeometry, void> {
  const inner = sampler.inner;
  const ratio = inner ? Math.round(sampler.cellSize / inner.cellSize) : 1;
  const hasInner = inner !== null && ratio >= 2;
  const innerC0 = hasInner ? Math.round((inner.minX - sampler.minX) / sampler.cellSize) : 0;
  const innerC1 = hasInner ? innerC0 + Math.round((inner.columns - 1) / ratio) : 0;
  const innerR0 = hasInner ? Math.round((inner.minZ - sampler.minZ) / sampler.cellSize) : 0;
  const innerR1 = hasInner ? innerR0 + Math.round((inner.rows - 1) / ratio) : 0;

  const node = new Map<number, number>();
  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const slope = { x: 0, z: 0 };
  const vertex = (fineCol: number, fineRow: number, fineCell: number): number => {
    // Key in finest-grid integer coordinates so outer and inner corners on the seam share vertices.
    const key = fineRow * 1_048_576 + fineCol;
    let index = node.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      const x = sampler.minX + fineCol * fineCell;
      const z = sampler.minZ + fineRow * fineCell;
      positions.push(x, sampler.heightAt(x, z) + relief, z);
      uvs.push(x, -z);
      sampler.gradientAt(x, z, slope);
      const length = Math.hypot(slope.x, 1, slope.z);
      normals.push(-slope.x / length, 1 / length, -slope.z / length);
      node.set(key, index);
    }
    return index;
  };
  const fineCell = sampler.cellSize / ratio;
  let emitted = 0;
  for (let row = 0; row < cells.rows; row += 1) {
    for (let column = 0; column < cells.columns; column += 1) {
      if (cells.bits[row * cells.columns + column] !== 2) continue;
      const c = cells.column0 + column;
      const r = cells.row0 + row;
      if (hasInner && c >= innerC0 && c < innerC1 && r >= innerR0 && r < innerR1) {
        const baseC = c * ratio;
        const baseR = r * ratio;
        for (let dr = 0; dr < ratio; dr += 1) {
          for (let dc = 0; dc < ratio; dc += 1) {
            const a = vertex(baseC + dc, baseR + dr, fineCell);
            const b = vertex(baseC + dc + 1, baseR + dr, fineCell);
            const cc = vertex(baseC + dc, baseR + dr + 1, fineCell);
            const d = vertex(baseC + dc + 1, baseR + dr + 1, fineCell);
            indices.push(a, d, b, a, cc, d);
            emitted += 1;
          }
        }
      } else {
        const fc = c * ratio;
        const fr = r * ratio;
        const a = vertex(fc, fr, fineCell);
        const b = vertex(fc + ratio, fr, fineCell);
        const cc = vertex(fc, fr + ratio, fineCell);
        const d = vertex(fc + ratio, fr + ratio, fineCell);
        // As groundMesh.ts winds them: split on the low-to-high diagonal, facing up.
        indices.push(a, d, b, a, cc, d);
        emitted += 1;
      }
      if (emitted >= LATTICE_CELLS_PER_SLICE) {
        emitted = 0;
        yield;
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute(SURFACE_EDGE_ATTRIBUTE, new THREE.BufferAttribute(new Float32Array(positions.length / 3).fill(1), 1));
  geometry.setIndex(indices);
  return geometry;
}
