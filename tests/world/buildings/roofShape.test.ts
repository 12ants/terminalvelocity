import { describe, expect, it } from 'vitest';
import {
  buildPitchedRoofData,
  gableTone,
  inferRoofShape,
  PITCHED_EAVE_LIFT,
  PITCHED_MAX_OVERHANG,
  PITCHED_MAX_RISE,
  planRoof,
  roofRiseBound,
  type LinearColor,
  type PitchedRoofData,
} from '@/world/buildings/roofShape';
import { WALL_CORNER_OVERLAP, WALL_OUTWARD_STANDOFF, WALL_TOP_OVERLAP } from '@/world/buildings/facadeRenderer';
import type { LocalPoint, WorldBuilding } from '@/world/types';

const ROOF: LinearColor = { r: 0.3, g: 0.05, b: 0.03 };
const GABLE: LinearColor = { r: 0.6, g: 0.55, b: 0.5 };

function house(id: string, ring: LocalPoint[], height = 5, extra: Partial<WorldBuilding> = {}): WorldBuilding {
  return { id, height, properties: {}, rings: [ring], ...extra };
}

/** A w-by-d rectangle centred on (cx, cz), turned by `angle`, counter-clockwise in x/z. */
function rectangle(w: number, d: number, angle = 0, cx = 0, cz = 0): LocalPoint[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => ({
    x: cx + u * cos - v * sin,
    z: cz + u * sin + v * cos,
  }));
}

/** Ids whose stable roll lands on each pitched shape, found rather than hard-coded so
 * the tests do not depend on the hash's exact values. */
function idFor(shape: 'gabled' | 'hipped'): string {
  for (let index = 0; index < 200; index += 1) {
    const id = `villa-${index}`;
    if (inferRoofShape(house(id, rectangle(10, 8))) === shape) return id;
  }
  throw new Error(`no id rolls ${shape}`);
}

interface Triangle {
  vertices: [number, number, number][];
  normal: [number, number, number];
  color: [number, number, number];
}

function trianglesOf(data: PitchedRoofData): Triangle[] {
  const triangles: Triangle[] = [];
  for (let offset = 0; offset < data.positions.length; offset += 9) {
    const vertex = (index: number): [number, number, number] => [
      data.positions[offset + index * 3], data.positions[offset + index * 3 + 1], data.positions[offset + index * 3 + 2],
    ];
    triangles.push({
      vertices: [vertex(0), vertex(1), vertex(2)],
      normal: [data.normals[offset], data.normals[offset + 1], data.normals[offset + 2]],
      color: [data.colors[offset], data.colors[offset + 1], data.colors[offset + 2]],
    });
  }
  return triangles;
}

const isRoofSurface = (triangle: Triangle) => triangle.normal[1] > 1e-6;
const isCladding = (triangle: Triangle) => Math.abs(triangle.normal[1]) < 1e-6;

/** Height of the roof surface straight above (x, z), or null if no roof face covers it. */
function roofHeightAbove(triangles: Triangle[], x: number, z: number): number | null {
  let best: number | null = null;
  for (const triangle of triangles) {
    if (!isRoofSurface(triangle)) continue;
    const [a, b, c] = triangle.vertices;
    const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(det) < 1e-12) continue;
    const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
    const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    const y = l1 * a[1] + l2 * b[1] + l3 * c[1];
    best = best === null ? y : Math.max(best, y);
  }
  return best;
}

function pitched(ring: LocalPoint[], shape: 'gabled' | 'hipped', wallTop = 5) {
  const plan = planRoof(house('plan', ring, wallTop, { appearance: { roofShape: shape } }));
  if (!plan.rect) throw new Error('expected a pitched plan');
  return buildPitchedRoofData({ ring, rect: plan.rect, shape, wallTop, roofColor: ROOF, gableColor: GABLE });
}

describe('which buildings get a pitched roof', () => {
  it('pitches a plain house-sized rectangle', () => {
    expect(inferRoofShape(house(idFor('gabled'), rectangle(10, 8)))).toBe('gabled');
    expect(inferRoofShape(house(idFor('hipped'), rectangle(10, 8)))).toBe('hipped');
  });

  it('keeps an L-shaped footprint flat, since a roof over its rectangle would overhang the open corner', () => {
    // A 10x10 L missing a 5x5 quarter fills 75% of its rectangle.
    const ring = [
      { x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 5 }, { x: 5, z: 5 }, { x: 5, z: 10 }, { x: 0, z: 10 },
    ];
    expect(inferRoofShape(house('l-shape', ring))).toBe('flat');
  });

  it('keeps halls, blocks and sheds flat', () => {
    expect(inferRoofShape(house('hall', rectangle(50, 40)))).toBe('flat');
    expect(inferRoofShape(house('block', rectangle(10, 8), 19))).toBe('flat');
    expect(inferRoofShape(house('shed', rectangle(5, 4)))).toBe('flat');
    expect(inferRoofShape(house('garage', rectangle(10, 8), 4, { appearance: { buildingKind: 'garage' } }))).toBe('flat');
    expect(inferRoofShape(house('courtyard', rectangle(10, 8), 5, { rings: [rectangle(10, 8), rectangle(2, 2)] }))).toBe('flat');
  });

  it('honours a mapped roof shape over the inference', () => {
    for (let index = 0; index < 20; index += 1) {
      expect(inferRoofShape(house(`flat-${index}`, rectangle(10, 8), 5, { appearance: { roofShape: 'flat' } }))).toBe('flat');
    }
    expect(inferRoofShape(house('church', rectangle(30, 14), 18, { appearance: { roofShape: 'gabled' } }))).toBe('gabled');
    expect(inferRoofShape(house('tagged', rectangle(10, 8), 5, { properties: { 'roof:shape': 'hipped' } }))).toBe('hipped');
    // A shape this module does not draw stays flat rather than being guessed at.
    expect(inferRoofShape(house('dome', rectangle(10, 8), 5, { appearance: { roofShape: 'dome' } }))).toBe('flat');
  });

  it('rolls the same shape for the same building every time, and mostly gabled', () => {
    let gabled = 0;
    for (let index = 0; index < 400; index += 1) {
      const building = house(`roll-${index}`, rectangle(10, 8));
      const shape = inferRoofShape(building);
      expect(inferRoofShape(house(`roll-${index}`, rectangle(10, 8, 0, 300, -120)))).toBe(shape);
      if (shape === 'gabled') gabled += 1;
    }
    expect(gabled / 400).toBeGreaterThan(0.6);
    expect(gabled / 400).toBeLessThan(0.8);
  });

  it('bounds the rise of anything that could be pitched, and nothing else', () => {
    expect(roofRiseBound(house('villa', rectangle(10, 8)))).toBeGreaterThanOrEqual(PITCHED_MAX_RISE + PITCHED_EAVE_LIFT);
    expect(roofRiseBound(house('block', rectangle(10, 8), 19))).toBe(0);
    expect(roofRiseBound(house('flat', rectangle(10, 8), 5, { appearance: { roofShape: 'flat' } }))).toBe(0);
    expect(roofRiseBound(house('church', rectangle(30, 14), 18, { appearance: { roofShape: 'gabled' } })))
      .toBeGreaterThanOrEqual(PITCHED_MAX_RISE);
  });
});

describe('pitched roof triangles', () => {
  it('runs a gabled ridge along the long side at the pitched height', () => {
    const data = pitched(rectangle(10, 8), 'gabled');
    const ridgeY = 5 + PITCHED_EAVE_LIFT + data.rise;
    expect(data.rise).toBeCloseTo(0.36 * 8, 5);

    const ridge: [number, number, number][] = [];
    for (const triangle of trianglesOf(data)) {
      for (const vertex of triangle.vertices) if (Math.abs(vertex[1] - ridgeY) < 1e-4) ridge.push(vertex);
    }
    expect(ridge.length).toBeGreaterThan(0);
    // Every ridge vertex sits on the line through the middle of the 10m side.
    for (const vertex of ridge) expect(vertex[2]).toBeCloseTo(0, 4);
    const xs = ridge.map((vertex) => vertex[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(10);
  });

  it('turns the ridge with a rotated footprint', () => {
    const angle = 0.6;
    const data = pitched(rectangle(12, 7, angle, 40, -25), 'gabled');
    const ridgeY = 5 + PITCHED_EAVE_LIFT + data.rise;
    for (const triangle of trianglesOf(data)) {
      for (const vertex of triangle.vertices) {
        if (Math.abs(vertex[1] - ridgeY) > 1e-4) continue;
        // Distance from the long axis through the centre, along the short axis.
        const across = -(vertex[0] - 40) * Math.sin(angle) + (vertex[2] + 25) * Math.cos(angle);
        expect(across).toBeCloseTo(0, 3);
      }
    }
  });

  it('shrinks a hipped ridge by half the span at each end', () => {
    const data = pitched(rectangle(10, 8), 'hipped');
    const ridgeY = 5 + PITCHED_EAVE_LIFT + data.rise;
    const ridgeXs: number[] = [];
    for (const triangle of trianglesOf(data)) {
      for (const vertex of triangle.vertices) if (Math.abs(vertex[1] - ridgeY) < 1e-4) ridgeXs.push(vertex[0]);
    }
    expect(Math.max(...ridgeXs)).toBeCloseTo(1, 4);
    expect(Math.min(...ridgeXs)).toBeCloseTo(-1, 4);
  });

  it('keeps every vertex inside the rectangle plus its overhang, and nothing below the eave line', () => {
    for (const shape of ['gabled', 'hipped'] as const) {
      const data = pitched(rectangle(10, 8), shape);
      const top = 5 + PITCHED_EAVE_LIFT + data.rise;
      for (let index = 0; index < data.positions.length; index += 3) {
        expect(Math.abs(data.positions[index])).toBeLessThanOrEqual(5 + PITCHED_MAX_OVERHANG + 1e-5);
        expect(Math.abs(data.positions[index + 2])).toBeLessThanOrEqual(4 + PITCHED_MAX_OVERHANG + 1e-5);
        expect(data.positions[index + 1]).toBeLessThanOrEqual(top + 1e-5);
        // The eave hangs below the wall top outside the wall, never so far that it
        // could reach a window head.
        expect(data.positions[index + 1]).toBeGreaterThan(5 - 0.4);
      }
    }
  });

  it('clears the top of the facade quad everywhere it stands, corners included', () => {
    // Steepest pitch the inference builds: the narrowest span it allows.
    for (const [w, d] of [[10, 4], [10, 8], [24, 14]]) {
      for (const shape of ['gabled', 'hipped'] as const) {
        const data = pitched(rectangle(w, d), shape);
        const triangles = trianglesOf(data);
        const wallTopOfQuad = 5 + WALL_TOP_OVERLAP;
        const out = WALL_OUTWARD_STANDOFF;
        const corner = WALL_CORNER_OVERLAP;
        const samples: [number, number][] = [];
        for (let t = 0; t <= 1; t += 0.05) {
          const x = -w / 2 - corner + t * (w + 2 * corner);
          const z = -d / 2 - corner + t * (d + 2 * corner);
          samples.push([x, d / 2 + out], [x, -d / 2 - out], [w / 2 + out, z], [-w / 2 - out, z]);
        }
        for (const [x, z] of samples) {
          const roof = roofHeightAbove(triangles, x, z);
          expect(roof, `${shape} ${w}x${d} at ${x},${z}`).not.toBeNull();
          expect(roof!).toBeGreaterThan(wallTopOfQuad);
        }
      }
    }
  });

  it('closes every wall up to the roof, including the notch of a near-rectangle', () => {
    // A 12x8 house with a 2x2 porch notch out of one corner: fills 96% of its rectangle.
    const ring = [
      { x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 6 }, { x: 10, z: 6 }, { x: 10, z: 8 }, { x: 0, z: 8 },
    ];
    for (const shape of ['gabled', 'hipped'] as const) {
      const data = pitched(ring, shape);
      const triangles = trianglesOf(data);
      const cladding = triangles.filter(isCladding);
      expect(cladding.length).toBeGreaterThan(0);
      for (const triangle of cladding) {
        for (const [x, y, z] of triangle.vertices) {
          if (y <= 5 + 1e-6) continue;
          // The top of every cladding strip meets the roof surface exactly.
          expect(roofHeightAbove(triangles, x, z)).toBeCloseTo(y, 4);
        }
      }
      // Each footprint edge is clad from the wall top up to the roof along its whole
      // length: the cladding standing on it has the area under the roof's profile there.
      for (let index = 0; index < ring.length; index += 1) {
        const a = ring[index];
        const b = ring[(index + 1) % ring.length];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        const onEdge = (triangle: Triangle) => triangle.vertices.every(([vx, , vz]) =>
          Math.abs((b.x - a.x) * (vz - a.z) - (b.z - a.z) * (vx - a.x)) / length < 1e-4
          && (vx - a.x) * (b.x - a.x) + (vz - a.z) * (b.z - a.z) > -1e-4
          && (vx - b.x) * (a.x - b.x) + (vz - b.z) * (a.z - b.z) > -1e-4);
        let cladArea = 0;
        for (const triangle of cladding.filter(onEdge)) {
          const [p, q, r] = triangle.vertices;
          const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
          const e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
          cladArea += Math.hypot(
            e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0],
          ) / 2;
        }
        const steps = 400;
        let profileArea = 0;
        for (let step = 0; step < steps; step += 1) {
          const t = (step + 0.5) / steps;
          profileArea += (roofHeightAbove(triangles, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)! - 5) * (length / steps);
        }
        expect(cladArea, `${shape} edge ${index}`).toBeCloseTo(profileArea, 2);
      }
    }
  });

  it('faces the roof up and the cladding out, whichever way the footprint is wound', () => {
    for (const ring of [rectangle(10, 8), rectangle(10, 8).reverse()]) {
      for (const shape of ['gabled', 'hipped'] as const) {
        const triangles = trianglesOf(pitched(ring, shape));
        for (const triangle of triangles) {
          const [a, b, c] = triangle.vertices;
          // Winding agrees with the stored normal, so lighting and culling read one side.
          const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
          const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
          const cross = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          expect(cross[0] * triangle.normal[0] + cross[1] * triangle.normal[1] + cross[2] * triangle.normal[2]).toBeGreaterThan(0);
          if (isCladding(triangle)) {
            const mid = [(a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3];
            expect(mid[0] * triangle.normal[0] + mid[1] * triangle.normal[2]).toBeGreaterThan(0);
          } else {
            expect(triangle.normal[1]).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  it('paints the roof in the roof colour and the gable ends in the cladding colour', () => {
    const triangles = trianglesOf(pitched(rectangle(10, 8), 'gabled'));
    for (const triangle of triangles) {
      const expected = isCladding(triangle) ? GABLE : ROOF;
      expect(triangle.color[0]).toBeCloseTo(expected.r, 5);
      expect(triangle.color[1]).toBeCloseTo(expected.g, 5);
      expect(triangle.color[2]).toBeCloseTo(expected.b, 5);
    }
  });

  it('keeps the roof surface on a footprint that outgrows the triangle scratch', () => {
    // Terrace houses share nodes with their neighbours, so a plain rectangle arrives with
    // dozens of collinear vertices. Their cladding pushes the build past the scratch's
    // first capacity after the roof surface is written, and growing it used to drop that
    // surface, leaving an open-topped house.
    const corners = rectangle(10, 8);
    const ring: LocalPoint[] = [];
    corners.forEach((corner, index) => {
      const next = corners[(index + 1) % corners.length];
      for (let step = 0; step < 10; step += 1) {
        ring.push({ x: corner.x + ((next.x - corner.x) * step) / 10, z: corner.z + ((next.z - corner.z) * step) / 10 });
      }
    });
    const triangles = trianglesOf(pitched(ring, 'gabled'));
    expect(triangles.length).toBeGreaterThan(64);
    expect(triangles.filter(isRoofSurface).length).toBeGreaterThan(0);
    for (const triangle of triangles) {
      for (const vertex of triangle.vertices) expect(vertex[1]).toBeGreaterThan(5 - 0.5);
    }
  });

  it('stays small: a rectangular house is a few dozen triangles', () => {
    for (const shape of ['gabled', 'hipped'] as const) {
      expect(pitched(rectangle(10, 8), shape).positions.length / 9).toBeLessThanOrEqual(20);
    }
  });

  it('darkens the gable tone from the wall toward the roof', () => {
    const tone = gableTone({ r: 0.8, g: 0.8, b: 0.8 }, { r: 0.2, g: 0.1, b: 0.1 });
    expect(tone.r).toBeLessThan(0.8);
    expect(tone.r).toBeGreaterThan(0.2);
    expect(tone.g).toBeLessThan(tone.r);
  });

  it('builds watertight skillion, mansard, pyramidal spire, and round barrel roofs', () => {
    for (const shape of ['skillion', 'mansard', 'pyramidal', 'round'] as const) {
      const plan = planRoof(house(`shape-${shape}`, rectangle(14, 10), 12, { appearance: { roofShape: shape } }));
      expect(plan.shape).toBe(shape);
      expect(plan.rect).not.toBeNull();
      const data = buildPitchedRoofData({
        ring: rectangle(14, 10),
        rect: plan.rect!,
        shape,
        wallTop: 12,
        roofColor: ROOF,
        gableColor: GABLE,
        spire: shape === 'pyramidal',
      });
      const triangles = trianglesOf(data);
      expect(triangles.filter(isRoofSurface).length).toBeGreaterThan(0);
      expect(triangles.filter(isCladding).length).toBeGreaterThan(0);
      const centerHeight = roofHeightAbove(triangles, 0, 0);
      expect(centerHeight).not.toBeNull();
      expect(centerHeight!).toBeGreaterThan(12 + PITCHED_EAVE_LIFT);
    }
  });

  it('infers pyramidal church spires, round hangar vaults, and mid-rise mansards deterministically', () => {
    const church = house('church-tower', rectangle(12, 10), 16, { properties: { building: 'church' } });
    const churchPlan = planRoof(church);
    expect(churchPlan.shape).toBe('pyramidal');
    expect(churchPlan.spire).toBe(true);

    const hangar = house('sports-hall', rectangle(30, 18), 10, { properties: { building: 'sports_hall' } });
    expect(inferRoofShape(hangar)).toBe('round');

    let mansards = 0;
    for (let index = 0; index < 80; index += 1) {
      const block = house(`mansard-block-${index}`, rectangle(24, 12), 16);
      if (inferRoofShape(block) === 'mansard') mansards += 1;
    }
    expect(mansards).toBeGreaterThan(5);
    expect(mansards).toBeLessThan(40);
  });
});
