import { describe, expect, it } from 'vitest';

import {
  bufferPolylines,
  curvesThatCut,
  differencePaths,
  offsetPaths,
  outlineGuide,
  TURN_STEPS,
  partitionPolygons,
  partitionPolygonsJob,
  polygonArea,
  polygonPaths,
  type Polygon,
  toPolygons,
  unionPaths,
  unionToPolygonsExact,
  wholeOf,
  withSharedCorners,
} from '@/world/roads/polygonOps';

describe('polygonOps', () => {
  it('widens a line into a strip with round ends', () => {
    const strip = bufferPolylines([[{ x: 0, z: 0 }, { x: 10, z: 0 }]], 2);
    const polygons = toPolygons(strip);
    expect(polygons).toHaveLength(1);
    expect(polygons[0].holes).toHaveLength(0);
    const expected = 10 * 4 + Math.PI * 4;
    expect(Math.abs(polygonArea(polygons[0]) - expected) / expected).toBeLessThan(0.02);
  });

  it('has no strip for a line with no length', () => {
    expect(bufferPolylines([[{ x: 3, z: 3 }]], 2)).toHaveLength(0);
    expect(bufferPolylines([[{ x: 3, z: 3 }, { x: 3, z: 3 }]], 2)).toHaveLength(0);
    expect(bufferPolylines([[{ x: 0, z: 0 }, { x: 5, z: 0 }]], 0)).toHaveLength(0);
    expect(toPolygons([])).toHaveLength(0);
  });

  it('joins two crossing strips into one outline', () => {
    const strips = [
      ...bufferPolylines([[{ x: -20, z: 0 }, { x: 20, z: 0 }]], 3),
      ...bufferPolylines([[{ x: 0, z: -20 }, { x: 0, z: 20 }]], 2),
    ];
    expect(strips).toHaveLength(2);
    const joined = toPolygons(unionPaths(strips));
    expect(joined).toHaveLength(1);
    expect(joined[0].holes).toHaveLength(0);
  });

  it('rounds an inside corner when grown and shrunk, and leaves the rest', () => {
    const strips = unionPaths(bufferPolylines([
      [{ x: 0, z: 0 }, { x: 40, z: 0 }],
      [{ x: 0, z: 0 }, { x: 0, z: 40 }],
    ], 4));
    const before = toPolygons(strips)[0];
    const closed = toPolygons(offsetPaths(offsetPaths(strips, 3), -3))[0];
    // The fillet in the one inside corner: r² (1 - π/4).
    const fillet = 9 * (1 - Math.PI / 4);
    expect(polygonArea(closed) - polygonArea(before)).toBeGreaterThan(fillet * 0.8);
    expect(polygonArea(closed) - polygonArea(before)).toBeLessThan(fillet * 1.3);
    // Where the inside corner was, there is paving now.
    const inside = closed.outer.some((point) => point.x > 4.2 && point.x < 6.8 && point.z > 4.2 && point.z < 6.8);
    expect(inside).toBe(true);
  });

  it('closes a gap narrower than twice the distance', () => {
    const strips = unionPaths(bufferPolylines([
      [{ x: 0, z: 0 }, { x: 60, z: 0 }],
      [{ x: 0, z: 10 }, { x: 60, z: 10 }],
    ], 4));
    expect(toPolygons(strips)).toHaveLength(2);
    expect(toPolygons(offsetPaths(offsetPaths(strips, 3), -3))).toHaveLength(1);
  });

  it('cuts one outline out of another, leaving a hole', () => {
    const big = bufferPolylines([[{ x: 0, z: 0 }, { x: 0.01, z: 0 }]], 10);
    const small = bufferPolylines([[{ x: 0, z: 0 }, { x: 0.01, z: 0 }]], 4);
    const ring = toPolygons(differencePaths(big, small));
    expect(ring).toHaveLength(1);
    expect(ring[0].holes).toHaveLength(1);
    const expected = Math.PI * (100 - 16);
    expect(Math.abs(polygonArea(ring[0]) - expected) / expected).toBeLessThan(0.03);
    expect(differencePaths([], small)).toHaveLength(0);
    expect(differencePaths(big, [])).toBe(big);
  });

  it('says how far off an outline a point is, and which way the outline runs there', () => {
    // A street's end, 40 m by 10, its far corners cut off a metre each.
    const outline: Polygon = { outer: [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 9 }, { x: 39, z: 10 }, { x: 1, z: 10 }, { x: 0, z: 9 }], holes: [] };
    const guide = outlineGuide([outline], 6);
    expect(guide.distanceAt(4, -2)).toBeCloseTo(2, 6);
    expect(guide.turnAt(4, -2)).toBe(0);
    // Square to it is the same way for a square slab.
    expect(guide.turnAt(42, 5)).toBe(0);
    // A cut corner is nearest here, but short: the long sides beside it say.
    expect(guide.turnAt(40.5, 10.5)).toBe(0);
    // Out of reach there is nothing to go by.
    expect(guide.distanceAt(60, 5)).toBe(Infinity);
    expect(guide.turnAt(60, 5)).toBe(-1);
    // Nor by an edge that is only a tile's.
    expect(outlineGuide([outline], 6, () => true).turnAt(4, -2)).toBe(-1);
  });

  it('turns by steps with an outline that is not square to the world, and with a curve', () => {
    const at = (degrees: number, radius: number) => ({ x: Math.cos(degrees * Math.PI / 180) * radius, z: Math.sin(degrees * Math.PI / 180) * radius });
    const slanted: Polygon = { outer: [{ x: 0, z: 0 }, at(30, 50), { x: at(30, 50).x + at(120, 10).x, z: at(30, 50).z + at(120, 10).z }, at(120, 10)], holes: [] };
    expect(outlineGuide([slanted], 6).turnAt(at(30, 25).x, at(30, 25).z)).toBe(30 / (90 / TURN_STEPS));
    // A bend in sides of 1.7 m each: short one by one, one long side together.
    const bend: Polygon = { outer: [...Array.from({ length: 21 }, (_, step) => at(step * 2, 50)), ...Array.from({ length: 21 }, (_, step) => at(40 - step * 2, 40))], holes: [] };
    const guide = outlineGuide([bend], 6);
    expect(guide.turnAt(at(11, 51).x, at(11, 51).z)).toBe(2);
    expect(guide.turnAt(at(31, 51).x, at(31, 51).z)).toBe(6);
  });

  describe('cutting along curves', () => {
    /** A square ring, clipper units: (x0, y0) to (x1, y1). */
    const square = (x0: number, y0: number, x1: number, y1: number) => [
      { X: x0, Y: y0 }, { X: x1, Y: y0 }, { X: x1, Y: y1 }, { X: x0, Y: y1 },
    ];
    // A 20m square of road with a 4m square hole in the middle, wound against the outline
    // as the clipper's holes are.
    const road: Polygon = {
      outer: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0, z: 20 }],
      holes: [[{ x: 8, z: 8 }, { x: 8, z: 12 }, { x: 12, z: 12 }, { x: 12, z: 8 }]],
    };
    const rings = [square(0, 0, 2000, 2000), square(800, 800, 1200, 1200)];
    const crossing = square(1500, 1500, 2500, 2500);
    const insideRoad = square(200, 200, 400, 400);
    const aroundRoad = square(-500, -500, 2500, 2500);
    const beside = square(3000, 0, 4000, 1000);
    const inHole = square(900, 900, 1100, 1100);
    const touching = square(2000, 500, 2600, 900);

    it('keeps the curves that cross, touch or lie in the rings and drops the rest', () => {
      const kept = curvesThatCut(rings, [crossing, insideRoad, aroundRoad, beside, inHole, touching]);
      expect(kept).toEqual([crossing, insideRoad, touching]);
      expect(curvesThatCut([], [crossing])).toEqual([]);
    });

    it('cuts the same pieces with the curves that cut nothing as without them', () => {
      const area = (pieces: Polygon[]) => pieces.reduce((sum, piece) => sum + polygonArea(piece), 0);
      const all = partitionPolygons([road], [crossing, insideRoad, aroundRoad, beside, inHole]);
      const cutting = partitionPolygons([road], [crossing, insideRoad]);
      // The road less its hole, in three pieces: the corner the crossing curve takes, the
      // square inside the other, and the rest.
      expect(Math.abs(area(all) - (400 - 16))).toBeLessThan(1e-6);
      expect(all).toHaveLength(3);
      const sorted = (pieces: Polygon[]) => pieces.map((piece) => +polygonArea(piece).toFixed(4)).sort((a, b) => a - b);
      expect(sorted(all)).toEqual(sorted(cutting));
      expect(sorted(all)).toEqual([4, 25, 355]);
      // With nothing that cuts, the road comes back whole, hole and all.
      const none = partitionPolygons([road], [aroundRoad, beside, inHole]);
      expect(none).toHaveLength(1);
      expect(none[0].holes).toHaveLength(1);
      expect(Math.abs(polygonArea(none[0]) - 384)).toBeLessThan(1e-6);
    });

    it('cuts a big sheet a cell at a time, into the same ground', () => {
      // A deck sheet 400 m square with a courtyard, cut across by a quad every 4 m along
      // two ways: far past what one partition is given whole.
      // Its outline a vertex every half metre, as a deck's round its ways' kerbs nearly is.
      const outline: Array<{ x: number; z: number }> = [];
      for (let at = 0; at < 400; at += 0.5) outline.push({ x: at, z: 0 });
      for (let at = 0; at < 400; at += 0.5) outline.push({ x: 400, z: at });
      for (let at = 400; at > 0; at -= 0.5) outline.push({ x: at, z: 400 });
      for (let at = 400; at > 0; at -= 0.5) outline.push({ x: 0, z: at });
      const sheet: Polygon = {
        outer: outline,
        holes: [[{ x: 150, z: 150 }, { x: 150, z: 250 }, { x: 250, z: 250 }, { x: 250, z: 150 }]],
      };
      const quads = [];
      for (let along = 2; along < 398; along += 8) {
        quads.push(square(along * 100, 4000, (along + 4) * 100, 6000));
        quads.push(square(34000, along * 100, 36000, (along + 4) * 100));
      }
      const job = partitionPolygonsJob([sheet], quads);
      let step = job.next();
      let slices = 0;
      while (!step.done) {
        slices += 1;
        step = job.next();
      }
      const pieces = step.value;
      expect(slices).toBeGreaterThan(4);
      const area = pieces.reduce((sum, piece) => sum + polygonArea(piece), 0);
      expect(Math.abs(area - (400 * 400 - 100 * 100))).toBeLessThan(0.01);
      // No piece crosses a quad's edge: each lies wholly inside the quads or wholly out.
      for (const piece of pieces) {
        const xs = piece.outer.map((point) => point.x);
        const zs = piece.outer.map((point) => point.z);
        const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
        const inQuad = quads.some((quad) => middle.x * 100 >= quad[0].X && middle.x * 100 <= quad[2].X && middle.z * 100 >= quad[0].Y && middle.z * 100 <= quad[2].Y);
        for (const point of piece.outer) {
          const onAQuad = quads.some((quad) => point.x * 100 >= quad[0].X - 1 && point.x * 100 <= quad[2].X + 1 && point.z * 100 >= quad[0].Y - 1 && point.z * 100 <= quad[2].Y + 1);
          if (inQuad) expect(onAQuad).toBe(true);
        }
      }
    });
  });
});

describe('unionToPolygonsExact', () => {
  it('joins pieces along their shared edge and hands back their own vertices, not centimetres', () => {
    const west: Polygon = { outer: [{ x: -10.123456, z: 0.004321 }, { x: 0, z: 0.004321 }, { x: 0, z: 7.777777 }, { x: -10.123456, z: 7.777777 }], holes: [] };
    const east: Polygon = { outer: [{ x: 0, z: 0.004321 }, { x: 9.876543, z: 0.004321 }, { x: 9.876543, z: 7.777777 }, { x: 0, z: 7.777777 }], holes: [] };
    const joined = unionToPolygonsExact([west, east]);
    expect(joined).toHaveLength(1);
    expect(polygonArea(joined[0])).toBeCloseTo(polygonArea(west) + polygonArea(east), 6);
    const inputs = [...west.outer, ...east.outer];
    for (const point of joined[0].outer) expect(inputs).toContain(point);
  });

  it('keeps a hole, and pieces that do not touch apart', () => {
    const ring = { outer: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }], holes: [[{ x: 4, z: 4 }, { x: 6, z: 4 }, { x: 6, z: 6 }, { x: 4, z: 6 }]] };
    const apart = { outer: [{ x: 20, z: 0 }, { x: 25, z: 0 }, { x: 25, z: 5 }, { x: 20, z: 5 }], holes: [] };
    const joined = unionToPolygonsExact([ring, apart]);
    expect(joined).toHaveLength(2);
    expect(joined.map((polygon) => polygon.holes.length).sort()).toEqual([0, 1]);
    expect(unionToPolygonsExact([])).toEqual([]);
  });

  it('lays what a partition lost, and drops the piece that is its own hole', () => {
    const square = (x: number, z: number, size: number) => [{ x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }];
    const subject = polygonPaths(square(0, 0, 10), [square(2, 2, 1)]);
    const left = { outer: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 10 }, { x: 0, z: 10 }], holes: [square(2, 2, 1)] };
    // As the clipper gave it at Tegelbacken: an outline with itself for a hole.
    const pinched = { outer: square(6, 6, 3), holes: [square(6, 6, 3)] };
    const whole = wholeOf(subject, [left, pinched]);
    expect(whole).not.toContain(pinched);
    expect(whole.reduce((sum, piece) => sum + polygonArea(piece), 0)).toBeCloseTo(99, 1);
    // A partition that lost nothing is handed back as it was.
    expect(wholeOf(polygonPaths(left.outer, left.holes), [left])).toEqual([left]);
  });

  it('lays a piece that came back as a hole outside another', () => {
    const ring = (points: Array<[number, number]>) => points.map(([x, z]) => ({ x, z }));
    // As at Gullmarsplan: a thin triangle that touches the square at a corner, and is its hole.
    const [square, thin] = [ring([[0, 0], [10, 0], [10, 10], [0, 10]]), ring([[10, 10], [16, 10], [16, 10.4]])];
    // More laid than there is elsewhere, so the sum alone does not miss it.
    const twice = { outer: ring([[0, 0], [5, 0], [5, 5]]), holes: [] };
    const whole = wholeOf([...polygonPaths(square), ...polygonPaths(thin)], [{ outer: square, holes: [thin] }, twice]);
    expect(whole).toHaveLength(3);
    expect(whole[0]).toEqual({ outer: square, holes: [] });
    expect(polygonArea(whole[2])).toBeCloseTo(1.2, 5);
    expect(Math.min(...whole[2].outer.map(({ x }) => x))).toBeCloseTo(10, 5);
  });
});

describe('withSharedCorners', () => {
  const piece = (...outer: Array<[number, number]>): Polygon => ({ outer: outer.map(([x, z]) => ({ x, z })), holes: [] });

  it('puts a corner that lies on the edge of the piece beside it into that edge', () => {
    // The corner at (4, 0) was rounded half a centimetre off the long edge.
    const long = piece([0, 0], [10, 0.01], [10, 5], [0, 5]);
    const [left, right] = [piece([0, 0], [0, -5], [4, -5], [4, 0]), piece([4, 0], [4, -5], [10, -5], [10, 0.01])];
    const [shared, ...others] = withSharedCorners([long, left, right]);
    expect(shared.outer).toEqual([{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 10, z: 0.01 }, { x: 10, z: 5 }, { x: 0, z: 5 }]);
    expect(others.map(({ outer }) => outer)).toEqual([left.outer, right.outer]);
  });

  it('leaves a corner a hand off the edge where it is', () => {
    const pieces = [piece([0, 0], [10, 0], [10, 5], [0, 5]), piece([0, -0.1], [4, -0.1], [4, -5])];
    expect(withSharedCorners(pieces)).toEqual(pieces);
  });

  it('makes two corners a centimetre apart one, and hands back a piece for each', () => {
    const [first, second, scrap] = withSharedCorners([
      piece([0, 0], [10, 0], [5, 5]), piece([0.01, 0], [5, -5], [10, 0.01]), piece([0, 0], [0.01, 0], [0, 0.01]),
    ]);
    expect(first.outer).toEqual([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 5, z: 5 }]);
    expect(second.outer).toEqual([{ x: 0, z: 0 }, { x: 5, z: -5 }, { x: 10, z: 0 }]);
    expect(scrap.outer.length).toBeLessThan(3);
  });
});
