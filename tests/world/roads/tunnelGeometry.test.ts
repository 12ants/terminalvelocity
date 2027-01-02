import { describe, expect, it } from 'vitest';
import { ringsToPaths } from '@/world/roads/polygonOps';
import * as THREE from 'three';
import { buildRoadElevationProfiles } from '@/world/roads/roadElevationProfile';
import { planTunnels, TUNNEL_HEADROOM, TUNNEL_SHOULDER, TUNNEL_WALL_THICKNESS } from '@/world/roads/tunnelPlan';
import {
  buildTunnelGeometry,
  buildTunnelGeometryJob,
  tubeLight,
  throatShade,
  createTunnelLights,
  createTunnelMaterial,
  cuttingLights,
  offTheAsphalt,
  createCuttingLightMaterial,
  setCuttingLightNight,
} from '@/world/roads/tunnelGeometry';
import { getOrCreateRoadMaterial } from '@/world/roads/roadStyle';
import { takesMarkings } from '@/world/roads/roadMarkings';
import type { WorldRoad } from '@/world/types';

const WIDTH = 8;
const way = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'primary', width: WIDTH, points: points.map(([x, z]) => ({ x, z })), ...patch,
});
const roads = [
  way('south', [[0, -150], [0, 0]]),
  way('tube', [[0, 0], [0, 100], [0, 200]], { structure: 'tunnel' }),
  way('north', [[0, 200], [0, 350]]),
];

function fixture() {
  const profiles = buildRoadElevationProfiles(roads, [], { drivableTunnel: (road) => road.structure === 'tunnel' });
  const ways = [...profiles.values()].filter((profile) => profile.tunnel).map((profile) => ({ id: profile.roadId, width: profile.width, profile }));
  return planTunnels(ways, { groundAt: () => 0, coveredAt: () => false });
}

function box(geometry: THREE.BufferGeometry): THREE.Box3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox!;
}

/** Each triangle's face normal, from its winding. */
function faceNormals(geometry: THREE.BufferGeometry): Array<{ normal: THREE.Vector3; centre: THREE.Vector3 }> {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const vertex = (at: number) => {
    const slot = index ? index.getX(at) : at;
    return new THREE.Vector3(position.getX(slot), position.getY(slot), position.getZ(slot));
  };
  const faces = [];
  for (let at = 0; at < count; at += 3) {
    const [a, b, c] = [vertex(at), vertex(at + 1), vertex(at + 2)];
    const normal = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    faces.push({ normal, centre: a.add(b).add(c).divideScalar(3) });
  }
  return faces;
}

describe('buildTunnelGeometry', () => {
  it('builds both walls, a ceiling and two portals for the fixture', () => {
    const geometry = buildTunnelGeometry(fixture());
    expect(geometry.tubeWalls).not.toBeNull();
    expect(geometry.ceilings).not.toBeNull();
    expect(geometry.portals).not.toBeNull();
    expect(geometry.endWalls).toBeNull();
    const walls = box(geometry.tubeWalls!);
    expect(walls.min.z).toBeCloseTo(0, 3);
    expect(walls.max.z).toBeCloseTo(200, 3);
    expect(walls.max.x).toBeCloseTo(WIDTH / 2 + TUNNEL_SHOULDER, 3);
    expect(walls.min.x).toBeCloseTo(-(WIDTH / 2 + TUNNEL_SHOULDER), 3);
    expect(box(geometry.ceilings!).max.y).toBeCloseTo(-6 + TUNNEL_HEADROOM, 2);
  });

  it('frames each portal past its walls, from under the floor to a lintel under the ceiling', () => {
    const plan = fixture();
    const portals = buildTunnelGeometry(plan).portals!;
    const bounds = box(portals);
    const frame = WIDTH / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    expect(bounds.max.x).toBeCloseTo(frame, 3);
    expect(bounds.min.x).toBeCloseTo(-frame, 3);
    const end = plan.ends[0];
    expect(bounds.min.y).toBeCloseTo(end.floor - 0.2, 3);
    // Nothing of the frame hangs into the opening below the lintel, where the road runs.
    const position = portals.getAttribute('position');
    for (let at = 0; at < position.count; at += 1) {
      if (Math.abs(position.getX(at)) < WIDTH / 2 + TUNNEL_SHOULDER - 1e-6) {
        expect(position.getY(at)).toBeGreaterThanOrEqual(end.ceiling - 0.3 - 1e-6);
      }
    }
  });

  it('tilts the ceiling with the road\'s cross-fall', () => {
    const profiles = buildRoadElevationProfiles(roads, [], { drivableTunnel: (road) => road.structure === 'tunnel' });
    for (const sample of profiles.get('tube')!.samples) (sample as { tilt?: number }).tilt = 1;
    const ways = [...profiles.values()].filter((profile) => profile.tunnel).map((profile) => ({ id: profile.roadId, width: profile.width, profile }));
    const ceilings = buildTunnelGeometry(planTunnels(ways, { groundAt: () => 0, coveredAt: () => false })).ceilings!;
    const position = ceilings.getAttribute('position');
    const wall = WIDTH / 2 + TUNNEL_SHOULDER;
    const heightsAt = (x: number) => {
      const heights = new Set<number>();
      for (let at = 0; at < position.count; at += 1) {
        if (Math.abs(position.getX(at) - x) < 1e-3 && position.getZ(at) > 1 && position.getZ(at) < 199) heights.add(Math.round(position.getY(at) * 1000) / 1000);
      }
      return [...heights];
    };
    // The two edges a metre apart in height, each where its own wall top is.
    const [left, right] = [heightsAt(-wall), heightsAt(wall)];
    expect(left.length).toBeGreaterThan(0);
    expect(right.length).toBeGreaterThan(0);
    expect(Math.abs(Math.max(...left) - Math.max(...right))).toBeCloseTo(1, 2);
  });

  it('closes the floor and the roof of a bend against its walls, with no slit between two stations', () => {
    const bend = way('tube', Array.from({ length: 13 }, (_, step): [number, number] => {
      const turn = (step / 12) * (Math.PI / 2);
      return [40 - 40 * Math.cos(turn), 40 * Math.sin(turn)];
    }), { structure: 'tunnel' });
    const profiles = buildRoadElevationProfiles([bend], [], { drivableTunnel: () => true });
    const result = planTunnels([...profiles.values()].map((profile) => ({ id: profile.roadId, width: profile.width, profile })),
      { groundAt: () => 0, coveredAt: () => true });
    const geometry = buildTunnelGeometry(result);
    for (const surface of [geometry.ceilings!, geometry.tubeFloors!]) {
      const position = surface.getAttribute('position');
      const corners = new Set(Array.from({ length: position.count }, (_, at) => `${position.getX(at).toFixed(3)},${position.getZ(at).toFixed(3)}`));
      for (const wall of result.walls) {
        for (const point of wall.points) expect(corners).toContain(`${point.x.toFixed(3)},${point.z.toFixed(3)}`);
      }
    }
  });

  it('carries the wall, floor and roof round the outside of a bend between two ways', () => {
    const tubes = [
      way('in', [[-40, 0], [0, 0]], { structure: 'tunnel' }),
      way('out', [[0, 0], [30, 30]], { structure: 'tunnel' }),
    ];
    const profiles = buildRoadElevationProfiles(tubes, [], { drivableTunnel: () => true });
    const result = planTunnels([...profiles.values()].map((profile) => ({ id: profile.roadId, width: profile.width, profile })),
      { groundAt: () => 0, coveredAt: () => true });
    expect(result.corners).toHaveLength(1);
    const geometry = buildTunnelGeometry(result);
    // Out from the node, away from the turn, short of where the two walls would meet.
    const outside = { x: 1.6, z: -3.9 };
    const over = (mesh: THREE.BufferGeometry, down: boolean) => {
      const from = new THREE.Vector3(outside.x, down ? 100 : -100, outside.z);
      return new THREE.Raycaster(from, new THREE.Vector3(0, down ? -1 : 1, 0))
        .intersectObject(new THREE.Mesh(mesh, new THREE.MeshBasicMaterial())).length;
    };
    expect(over(geometry.tubeFloors!, true)).toBeGreaterThan(0);
    expect(over(geometry.ceilings!, false)).toBeGreaterThan(0);
    const wall = new THREE.Raycaster(new THREE.Vector3(0, result.walls[0].floor[0] + 1, 0), new THREE.Vector3(outside.x, 0, outside.z).normalize())
      .intersectObject(new THREE.Mesh(geometry.tubeWalls!, new THREE.MeshBasicMaterial()));
    expect(wall.length).toBeGreaterThan(0);
  });

  it('caps a cutting\'s walls out to where the ground is cut', () => {
    const faces = faceNormals(buildTunnelGeometry(fixture()).cuttingWalls!);
    const caps = faces.filter(({ normal }) => normal.y > 0.9999);
    expect(caps.some(({ centre }) => centre.x > WIDTH / 2 + TUNNEL_SHOULDER)).toBe(true);
    expect(caps.some(({ centre }) => centre.x < -(WIDTH / 2 + TUNNEL_SHOULDER))).toBe(true);
    for (const { centre } of caps) {
      expect(Math.abs(centre.x)).toBeGreaterThan(WIDTH / 2 + TUNNEL_SHOULDER - 1e-6);
      expect(Math.abs(centre.x)).toBeLessThan(WIDTH / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS + 1e-6);
    }
  });

  it('closes a low wall\'s end across the shoulder, but not where the cutting goes on past it', () => {
    const plan = fixture();
    const side = WIDTH / 2 + TUNNEL_SHOULDER;
    const low = { ...plan.walls.find(({ kind }) => kind === 'cutting')!, side: -1 as const, across: undefined, points: [{ x: side, z: 0 }, { x: side, z: 20 }], floor: [-0.5, -0.5], top: [0, 0] };
    const risers = (to: number) => faceNormals(buildTunnelGeometry({
      ...plan, walls: [low], floors: [], corners: [], ceilings: [], ends: [],
      cuttings: ringsToPaths([[{ x: -side, z: 0 }, { x: side, z: 0 }, { x: side, z: to }, { x: -side, z: to }]]),
    }).cuttingWalls!).filter(({ normal, centre }) => Math.abs(normal.z) > 0.99 && Math.abs(centre.x) < side).map(({ centre }) => Math.round(centre.z));
    expect(new Set(risers(20))).toEqual(new Set([0, 20]));
    expect(new Set(risers(40))).toEqual(new Set([0]));
  });

  it('goes on in under the ground behind a wall, and not over another road\'s lanes', () => {
    const plan = fixture();
    const behind = (x: number) => faceNormals(buildTunnelGeometry(plan).cuttingWalls!)
      .filter(({ normal, centre }) => normal.y > 0.9 && Math.sign(centre.x) === Math.sign(x) && Math.abs(centre.x) > Math.abs(x));
    const back = WIDTH / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    expect(behind(back).length).toBeGreaterThan(0);
    expect(behind(-back).length).toBeGreaterThan(0);
    // A second cutting just behind the +1 wall: its shoulder is where the wall's top would reach.
    const beside = WIDTH / 2 + TUNNEL_SHOULDER + 0.1 + 4;
    const floor = plan.floors.find(({ kind }) => kind === 'cutting')!;
    plan.floors.push({ ...floor, roadId: 'beside', halfWidth: 4, points: [{ x: beside, z: -500 }, { x: beside, z: 500 }], heights: [-5, -5], across: undefined });
    expect(behind(WIDTH / 2 + TUNNEL_SHOULDER + 0.11)).toEqual([]);
    expect(behind(-back).length).toBeGreaterThan(0);
  });

  it('shades the top of a wall as the paving where it has not risen yet', () => {
    const plan = fixture();
    const wall = plan.walls.find(({ kind }) => kind === 'cutting')!;
    const shadesOver = (rise: number) => {
      const flat = { ...plan, walls: [{ ...wall, top: wall.floor.map((height) => height + rise) }] };
      const geometry = buildTunnelGeometry(flat).cuttingWalls!;
      const color = geometry.getAttribute('color');
      return faceNormals(geometry).flatMap(({ normal }, face) => (normal.y > 0.9 ? [color.getX(face * 3)] : []));
    };
    expect(shadesOver(0.1).length).toBeGreaterThan(0);
    for (const shade of shadesOver(0.1)) expect(shade).toBeCloseTo(0.58, 2);
    for (const shade of shadesOver(2)) expect(shade).toBeCloseTo(1, 2);
  });

  it('leaves the parapet open where a road runs at its height', () => {
    const plan = fixture();
    const job = buildTunnelGeometryJob(plan, (_x, _y, z) => z > -30 && z < -20);
    let step = job.next();
    while (!step.done) step = job.next();
    const across = (geometry: THREE.BufferGeometry) => {
      const position = geometry.getAttribute('position');
      return Array.from({ length: position.count }, (_, at) => position.getZ(at)).filter((z) => z > -28.5 && z < -21.5).length;
    };
    expect(across(buildTunnelGeometry(plan).parapets!)).toBeGreaterThan(0);
    expect(across(step.value.parapets!)).toBe(0);
  });

  it('floors the shoulders from under the road\'s edge to the wall, just under the road', () => {
    // Between the kerb and the wall there is no road ribbon: without a floor the sky showed
    // through the shoulder of every cutting and tube. Under the road itself there is none:
    // on real ground the road is cut onto the elevation grid and the straight floor stood
    // over most of it.
    const geometry = buildTunnelGeometry(fixture());
    // Lit by the tube in it, by the sun in a cutting: two meshes.
    expect(geometry.tubeFloors).not.toBeNull();
    expect(geometry.cuttingFloors).not.toBeNull();
    const floors = [geometry.tubeFloors!, geometry.cuttingFloors!];
    const covers = (x: number, z: number) => {
      for (const floor of floors) {
      const position = floor.getAttribute('position');
      const index = floor.getIndex();
      const count = index ? index.count : position.count;
      for (let at = 0; at < count; at += 3) {
        const [a, b, c] = [0, 1, 2].map((offset) => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(at + offset) : at + offset));
        const area = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
        if (Math.abs(area) < 1e-9) continue;
        const u = ((b.x - x) * (c.z - z) - (b.z - z) * (c.x - x)) / area;
        const v = ((x - a.x) * (c.z - a.z) - (z - a.z) * (c.x - a.x)) / area;
        if (u > 1e-6 && v > 1e-6 && 1 - u - v > 1e-6) return a.y;
      }
      }
      return null;
    };
    const shoulder = WIDTH / 2 + TUNNEL_SHOULDER - 0.1;
    expect(covers(shoulder, 100.5)).not.toBeNull();
    expect(covers(-shoulder, -30.5)).not.toBeNull();
    expect(covers(WIDTH / 2 - 0.1, 100.5)).not.toBeNull();
    expect(covers(0, 100.5)).toBeNull();
    // On under the road a way, sinking, and not to its middle.
    expect(covers(-(WIDTH / 2 - 1), -30.5)!).toBeLessThan(covers(-(WIDTH / 2 - 0.1), -30.5)! - 0.05);
    expect(covers(-(WIDTH / 2 - 3), -30.5)).toBeNull();
    // Under the tube's road at -6, by a few centimetres.
    const under = covers(shoulder, 100.5)!;
    expect(under).toBeLessThan(-6);
    expect(under).toBeGreaterThan(-6.1);
    for (const floor of floors) for (const { normal } of faceNormals(floor)) expect(normal.y).toBeGreaterThan(0);
  });

  it('darkens a band at the foot of a tube wall, and leaves the wall over it clean', () => {
    const plan = fixture();
    const walls = buildTunnelGeometry(plan).tubeWalls!;
    const lit = tubeLight(plan);
    const position = walls.getAttribute('position');
    const color = walls.getAttribute('color');
    // The face goes on down past the kerb, under the floor beside it.
    const skirt = 0.5;
    const floor = box(walls).min.y + skirt;
    const heights = new Set<number>();
    let feet = 0;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const x = position.getX(vertex), y = position.getY(vertex), z = position.getZ(vertex);
      const over = Math.round((y - floor) * 10) / 10;
      heights.add(over);
      // The dirt, as a shade of the tube's own light there.
      const dirt = color.getX(vertex) / lit(x, y, z);
      if (over <= 0) {
        expect(dirt).toBeLessThan(0.8);
        feet += 1;
      } else {
        expect(dirt).toBeCloseTo(1, 5);
      }
    }
    // The fixture's tube is level, so its walls stand at four heights: under the floor, the foot, the top
    // of the band, and the top of the wall.
    expect([...heights].sort((a, b) => a - b)).toEqual([-skirt, 0, 1.2, TUNNEL_HEADROOM]);
    expect(feet).toBeGreaterThan(0);
  });

  it('lights the tube in pools under its fittings, brighter inside a portal', () => {
    const plan = {
      lights: [{ x: 0, y: 5, z: 100, heading: 0 }, { x: 0, y: 5, z: 112, heading: 0 }],
      ends: [{ roadId: 'r', kind: 'portal' as const, centre: { x: 0, z: 0 }, across: { x: 1, z: 0 }, halfWidth: 6, floor: 0, ceiling: 5, top: 8 }],
    };
    const lit = tubeLight(plan);
    // Under a fitting against half way between two.
    expect(lit(5, 4, 100)).toBeGreaterThan(lit(5, 4, 106) + 0.05);
    // Toward the mouth, against deep inside with no fitting near.
    expect(lit(5, 4, 5)).toBeGreaterThan(lit(5, 4, 60) + 0.1);
    expect(lit(5, 4, 300)).toBeGreaterThan(0.5);
    // Never much past the surface's own colour: lit to twice it, the cream walls were white.
    for (const z of [0, 2, 5, 100, 112]) expect(lit(5, 4, z)).toBeLessThan(1);
  });

  it('lights a junction under two ways\' fittings and a portal less than twice, and still in pools', () => {
    const portal = { roadId: 'r', kind: 'portal' as const, centre: { x: 0, z: 0 }, across: { x: 1, z: 0 }, halfWidth: 6, floor: 0, ceiling: 5, top: 8 };
    const row = (x: number) => [0, 12, 24, 36].map((z) => ({ x, y: 5, z: z + 6, heading: 0 }));
    const one = tubeLight({ lights: row(0), ends: [portal] });
    // A second way's fittings 3 m over, as a slip road's are where it merges.
    const two = tubeLight({ lights: [...row(0), ...row(3)], ends: [portal] });
    const under = two(5, 4, 18);
    const between = two(5, 4, 24);
    expect(under).toBeGreaterThanOrEqual(one(5, 4, 18));
    // Not flattened onto the cap: the pool under a fitting still stands out from between two.
    expect(under - between).toBeGreaterThan(0.02);
    expect(under).toBeLessThan(1);
  });

  it('darkens a rail tunnel\'s throat from its portal to near black at its end wall', () => {
    const portal = {
      roadId: 'rail', kind: 'portal' as const, centre: { x: 0, z: 0 }, across: { x: 1, z: 0 }, halfWidth: 4, floor: 0, ceiling: 5, top: 8,
      throat: { depth: 30, inward: { x: 0, z: 1 } },
    };
    const shade = throatShade([portal]);
    expect(shade(0, 2, 0)).toBeCloseTo(1, 6);
    expect(shade(0, 2, 15)).toBeLessThan(0.7);
    expect(shade(0, 2, 15)).toBeGreaterThan(0.3);
    expect(shade(3, 4, 30)).toBeLessThan(0.1);
    // Outside the mouth, beside the throat or a storey over it: the daylight's own.
    expect(shade(0, 2, -5)).toBe(1);
    expect(shade(20, 2, 15)).toBe(1);
    expect(shade(0, 12, 15)).toBe(1);
    // With no throat anywhere, nothing is shaded.
    expect(throatShade([{ ...portal, throat: undefined }])(0, 2, 15)).toBe(1);
  });

  it('lights a cutting from its walls, staggered side to side, where the wall is high enough', () => {
    const line = (side: -1 | 1, top: (z: number) => number) => {
      const zs = [0, 20, 40, 60, 80, 100];
      // As the planner offsets them: the +1 side is along (-dirZ, dirX), -x for a road going +z.
      return { roadId: 'r', kind: 'cutting' as const, side, points: zs.map((z) => ({ x: -side * 5, z })), floor: zs.map(() => -4), top: zs.map(top) };
    };
    // The +1 wall stands 4 m over the road; the -1 wall falls to a kerb past z = 50.
    const lights = cuttingLights([line(1, () => 0), line(-1, (z) => (z < 50 ? 0 : -3.5))]);
    const plus = lights.filter((light) => light.x < 0).map((light) => light.z);
    const minus = lights.filter((light) => light.x > 0).map((light) => light.z);
    expect(plus.length).toBeGreaterThan(4);
    expect(minus.length).toBeGreaterThan(0);
    for (const z of minus) expect(z).toBeLessThan(50);
    // Staggered: no light on one wall stands across from one on the other.
    for (const z of minus) for (const other of plus) expect(Math.abs(z - other)).toBeGreaterThan(5);
    for (const light of lights) {
      // On its wall's face, under its top, with its pool out over the road.
      expect(Math.abs(Math.abs(light.x) - 5)).toBeLessThan(0.2);
      expect(light.y).toBeLessThanOrEqual(-0.3);
      expect(light.y).toBeGreaterThan(-4 + 1.5);
      expect(Math.abs(light.pool.x)).toBeLessThan(Math.abs(light.x) - 2);
      expect(light.pool.y).toBe(-4);
      expect(Math.abs(Math.cos(light.heading))).toBeCloseTo(1, 6);
    }
    // A tube's walls carry none: it has its own fittings.
    expect(cuttingLights([{ ...line(1, () => 0), kind: 'tube' }])).toEqual([]);
  });

  it('draws a rail tunnel\'s throat apart from the lit tubes, darkening inward, in the scene\'s light', () => {
    const profiles = buildRoadElevationProfiles(roads, [], { drivableTunnel: (road) => road.structure === 'tunnel' });
    const ways = [...profiles.values()].filter((profile) => profile.tunnel)
      .map((profile) => ({ id: profile.roadId, width: profile.width, profile, ...(profile.roadId === 'tube' ? { mouthOnly: true } : {}) }));
    const built = buildTunnelGeometry(planTunnels(ways, { groundAt: () => 0, coveredAt: () => false }));
    expect(built.tubeWalls).toBeNull();
    expect(built.ceilings).toBeNull();
    const walls = built.throatWalls!;
    expect(walls).not.toBeNull();
    expect(built.throatCeilings).not.toBeNull();
    // Shaded by depth: bright at the portals (z 0 and 200), dark at the end walls 30 m in.
    const position = walls.getAttribute('position');
    const color = walls.getAttribute('color');
    let mouth = 0, deep = 1;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const z = position.getZ(vertex);
      const into = Math.min(Math.abs(z), Math.abs(200 - z));
      if (into < 1) mouth = Math.max(mouth, color.getX(vertex));
      if (into > 29) deep = Math.min(deep, color.getX(vertex));
    }
    expect(mouth).toBeGreaterThan(0.9);
    expect(deep).toBeLessThan(0.1);
    expect(createTunnelMaterial('throat-wall')).toBeInstanceOf(THREE.MeshStandardMaterial);
  });

  it('switches the cutting lights on with the street lamps', () => {
    const material = createCuttingLightMaterial();
    setCuttingLightNight(material, 0);
    const day = material.color.getHSL({ h: 0, s: 0, l: 0 }).l;
    setCuttingLightNight(material, 1);
    expect(material.color.getHSL({ h: 0, s: 0, l: 0 }).l).toBeGreaterThan(day + 0.3);
  });

  it('draws a junction\'s roof once: the later of two ceilings at one height gives way under the other', () => {
    const ceiling = (roadId: string, points: Array<[number, number]>, y: number) => ({
      roadId, points: points.map(([x, z]) => ({ x, z })), heights: points.map(() => y), halfWidth: 5,
    });
    const plan = {
      corners: [], runs: [], cuttings: [], sunken: [], tubes: [], walls: [], medians: [], floors: [], ends: [], lights: [],
      ceilings: [
        ceiling('main', [[0, 0], [0, 50], [0, 100]], 5),
        // Merging into it: from 3 m off its centreline, inside its roof, out to the side.
        ceiling('slip', [[3, 50], [3, 70], [30, 100]], 5.1),
        // Running on from its end, and a ramp a storey under it.
        ceiling('next', [[0, 100], [0, 150]], 5),
        ceiling('under', [[-20, 40], [0, 40], [20, 40]], -1),
      ],
    };
    const position = buildTunnelGeometry(plan).ceilings!.getAttribute('position');
    const heights = new Map<string, number[]>();
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const key = `${position.getX(vertex).toFixed(2)},${position.getZ(vertex).toFixed(2)}`;
      heights.set(key, [...(heights.get(key) ?? []), +position.getY(vertex).toFixed(3)]);
    }
    const at = (x: number, z: number) => [...new Set(heights.get(`${x.toFixed(2)},${z.toFixed(2)}`))].sort();
    // Where the slip road starts, its centre and its edge inside the main road's roof give
    // way, and its far edge, out past that roof, keeps its height.
    expect(at(3, 50)).toEqual([5.02]);
    expect(at(-2, 50)).toEqual([5.02]);
    expect(at(8, 50)).toEqual([5.1]);
    // The main road keeps its height, and so does the road meeting its end.
    expect(at(0, 50)).toEqual([5]);
    expect(at(0, 100)).toEqual([5]);
    expect(at(0, 150)).toEqual([5]);
    // A ceiling a storey under it is not the same roof.
    expect(at(0, 40)).toEqual([-1]);
  });

  it('faces the walls and ceiling inward', () => {
    const geometry = buildTunnelGeometry(fixture());
    for (const { normal, centre } of faceNormals(geometry.tubeWalls!)) {
      expect(Math.sign(normal.x)).toBe(-Math.sign(centre.x));
    }
    for (const { normal } of faceNormals(geometry.ceilings!)) expect(normal.y).toBeLessThan(0);
  });

  it('rails the top of a cutting and not a tube', () => {
    const geometry = buildTunnelGeometry(fixture());
    expect(geometry.parapets).not.toBeNull();
    const position = geometry.parapets!.getAttribute('position');
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const z = position.getZ(vertex);
      expect(z > 1 && z < 199).toBe(false);
    }
  });

  it('lights the tube with one instance per light', () => {
    const plan = fixture();
    const lights = createTunnelLights(plan.lights)!;
    expect(lights.count).toBe(plan.lights.length);
    const matrix = new THREE.Matrix4();
    const at = new THREE.Vector3();
    lights.getMatrixAt(0, matrix);
    at.setFromMatrixPosition(matrix);
    expect(at.distanceTo(new THREE.Vector3(plan.lights[0].x, plan.lights[0].y, plan.lights[0].z))).toBeLessThan(1e-6);
    expect(createTunnelLights([])).toBeNull();
  });

  it('lays each fitting along its road', () => {
    const lights = createTunnelLights([{ x: 0, y: 5, z: 0, heading: Math.PI / 2 }])!;
    const matrix = new THREE.Matrix4();
    lights.getMatrixAt(0, matrix);
    // The fitting's long side is its local z: along a road running east, that is world x.
    const long = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
    expect(Math.abs(long.x)).toBeCloseTo(1, 6);
  });
});

describe('offTheAsphalt', () => {
  /** A cutting's wall coming up along x, asphalt past x = 6. */
  const wall = [3.6, 2.8, 2, 1.2, 0.4].map((lift, at) => ({ x: at * 2, y: 10, z: 0, lift }));
  const from = (edge: number) => (x: number) => x > edge;

  it('ends a parapet where its wall runs out under a junction', () => {
    expect(offTheAsphalt(wall, from(5)).map(({ x }) => x)).toEqual([0, 2, 4]);
    expect(offTheAsphalt([...wall].reverse(), from(5)).map(({ x }) => x)).toEqual([4, 2, 0]);
  });

  it('keeps it over a drop to fall down, and beside a pavement', () => {
    expect(offTheAsphalt(wall, from(-1)).map(({ x }) => x)).toEqual([0, 2, 4]);
    expect(offTheAsphalt(wall, () => false)).toBe(wall);
  });
});

describe('tunnel materials', () => {
  it('takes no sun inside the tube, and the open air outside it', () => {
    // Unlit: a tube is lit by its own lights, the same at noon and at midnight.
    expect(createTunnelMaterial('wall')).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(createTunnelMaterial('ceiling')).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(createTunnelMaterial('end')).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(createTunnelMaterial('portal')).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(createTunnelMaterial('cutting')).toBeInstanceOf(THREE.MeshStandardMaterial);
  });

  it('lights a tunnel road by the tunnel, not the sky', () => {
    const cache = new Map<string, THREE.ShaderMaterial>();
    const open = getOrCreateRoadMaterial('primary', cache);
    const inside = getOrCreateRoadMaterial('primary', cache, false, true);
    expect(inside).not.toBe(open);
    expect(getOrCreateRoadMaterial('primary', cache, false, true)).toBe(inside);
    expect(inside.uniforms.uInTunnel.value).toBe(1);
    expect(open.uniforms.uInTunnel.value).toBe(0);
  });
});

describe('takesMarkings in tunnels', () => {
  it('paints a drivable tunnel', () => {
    const tunnel = way('t', [[0, 0], [0, 100]], { structure: 'tunnel' });
    expect(takesMarkings(tunnel)).toBe(false);
    expect(takesMarkings(tunnel, new Set(['t']))).toBe(true);
    const footway = way('f', [[0, 0], [0, 100]], { structure: 'tunnel', kind: 'footway' });
    expect(takesMarkings(footway, new Set(['f']))).toBe(false);
  });
});
