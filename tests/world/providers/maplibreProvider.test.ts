import { describe, expect, it } from 'vitest';
import { clipBuildingsToArea, normalizeMapLibreFeatures } from '@/world/providers/maplibreProvider';
import { getRoadStyle, getRoadStyleKey, ROAD_LANES, roadMarkingLayout, roadMarkingLines } from '@/world/roads/roadStyle';
import { polygonArea } from '@/world/orientedRect';
import type { WorldBuilding } from '@/world/types';

const buildingAt = (id: string, x: number, z: number): WorldBuilding => ({
  id,
  height: 10,
  rings: [[{ x: x - 1, z: z - 1 }, { x: x + 1, z: z - 1 }, { x: x + 1, z: z + 1 }, { x: x - 1, z: z + 1 }]],
  properties: {},
});

describe('clipBuildingsToArea', () => {
  it('keeps a building within radius of the centre, and drops one outside it, when there is no corridor', () => {
    const buildings = [buildingAt('near', 3, 4), buildingAt('far', 100, 0)];
    const kept = clipBuildingsToArea(buildings, { center: { x: 0, z: 0 }, corridor: null, radiusMeters: 5 });
    expect(kept.map((b) => b.id)).toEqual(['near']);
  });

  it('keeps a building near the corridor line even far from the centre point, when a corridor is given', () => {
    // Far from `center` (which sits at the corridor's midpoint here) along the route,
    // but right next to the line itself — a plain centre-radius clip would drop this.
    const buildings = [buildingAt('on-route', 90, 2)];
    const kept = clipBuildingsToArea(buildings, {
      center: { x: 50, z: 0 },
      corridor: { from: { x: 0, z: 0 }, to: { x: 100, z: 0 } },
      radiusMeters: 5,
    });
    expect(kept.map((b) => b.id)).toEqual(['on-route']);
  });

  it('drops a building off the corridor line even though it is close to the centre point', () => {
    const buildings = [buildingAt('off-route', 50, 20)];
    const kept = clipBuildingsToArea(buildings, {
      center: { x: 50, z: 0 },
      corridor: { from: { x: 0, z: 0 }, to: { x: 100, z: 0 } },
      radiusMeters: 5,
    });
    expect(kept).toHaveLength(0);
  });
});

describe('one-way roads', () => {
  const roadWith = (properties: Record<string, unknown>) => normalizeMapLibreFeatures([{
    layer: 'transportation',
    id: 1,
    tile: '14/9000/4800',
    properties: { class: 'secondary', ...properties },
    geometry: { type: 'LineString', coordinates: [[18.1, 59.3], [18.1005, 59.3]] },
  }], { lng: 18.1, lat: 59.3 }).roads[0];

  it("carries OpenMapTiles' oneway, in both directions it can point", () => {
    expect(roadWith({ oneway: 1 }).oneway).toBe(1);
    expect(roadWith({ oneway: -1 }).oneway).toBe(-1);
  });

  it('leaves a two-way road without the field, which is what two-way means', () => {
    expect('oneway' in roadWith({})).toBe(false);
    expect('oneway' in roadWith({ oneway: 0 })).toBe(false);
  });
});

describe('road widths', () => {
  const roadWith = (properties: Record<string, unknown>) => normalizeMapLibreFeatures([{
    layer: 'transportation',
    id: 1,
    tile: '14/9000/4800',
    properties,
    geometry: { type: 'LineString', coordinates: [[18.1, 59.3], [18.1005, 59.3]] },
  }], { lng: 18.1, lat: 59.3 }).roads[0];

  it('steps the carriageway classes up from the street by under a metre each, the highways excepted', () => {
    const width = (kind: string) => roadWith({ class: kind }).width;
    const classes = ['street', 'tertiary', 'secondary', 'primary'];
    classes.slice(1).forEach((kind, index) => {
      const step = width(kind) - width(classes[index]);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(1);
    });
    expect(width('trunk')).toBeGreaterThan(width('primary'));
    expect(width('motorway')).toBeGreaterThan(width('trunk'));
  });

  it('keeps a highway carriageway clear of a lane-count boundary: three lanes a motorway, two a trunk', () => {
    const lanes = (kind: string) => {
      const road = roadWith({ class: kind, oneway: 1 });
      return roadMarkingLines(getRoadStyle(kind).markings, road.width, ROAD_LANES.oneWay).filter((line) => line.dashed).length + 1;
    };
    expect(lanes('motorway')).toBe(3);
    expect(lanes('trunk')).toBe(2);
    // Not on the edge: a few centimetres either way, as an interpolated width varies,
    // paints the same count.
    for (const kind of ['motorway', 'trunk']) {
      const { width } = roadWith({ class: kind });
      const layout = getRoadStyle(kind).markings;
      const count = (w: number) => roadMarkingLines(layout, w, ROAD_LANES.oneWay).filter((line) => line.dashed).length;
      expect(count(width - 0.1)).toBe(count(width + 0.1));
    }
  });

  it('keeps a flight of steps a path, and says it is steps', () => {
    expect(roadWith({ class: 'path', subclass: 'steps' })).toMatchObject({ kind: 'path', width: 2, steps: true });
    expect(roadWith({ class: 'path', subclass: 'footway' })).not.toHaveProperty('steps');
    // Only a path is a flight: a street the map calls steps is still a street.
    expect(roadWith({ class: 'minor', subclass: 'steps' })).not.toHaveProperty('steps');
  });

  it("draws OpenMapTiles' ramp a lane wide, not as the carriageway of the class it links", () => {
    expect(roadWith({ class: 'motorway', ramp: 1 })).toMatchObject({ kind: 'motorway', width: 6.5, ramp: true });
    expect(roadWith({ class: 'trunk', ramp: 1 })).toMatchObject({ kind: 'trunk', width: 6.5, ramp: true });
    expect(roadWith({ class: 'primary', ramp: 1 })).toMatchObject({ kind: 'primary', width: 6, ramp: true });
    // Never wider than the class itself.
    expect(roadWith({ class: 'service', ramp: 1 })).toMatchObject({ width: 4.5, ramp: true });
    expect(roadWith({ class: 'motorway' })).toMatchObject({ width: 11.6 });
    expect('ramp' in roadWith({ class: 'motorway', ramp: 0 })).toBe(false);
  });

  it('keeps every marked class clear of a width where the shader\'s lane count flips', () => {
    // The shader counts floor(span / lane) from an interpolated width. Within a hair of a
    // whole number of lanes, the count and every divider with it flip pixel to pixel.
    for (const kind of ['motorway', 'trunk', 'primary', 'secondary']) {
      const { laneWidth } = roadMarkingLayout(getRoadStyleKey(kind));
      for (const ramp of [0, 1]) {
        const { width } = roadWith({ class: kind, ramp });
        // Across the whole width one-way, out from the centre line two-way.
        for (const span of [width, width / 2]) {
          const lanes = span / laneWidth;
          expect(Math.abs(lanes - Math.round(lanes))).toBeGreaterThan(0.01);
        }
      }
    }
    // Three lanes on a motorway carriageway, as before the roads were tightened.
    expect(Math.floor(roadWith({ class: 'motorway' }).width / roadMarkingLayout('highway').laneWidth)).toBe(3);
  });

  it('sizes a way under construction as its class, and a track one vehicle wide', () => {
    expect(roadWith({ class: 'path_construction' })).toMatchObject({ kind: 'path_construction', width: 2 });
    expect(roadWith({ class: 'primary_construction' })).toMatchObject({ width: 8.8 });
    expect('ramp' in roadWith({ class: 'path_construction', ramp: 1 })).toBe(false);
    expect(roadWith({ class: 'track' })).toMatchObject({ width: 3.5 });
  });

  it('marks a pedestrian street, and no other path, as one', () => {
    expect(roadWith({ class: 'path', subclass: 'pedestrian' })).toMatchObject({ kind: 'path', width: 2, pedestrian: true });
    expect('pedestrian' in roadWith({ class: 'path', subclass: 'footway' })).toBe(false);
  });

  it('leaves a path ramp, the slope up to a footbridge, the path it is', () => {
    const path = roadWith({ class: 'path', ramp: 1 });
    expect(path.width).toBe(2);
    expect('ramp' in path).toBe(false);
  });
});

describe('railways', () => {
  const line = (id: number, properties: Record<string, unknown>) => ({
    layer: 'transportation',
    id,
    tile: '14/9000/4800',
    properties,
    geometry: { type: 'LineString' as const, coordinates: [[18.1, 59.3 + id * 0.001], [18.1005, 59.3 + id * 0.001]] as [number, number][] },
  });

  it('keeps rail lines as railways of their own, not roads', () => {
    const { roads, railways } = normalizeMapLibreFeatures([
      line(1, { class: 'rail', subclass: 'rail', brunnel: 'bridge' }),
      line(2, { class: 'transit', subclass: 'subway', brunnel: 'tunnel', layer: -2 }),
      line(3, { class: 'transit', subclass: 'tram' }),
      line(4, { class: 'rail', subclass: 'narrow_gauge', service: 'yard' }),
      line(5, { class: 'ferry' }),
    ], { lng: 18.1, lat: 59.3 });
    expect(roads).toHaveLength(0);
    expect(railways!.map((rail) => rail.kind)).toEqual(['rail', 'subway', 'tram', 'narrow_gauge']);
    expect(railways![0].structure).toBe('bridge');
    expect(railways![1]).toMatchObject({ structure: 'tunnel', layer: -2 });
    expect(railways![2].structure).toBe('ground');
    expect(railways![3].service).toBe('yard');
    expect(railways![0].points.length).toBeGreaterThanOrEqual(2);
  });
});

describe('plazas', () => {
  const area = (id: number, properties: Record<string, unknown>) => ({
    layer: 'transportation',
    id,
    tile: '14/9000/4800',
    properties,
    geometry: {
      type: 'Polygon' as const,
      coordinates: [[[18.1, 59.3], [18.1006, 59.3], [18.1006, 59.3003], [18.1, 59.3003], [18.1, 59.3]]] as [number, number][][],
    },
  });

  it('keeps the map\'s squares and platforms on the ground, and no bridge or pier outline', () => {
    const { roads, plazas } = normalizeMapLibreFeatures([
      area(1, { class: 'path', subclass: 'pedestrian' }),
      area(2, { class: 'path', subclass: 'platform' }),
      area(3, { class: 'path', subclass: 'footway' }),
      area(4, { class: 'path', subclass: 'pedestrian', layer: 1 }),
      area(5, { class: 'path', subclass: 'platform', brunnel: 'tunnel' }),
      area(6, { class: 'bridge', brunnel: 'bridge' }),
      area(7, { class: 'pier' }),
      area(8, { class: 'path', subclass: 'pedestrian', layer: 2 }),
      area(9, { class: 'path', subclass: 'platform', layer: 1 }),
      area(10, { class: 'path', subclass: 'pedestrian', layer: 1, brunnel: 'bridge' }),
    ], { lng: 18.1, lat: 59.3 });
    expect(roads).toHaveLength(0);
    // The fourth is a square a layer up, over a car park: paved on the ground. A platform
    // there is not, nor anything on a bridge.
    expect(plazas!.map((plaza) => plaza.kind)).toEqual(['square', 'platform', 'square', 'square']);
    // In metres round the origin: 34m by 33m.
    const xs = plazas![0].rings[0].map((point) => point.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(34, 0);
  });
});

describe('platform lines', () => {
  const way = (id: number, coordinates: [number, number][], properties: Record<string, unknown> = {}) => ({
    layer: 'transportation',
    id,
    tile: '14/9000/4800',
    properties: { class: 'path', subclass: 'platform', ...properties },
    geometry: { type: 'LineString' as const, coordinates },
  });

  it('reads a closed platform line as the area it outlines, and flags an open one', () => {
    const ring: [number, number][] = [[18.1, 59.3], [18.1006, 59.3], [18.1006, 59.3001], [18.1, 59.3001], [18.1, 59.3]];
    const { roads, plazas } = normalizeMapLibreFeatures([
      way(1, ring),
      way(2, [[18.1, 59.3002], [18.1006, 59.3002]]),
      way(3, ring, { brunnel: 'tunnel' }),
    ], { lng: 18.1, lat: 59.3 });
    expect(plazas!.map((plaza) => plaza.kind)).toEqual(['platform']);
    expect(plazas![0].rings[0].length).toBeGreaterThanOrEqual(4);
    // The open one, and the one in a tunnel, stay paths; the open one says it is a platform.
    expect(roads.map((road) => road.platform ?? false)).toEqual([true, true]);
  });

  it('leaves out a platform a street runs over, unless a track runs by it', () => {
    const ring: [number, number][] = [[18.1, 59.3], [18.1006, 59.3], [18.1006, 59.3001], [18.1, 59.3001], [18.1, 59.3]];
    const across: [number, number][] = [[18.1003, 59.299], [18.1003, 59.301]];
    const road = (kind: string) => ({ ...way(2, across), properties: { class: kind } });
    const track = { ...way(3, [[18.1, 59.30005], [18.1006, 59.30005]]), properties: { class: 'rail', subclass: 'subway' } };
    const kept = (...more: Parameters<typeof normalizeMapLibreFeatures>[0]) => (
      normalizeMapLibreFeatures([way(1, ring), ...more], { lng: 18.1, lat: 59.3 }).plazas?.length ?? 0);
    expect(kept(road('motorway'))).toBe(0);
    expect(kept(road('service'))).toBe(1);
    expect(kept(road('motorway'), track)).toBe(1);
    // Any street, and not one that only clips a corner of it by less than a car's width.
    expect(kept(road('secondary'))).toBe(0);
    expect(kept({ ...road('secondary'), geometry: { type: 'LineString', coordinates: [[18.10057, 59.3], [18.1007, 59.30002]] } })).toBe(1);
    // As long as a train and no track by it: the station is under the ground, street or none.
    const long: [number, number][] = [[18.1, 59.3], [18.1025, 59.3], [18.1025, 59.3001], [18.1, 59.3001], [18.1, 59.3]];
    const station = (...more: Parameters<typeof normalizeMapLibreFeatures>[0]) => (
      normalizeMapLibreFeatures([way(1, long), ...more], { lng: 18.1, lat: 59.3 }).plazas?.length ?? 0);
    expect(station()).toBe(0);
    expect(station({ ...track, geometry: { type: 'LineString', coordinates: [[18.099, 59.30005], [18.104, 59.30005]] } })).toBe(1);
    expect(kept(road('secondary'), { ...track, properties: { ...track.properties, brunnel: 'tunnel' } })).toBe(0);
  });
});

describe('piers', () => {
  it('reads a pier as a three-metre walkway, not a six-metre street', () => {
    const { roads } = normalizeMapLibreFeatures([{
      layer: 'transportation',
      id: 1,
      tile: '14/9000/4800',
      properties: { class: 'pier' },
      geometry: { type: 'LineString', coordinates: [[18.1, 59.3], [18.1005, 59.3]] },
    }], { lng: 18.1, lat: 59.3 });
    expect(roads).toHaveLength(1);
    expect(roads[0].kind).toBe('pier');
    expect(roads[0].width).toBe(3);
  });
});

describe('water across a tile seam', () => {
  // Tile 14/9000/4800's east edge, and a lake across it, about 230m square, that each tile
  // carries a copy of past its own edge.
  const edge = ((9001 / 2 ** 14) * 360) - 180;
  const origin = { lng: edge, lat: 59.5285 };
  const square = (west: number, east: number, south = 59.5275, north = 59.5295) => [[[west, south], [east, south], [east, north], [west, north], [west, south]]];
  const polygon = (tile: string, coordinates: number[][][], id = 5, layer = 'water') => ({
    layer,
    id,
    tile,
    properties: { class: layer === 'water' ? 'lake' : 'grass' },
    geometry: { type: 'Polygon' as const, coordinates: coordinates as Array<Array<[number, number]>> },
  });
  const lake = (tile: string) => polygon(tile, square(edge - 0.002, edge + 0.002));
  /** Whether each edge of a ring lies along x=0, the seam at this origin. */
  const alongSeam = (ring: Array<{ x: number; z: number }>) => ring.slice(0, -1).map((a, index) => Math.abs(a.x) < 1e-6 && Math.abs(ring[index + 1].x) < 1e-6);

  it('cuts each copy at its own tile edge, the edge along the cut a seam and every other a shore', () => {
    const { water } = normalizeMapLibreFeatures([lake('14/9000/4800'), lake('14/9001/4800')], origin);
    expect(water).toHaveLength(2);
    const [west, east] = water;
    // They meet at the seam and do not overlap.
    expect(Math.max(...west.rings[0].map((point) => point.x))).toBeCloseTo(0, 3);
    expect(Math.min(...east.rings[0].map((point) => point.x))).toBeCloseTo(0, 3);
    for (const area of [west, east]) {
      const ring = area.rings[0];
      // Still closed, as the tiles hand rings over.
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      const seams = area.seams![0]!;
      expect(seams).toHaveLength(ring.length);
      expect(seams.slice(0, -1)).toEqual(alongSeam(ring));
      expect(seams.filter(Boolean)).toHaveLength(1);
    }
  });

  it('keeps a copy whole on a side whose neighbour was not fetched, and draws no shore where the map stops', () => {
    const { water } = normalizeMapLibreFeatures([lake('14/9000/4800')], origin);
    const ring = water[0].rings[0];
    const east = Math.max(...ring.map((point) => point.x));
    expect(east).toBeGreaterThan(100);
    // The end of the tile's buffer, 110m past its border, is where the data ends, not the lake.
    expect(water[0].seams![0]!.slice(0, -1)).toEqual(ring.slice(0, -1).map((a, index) => a.x === east && ring[index + 1].x === east));
  });

  it('leaves out a copy lying wholly past its own tile edge, where the next tile has it', () => {
    const pond = (tile: string) => polygon(tile, square(edge + 0.0001, edge + 0.0002), 6);
    const { water } = normalizeMapLibreFeatures([pond('14/9000/4800'), pond('14/9001/4800')], origin);
    expect(water.map((area) => area.id)).toEqual(['maplibre:water:14/9001/4800:6:0']);
  });

  it('takes the edge a second polygon of the same water lies beyond for a seam, not a shore', () => {
    // A bay beside the lake, sharing its east edge, and a strait running north out of the
    // bay, laid over its northern half.
    const lakeAlone = polygon('14/9000/4800', square(edge - 0.004, edge - 0.002), 7);
    const bay = polygon('14/9000/4800', square(edge - 0.002, edge - 0.001), 8);
    const strait = polygon('14/9000/4800', square(edge - 0.0018, edge - 0.0012, 59.5290, 59.5305), 9);
    const { water } = normalizeMapLibreFeatures([lakeAlone, bay, strait], origin);
    const byId = (id: number) => water.find((area) => area.id === `maplibre:water:14/9000/4800:${id}:0`)!;
    const sharedX = byId(8).rings[0][0].x;
    // The lake's east edge and the bay's west edge are each other's: seams on both.
    const lakeRing = byId(7).rings[0];
    expect(byId(7).seams![0]!.slice(0, -1)).toEqual(lakeRing.slice(0, -1).map((a, index) => Math.abs(a.x - sharedX) < 1e-6 && Math.abs(lakeRing[index + 1].x - sharedX) < 1e-6));
    expect(byId(8).seams![0]!.filter(Boolean).length).toBeGreaterThanOrEqual(1);
    // The strait's south edge lies out in the bay; its north edge is a real shore.
    const strait9 = byId(9);
    const ring = strait9.rings[0];
    const southZ = Math.max(...ring.map((point) => point.z));
    const northZ = Math.min(...ring.map((point) => point.z));
    ring.slice(0, -1).forEach((a, index) => {
      const b = ring[index + 1];
      if (Math.abs(a.z - southZ) < 1e-6 && Math.abs(b.z - southZ) < 1e-6) expect(strait9.seams![0]![index]).toBe(true);
      if (Math.abs(a.z - northZ) < 1e-6 && Math.abs(b.z - northZ) < 1e-6) expect(strait9.seams![0]![index]).toBe(false);
    });
  });

  it('draws no ground for a protected area, which says nothing of what covers it', () => {
    const area = (id: number, kind: string) => ({ ...polygon('14/9000/4800', square(edge - 0.004, edge - 0.002), id, 'park'), properties: { class: kind } });
    const { parks } = normalizeMapLibreFeatures([area(11, 'protected_area'), area(12, 'nature_reserve'), area(13, 'national_park')], origin);
    expect(parks.map((park) => park.kind)).toEqual(['wood', 'park']);
  });

  it('keeps the OSM tag under a landcover class as its cover, where it says more', () => {
    const area = (id: number, properties: Record<string, unknown>) => ({
      ...polygon('14/9000/4800', square(edge - 0.004, edge - 0.002), id, 'landcover'),
      properties,
    });
    const { parks } = normalizeMapLibreFeatures([
      area(21, { class: 'grass', subclass: 'meadow' }),
      area(22, { class: 'grass', subclass: 'grass' }),
      area(23, { class: 'pitch' }),
      area(24, { class: 'rock', subclass: 'Bare_Rock' }),
    ], origin);
    expect(parks.map((park) => [park.kind, park.cover])).toEqual([
      ['grass', 'meadow'],
      ['grass', undefined],
      ['pitch', undefined],
      ['rock', 'bare_rock'],
    ]);
    // Nothing set where the map says no more than the class.
    expect('cover' in parks[1]).toBe(false);
  });

  it('joins the copies of a landuse polygon across a seam into one, overlapping nothing', () => {
    const park = (tile: string) => polygon(tile, square(edge - 0.002, edge + 0.002), 10, 'landcover');
    const { parks } = normalizeMapLibreFeatures([park('14/9000/4800'), park('14/9001/4800')], origin);
    // One polygon, not two flush copies over each other for the width of the tile buffer.
    expect(parks).toHaveLength(1);
    const ring = parks[0].rings[0];
    expect(Math.min(...ring.map((point) => point.x))).toBeLessThan(-100);
    expect(Math.max(...ring.map((point) => point.x))).toBeGreaterThan(100);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    // Its area is the square's once, not its overlap counted twice.
    const { parks: whole } = normalizeMapLibreFeatures([park('14/9000/4800')], origin);
    expect(polygonArea(ring)).toBeCloseTo(polygonArea(whole[0].rings[0]), 0);
  });

  it('cuts copies the tiles give ids of their own at their own tile edge, so the two meet', () => {
    // The tiles merge landuse of one class into polygons of their own: the next tile's copy
    // of a residential district is another feature, and cannot be joined.
    const west = polygon('14/9000/4800', square(edge - 0.002, edge + 0.002), 31, 'landuse');
    const east = polygon('14/9001/4800', square(edge - 0.002, edge + 0.002), 32, 'landuse');
    const { parks } = normalizeMapLibreFeatures([west, east], origin);
    expect(parks).toHaveLength(2);
    expect(Math.max(...parks[0].rings[0].map((point) => point.x))).toBeCloseTo(0, 3);
    expect(Math.min(...parks[1].rings[0].map((point) => point.x))).toBeCloseTo(0, 3);
  });

  it('cuts a landuse copy with no feature id at its own tile edge, so the two meet', () => {
    const park = (tile: string) => ({ ...polygon(tile, square(edge - 0.002, edge + 0.002), 10, 'landcover'), id: undefined });
    const { parks } = normalizeMapLibreFeatures([park('14/9000/4800'), park('14/9001/4800')], origin);
    expect(parks).toHaveLength(2);
    const [west, east] = parks;
    expect(Math.max(...west.rings[0].map((point) => point.x))).toBeCloseTo(0, 3);
    expect(Math.min(...east.rings[0].map((point) => point.x))).toBeCloseTo(0, 3);
  });
});

describe('ways across a tile seam', () => {
  // Tile 14/9000/4800's east edge, and a way across it that each tile carries a copy of
  // twenty metres past its own edge.
  const edge = ((9001 / 2 ** 14) * 360) - 180;
  const way = (tile: string) => ({
    layer: 'transportation',
    id: 77,
    tile,
    properties: { class: 'secondary' },
    geometry: { type: 'LineString' as const, coordinates: [[edge - 0.002, 59.3], [edge + 0.002, 59.3]] as Array<[number, number]> },
  });
  const origin = { lng: edge, lat: 59.3 };

  it('cuts each copy at its own tile edge, so the two meet end to end there', () => {
    const { roads } = normalizeMapLibreFeatures([way('14/9000/4800'), way('14/9001/4800')], origin);
    expect(roads).toHaveLength(2);
    const [west, east] = roads;
    // Each ends at the seam, which is x=0 at this origin, and they do not overlap.
    expect(Math.max(...west.points.map((point) => point.x))).toBeCloseTo(0, 3);
    expect(Math.min(...east.points.map((point) => point.x))).toBeCloseTo(0, 3);
    expect(Math.min(...west.points.map((point) => point.x))).toBeLessThan(-100);
    expect(Math.max(...east.points.map((point) => point.x))).toBeGreaterThan(100);
  });

  it('keeps the buffer on a side whose neighbour was not fetched: there is no other copy to meet', () => {
    const { roads } = normalizeMapLibreFeatures([way('14/9000/4800')], origin);
    expect(Math.max(...roads[0].points.map((point) => point.x))).toBeGreaterThan(100);
  });

  it('cuts a way that leaves its tile and comes back into two, the first keeping its id', () => {
    const wandering = {
      ...way('14/9000/4800'),
      geometry: {
        type: 'LineString' as const,
        coordinates: [[edge - 0.002, 59.3], [edge + 0.001, 59.3001], [edge - 0.002, 59.3002]] as Array<[number, number]>,
      },
    };
    const { roads } = normalizeMapLibreFeatures([wandering, way('14/9001/4800')], origin);
    const pieces = roads.filter((road) => road.id.includes('14/9000/4800'));
    expect(pieces).toHaveLength(2);
    expect(pieces[0].id).toBe('maplibre:transportation:14/9000/4800:77:0');
    expect(pieces[1].id).toBe('maplibre:transportation:14/9000/4800:77:0:1');
  });
});

describe('buildings across a tile seam', () => {
  const box = (west: number, south: number, size: number): [number, number][][] => [[
    [west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south],
  ]];

  it('draws one building where two tiles carry it under different feature ids', () => {
    // A z14 tile numbers the buildings it merges into a MultiPolygon itself, so the
    // neighbour's copy of the same house arrives under another id: the id-matched seam
    // check misses it, and the footprint check behind it does not.
    const data = normalizeMapLibreFeatures([
      { layer: 'building', id: 45496940, tile: '14/9019/4820', properties: { render_height: 5 }, geometry: { type: 'Polygon', coordinates: box(18.1, 59.3, 0.0002) } },
      { layer: 'building', id: 30833710, tile: '14/9018/4820', properties: { render_height: 5 }, geometry: { type: 'Polygon', coordinates: box(18.1, 59.3, 0.00019) } },
    ], { lng: 18.1, lat: 59.3 });
    expect(data.buildings).toHaveLength(1);
    expect(data.buildings[0].id).toContain('45496940');
  });
});

describe('parts of town', () => {
  const place = (tile: string, name: string, kind: string, lng: number) => ({
    layer: 'place', id: tile, tile, properties: { name, class: kind }, geometry: { type: 'Point' as const, coordinates: [lng, 59.3] as [number, number] },
  });

  it('takes each once, however many tiles carry it, and an island apart from the suburb of its name', () => {
    const { districts, labels } = normalizeMapLibreFeatures([
      place('14/9000/4800', 'Södermalm', 'suburb', 18.1), place('14/9001/4800', 'Södermalm', 'suburb', 18.1),
      place('14/9002/4800', 'Södermalm', 'island', 18.11),
    ], { lng: 18.1, lat: 59.3 });
    expect(districts?.map(({ text, detail }) => [text, detail])).toEqual([['Södermalm', 'suburb'], ['Södermalm', 'island']]);
    // Not something to hang a tag over or drive a bus along.
    expect(labels).toEqual([]);
  });
});

describe('mapped heights', () => {
  const peak = (id: number, tile: string, properties: Record<string, unknown>, lng = 18.1) => ({
    layer: 'mountain_peak', id, tile, properties, geometry: { type: 'Point' as const, coordinates: [lng, 59.3] as [number, number] },
  });

  it('takes the peaks with a height tag, once each across a tile seam', () => {
    const { heights } = normalizeMapLibreFeatures([
      peak(1, '14/9000/4800', { ele: 53, name: 'Skinnarviksberget' }),
      peak(1, '14/9001/4800', { ele: 53, name: 'Skinnarviksberget' }, 18.10001),
      peak(2, '14/9000/4800', { name: 'No height' }, 18.11),
      peak(3, '14/9000/4800', { ele: null }, 18.12),
      peak(4, '14/9000/4800', { ele: 41 }, 18.13),
    ], { lng: 18.1, lat: 59.3 });
    expect(heights?.map(({ ele, name }) => [ele, name])).toEqual([[53, 'Skinnarviksberget'], [41, undefined]]);
    expect(heights?.[0].point.x).toBeCloseTo(0, 5);
  });

  it('says nothing of heights where the map has none', () => {
    expect(normalizeMapLibreFeatures([peak(1, '14/9000/4800', {})], { lng: 18.1, lat: 59.3 })).not.toHaveProperty('heights');
  });
});

describe('places', () => {
  const point = (id: number, properties: Record<string, unknown>, lng = 18.1, lat = 59.3) => ({
    layer: 'poi', id, tile: '14/9000/4800', properties,
    geometry: { type: 'Point' as const, coordinates: [lng, lat] as [number, number] },
  });

  it('takes a filling station from the POIs, and not a charging station filed with it', () => {
    const { objects } = normalizeMapLibreFeatures([
      point(1, { class: 'fuel', subclass: 'fuel', name: 'Bensin' }),
      point(2, { class: 'fuel', subclass: 'charging_station' }),
    ], { lng: 18.1, lat: 59.3 });
    expect(objects.filter((object) => object.kind === 'fuel').map((object) => object.properties.name)).toEqual(['Bensin']);
  });

  it('plans a station on the shop it stands in, and marks the shop as its', () => {
    // A 12 x 8m shop 30m north of an east-west primary road.
    const metre = 1 / 111_320;
    const lngMetre = metre / Math.cos((59.3 * Math.PI) / 180);
    const shop: [number, number][] = [[-6, 26], [6, 26], [6, 34], [-6, 34], [-6, 26]]
      .map(([x, z]) => [18.1 + x * lngMetre, 59.3 + z * metre]);
    const data = normalizeMapLibreFeatures([
      { layer: 'building', id: 9, tile: '14/9000/4800', properties: { render_height: 5 }, geometry: { type: 'Polygon', coordinates: [shop] } },
      {
        layer: 'transportation', id: 10, tile: '14/9000/4800', properties: { class: 'primary' },
        geometry: { type: 'LineString', coordinates: [[18.1 - 300 * lngMetre, 59.3], [18.1 + 300 * lngMetre, 59.3]] },
      },
      point(1, { class: 'fuel', subclass: 'fuel', name: 'Bensin' }, 18.1, 59.3 + 30 * metre),
    ], { lng: 18.1, lat: 59.3 });
    expect(data.places).toHaveLength(1);
    expect(data.places![0]).toMatchObject({ kind: 'fuel', name: 'Bensin' });
    expect(data.buildings.find((building) => building.id === data.places![0].buildingId)?.place).toBe(data.places![0].id);
  });
});

describe('OSM2World tile extraction', () => {
  const origin = { lng: 18.1, lat: 59.3 };
  const metre = 1 / 111_320;
  const lngMetre = metre / Math.cos((origin.lat * Math.PI) / 180);

  it('extracts waterways and skips underground culvert tunnels', () => {
    const data = normalizeMapLibreFeatures([
      {
        layer: 'waterway', id: 1, tile: '14/9000/4800',
        properties: { class: 'canal', intermittent: 0 },
        geometry: { type: 'LineString', coordinates: [[18.1, 59.3], [18.1006, 59.3]] },
      },
      {
        layer: 'waterway', id: 2, tile: '14/9000/4800',
        properties: { class: 'stream', brunnel: 'tunnel' },
        geometry: { type: 'LineString', coordinates: [[18.1, 59.3002], [18.1006, 59.3002]] },
      },
      {
        layer: 'waterway', id: 3, tile: '14/9000/4800',
        properties: { class: 'stream', intermittent: 1 },
        geometry: { type: 'LineString', coordinates: [[18.1, 59.3004], [18.1006, 59.3004]] },
      },
    ], origin);
    expect(data.waterways).toHaveLength(2);
    expect(data.waterways![0]).toMatchObject({ kind: 'canal', width: 7 });
    expect(data.waterways![1]).toMatchObject({ kind: 'stream', intermittent: true });
  });

  it('preserves road surface tags and building min_height / render_min_height', () => {
    const rect: [number, number][] = [[0, 0], [10, 0], [10, 8], [0, 8], [0, 0]]
      .map(([x, z]) => [origin.lng + x * lngMetre, origin.lat + z * metre]);
    const data = normalizeMapLibreFeatures([
      {
        layer: 'transportation', id: 1, tile: '14/9000/4800',
        properties: { class: 'minor', surface: 'Cobblestone' },
        geometry: { type: 'LineString', coordinates: [[18.1, 59.3], [18.1004, 59.3]] },
      },
      {
        layer: 'building', id: 2, tile: '14/9000/4800',
        properties: { render_height: 18, render_min_height: 6 },
        geometry: { type: 'Polygon', coordinates: [rect] },
      },
      {
        layer: 'building', id: 3, tile: '14/9000/4800',
        properties: { render_height: 10, render_min_height: 12 },
        geometry: { type: 'Polygon', coordinates: [rect.map(([lng, lat]) => [lng + 20 * lngMetre, lat])] },
      },
    ], origin);
    expect(data.roads[0].surface).toBe('cobblestone');
    expect(data.buildings.find((b) => b.id.includes(':2:'))?.minHeight).toBe(6);
    // Invalid minHeight >= height is discarded.
    expect(data.buildings.find((b) => b.id.includes(':3:'))?.minHeight).toBeUndefined();
  });

  it('extracts outdoor POIs, skips indoor ones, deduplicates across tile seams, and marks church footprints', () => {
    const churchRing: [number, number][] = [[-8, -8], [8, -8], [8, 8], [-8, 8], [-8, -8]]
      .map(([x, z]) => [origin.lng + x * lngMetre, origin.lat + z * metre]);
    const data = normalizeMapLibreFeatures([
      {
        layer: 'building', id: 10, tile: '14/9000/4800',
        properties: { render_height: 14 },
        geometry: { type: 'Polygon', coordinates: [churchRing] },
      },
      {
        layer: 'poi', id: 11, tile: '14/9000/4800',
        properties: { class: 'place_of_worship', subclass: 'christian' },
        geometry: { type: 'Point', coordinates: [origin.lng, origin.lat] },
      },
      {
        layer: 'poi', id: 12, tile: '14/9000/4800',
        properties: { class: 'barrier', subclass: 'bollard' },
        geometry: { type: 'Point', coordinates: [origin.lng + 20 * lngMetre, origin.lat] },
      },
      // Duplicate bollard from neighbour tile buffer at same coordinates:
      {
        layer: 'poi', id: 12, tile: '14/9001/4800',
        properties: { class: 'barrier', subclass: 'bollard' },
        geometry: { type: 'Point', coordinates: [origin.lng + 20 * lngMetre, origin.lat] },
      },
      // Indoor POI must be ignored:
      {
        layer: 'poi', id: 13, tile: '14/9000/4800',
        properties: { class: 'amenity', subclass: 'bench', indoor: 1 },
        geometry: { type: 'Point', coordinates: [origin.lng + 25 * lngMetre, origin.lat] },
      },
    ], origin);
    expect(data.objects.filter((o) => o.kind === 'bollard')).toHaveLength(1);
    expect(data.objects.filter((o) => o.kind === 'bench')).toHaveLength(0);
    expect(data.buildings[0].properties.building).toBe('church');
  });
});

describe('names', () => {
  const origin = { lng: 18.1, lat: 59.3 };
  const point = (id: number, properties: Record<string, unknown>) => ({
    layer: 'poi', id, tile: '14/9000/4800', properties, geometry: { type: 'Point' as const, coordinates: [18.1, 59.3] as [number, number] },
  });

  it('strings a street\'s name along it, each with the way the street runs', () => {
    const { names, labels } = normalizeMapLibreFeatures([{
      layer: 'transportation_name', id: 1, tile: '14/9000/4800', properties: { name: 'Götgatan', class: 'tertiary' },
      // About 285 m due east.
      geometry: { type: 'LineString', coordinates: [[18.1, 59.3], [18.105, 59.3]] },
    }], origin);
    expect(names?.map(({ text }) => text)).toEqual(['Götgatan', 'Götgatan', 'Götgatan', 'Götgatan']);
    expect(Math.abs(names?.[0].along?.x ?? 0)).toBeCloseTo(1, 3);
    expect(labels).toHaveLength(0);
  });

  it('keeps every place past the cap on the labels, but not what stands out of doors', () => {
    const shops = Array.from({ length: 600 }, (_, index) => point(index, { name: `Shop ${index}`, class: 'shop' }));
    const { names, labels } = normalizeMapLibreFeatures([...shops, point(700, { name: 'Medborgarplatsen', class: 'bus' })], origin);
    expect(labels).toHaveLength(500);
    expect(names).toHaveLength(600);
  });
});
