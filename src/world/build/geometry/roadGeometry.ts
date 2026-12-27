/**
 * Road surface geometry: the deck sampling, the ribbon builder and its slab extrusion,
 * the class-ordered surface elevation, and the per-road draw slot. Extracted from
 * threeWorld.ts unchanged (see docs/plans/2026-12-05-decompose-threeworld.md).
 */
import * as THREE from 'three';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { roadRibbonFrames, roadEndpointExtension, extendRoadEndpoints, ribbonQuadCut } from '@/world/roads/roadRibbon';
import {
  BRIDGE_DECK_THICKNESS,
  DECK_UNDERSIDE_FROM,
  drapeRoadPolyline,
  ROAD_BASE_ELEVATION,
  ROAD_DECK_LIFT,
  type RoadElevationProfile,
} from '@/world/roads/roadElevationProfile';
import { buildTerrainIndex, type TerrainClearance, type TerrainIndex } from '@/world/terrain/terrain';
import { getRoadFamily, PAVED_FOOTWAY_KIND, PIER_KIND, ROAD_LANES, roadPaint } from '@/world/roads/roadStyle';
import { createSpatialGrid } from '@/world/spatialGrid';
import { MAX_ROAD_HALF_WIDTH } from '@/world/roads/roadClearance';
import type { TunnelWayInput } from '@/world/roads/tunnelPlan';

interface RoadDeckSamples {
  points: LocalPoint[];
  elevations: number[];
  baseElevation: number;
  lifts: number[];
  /** How much higher each point's `+offset` kerb stands than its `-offset` one, with the
   * elevation at the centre between them — see RoadElevationSample.tilt. */
  tilts: number[];
}

export function roadDeckSamples(
  road: WorldRoad,
  terrain: TerrainClearance[] = [],
  profile?: RoadElevationProfile,
  terrainIndex?: TerrainIndex,
): RoadDeckSamples {
  const baseElevation = roadSurfaceElevation(road);
  if (profile && profile.samples.length >= 2) {
    // The profile's own vertices, not the road's: the profile builder drapes them over the
    // terrain (adding vertices where the bank bends), and physics builds its surface from
    // exactly these, so drawing through any other set would part the two again.
    const samples = profile.samples;
    const last = samples.length - 1;
    // extendRoadEndpoints adds one stub at each end, so extended index i is sample i-1,
    // and both stubs carry their end's height flat — the same thing physics does.
    const sampleAt = (index: number) => samples[Math.max(0, Math.min(last, index - 1))];
    const points = extendRoadEndpoints(samples.map((sample) => sample.point), road.width, undefined, profile.stubs);
    const elevations = points.map((_, index) => sampleAt(index).height);
    const lifts = points.map((_, index) => {
      const sample = sampleAt(index);
      return sample.height - (sample.grade ?? baseElevation);
    });
    const tilts = points.map((_, index) => sampleAt(index).tilt ?? 0);
    return { points, elevations, baseElevation, lifts, tilts };
  }
  const extended = extendRoadEndpoints(road.points, road.width);
  const level = extended.map(() => 0);
  if (extended.length < 2) {
    return { points: extended, elevations: extended.map(() => baseElevation), baseElevation, lifts: level, tilts: level };
  }
  const draped = drapeRoadPolyline(extended, road.width, baseElevation, terrainIndex ?? buildTerrainIndex(terrain));
  return {
    points: draped.points,
    elevations: draped.elevations,
    baseElevation,
    lifts: draped.points.map(() => 0),
    tilts: draped.tilts,
  };
}

/**
 * Builds one continuous ribbon for the whole polyline instead of stitching
 * independent quads per segment — each interior point gets a *mitered* normal
 * (the bisector of its two adjacent segment normals, stretched to keep the
 * road's true width across the bend) so consecutive segments share exact edge
 * vertices and the road reads as one cohesive line instead of a chain of
 * slightly gapped/overlapping slabs at every corner.
 *
 * Also emits `aRoadUV`: x is distance along the road in meters (for dash
 * phase), y is -1..1 across the width (for the lane markings and edge fade), and z ramps
 * 0..1 across the endpoint extension so the shader can dissolve each tip (see below) —
 * except where the tip is up on a deck, which has an approach ramp to hand over to
 * rather than ground to dissolve against.
 *
 * `terrain` (see computeTerrainClearance) lets a road follow whichever park/landuse
 * mound it happens to pass through instead of being buried inside it — see the doc
 * comment on computeTerrainClearance for why that's needed at all, and
 * roadElevationProfile.ts's drapeRoadPolyline for how the ribbon is laid over it.
 *
 * Each end is extended slightly past its own mapped endpoint (see extendRoadEndpoints)
 * so two roads meant to meet at a shared junction node visually overlap there instead
 * of leaving a hairline gap from tiny coordinate mismatches between the source ways.
 *
 * `profile`, when given, is this road's own `RoadElevationProfile` (see
 * roadElevationProfile.ts) — the same sampled heights physics reads through
 * `roadElevationAtPoint`/`sampleRoadElevation`, so a bridge deck or tunnel dig renders
 * exactly where a vehicle driving it will actually be grounded. Omitted, the road is
 * draped over the terrain directly, which is what every ordinary road gets.
 */
export function buildRoadGeometry(
  road: WorldRoad,
  terrain: TerrainClearance[] = [],
  profile?: RoadElevationProfile,
  // Optional pre-built spatial index (see terrain.ts's buildTerrainIndex) over the same
  // `terrain` array. A caller building geometry for many roads against one terrain
  // profile — the normal world-build case — builds this once and passes it through
  // rather than paying to rebuild it on every road. Falls back to indexing `terrain`
  // itself so a caller that only has the plain array (tests)
  // still gets a spatial index rather than the old per-point linear scan.
  terrainIndex?: TerrainIndex,
): THREE.BufferGeometry {
  const deck = roadDeckSamples(road, terrain, profile, terrainIndex);
  const geometry = new THREE.BufferGeometry();
  if (deck.points.length < 2) return geometry;
  // Each end's stub, as extendRoadEndpoints laid it.
  const stubOf = (atStart: boolean) => (atStart ? profile?.stubs?.start : profile?.stubs?.end) ?? roadEndpointExtension(road.width);
  const { points, elevations, lifts, tilts } = deck;

  // The tip fade spans exactly the stub extendRoadEndpoints added — the mapped endpoint
  // is still a vertex of its own, which is what pins the channel to 1 there — so the road
  // is fully opaque everywhere it was actually surveyed and only the overlap it grew for
  // junction coverage dissolves.
  const startCap = stubOf(true);
  const endCap = stubOf(false);
  const totalLength = polylineLength(points);
  const frames = roadRibbonFrames(points, road.width);
  const halfWidth = road.width / 2;
  const positions: number[] = [];
  const roadUVs: number[] = [];
  const roadSides: number[] = [];
  let arcLength = 0;

  for (let index = 0; index < points.length; index += 1) {
    const curr = points[index];
    const y = elevations[index];
    const halfTilt = tilts[index] / 2;
    const { normalX: nx, normalZ: nz, offsetX: offX, offsetZ: offZ } = frames[index];

    positions.push(curr.x + offX, y + halfTilt, curr.z + offZ, curr.x - offX, y - halfTilt, curr.z - offZ);
    // Unit across-direction in x/z (miter scale deliberately left off — this is a
    // direction, not an offset), so the shader can tilt the surface normal toward the
    // crown (see ROAD_CAMBER). y is the road's half-width, which the lane markings are
    // laid out in metres against: a merged bucket holds roads of every width, and a
    // direction has no use for its y.
    roadSides.push(nx, halfWidth, nz, nx, halfWidth, nz);
    const fromStart = startCap > 0 ? Math.min(1, arcLength / startCap) : 1;
    const fromEnd = endCap > 0 ? Math.min(1, (totalLength - arcLength) / endCap) : 1;
    const groundedFade = Math.min(fromStart, fromEnd);
    // A tip standing off the ground has nothing to dissolve into. The dissolve is there
    // to hide the rectangular lip a ribbon otherwise ends on against the ground it lies
    // on; a deck's end hands over to the approach ramp that carries it back down (see
    // roadElevationProfile.ts's propagateRampsAcrossJunctions), so fading it only makes
    // the deck — walls, underside and end cap, which all inherit this channel — go
    // see-through exactly where the two meet.
    const lifted = Math.min(1, Math.max(0, lifts[index] / ROAD_DECK_LIFT));
    const endFade = groundedFade + (1 - groundedFade) * lifted;
    roadUVs.push(arcLength, 1, endFade, arcLength, -1, endFade);
    if (index < points.length - 1) {
      const next = points[index + 1];
      arcLength += Math.hypot(next.x - curr.x, next.z - curr.z);
    }
  }

  const indices: number[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = index * 2;
    const cut = ribbonQuadCut(positions[a * 3 + 1], positions[a * 3 + 4], positions[a * 3 + 7], positions[a * 3 + 10]);
    for (const corner of cut) indices.push(a + corner);
  }

  // Elevated decks get real vertical thickness: an underside ribbon plus side and end
  // walls, so the deck reads as a solid slab from below/the side instead of an infinitely
  // thin plane. Ordinary and tunnel roads are left as the single top ribbon — a tunnel's
  // "underside" is whatever terrain it was cut into, not open air, so there is nothing to
  // read as flat there.
  const thickness = deckThicknessProfile(road, lifts);
  if (thickness) extrudeDeckUnderside(points, positions, roadUVs, roadSides, indices, thickness);

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aRoadUV', new THREE.Float32BufferAttribute(roadUVs, 3));
  geometry.setAttribute('aRoadSide', new THREE.Float32BufferAttribute(roadSides, 3));
  // A carriageway's ribbon is the one asphalt, unpainted, like the surface it climbs out of
  // (roadSurfaceMesh.ts): its lines are strips of their own. A path or a pier keeps its own.
  const paint = roadPaint(positions.length / 3, getRoadFamily(road.kind) === 'path' || road.kind === PIER_KIND ? 1 : 0, ROAD_LANES.style);
  geometry.setAttribute('aRoadPaint', new THREE.Float32BufferAttribute(paint, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Per-point slab thickness for a road, or `null` for the overwhelming majority that are
 * plain ribbons on the ground.
 *
 * Two things get a slab, and they have to be one continuous one or the bridge visibly
 * stops being a bridge partway along itself:
 *
 * - A road tagged `bridge` is a deck over its whole tagged span, at full thickness, on the
 *   tag alone. It is the span someone surveyed as a structure.
 * - A road the elevation profile *lifted* — an approach ramp, which OSM does not tag at all
 *   (see roadElevationProfile.ts's propagateRampsAcrossJunctions) — is a deck for as long
 *   as it is genuinely in the air. Before this, the ramp carrying a deck back to street
 *   level was drawn as a bare ribbon, so a viaduct ended in a paper streamer hanging off
 *   the end cap of its own slab.
 *
 * The ramp's thickness tapers with its lift, reaching zero exactly where the ramp reaches
 * grade, so the slab closes itself off into the ground instead of ending on a step. A
 * tagged bridge does not taper: it is a structure end to end, and its own approaches are
 * the neighbouring ways that ramp.
 */
export function deckThicknessProfile(road: WorldRoad, lifts: number[]): number[] | null {
  if (road.structure === 'bridge') return lifts.map(() => BRIDGE_DECK_THICKNESS);
  let anyThickness = false;
  const thickness = lifts.map((lift) => {
    const value = BRIDGE_DECK_THICKNESS * Math.min(1, Math.max(0, lift / ROAD_DECK_LIFT));
    if (value > DECK_THICKNESS_EPSILON) anyThickness = true;
    return value;
  });
  return anyThickness ? thickness : null;
}

/** Below this (1mm) a slab has no visible depth at all, so its walls and caps are not
 * worth the triangles — the thickness taper's own "this is back at grade" test. */
const DECK_THICKNESS_EPSILON = 1e-3;

/**
 * Appends an underside ribbon (offset each point's own `thickness` below the top one
 * already written into `positions`) plus the side and end walls joining the two, turning a
 * flat ribbon into a closed slab. A per-point thickness rather than a single depth is what
 * lets an approach ramp's slab taper into the ground — see `deckThicknessProfile`. `positions`/`roadUVs`/`roadSides`/`indices` are the same arrays
 * buildRoadGeometry's top-ribbon loop just filled — the top ribbon's per-point pairs are
 * at buffer indices `[index*2, index*2+1]` (left, right), which this reads to place every
 * vertex it adds.
 *
 * **Every face group gets its own copies of the vertices it needs** rather than sharing
 * the top ribbon's. `computeVertexNormals` averages the faces meeting at a vertex, and a
 * road ribbon is only two vertices wide — so when the walls hung off the top ribbon's own
 * vertices, *every* vertex of the deck surface was a wall corner too. The deck's normal
 * came out tilted outward (measurably: 0.16 in x against a flat road's clean 0,1,0) and,
 * because the two ends contribute differently, tilted by different amounts on its two
 * sides, so a deck was lit as a shallow lopsided roof instead of as a flat carriageway.
 * The walls had the mirror-image problem: each picked up the deck's up-normal and took
 * direct sun as if it were a floor. Copies cost 8N+8 vertices per deck against 4N, on the
 * ~2% of roads that are bridges, and every face group ends up with the normal it actually
 * has.
 *
 * `aRoadUV`/`aRoadSide` values are duplicated from the corresponding top vertex: the
 * underside and edges don't need the top surface's own camber shading, only attribute
 * buffers the same length as `position` so the shared road material doesn't choke on a
 * mismatched vertex count.
 */
function extrudeDeckUnderside(
  points: LocalPoint[],
  positions: number[],
  roadUVs: number[],
  roadSides: number[],
  indices: number[],
  thickness: number[],
): void {
  const count = points.length;
  /** Copies top-ribbon vertex `source`, optionally dropped to the underside by that
   * *point's* own thickness, and returns the new vertex's own index. All three attribute
   * arrays are 3-component, so one offset indexes every one of them. */
  const copyVertex = (source: number, toUnderside: boolean): number => {
    const at = source * 3;
    const index = positions.length / 3;
    // Two top vertices per point (left, right), so the point a buffer vertex belongs to
    // is its own index halved — which is what pairs it with its entry in `thickness`.
    const drop = toUnderside ? thickness[source >> 1] : 0;
    positions.push(positions[at], positions[at + 1] - drop, positions[at + 2]);
    roadUVs.push(roadUVs[at], roadUVs[at + 1], roadUVs[at + 2]);
    roadSides.push(roadSides[at], roadSides[at + 1], roadSides[at + 2]);
    return index;
  };

  // Underside: its own pairs, wound the opposite way from the top so its normal faces down.
  const underside: number[] = [];
  for (let index = 0; index < count; index += 1) {
    underside.push(copyVertex(index * 2, true), copyVertex(index * 2 + 1, true));
  }
  for (let index = 0; index < count - 1; index += 1) {
    if (thickness[index] + thickness[index + 1] <= 2 * DECK_UNDERSIDE_FROM) continue;
    const a = underside[index * 2], b = underside[index * 2 + 1];
    const c = underside[(index + 1) * 2], d = underside[(index + 1) * 2 + 1];
    indices.push(a, b, d, a, d, c);
  }

  // Side walls: the left edge (…*2) and the right edge (…*2+1), each a strip running the
  // length of the deck with its own top and bottom copies.
  for (const side of [0, 1]) {
    const wall: number[] = [];
    for (let index = 0; index < count; index += 1) {
      wall.push(copyVertex(index * 2 + side, false), copyVertex(index * 2 + side, true));
    }
    for (let index = 0; index < count - 1; index += 1) {
      const topA = wall[index * 2], botA = wall[index * 2 + 1];
      const topB = wall[(index + 1) * 2], botB = wall[(index + 1) * 2 + 1];
      if (side === 0) indices.push(topA, botA, topB, topB, botA, botB);
      else indices.push(topA, topB, botA, topB, botB, botA);
    }
  }

  // End caps, so the extrusion doesn't read as hollow from directly off either tip. A tip
  // the taper has already brought back to grade has no hollow to close — the slab is zero
  // deep there — so it is skipped rather than emitted as four coincident vertices.
  const capQuad = (point: number, flip: boolean) => {
    if (thickness[point] <= DECK_THICKNESS_EPSILON) return;
    const top0 = copyVertex(point * 2, false), top1 = copyVertex(point * 2 + 1, false);
    const bot0 = copyVertex(point * 2, true), bot1 = copyVertex(point * 2 + 1, true);
    if (flip) indices.push(top0, top1, bot1, top0, bot1, bot0);
    else indices.push(top0, bot1, top1, top0, bot0, bot1);
  };
  capQuad(0, true);
  capQuad(count - 1, false);
}

const ROAD_LAYER: Record<string, number> = {
  path: 0, footway: 0, [PAVED_FOOTWAY_KIND]: 0, service: 1, residential: 2, street: 2,
  tertiary: 3, secondary: 4, primary: 5, trunk: 6, motorway: 7,
};

/** Vertical gap between two consecutive road classes. Wide enough to survive the
 * logarithmic depth buffer's precision at the distances roads are actually seen from
 * (roughly a millimeter at 100m), small enough that a motorway crossing a footpath
 * still reads as one road surface rather than a ramp. */
const ROAD_CLASS_STEP = 0.006;

/**
 * Stable, class-ordered road elevation: a bigger road always sits above a smaller one it
 * crosses, so intersections resolve by class instead of by whichever way happened to be
 * nearer the camera that frame.
 *
 * Deliberately *not* jittered per road id. The old version added up to 1.7mm of per-id
 * noise to separate same-class roads, which is below the depth buffer's resolution at any
 * real viewing distance — it never separated anything, it only made the layering harder to
 * reason about. Same-class overlaps are now resolved by draw order instead
 * (see roadRenderOrder), which is exact rather than approximate.
 */
export function roadSurfaceElevation(road: WorldRoad): number {
  return ROAD_BASE_ELEVATION + (ROAD_LAYER[road.kind] ?? 2) * ROAD_CLASS_STEP;
}

/** Number of distinct draw slots reserved per road class — see roadRenderOrder. */
const ROAD_ORDER_SLOTS = 64;

/**
 * A deterministic per-road draw slot, which is what actually kills same-class
 * intersection flicker.
 *
 * Two roads of the same class are exactly coplanar where they cross, so the depth test
 * alone cannot separate them: whichever draws second wins that pixel. Three sorts opaque
 * objects sharing a material by distance from the camera, so the winner flipped as the
 * camera moved — the shimmering seam at every junction. Pinning each road to its own
 * renderOrder makes that ordering camera-independent: one of the two roads consistently
 * covers the overlap, exactly like a real resurfaced junction, and nothing flickers.
 *
 * Classes are kept in separate bands so draw order agrees with roadSurfaceElevation
 * rather than fighting it.
 */
export function roadRenderOrder(road: WorldRoad): number {
  let hash = 0;
  for (const character of road.id) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
  return (ROAD_LAYER[road.kind] ?? 2) * ROAD_ORDER_SLOTS + (Math.abs(hash) % ROAD_ORDER_SLOTS);
}

function polylineLength(points: LocalPoint[]): number {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    total += Math.hypot(points[index + 1].x - points[index].x, points[index + 1].z - points[index].z);
  }
  return total;
}

/** A street's vertex this near one of a dug way's is the node the two meet at: the profile
 * builder's own junction snap (tunnelPlan.ts' END_SNAP). */
const JUNCTION_NODE = 0.75;
/** A street within reach of a dug way and this near parallel to it (25 degrees) runs
 * alongside it: one crossing over it crosses at an angle. */
const ALONGSIDE_COS = Math.cos((25 * Math.PI) / 180);

/**
 * Whether a carriageway at grade covers (x, z): a street crossing a tunnel's cutting, which
 * is roofed there so the street is not left over a hole (tunnelPlan.ts). Only the roads near
 * the tunnels are filed: the test is asked along the cuttings alone, and a grid over every
 * road in range for that would cost more than all the asking.
 *
 * Asked for a way, a street that meets that way at a node of the map, or runs alongside it,
 * is not over it: the junction the dug road climbs out to, or the other carriageway of the
 * same road, which is drawn overlapping it. Counted as cover, a dig a few decimetres deep
 * beside its own other carriageway was roofed with a tube, and the roof stood five metres
 * over the street (at Slussen, four portals at once). A street crossing over shares no node
 * with the road under it and crosses it at an angle.
 */
export function atGradeCarriagewayTest(
  roads: readonly WorldRoad[],
  profiles: Map<string, RoadElevationProfile>,
  ways: readonly TunnelWayInput[],
): (x: number, z: number, wayId?: string) => boolean {
  const job = atGradeCarriagewayTestJob(roads, profiles, ways);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Dug ways whose meeting and alongside streets are found between two yields of
 * atGradeCarriagewayTestJob: round Sergels torg all 300 at once took 27 ms. */
const COVER_WAYS_PER_YIELD = 24;

/** `atGradeCarriagewayTest` in slices. */
export function* atGradeCarriagewayTestJob(
  roads: readonly WorldRoad[],
  profiles: Map<string, RoadElevationProfile>,
  ways: readonly TunnelWayInput[],
): Generator<void, (x: number, z: number, wayId?: string) => boolean, void> {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const way of ways) {
    for (const sample of way.profile.samples) {
      minX = Math.min(minX, sample.point.x);
      maxX = Math.max(maxX, sample.point.x);
      minZ = Math.min(minZ, sample.point.z);
      maxZ = Math.max(maxZ, sample.point.z);
    }
  }
  const pad = MAX_ROAD_HALF_WIDTH * 2;
  const segments: Array<{ ax: number; az: number; bx: number; bz: number; half: number; road: string }> = [];
  const vertices: Array<{ x: number; z: number; road: string }> = [];
  for (const road of roads) {
    if (road.points.length < 2 || getRoadFamily(road.kind) === 'path') continue;
    if (road.structure === 'tunnel' || road.structure === 'bridge' || profiles.get(road.id)?.tunnel) continue;
    for (let index = 1; index < road.points.length; index += 1) {
      const a = road.points[index - 1];
      const b = road.points[index];
      if (Math.max(a.x, b.x) < minX - pad || Math.min(a.x, b.x) > maxX + pad) continue;
      if (Math.max(a.z, b.z) < minZ - pad || Math.min(a.z, b.z) > maxZ + pad) continue;
      segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, half: road.width / 2, road: road.id });
      vertices.push({ x: a.x, z: a.z, road: road.id }, { x: b.x, z: b.z, road: road.id });
    }
  }
  if (!segments.length) return () => false;
  yield;
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx) - segment.half,
    maxX: Math.max(segment.ax, segment.bx) + segment.half,
    minZ: Math.min(segment.az, segment.bz) - segment.half,
    maxZ: Math.max(segment.az, segment.bz) + segment.half,
  }), { cellMeters: 16 });
  // The streets each dug way meets at a node (a vertex of theirs on one of its own), and
  // those running alongside it within reach.
  const vertexGrid = createSpatialGrid(vertices, (vertex) => ({
    minX: vertex.x - JUNCTION_NODE, maxX: vertex.x + JUNCTION_NODE, minZ: vertex.z - JUNCTION_NODE, maxZ: vertex.z + JUNCTION_NODE,
  }), { cellMeters: 16 });
  const met = new Map<string, Set<string>>();
  const probe = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  for (let wayIndex = 0; wayIndex < ways.length; wayIndex += 1) {
    if (wayIndex > 0 && wayIndex % COVER_WAYS_PER_YIELD === 0) yield;
    const way = ways[wayIndex];
    const meets = new Set<string>();
    const samples = way.profile.samples;
    samples.forEach((sample, index) => {
      probe.minX = probe.maxX = sample.point.x;
      probe.minZ = probe.maxZ = sample.point.z;
      vertexGrid.forEachNear(probe, (vertex) => {
        if (Math.hypot(vertex.x - sample.point.x, vertex.z - sample.point.z) <= JUNCTION_NODE) meets.add(vertex.road);
      });
      const other = samples[index + 1] ?? samples[index - 1];
      if (!other) return;
      const wx = other.point.x - sample.point.x;
      const wz = other.point.z - sample.point.z;
      const wayLength = Math.hypot(wx, wz);
      if (wayLength < 1e-6) return;
      grid.forEachNear(probe, (segment) => {
        if (meets.has(segment.road)) return;
        const dx = segment.bx - segment.ax;
        const dz = segment.bz - segment.az;
        const length = Math.hypot(dx, dz);
        if (length < 1e-6 || Math.abs(dx * wx + dz * wz) / (length * wayLength) < ALONGSIDE_COS) return;
        const t = Math.min(1, Math.max(0, ((sample.point.x - segment.ax) * dx + (sample.point.z - segment.az) * dz) / (length * length)));
        if (Math.hypot(segment.ax + dx * t - sample.point.x, segment.az + dz * t - sample.point.z) <= segment.half + way.width / 2) meets.add(segment.road);
      });
    });
    if (meets.size) met.set(way.id, meets);
  }
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return (x, z, wayId) => {
    box.minX = box.maxX = x;
    box.minZ = box.maxZ = z;
    const meets = wayId === undefined ? undefined : met.get(wayId);
    return grid.anyNear(box, (segment) => {
      if (meets?.has(segment.road)) return false;
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq)) : 0;
      return Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z) <= segment.half;
    });
  };
}