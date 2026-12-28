import { describe, expect, it } from 'vitest';
import { buildRoadElevationProfiles, COVERED_DIG_DEPTH, sampleRoadElevation, type RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import {
  CUTTING_MIN_DEPTH,
  planTunnels,
  RAIL_THROAT_DEPTH,
  runsThroughHill,
  STREET_COVER_MIN_DEPTH,
  TUNNEL_HEADROOM,
  TUNNEL_LIGHT_SPACING,
  TUNNEL_MIN_HEADROOM,
  TUNNEL_ROOF,
  TUNNEL_SHOULDER,
  TUNNEL_WALL_THICKNESS,
  type TunnelPlanContext,
  type TunnelWayInput,
} from '@/world/roads/tunnelPlan';
import { toPolygons } from '@/world/roads/polygonOps';
import { pointInPolygons } from '@/world/roads/roadSurface';
import type { WorldRoad } from '@/world/types';

const WIDTH = 8;
const way = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'primary', width: WIDTH, points: points.map(([x, z]) => ({ x, z })), ...patch,
});
const tunnel = (id: string, points: Array<[number, number]>) => way(id, points, { structure: 'tunnel' });

const south = way('south', [[0, -150], [0, 0]]);
const tube = tunnel('tube', [[0, 0], [0, 100], [0, 200]]);
const north = way('north', [[0, 200], [0, 350]]);

const flat: TunnelPlanContext = { groundAt: () => 0, coveredAt: () => false };

/** The tunnel ways of a set of roads, profiled with every tunnel in it drivable. */
function tunnelWays(roads: WorldRoad[]): { ways: TunnelWayInput[]; profiles: Map<string, RoadElevationProfile> } {
  const profiles = buildRoadElevationProfiles(roads, [], { drivableTunnel: (road) => road.structure === 'tunnel' });
  const ways = [...profiles.values()]
    .filter((profile) => profile.tunnel)
    .map((profile) => ({ id: profile.roadId, width: profile.width, profile }));
  return { ways, profiles };
}

function plan(roads: WorldRoad[], context: TunnelPlanContext = flat) {
  const { ways, profiles } = tunnelWays(roads);
  return { plan: planTunnels(ways, context), profiles };
}

describe('planTunnels', () => {
  it('makes the tagged way a tube and its approaches cuttings', () => {
    const { plan: result, profiles } = plan([south, tube, north]);
    const runs = (id: string) => result.runs.filter((run) => run.roadId === id);
    expect(runs('tube')).toHaveLength(1);
    expect(runs('tube')[0]).toMatchObject({ kind: 'tube', from: 0 });
    expect(runs('tube')[0].to).toBeCloseTo(200, 6);
    for (const id of ['south', 'north']) {
      expect(runs(id)).toHaveLength(1);
      expect(runs(id)[0].kind).toBe('cutting');
    }
    // Each cutting starts where the road has gone CUTTING_MIN_DEPTH under the ground.
    const southRun = runs('south')[0];
    expect(-sampleRoadElevation(profiles.get('south')!, southRun.from)).toBeCloseTo(CUTTING_MIN_DEPTH, 2);
    expect(southRun.to).toBeCloseTo(150, 6);
    const northRun = runs('north')[0];
    expect(northRun.from).toBeCloseTo(0, 6);
    expect(-sampleRoadElevation(profiles.get('north')!, northRun.to)).toBeCloseTo(CUTTING_MIN_DEPTH, 2);
  });

  it('puts a portal at each end of the tube and no end wall', () => {
    const { plan: result } = plan([south, tube, north]);
    expect(result.ends).toHaveLength(2);
    for (const end of result.ends) {
      expect(end.kind).toBe('portal');
      expect(end.ceiling - end.floor).toBeCloseTo(TUNNEL_HEADROOM, 3);
      expect(end.top).toBe(0);
    }
    expect(result.ends.map((end) => Math.round(end.centre.z)).sort((a, b) => a - b)).toEqual([0, 200]);
  });

  it('frames each portal wide enough to cover the wall it meets, up to the ground over it', () => {
    // A cutting wider than the tube: its walls stand outside the tube's, and the frame has
    // to reach them or the sky shows down the gap between the two.
    const wide = way('south', [[0, -150], [0, 0]], { width: 12 });
    const hill: TunnelPlanContext = { groundAt: (x) => 3 + x * 0.1, coveredAt: () => false };
    const { plan: result } = plan([wide, tube, north], hill);
    const tubeFrame = WIDTH / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    for (const end of result.ends) {
      expect(end.kind).toBe('portal');
      for (const frame of end.frameHalfWidths!) expect(frame).toBeGreaterThanOrEqual(tubeFrame - 1e-9);
      for (const at of [0, 1]) {
        expect(end.edgeCeilings![at]).toBeCloseTo(end.ceiling, 6);
        expect(end.edgeTops![at]).toBeGreaterThanOrEqual(end.edgeCeilings![at]);
      }
      // The ground slopes up across the road, so one side's frame stands taller.
      expect(Math.abs(end.edgeTops![1] - end.edgeTops![0])).toBeGreaterThan(0.5);
    }
    const southEnd = result.ends.find((end) => Math.abs(end.centre.z) < 0.01)!;
    const northEnd = result.ends.find((end) => Math.abs(end.centre.z - 200) < 0.01)!;
    for (const frame of southEnd.frameHalfWidths!) expect(frame).toBeCloseTo(12 / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS, 6);
    for (const frame of northEnd.frameHalfWidths!) expect(frame).toBeCloseTo(tubeFrame, 6);
  });

  it('stops a portal\'s frame at a slip road splitting off at its mouth', () => {
    const wide = way('south', [[0, -150], [0, 0]], { width: 12 });
    // Toward +x, which is the portal's -1 side: across points along -x for a tube running +z.
    const slip = way('slip', [[0, 0], [9, -20], [9, -150]]);
    const { plan: result } = plan([wide, tube, north, slip]);
    const end = result.ends.find((entry) => entry.roadId === 'tube' && Math.abs(entry.centre.z) < 0.01)!;
    expect(end.across.x).toBeCloseTo(-1, 6);
    const [minus, plus] = end.frameHalfWidths!;
    // No jamb into the slip road; the far side still reaches the wide cutting's wall.
    expect(minus).toBeCloseTo(end.halfWidth, 6);
    expect(plus).toBeCloseTo(12 / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS, 6);
  });

  it('tilts the ceiling with the road\'s cross-fall so it meets both wall tops', () => {
    const { ways } = tunnelWays([south, tube, north]);
    const tubeWay = ways.find((entry) => entry.id === 'tube')!;
    // A metre of cross-fall: each kerb half a metre off the centreline.
    for (const sample of tubeWay.profile.samples) (sample as { tilt?: number }).tilt = 1;
    const result = planTunnels(ways, flat);
    const ceiling = result.ceilings.find((entry) => entry.roadId === 'tube')!;
    const [minus, plus] = ceiling.edgeHeights!;
    for (let index = 0; index < ceiling.heights.length; index += 1) {
      expect(plus[index] - minus[index]).toBeCloseTo(1, 6);
      expect((plus[index] + minus[index]) / 2).toBeCloseTo(ceiling.heights[index], 6);
    }
    const end = result.ends.find((entry) => entry.roadId === 'tube' && entry.kind === 'portal')!;
    expect(end.edgeCeilings![1] - end.edgeCeilings![0]).toBeCloseTo(1, 6);
  });

  it('closes a dead end', () => {
    const { plan: result } = plan([south, tube]);
    const far = result.ends.find((end) => Math.abs(end.centre.z - 200) < 0.01);
    expect(far?.kind).toBe('end-wall');
    expect(far!.top).toBeCloseTo(far!.ceiling, 6);
    expect(result.ends.find((end) => Math.abs(end.centre.z) < 0.01)?.kind).toBe('portal');
  });

  it('does not end the tube at a seam', () => {
    const { plan: result } = plan([south, tunnel('tube-a', [[0, 0], [0, 100]]), tunnel('tube-b', [[0, 100], [0, 200]]), north]);
    expect(result.ends.filter((end) => end.kind === 'end-wall')).toHaveLength(0);
    expect(result.ends.map((end) => Math.round(end.centre.z)).sort((a, b) => a - b)).toEqual([0, 200]);
    for (const side of [-1, 1] as const) {
      const lines = result.walls.filter((wall) => wall.kind === 'tube' && wall.side === side);
      const a = lines.find((wall) => wall.roadId === 'tube-a')!;
      const b = lines.find((wall) => wall.roadId === 'tube-b')!;
      const aEnd = a.points[a.points.length - 1];
      const bStart = b.points[0];
      expect(Math.hypot(aEnd.x - bStart.x, aEnd.z - bStart.z)).toBeLessThan(0.01);
    }
  });

  it('roofs a cutting where a street crosses it', () => {
    const covered: TunnelPlanContext = { groundAt: () => 0, coveredAt: (_x, z) => z >= -30 && z <= -20 };
    const { plan: result } = plan([south, tube, north], covered);
    const southRuns = result.runs.filter((run) => run.roadId === 'south');
    expect(southRuns.map((run) => run.kind)).toEqual(['cutting', 'tube', 'cutting']);
    const roofed = southRuns[1];
    // The south way runs from z = -150, so z = -30..-20 is 120..130 along it.
    expect(roofed.from).toBeCloseTo(120, 0);
    expect(roofed.to).toBeCloseTo(130, 0);
    const portals = result.ends.filter((end) => end.kind === 'portal' && end.centre.z < -1);
    expect(portals.map((end) => Math.round(end.centre.z)).sort((a, b) => a - b)).toEqual([-30, -20]);
  });

  it('keeps the roof over a shallow dig under the ground, down to a least headroom', () => {
    const covered: TunnelPlanContext = { groundAt: () => 0, coveredAt: (_x, z) => z >= -30 && z <= -20 };
    const { plan: result, profiles } = plan([south, tube, north], covered);
    // The south way runs straight up z from -150, so a point's z + 150 is its distance along.
    const floorAt = (z: number) => sampleRoadElevation(profiles.get('south')!, z + 150);
    const roofed = result.ceilings.filter((ceiling) => ceiling.roadId === 'south');
    expect(roofed.length).toBeGreaterThan(0);
    let lowered = 0;
    for (const ceiling of roofed) {
      for (const [at, point] of ceiling.points.entries()) {
        const headroom = ceiling.heights[at] - floorAt(point.z);
        expect(headroom).toBeGreaterThanOrEqual(TUNNEL_MIN_HEADROOM - 1e-6);
        expect(headroom).toBeLessThanOrEqual(TUNNEL_HEADROOM + 1e-6);
        // A roof's thickness under the ground, where that leaves the least headroom.
        if (headroom > TUNNEL_MIN_HEADROOM + 1e-6) expect(ceiling.heights[at]).toBeLessThanOrEqual(-TUNNEL_ROOF + 1e-6);
        if (headroom < TUNNEL_HEADROOM - 0.01) lowered += 1;
      }
    }
    expect(lowered).toBeGreaterThan(0);
    // A portal's ceiling is the tube's, so its headwall runs from the lintel up to the ground
    // rather than standing over it.
    const portals = result.ends.filter((end) => end.kind === 'portal' && end.centre.z < -1);
    expect(portals).toHaveLength(2);
    for (const end of portals) {
      expect(end.ceiling - end.floor).toBeLessThan(TUNNEL_HEADROOM);
      if (end.ceiling - end.floor > TUNNEL_MIN_HEADROOM + 1e-6) expect(end.top).toBe(0);
    }
    // The tagged tube, deep under the ground, keeps the full headroom.
    const deep = result.ceilings.find((ceiling) => ceiling.roadId === 'tube')!;
    expect(deep.heights[0] - sampleRoadElevation(profiles.get('tube')!, 0)).toBeCloseTo(TUNNEL_HEADROOM, 3);
  });

  it('roofs a road under a metre deep only under a building, not under a street at grade', () => {
    // Covered from z = -10 to -5 on the south way: within the first metres of the dig.
    const shallowCover = (z: number) => z >= -150 + 2 && z <= -150 + 14;
    const { ways, profiles } = tunnelWays([south, tube, north]);
    const depthAt = (along: number) => -sampleRoadElevation(profiles.get('south')!, along);
    // Something along the first 14 m of the approach is dug, but less than a metre.
    expect(depthAt(10)).toBeGreaterThan(CUTTING_MIN_DEPTH);
    expect(depthAt(10)).toBeLessThan(STREET_COVER_MIN_DEPTH);
    const runsOf = (context: TunnelPlanContext) => planTunnels(ways, context).runs.filter((run) => run.roadId === 'south').map((run) => run.kind);
    // A street at grade over it: the junction it climbs out to, left open.
    expect(runsOf({ groundAt: () => 0, coveredAt: (_x, z) => shallowCover(z), buildingAt: () => false })).toEqual(['cutting']);
    // A building over it: roofed, at any depth.
    const building = (_x: number, z: number) => shallowCover(z);
    expect(runsOf({ groundAt: () => 0, coveredAt: building, buildingAt: building })).toContain('tube');
  });

  it('asks the cover for the way it is planning', () => {
    const asked = new Set<string | undefined>();
    planTunnels(tunnelWays([south, tube, north]).ways, { groundAt: () => 0, coveredAt: (_x, _z, wayId) => { asked.add(wayId); return false; } });
    expect([...asked].sort()).toEqual(['north', 'south', 'tube']);
  });

  it('opens the walls where another tunnel joins underground', () => {
    const branch = tunnel('branch', [[80, 100], [0, 100]]);
    const { plan: result } = plan([south, tube, north, branch]);
    const halfWidth = WIDTH / 2;
    for (const wall of result.walls) {
      for (const point of wall.points) {
        if (wall.roadId === 'tube') {
          // Inside the branch's carriageway: x from 0 to 80, within a half-width of z = 100.
          expect(point.x > 0 && point.x < 80 && Math.abs(point.z - 100) < halfWidth).toBe(false);
        }
        if (wall.roadId === 'branch') {
          expect(Math.abs(point.x) < halfWidth && point.z > 0 && point.z < 200).toBe(false);
        }
      }
    }
    // The wall across from the branch, on the tube's far side, is left standing.
    const farSide = result.walls.filter((wall) => wall.roadId === 'tube' && wall.kind === 'tube')
      .find((wall) => wall.points.some((point) => point.x < 0 && Math.abs(point.z - 100) < 1));
    expect(farSide).toBeDefined();
  });

  it('lights a cutting\'s wall like the tube where it runs on under another way\'s tube', () => {
    const { ways } = tunnelWays([south, tube, north]);
    const tubeFloor = sampleRoadElevation(ways.find((entry) => entry.id === 'tube')!.profile, 100);
    // A ramp's cutting, dug a couple of metres less deep, crossing under the tube's roof at
    // z = 100: the profiles of a real underground junction need not agree to the centimetre.
    const ramp = (id: string, floor: number): TunnelWayInput => ({
      id, width: WIDTH,
      profile: {
        roadId: id, structure: 'ground', layer: 0, width: WIDTH, unresolvedCrossings: [], tunnel: 'approach',
        samples: [-40, 40].map((x, at) => ({ distanceAlong: at * 80, point: { x, z: 100 }, height: floor })),
      },
    });
    const result = planTunnels([...ways, ramp('ramp', tubeFloor + 2), ramp('deep', tubeFloor - 8), ramp('over', tubeFloor + 4.2)], flat);
    const halfWidth = WIDTH / 2 + TUNNEL_SHOULDER;
    const rampWalls = result.walls.filter((wall) => wall.roadId === 'ramp');
    for (const wall of rampWalls) {
      wall.points.forEach((point, at) => {
        // A line's ends are shared with the next line, of the other kind.
        if (at === 0 || at === wall.points.length - 1) return;
        const under = Math.abs(point.x) < halfWidth - 0.1;
        if (under) {
          expect(wall.kind).toBe('tube');
          // Up to the tube's ceiling, not through it to the ground.
          expect(wall.top[at]).toBeCloseTo(tubeFloor + TUNNEL_HEADROOM, 6);
        } else if (Math.abs(point.x) > halfWidth + 0.1) {
          expect(wall.kind).toBe('cutting');
          expect(wall.top[at]).toBeCloseTo(0, 6);
        }
      });
    }
    expect(rampWalls.some((wall) => wall.kind === 'tube')).toBe(true);
    // A storey under the tube it is not in it: its walls are a cutting's the whole way.
    expect(result.walls.filter((wall) => wall.roadId === 'deep').every((wall) => wall.kind === 'cutting')).toBe(true);
    // Nor is one over it, the tube's roof at its feet.
    expect(result.walls.filter((wall) => wall.roadId === 'over').every((wall) => wall.kind === 'cutting')).toBe(true);
    // Each side is one wall in and out from under the roof, with no gap: the lines share
    // the points where they meet.
    for (const side of [-1, 1]) {
      const lines = rampWalls.filter((wall) => wall.side === side);
      expect(lines.map((wall) => wall.kind)).toEqual(['cutting', 'tube', 'cutting']);
      for (let at = 1; at < lines.length; at += 1) expect(lines[at].points[0]).toEqual(lines[at - 1].points.at(-1));
    }
  });

  it('spaces lights along the tube', () => {
    const { plan: result, profiles } = plan([south, tube, north]);
    const expected = Math.floor(200 / TUNNEL_LIGHT_SPACING);
    expect(Math.abs(result.lights.length - expected)).toBeLessThanOrEqual(1);
    const road = profiles.get('tube')!;
    for (const light of result.lights) {
      expect(light.z).toBeGreaterThanOrEqual(0);
      expect(light.z).toBeLessThanOrEqual(200);
      expect(Math.abs(light.y - (sampleRoadElevation(road, light.z) + TUNNEL_HEADROOM))).toBeLessThan(0.3);
    }
  });

  it('turns each light along its road', () => {
    // A tube running east, x from 0 to 200, its approaches along it.
    const east = (id: string, from: number, to: number, patch: Partial<WorldRoad> = {}) =>
      way(id, [[from, 0], [to, 0]], patch);
    const { plan: result } = plan([east('west', -150, 0), east('tube', 0, 200, { structure: 'tunnel' }), east('east', 200, 350)]);
    expect(result.lights.length).toBeGreaterThan(0);
    for (const light of result.lights) expect(Math.abs(Math.sin(light.heading))).toBeCloseTo(1, 6);
    const { plan: northward } = plan([south, tube, north]);
    for (const light of northward.lights) expect(Math.abs(Math.cos(light.heading))).toBeCloseTo(1, 6);
  });

  it('gives the cutting footprint the road, shoulder and wall', () => {
    const { plan: result } = plan([south, tube, north]);
    const cuttings = toPolygons(result.cuttings);
    expect(pointInPolygons(cuttings, WIDTH / 2 + TUNNEL_SHOULDER, -20)).toBe(true);
    expect(pointInPolygons(cuttings, WIDTH / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS + 0.5, -20)).toBe(false);
    // Square at the portal: the ground over the tube is left alone.
    expect(pointInPolygons(cuttings, 0, 2)).toBe(false);
    expect(pointInPolygons(toPolygons(result.tubes), 0, 100)).toBe(true);
  });

  it('plans a mouth-only tunnel as its cuttings and a dark throat in from each portal', () => {
    // A rail tunnel: its mouth and RAIL_THROAT_DEPTH of its inside are drawn, closed there by
    // an end wall; past that the ground over it stays and nothing is built under it.
    const { ways } = tunnelWays([south, tube, north]);
    const result = planTunnels(ways.map((way) => (way.id === 'tube' ? { ...way, mouthOnly: true } : way)), flat);
    const tubes = result.runs.filter((run) => run.kind === 'tube').sort((a, b) => a.from - b.from);
    expect(tubes).toHaveLength(2);
    expect(tubes[0].from).toBeCloseTo(0, 6);
    expect(tubes[0].to).toBeCloseTo(RAIL_THROAT_DEPTH, 6);
    expect(tubes[1].from).toBeCloseTo(200 - RAIL_THROAT_DEPTH, 6);
    expect(tubes[1].to).toBeCloseTo(200, 6);
    expect(result.runs.filter((run) => run.kind === 'cutting')).toHaveLength(2);
    // The ground over the middle of it is left alone, and nothing lights a throat.
    expect(pointInPolygons(toPolygons(result.tubes), 0, 10)).toBe(true);
    expect(pointInPolygons(toPolygons(result.tubes), 0, 100)).toBe(false);
    expect(result.lights).toEqual([]);
    for (const [z, inward] of [[0, 1], [200, -1]] as const) {
      const portal = result.ends.find((end) => end.kind === 'portal' && Math.abs(end.centre.z - z) < 0.01)!;
      expect(portal.throat?.depth).toBeCloseTo(RAIL_THROAT_DEPTH, 6);
      expect(portal.throat?.inward.z).toBeCloseTo(inward, 6);
      const closedAt = z + inward * RAIL_THROAT_DEPTH;
      expect(result.ends.some((end) => end.kind === 'end-wall' && Math.abs(end.centre.z - closedAt) < 0.01)).toBe(true);
    }
    expect(result.ends.filter((end) => end.kind === 'end-wall')).toHaveLength(2);
  });

  it('gives a short mouth-only tunnel two throats that meet in its middle', () => {
    const short = tunnel('tube', [[0, 0], [0, 40]]);
    const { ways } = tunnelWays([south, short, way('north', [[0, 40], [0, 190]])]);
    const result = planTunnels(ways.map((way) => (way.id === 'tube' ? { ...way, mouthOnly: true } : way)), flat);
    const tubes = result.runs.filter((run) => run.kind === 'tube').sort((a, b) => a.from - b.from);
    expect(tubes).toHaveLength(2);
    expect(tubes[0].to).toBeCloseTo(20, 6);
    expect(tubes[1].from).toBeCloseTo(20, 6);
  });

  it('digs approaches under a street as deep as the least tube needs (COVERED_DIG_DEPTH)', () => {
    expect(COVERED_DIG_DEPTH).toBeCloseTo(TUNNEL_MIN_HEADROOM + TUNNEL_ROOF, 9);
    expect(STREET_COVER_MIN_DEPTH).toBe(1);
  });

  it('returns an empty plan for no ways', () => {
    const result = planTunnels([], flat);
    expect(result.runs).toEqual([]);
    expect(result.cuttings).toEqual([]);
    expect(result.tubes).toEqual([]);
    expect(result.walls).toEqual([]);
    expect(result.ceilings).toEqual([]);
    expect(result.ends).toEqual([]);
    expect(result.lights).toEqual([]);
  });

  it('runs the walls on the inside of a slight bend between two tubes right up to each other', () => {
    const { walls } = plan([tunnel('in', [[-61, 0], [0, 0]]), tunnel('out', [[0, 0], [60, 12]])], { ...flat, coveredAt: () => true }).plan;
    // The inside of the bend is where it turns to, the +z side.
    const near = ['in', 'out'].map((id) => walls
      .filter((wall) => wall.roadId === id)
      .flatMap((wall) => [wall.points[0], wall.points.at(-1)!])
      .filter((point) => point.z > 2 && Math.abs(point.x) < 4));
    expect(near.map((points) => points.length)).toEqual([1, 1]);
    expect(Math.hypot(near[0][0].x - near[1][0].x, near[0][0].z - near[1][0].z)).toBeLessThan(0.6);
  });

  it('keeps the walls and frame of a tube out of the road it comes out onto', () => {
    // Joined 1.4 m apart in height, as two service roads under Tegelbacken are.
    const profile = (id: string, width: number, from: [number, number, number], to: [number, number, number]) => ({
      id, width, profile: {
        roadId: id, width, structure: 'tunnel' as const, layer: -1, tunnel: 'tube' as const, unresolvedCrossings: [],
        samples: [from, to].map(([x, height, z], at) => ({ point: { x, z }, height, distanceAlong: at * Math.hypot(to[0] - from[0], to[2] - from[2]) })),
      },
    });
    const result = planTunnels([
      profile('road', 7, [0, -4.6, -40], [0, -4.6, 40]),
      profile('stub', 4.5, [30, -6, 0], [0, -6, 0]),
    ], { groundAt: () => 0, coveredAt: (x) => x > 1 });
    const end = result.ends.find((other) => other.roadId === 'stub' && Math.abs(other.centre.x) < 1);
    expect(end?.kind).toBe('portal');
    for (const reach of end!.frameHalfWidths!) expect(reach).toBeCloseTo(end!.halfWidth, 6);
    for (const wall of result.walls.filter((other) => other.roadId === 'stub')) {
      for (const point of wall.points) expect(point.x).toBeGreaterThanOrEqual(2.5);
    }
  });

  it('joins a tube\'s wall to a cutting\'s round the outside of a bend at the portal', () => {
    const { plan: result } = plan([way('in', [[-150, 0], [0, 0]]), tunnel('tube', [[0, 0], [70, 70], [140, 140]]), way('out', [[140, 140], [240, 240]])]);
    // It turns toward +z, so the outside of it is -z: from the cutting's wall end there.
    const reach = WIDTH / 2 + TUNNEL_SHOULDER;
    const corner = { x: reach * Math.SQRT1_2, z: -reach * Math.SQRT1_2 };
    const joint = result.walls.find((wall) => wall.points.length === 2
      && wall.points.some((point) => Math.hypot(point.x, point.z + reach) < 0.7)
      && wall.points.some((point) => Math.hypot(point.x - corner.x, point.z - corner.z) < 0.7));
    expect(joint?.kind).toBe('cutting');
    // The ground goes with it: the wedge between the two square ends is open.
    const cuttings = toPolygons(result.cuttings);
    expect(pointInPolygons(cuttings, 1, -3.5)).toBe(true);
    expect(pointInPolygons(cuttings, -20, 0)).toBe(true);
    expect(pointInPolygons(cuttings, 20, 20)).toBe(false);
  });

  it('cuts the ground no wider than the back of the wall round a tight bend', () => {
    // A slip road's quarter turn, 12 m of radius down its middle.
    const radius = 12;
    const samples = Array.from({ length: 25 }, (_, at) => {
      const turn = (at / 24) * (Math.PI / 2);
      return { point: { x: radius * Math.cos(turn), z: radius * Math.sin(turn) }, height: -4, distanceAlong: 0 };
    });
    for (let at = 1; at < samples.length; at += 1) {
      const [a, b] = [samples[at - 1], samples[at]];
      b.distanceAlong = a.distanceAlong + Math.hypot(b.point.x - a.point.x, b.point.z - a.point.z);
    }
    const profile = { roadId: 'slip', width: 6, layer: -1, structure: 'ground' as const, tunnel: 'approach' as const, unresolvedCrossings: [], samples };
    const cuttings = toPolygons(planTunnels([{ id: 'slip', width: 6, profile }], flat).cuttings);
    const back = 3 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    for (let turn = 0.1; turn < 1.5; turn += 0.05) {
      const at = (r: number) => pointInPolygons(cuttings, r * Math.cos(turn), r * Math.sin(turn));
      expect(at(radius - back - 0.08)).toBe(false);
      expect(at(radius - back + 0.08)).toBe(true);
    }
  });

  it('keeps a road\'s wall shut beside a railway under the hill, which nothing is built of there', () => {
    const { ways } = tunnelWays([south, tube, north]);
    const road = ways.find((entry) => entry.id === 'tube')!;
    // Within the road's wall and as deep, all the way along.
    const rail: TunnelWayInput = {
      id: 'rail', width: 4, mouthOnly: true,
      profile: { ...road.profile, roadId: 'rail', width: 4, samples: road.profile.samples.map((sample) => ({ ...sample, point: { x: 6, z: sample.point.z } })) },
    };
    const wallAt = (other: TunnelWayInput) => planTunnels([...ways, other], flat).walls
      .filter((wall) => wall.roadId === 'tube' && wall.points[0].x > 0)
      .some((wall) => wall.points.some((point) => Math.abs(point.z - 100) < 2));
    expect(wallAt(rail)).toBe(true);
    // A tunnel that is built there does open it.
    expect(wallAt({ ...rail, mouthOnly: false })).toBe(false);
  });

  it('opens the ground where only one kerb of a road is under it', () => {
    const lane = way('lane', [[0, 0], [0, 60]]);
    const profile = { roadId: 'lane', width: WIDTH, layer: 0, structure: 'ground' as const, tunnel: 'approach' as const, unresolvedCrossings: [],
      samples: lane.points.map((point) => ({ point, height: 0, distanceAlong: point.z })) };
    const runs = (slope: number) => planTunnels([{ id: 'lane', width: WIDTH, profile }], { groundAt: (x) => x * slope, coveredAt: () => false }).runs;
    expect(runs(0.05).map((run) => run.kind)).toEqual(['cutting']);
    expect(runs(0.005)).toEqual([]);
  });

  /** A way of its own profile: [x, height, z] at each point. */
  const laid = (id: string, width: number, points: Array<[number, number, number]>): TunnelWayInput => {
    let along = 0;
    const samples = points.map(([x, height, z], at) => {
      if (at > 0) along += Math.hypot(x - points[at - 1][0], z - points[at - 1][2]);
      return { point: { x, z }, height, distanceAlong: along };
    });
    return { id, width, profile: { roadId: id, width, structure: 'ground', layer: 0, tunnel: 'approach', unresolvedCrossings: [], samples } };
  };

  it('closes a cutting that ends under the ground with nothing to run on into', () => {
    const ramp = laid('ramp', 6, [[0, 0, -60], [0, -4, 0]]);
    const ends = (context: Partial<TunnelPlanContext>, ways = [ramp]) => planTunnels(ways, { ...flat, ...context }).walls
      .filter((wall) => wall.points.every((point) => Math.abs(point.z) < 1e-6));
    const [wall, ...others] = ends({});
    expect(others).toEqual([]);
    const reach = 3 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    expect(wall.points.map((point) => point.x).sort((a, b) => a - b).filter((_, at, all) => at === 0 || at === all.length - 1)).toEqual([-reach, reach]);
    for (const top of wall.top) expect(top).toBe(0);
    for (const floor of wall.floor) expect(floor).toBeCloseTo(-4, 6);
    // It faces back along the ramp: its outside, on side 1, is past the end.
    expect(wall.side).toBe(1);
    expect(wall.points[0].x).toBeLessThan(wall.points.at(-1)!.x);
    // The ground is cut to its back, and no further.
    const cuttings = toPolygons(planTunnels([ramp], flat).cuttings);
    expect(pointInPolygons(cuttings, 0, TUNNEL_WALL_THICKNESS - 0.05)).toBe(true);
    expect(pointInPolygons(cuttings, 0, TUNNEL_WALL_THICKNESS + 0.05)).toBe(false);
    // Not where a road in the open runs on, or another planned way does.
    expect(ends({ roadFrom: () => true })).toEqual([]);
    expect(ends({}, [ramp, laid('on', 6, [[0, -4, 0], [0, -4, 40]])])).toEqual([]);
  });

  it('keeps a cutting\'s wall up to a road it merges with well over it, and under its lanes', () => {
    // Ends inside the wide road's kerb, a metre and a half below it.
    const low = laid('low', 6, [[0, -3, 0], [0, -3, 40]]);
    const high = laid('high', 12, [[5, -1.5, 0], [5, -1.5, 40]]);
    const walls = planTunnels([low, high], flat).walls.filter((wall) => wall.roadId === 'low' && wall.points[0].x > 0 && wall.points.length > 1);
    expect(walls.length).toBeGreaterThan(0);
    const tops = walls.flatMap((wall) => wall.points.map((point, at) => ({ z: point.z, top: wall.top[at] }))).filter(({ z }) => z < 3 || z > 37);
    expect(tops.length).toBeGreaterThan(0);
    for (const { top } of tops) {
      expect(top).toBeLessThan(-1.5);
      expect(top).toBeGreaterThan(-1.6);
    }
  });
});

describe('runsThroughHill', () => {
  /** A bridge 100 m long, 10 m up over ground that rises to `hill` in the middle of it. */
  const bridge = (hill: number): RoadElevationProfile => ({
    roadId: 'bridge', structure: 'bridge', layer: 1, width: WIDTH, unresolvedCrossings: [],
    samples: Array.from({ length: 21 }, (_, step) => ({
      distanceAlong: step * 5, point: { x: 0, z: step * 5 }, height: 10, grade: Math.max(0, hill - Math.abs(step * 5 - 50) / 2),
    })),
  });

  it('opens a cutting over the part of a bridge that is under the ground, and only there', () => {
    const profile = bridge(14);
    expect(runsThroughHill(profile)).toBe(true);
    const { runs, cuttings } = planTunnels([{ id: 'bridge', width: WIDTH, profile }], {
      groundAt: (_x, z) => Math.max(0, 14 - Math.abs(z - 50) / 2), coveredAt: () => false,
    });
    expect(runs.map(({ kind }) => kind)).toEqual(['cutting']);
    expect(runs[0].from).toBeCloseTo(42, 0);
    expect(runs[0].to).toBeCloseTo(58, 0);
    expect(cuttings.length).toBeGreaterThan(0);
  });

  it('leaves a bridge that is clear of the ground or settles a little into its bank alone', () => {
    expect(runsThroughHill(bridge(5))).toBe(false);
    expect(runsThroughHill(bridge(10.2))).toBe(false);
    expect(runsThroughHill({ ...bridge(14), structure: 'ground' })).toBe(false);
  });
});
