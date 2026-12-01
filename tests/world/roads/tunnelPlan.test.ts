import { describe, expect, it } from 'vitest';
import { buildRoadElevationProfiles, sampleRoadElevation, type RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import {
  CUTTING_MIN_DEPTH,
  planTunnels,
  STREET_COVER_MIN_DEPTH,
  TUNNEL_HEADROOM,
  TUNNEL_LIGHT_SPACING,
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

  it('plans a mouth-only tunnel as its cuttings and a closed portal, with no tube', () => {
    // A rail tunnel: its mouth is drawn, its inside is not, and the ground over it stays.
    const { ways } = tunnelWays([south, tube, north]);
    const result = planTunnels(ways.map((way) => (way.id === 'tube' ? { ...way, mouthOnly: true } : way)), flat);
    expect(result.runs.filter((run) => run.kind === 'tube')).toHaveLength(0);
    expect(result.runs.filter((run) => run.kind === 'cutting')).toHaveLength(2);
    expect(result.tubes).toEqual([]);
    expect(result.ceilings).toEqual([]);
    expect(result.lights).toEqual([]);
    expect(result.walls.every((wall) => wall.kind === 'cutting')).toBe(true);
    for (const z of [0, 200]) {
      const at = result.ends.filter((end) => Math.abs(end.centre.z - z) < 0.01);
      expect(at.map((end) => end.kind).sort()).toEqual(['end-wall', 'portal']);
    }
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
});
