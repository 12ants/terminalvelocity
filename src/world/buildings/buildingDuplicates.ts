/**
 * Drops the buildings that would be drawn on top of another building: a second copy of
 * the same footprint, or a lower building standing almost wholly inside a taller one.
 * Either way its walls coincide with walls already drawn there, and the two fight for
 * the same depth values: the stipple of z-fighting this exists to remove. A taller one
 * inside a lower one is kept, drawn a hair inside its own outline (see TOWER_INSET).
 *
 * The provider's own seam check (maplibreProvider.ts, isSeamCopy) matches copies of one
 * building from two tiles by their shared feature id. The cached map shows that is not
 * enough. Neighbouring tiles often carry the same building under different feature ids,
 * because a z14 building layer merges many buildings into one MultiPolygon per tile and
 * each tile numbers its own: some 90 to 230 such pairs at every teleport location. A tile
 * can also carry a building and a building part (or two outlines) over the same ground.
 * So this pass goes by geometry alone: footprint and height, whatever ids and tiles say.
 *
 * A taller building standing inside a lower one (a tower over its podium, a church's
 * spire over its nave) is most of what that place looks like, so it stays. Where the two
 * share an edge their walls coincide up to the podium's roof; partyWalls.ts leaves
 * overlapping buildings alone on purpose. With no way to start a building above the
 * ground, the tower is drawn TOWER_INSET inside its own outline instead.
 *
 * The two are one building, and the map often gives only the outline its colour: City
 * Hall's wings and towers, each picking one of its own, came out beige, grey and red on a
 * brick base. A tower with no colour of its own over a podium with one is told what it is part of
 * (WorldBuilding.partOf) and painted as that is.
 */
import { pointInFootprint, ringBounds } from '@/world/geo';
import { minAreaOrientedRect, polygonArea } from '@/world/orientedRect';
import { insetRing } from '@/world/terrain/terrain';
import type { Region } from '@/world/region';
import type { WorldBuilding } from '@/world/types';
import { markPartyEdgesJob } from './blockRoofs';

/** Share of the smaller footprint the other must cover to count as the same ground. A seam
 * copy clipped at a tile's buffer covers all of it; an annex that only leans on a bigger
 * building covers far less. Below 1 for the sampling's own error along the edges. */
const DUPLICATE_COVERAGE = 0.92;
/** The same, for two footprints of one height. Their roofs are one plane, so wherever they
 * overlap the roof fights itself, and a copy covering four fifths of the smaller is more
 * stipple than building; the fifth it loses is the lesser harm. */
const SAME_HEIGHT_COVERAGE = 0.8;
/** How far a tower is drawn inside its own outline, metres. Enough depth for the
 * logarithmic depth buffer to keep its walls behind the podium's at any distance the
 * buildings are drawn, and a step no one can see where it rises clear of the roof. */
export const TOWER_INSET = 0.1;
/** Heights within this are one height: the tiles round render_height the same way, but a
 * building and its part are often tagged a few centimetres apart. */
const SAME_HEIGHT = 0.5;
/** A tower this many times as high as it is wide, and at least this high, is a church's: no
 * block of flats in the city passes 4, and its spires run from 5 to 13. They were drawn as
 * a narrow block of flats 90 m high, windows and all, over the roofs of Gamla stan. */
const SPIRE_SLENDERNESS = 4.6;
const SPIRE_MIN_HEIGHT = 34;
/** A thinner one is a mast, a pillar or a chimney. */
const SPIRE_MIN_AREA = 36;
/** Longest side over shortest. Tyska kyrkan's and Klara's towers are mapped 2.3 to 1. */
const SPIRE_MAX_ASPECT = 2.4;
/** Regions whose church towers end in a point. Elsewhere a slender tower is flats, a campanile
 * or a minaret, none of them under a tall pyramid. */
const SPIRE_REGIONS: ReadonlySet<Region> = new Set(['nordic', 'temperate', 'paris', 'alpine']);
/** Away from Stockholm, taller than any church, or one of a cluster as high, is an office
 * tower: Hong Kong, Dubai and Sydney were whole skylines of witches' hats. Ulm's is 161 m. */
const SPIRE_MAX_HEIGHT = 162;
const CLUSTER_RADIUS = 160;
const CLUSTER_HEIGHT_SHARE = 0.6;
/** One other as high may be its twin: Cologne's. */
const CLUSTER_SIZE = 2;
/** Share of the whole height that is spire. */
const SPIRE_SHARE = 0.42;
/** Of what stands over the building it rises from, the most that is spire: the rest is wall. */
const SPIRE_SHARE_OVER_PODIUM = 0.8;
/** Sample points across the smaller footprint's box, per side. */
const SAMPLES = 8;
/** Grid cell, metres: about a city block, so a cell holds a few dozen footprints. */
const CELL = 64;

interface Footprint {
  building: WorldBuilding;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  area: number;
}

/** Whether `outer` covers at least `needed` of `inner`'s footprint, sampled on a grid over
 * `inner`'s box, or null when the boxes alone already say no (and nothing was sampled).
 * Falls back to the vertices for a sliver too thin for the grid to land in. */
function covers(inner: Footprint, outer: Footprint, needed: number): boolean | null {
  // Exact and cheap first: the covered ground lies inside both boxes, so it is at most their
  // overlap. Two neighbours of a terrace, whose boxes only graze, end here; they are most
  // of the pairs in the stone city, and sampling every one of them cost tens of
  // milliseconds a fetch.
  const overlap = (Math.min(inner.maxX, outer.maxX) - Math.max(inner.minX, outer.minX))
    * (Math.min(inner.maxZ, outer.maxZ) - Math.max(inner.minZ, outer.minZ));
  if (inner.area > 0 && overlap < needed * inner.area * 0.98) return null;
  return coverage(inner, outer) >= needed;
}

function coverage(inner: Footprint, outer: Footprint): number {
  let within = 0;
  let covered = 0;
  const point = { x: 0, z: 0 };
  for (let sx = 0; sx < SAMPLES; sx += 1) {
    for (let sz = 0; sz < SAMPLES; sz += 1) {
      point.x = inner.minX + ((sx + 0.5) / SAMPLES) * (inner.maxX - inner.minX);
      point.z = inner.minZ + ((sz + 0.5) / SAMPLES) * (inner.maxZ - inner.minZ);
      if (!pointInFootprint(point, inner.building.rings)) continue;
      within += 1;
      if (pointInFootprint(point, outer.building.rings)) covered += 1;
    }
  }
  if (within > 0) return covered / within;
  const ring = inner.building.rings[0] ?? [];
  if (!ring.length) return 0;
  // A vertex on the other's edge is as likely in as out; nudged a hair toward the box's
  // middle, a shared outline reads as covered rather than as a coin toss per vertex.
  const cx = (inner.minX + inner.maxX) / 2;
  const cz = (inner.minZ + inner.maxZ) / 2;
  for (const vertex of ring) {
    point.x = vertex.x + (cx - vertex.x) * 0.01;
    point.z = vertex.z + (cz - vertex.z) * 0.01;
    if (pointInFootprint(point, outer.building.rings)) covered += 1;
  }
  return covered / ring.length;
}

/**
 * The buildings with every hidden or doubled one taken out, and every tower standing in a
 * lower building drawn TOWER_INSET inside its outline, in their original order. Of two
 * copies the smaller footprint goes (the one a tile clipped), and of two equal ones the
 * later, so the result does not depend on anything but the input.
 */
export function dropOverlappingBuildings(buildings: readonly WorldBuilding[], region: Region = 'nordic'): WorldBuilding[] {
  const job = dropOverlappingBuildingsJob(buildings, region);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Containment samples between yields. The cost is all in the sampling (some 10ms of it
 * at Sergels Torg), and it bunches: one dense block of the stone city can hold a third of
 * a fetch's pairs, so counting cells instead let a single slice run to 9ms. */
const COVERAGE_TESTS_PER_YIELD = 48;

/**
 * dropOverlappingBuildings, yielding every COVERAGE_TESTS_PER_YIELD samplings, for the provider's
 * sliced normalize: run as one block on the main thread it was a dropped frame each time
 * a city-centre fetch landed.
 */
export function* dropOverlappingBuildingsJob(
  buildings: readonly WorldBuilding[], region: Region = 'nordic',
): Generator<void, WorldBuilding[]> {
  const footprints: Footprint[] = [];
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const building of buildings) {
    const outer = building.rings[0] ?? [];
    const bounds = ringBounds(outer);
    let area = polygonArea(outer);
    for (let ring = 1; ring < building.rings.length; ring += 1) area -= polygonArea(building.rings[ring]);
    footprints.push({ building, ...bounds, area });
    if (!outer.length) continue;
    minX = Math.min(minX, bounds.minX);
    minZ = Math.min(minZ, bounds.minZ);
    maxX = Math.max(maxX, bounds.maxX);
    maxZ = Math.max(maxZ, bounds.maxZ);
  }
  if (footprints.length < 2 || !Number.isFinite(minX)) return [...buildings];

  // Keyed by the flat row * columns + column integer, as the other spatial grids are, and
  // every footprint's box lies inside the extent the grid is cut from, so no key wraps.
  const columns = Math.floor((maxX - minX) / CELL) + 1;
  const rows = Math.floor((maxZ - minZ) / CELL) + 1;
  const column = (x: number) => Math.min(columns - 1, Math.max(0, Math.floor((x - minX) / CELL)));
  const row = (z: number) => Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / CELL)));
  const cells = new Map<number, number[]>();
  footprints.forEach((footprint, index) => {
    if (!footprint.building.rings[0]?.length) return;
    for (let r = row(footprint.minZ); r <= row(footprint.maxZ); r += 1) {
      for (let c = column(footprint.minX); c <= column(footprint.maxX); c += 1) {
        const key = r * columns + c;
        const cell = cells.get(key);
        if (cell) cell.push(index);
        else cells.set(key, [index]);
      }
    }
  });

  const dropped = new Uint8Array(footprints.length);
  // The podium a tower stands in, or -1.
  const podiums = new Int32Array(footprints.length).fill(-1);
  // Only pairs the box check could not settle are sampled, and only those count toward a
  // yield, which then falls between two pairs.
  let tests = 0;
  for (const [key, cell] of cells) {
    for (let a = 0; a < cell.length; a += 1) {
      for (let b = a + 1; b < cell.length; b += 1) {
        const first = footprints[cell[a]];
        const second = footprints[cell[b]];
        const overlapMinX = Math.max(first.minX, second.minX);
        const overlapMinZ = Math.max(first.minZ, second.minZ);
        if (overlapMinX >= Math.min(first.maxX, second.maxX) || overlapMinZ >= Math.min(first.maxZ, second.maxZ)) continue;
        // A pair sharing several cells is decided once, in the cell its overlap starts in.
        if (row(overlapMinZ) * columns + column(overlapMinX) !== key) continue;
        // The smaller footprint is the one that may be hidden; of two equal, the later.
        const [inner, outer, innerIndex] = first.area < second.area
          ? [first, second, cell[a]]
          : [second, first, cell[b]];
        if (dropped[innerIndex]) continue;
        const heightOver = inner.building.height - outer.building.height;
        const tower = heightOver > SAME_HEIGHT;
        if (tower && podiums[innerIndex] >= 0) continue;
        const needed = !tower && heightOver >= -SAME_HEIGHT ? SAME_HEIGHT_COVERAGE : DUPLICATE_COVERAGE;
        const covered = covers(inner, outer, needed);
        if (covered && tower) podiums[innerIndex] = inner === first ? cell[b] : cell[a];
        else if (covered) dropped[innerIndex] = 1;
        if (covered !== null && ++tests % COVERAGE_TESTS_PER_YIELD === 0) yield;
      }
    }
  }
  // Down through podiums that stand in podiums, each lower than the last, to the first the
  // map gives a colour. Where it gives none, none is passed on: Globen's two tiers each stand
  // in another piece of the ring round it, and took a stripe of yellow and one of beige.
  const partOf = (index: number): WorldBuilding['partOf'] => {
    let at = index;
    while (podiums[at] >= 0 && !footprints[at].building.appearance?.wallColor) at = podiums[at];
    const { id, height, properties, appearance } = footprints[at].building;
    return at !== index && appearance?.wallColor ? { id, height, properties, appearance } : undefined;
  };
  const slender: number[] = [];
  const clustered = ({ building, minX: left, maxX: right, minZ: top, maxZ: bottom }: Footprint): boolean => {
    const x = (left + right) / 2;
    const z = (top + bottom) / 2;
    const near = new Set<number>();
    for (let r = row(z - CLUSTER_RADIUS); r <= row(z + CLUSTER_RADIUS); r += 1) {
      for (let c = column(x - CLUSTER_RADIUS); c <= column(x + CLUSTER_RADIUS); c += 1) {
        for (const index of cells.get(r * columns + c) ?? []) {
          const other = footprints[index];
          if (dropped[index] || other.building.height < building.height * CLUSTER_HEIGHT_SHARE) continue;
          const dx = (other.minX + other.maxX) / 2 - x;
          const dz = (other.minZ + other.maxZ) / 2 - z;
          // A tower's own parts stand in its outline.
          const own = Math.abs(dx) < (right - left) / 2 && Math.abs(dz) < (bottom - top) / 2;
          if (!own && Math.hypot(dx, dz) <= CLUSTER_RADIUS) near.add(index);
        }
      }
    }
    return near.size >= CLUSTER_SIZE;
  };
  if (SPIRE_REGIONS.has(region)) footprints.forEach((footprint, index) => {
    const { building, area } = footprint;
    if (dropped[index] || (building.minHeight ?? 0) > 0 || building.rings.length !== 1
      || building.height < SPIRE_MIN_HEIGHT || !(area >= SPIRE_MIN_AREA)
      || building.height < SPIRE_SLENDERNESS * Math.sqrt(area)) return;
    if (region !== 'nordic' && (building.height > SPIRE_MAX_HEIGHT || clustered(footprint))) return;
    // Slender both ways: a thin slab is a screen or a lift shaft.
    const { halfWidth, halfDepth } = minAreaOrientedRect(building.rings[0]);
    if (Math.max(halfWidth, halfDepth) <= SPIRE_MAX_ASPECT * Math.min(halfWidth, halfDepth)) slender.push(index);
  });
  const withSpire = (building: WorldBuilding, index: number): WorldBuilding => {
    if (!slender.includes(index)) return building;
    const own = footprints[index];
    let under = podiums[index] >= 0 ? footprints[podiums[index]].building.height : 0;
    for (const other of slender) {
      if (other === index) continue;
      const beside = footprints[other];
      const [inner, outer] = own.area < beside.area ? [own, beside] : [beside, own];
      const middle = { x: (inner.minX + inner.maxX) / 2, z: (inner.minZ + inner.maxZ) / 2 };
      if (!pointInFootprint(middle, outer.building.rings)) continue;
      // A tower another rises from is no spire itself: City Hall's, under its lantern.
      if (beside.building.height > building.height) return building;
      under = Math.max(under, beside.building.height);
    }
    const spire = Math.min(building.height * SPIRE_SHARE, (building.height - under) * SPIRE_SHARE_OVER_PODIUM);
    return { ...building, height: building.height - spire, spire };
  };
  const kept: WorldBuilding[] = [];
  footprints.forEach(({ building }, index) => {
    if (dropped[index]) return;
    if (podiums[index] < 0) {
      kept.push(withSpire(building, index));
      return;
    }
    const whole = partOf(index);
    kept.push({
      ...withSpire(building, index),
      ...(whole ? { partOf: whole } : {}),
      rings: building.rings.map((ring, ringIndex) => insetRing(ring, ringIndex > 0 ? -TOWER_INSET : TOWER_INSET)),
    });
  });
  // Here, once a fetch: what is drawn and what is stood on both read it off the building.
  return yield* markPartyEdgesJob(kept);
}
