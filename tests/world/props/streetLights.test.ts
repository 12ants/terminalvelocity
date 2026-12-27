import { describe, expect, it } from 'vitest';
import {
  LAMP_MIN_SEPARATION,
  LAMP_SHAPES,
  LAMP_SPACING,
  STREET_LAMP_SPACING,
  generateStreetLights,
  generateStreetLightsJob,
  lampLensPosition,
} from '@/world/props/streetLights';
import { keepNearest } from '@/world/placementBudget';
import { pointInRing } from '@/world/geo';
import { PavementOccupancy } from '@/world/props/pavementOccupancy';
import type { TreePlacement } from '@/world/terrain/vegetation';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

describe('generateStreetLights', () => {
  it('places posts at a fixed spacing along a straight road, alternating sides of the centerline', () => {
    const road: WorldRoad = {
      id: 'road', kind: 'residential', width: 8,
      points: [{ x: 0, z: 0 }, { x: 100, z: 0 }],
    };
    const lights = generateStreetLights([road]);

    // A 100m road placed every LAMP_SPACING meters starting at 0.
    const expectedCount = Math.floor(100 / LAMP_SPACING) + 1;
    expect(lights).toHaveLength(expectedCount);
    for (const [index, lamp] of lights.entries()) {
      expect(lamp.x).toBeCloseTo(index * LAMP_SPACING);
      expect(lamp.z).not.toBeCloseTo(0);
    }
    // Alternates left/right of the road centerline.
    expect(Math.sign(lights[0].z)).not.toBe(Math.sign(lights[1].z));
    // Offset clears the paved width (half of 8 = 4) plus a setback margin.
    for (const lamp of lights) expect(Math.abs(lamp.z)).toBeGreaterThan(4);
  });

  it('lights a street more sparsely at the spacing the game asks for', () => {
    const road: WorldRoad = {
      id: 'road', kind: 'residential', width: 8,
      points: [{ x: 0, z: 0 }, { x: STREET_LAMP_SPACING * 3, z: 0 }],
    };
    const lights = generateStreetLights([road], [], { spacing: STREET_LAMP_SPACING });
    expect(STREET_LAMP_SPACING).toBeGreaterThan(LAMP_SPACING);
    expect(lights.map((lamp) => Math.round(lamp.x))).toEqual([0, STREET_LAMP_SPACING, STREET_LAMP_SPACING * 2, STREET_LAMP_SPACING * 3]);
  });

  it('faces every post toward the carriageway it stands beside, verge or deck', () => {
    const road: WorldRoad = {
      id: 'road', kind: 'residential', width: 8,
      points: [{ x: 0, z: 0 }, { x: 0, z: 200 }],
    };
    const bridge: WorldRoad = { ...road, id: 'span', structure: 'bridge', layer: 1 };
    for (const lights of [generateStreetLights([road]), generateStreetLights([bridge], [], { deckHeightAlong: () => 6 })]) {
      expect(lights.length).toBeGreaterThan(1);
      for (const lamp of lights) {
        // The road runs along z at x=0: the facing points back across the offset at it.
        const towardCentre = -Math.sign(lamp.x);
        expect(Math.sign(Math.sin(lamp.facing))).toBe(towardCentre);
        expect(Math.abs(Math.cos(lamp.facing))).toBeLessThan(1e-9);
      }
    }
  });

  it('hangs arm lamps over main roads, plants lanterns on side streets and parapet posts on decks', () => {
    const along = (kind: string): WorldRoad => ({
      id: kind, kind, width: 8, points: [{ x: 0, z: 0 }, { x: 0, z: 200 }],
    });
    for (const kind of ['primary', 'secondary', 'trunk']) {
      const lights = generateStreetLights([along(kind)]);
      expect(lights.length).toBeGreaterThan(1);
      for (const lamp of lights) {
        expect(lamp.style).toBe('arm');
        // The lens hangs out over the lane: nearer the centreline than the column.
        const lens = lampLensPosition(lamp);
        expect(Math.abs(lens.x)).toBeCloseTo(Math.abs(lamp.x) - LAMP_SHAPES.arm.outreach);
        expect(Math.abs(lens.x)).toBeLessThan(4);
        expect(lens.y).toBeGreaterThan(lamp.y + LAMP_SHAPES.post.poleHeight);
      }
    }
    for (const kind of ['residential', 'tertiary', 'service', 'minor']) {
      for (const lamp of generateStreetLights([along(kind)])) {
        expect(lamp.style).toBe('post');
        // A lantern's lens sits on its own column.
        const lens = lampLensPosition(lamp);
        expect([lens.x, lens.z]).toEqual([lamp.x, lamp.z]);
      }
    }
    const bridge: WorldRoad = { ...along('primary'), id: 'span', structure: 'bridge', layer: 1 };
    const deckLamps = generateStreetLights([bridge], [], { deckHeightAlong: () => 6 });
    expect(deckLamps.length).toBeGreaterThan(1);
    for (const lamp of deckLamps) {
      expect([lamp.style, lamp.onDeck]).toEqual(['deck', true]);
      expect(lampLensPosition(lamp).y).toBeLessThan(6 + LAMP_SHAPES.post.poleHeight);
    }
  });

  it('leaves the decks, and the verge beside a railing, to the lamps in the railings', () => {
    const road: WorldRoad = { id: 'ramp', kind: 'secondary', width: 10, points: [{ x: 0, z: 0 }, { x: 300, z: 0 }] };
    const lights = generateStreetLights([road], [], { railedAt: (x) => x < 150 });
    expect(lights.length).toBeGreaterThan(1);
    for (const lamp of lights) expect(lamp.x).toBeGreaterThanOrEqual(150);
    const bridge: WorldRoad = { ...road, structure: 'bridge', layer: 1 };
    expect(generateStreetLights([bridge], [], { deckHeightAlong: () => 6, railedAt: () => false })).toEqual([]);
  });

  it('skips pedestrian-scale ways (paths/footways/cycleways)', () => {
    const path: WorldRoad = {
      id: 'path', kind: 'footway', width: 2,
      points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    };
    expect(generateStreetLights([path])).toHaveLength(0);
  });

  it('rejects a post whose spot reaches into a building footprint', () => {
    const road: WorldRoad = { id: 'road', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    const first = generateStreetLights([road])[0];
    const reaching: WorldBuilding = {
      id: 'blocker', height: 6, properties: {},
      rings: [[
        { x: first.x - 3, z: first.z - 3 }, { x: first.x + 3, z: first.z - 3 },
        { x: first.x + 3, z: first.z + 3 }, { x: first.x - 3, z: first.z + 3 },
      ]],
    };
    const lights = generateStreetLights([road], [reaching]);
    expect(lights.some((lamp) => lamp.x === first.x && lamp.z === first.z)).toBe(false);
    expect(generateStreetLights([road]).some((lamp) => lamp.x === first.x && lamp.z === first.z)).toBe(true);
  });

  it('stands a post on the surface under it rather than at y=0', () => {
    const road: WorldRoad = { id: 'road', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    const flat = generateStreetLights([road]);
    for (const lamp of flat) expect(lamp.y).toBe(0);

    // A landuse mound under the verge: the post is planted on top of it, not buried in it.
    const mounded = generateStreetLights([road], [], { groundHeightAt: () => 1.1 });
    expect(mounded).toHaveLength(flat.length);
    for (const lamp of mounded) expect(lamp.y).toBeCloseTo(1.1);
    // The mound moves nothing horizontally — this is a height, not a placement rule.
    expect(mounded.map((lamp) => [lamp.x, lamp.z])).toEqual(flat.map((lamp) => [lamp.x, lamp.z]));
  });

  it('mounts a post on a bridge deck, inboard of the paved edge and at the deck\'s own height', () => {
    const road: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    };
    const lights = generateStreetLights([road], [], {
      groundHeightAt: () => 0,
      deckHeightAlong: () => 6,
    });
    expect(lights.length).toBeGreaterThan(0);
    for (const lamp of lights) {
      expect(lamp.onDeck).toBe(true);
      // On the deck, not floating off its side where a street verge would be...
      expect(Math.abs(lamp.z)).toBeLessThan(road.width / 2);
      expect(Math.abs(lamp.z)).toBeGreaterThan(1);
      // ...and standing on it rather than on the water underneath.
      expect(lamp.y).toBe(6);
    }
  });

  it('stands a deck post out on the sidewalk past the carriageway where a footway is part of the deck', () => {
    // A footway joined to the deck's south side (z < -5): its sidewalk a kerb over the deck.
    const road: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    };
    const lights = generateStreetLights([road], [], {
      groundHeightAt: () => 0,
      deckHeightAlong: () => 6,
      deckSidewalkAt: (_x, z, deck) => (z < -5 && z > -9 ? deck + 0.1 : null),
    });
    const south = lights.filter((lamp) => lamp.z < 0);
    const north = lights.filter((lamp) => lamp.z > 0);
    expect(south.length).toBeGreaterThan(0);
    expect(north.length).toBeGreaterThan(0);
    for (const lamp of south) {
      // Past the carriageway's edge, on the sidewalk, at its height.
      expect(lamp.z).toBeLessThan(-5);
      expect(lamp.y).toBeCloseTo(6.1, 6);
      expect(lamp.onDeck).toBe(true);
    }
    // The other side has none out there: in from the edge, on the deck, as before.
    for (const lamp of north) {
      expect(lamp.z).toBeLessThan(5);
      expect(lamp.y).toBe(6);
    }
  });

  it('stands a deck post on the deck where it stands, on a deck that falls across its width', () => {
    // A deck lying across a bank, its +offset kerb (+z for a road running along +x) 40cm
    // above the other. At the centreline's height a post floated over the low side and was
    // buried in the high one.
    const road: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    };
    const lights = generateStreetLights([road], [], {
      groundHeightAt: () => 0,
      deckHeightAlong: (_road, _along, across) => 6 + across * 0.2,
    });
    expect(new Set(lights.map((lamp) => Math.sign(lamp.z)))).toEqual(new Set([1, -1]));
    for (const lamp of lights) expect(lamp.y).toBeCloseTo(6 + (lamp.z / (road.width / 2)) * 0.2, 6);
  });

  it('keeps deck posts even where the deck itself is the only pavement around', () => {
    // isPavementClear rejects any point on a carriageway, which is exactly where a deck
    // post has to be — the check is skipped there rather than silently dropping every
    // lamp on every bridge.
    const road: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    };
    const onDeck = generateStreetLights([road], [], { deckHeightAlong: () => 6 });
    expect(onDeck.length).toBeGreaterThan(0);
    // An untagged road whose profile only rides over a landuse border is not a deck: the
    // lift alone has to clear DECK_LAMP_MIN_LIFT before a ground road counts as one.
    const riding: WorldRoad = { ...road, id: 'riding', structure: 'ground', layer: 0 };
    const atGrade = generateStreetLights([riding], [], { deckHeightAlong: () => 0.17 });
    expect(atGrade.length).toBeGreaterThan(0);
    expect(atGrade.every((lamp) => !lamp.onDeck)).toBe(true);
  });

  it('treats a short, barely lifted bridge as a deck rather than lighting the water beside it', () => {
    // A short span is lifted only a little (its lift is capped by its own length), which
    // is under the deck threshold, and its lamps went outboard, over whatever it crosses.
    const span: WorldRoad = {
      id: 'span', kind: 'residential', width: 8, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 40, z: 0 }],
    };
    const lifted = generateStreetLights([span], [], { deckHeightAlong: () => 1.2 });
    expect(lifted.length).toBeGreaterThan(0);
    for (const lamp of lifted) {
      expect(lamp.onDeck).toBe(true);
      expect(Math.abs(lamp.z)).toBeLessThan(span.width / 2);
      expect(lamp.y).toBeCloseTo(1.2);
    }
    // With no profile at all the deck is wherever the ground is.
    const flat = generateStreetLights([span], [], { groundHeightAt: () => 0.4 });
    expect(flat.length).toBeGreaterThan(0);
    for (const lamp of flat) {
      expect(lamp.onDeck).toBe(true);
      expect(Math.abs(lamp.z)).toBeLessThan(span.width / 2);
      expect(lamp.y).toBeCloseTo(0.4);
    }
  });

  it('stands behind a pavement the map draws as its own way, not on it', () => {
    // A street with a 2m footway along each kerb, right where a post's setback falls: no
    // step along the kerb gets off it, and every post was left out.
    const street: WorldRoad = { id: 'street', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 400, z: 0 }] };
    const pavements: WorldRoad[] = [5.2, -5.2].map((z, index) => ({
      id: `pavement-${index}`, kind: 'footway', width: 2, points: [{ x: -20, z }, { x: 420, z }],
    }));
    const bare = generateStreetLights([street]);
    const lights = generateStreetLights([street, ...pavements]);
    expect(lights).toHaveLength(bare.length);
    for (const lamp of lights) {
      // Off the footway (its edge at 6.2m), by the same measure as off any other road: the
      // post's centre, its base plate's edge allowed onto the paving's.
      expect(Math.abs(lamp.z)).toBeGreaterThan(6.2);
      expect(Math.abs(lamp.z)).toBeLessThan(4 + 1.4 + 2.7 + 1e-6);
    }
    expect(lights.map((lamp) => Math.sign(lamp.z))).toEqual(bare.map((lamp) => Math.sign(lamp.z)));
  });

  it('steps back behind a pavement, never over a building to the yard behind it', () => {
    // A garage row along one kerb, 2.7m deep: the spots behind it are clear, and a post that
    // stepped back over it stood in the yard facing its back wall. The far kerb is open.
    const street: WorldRoad = { id: 'street', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 400, z: 0 }] };
    const garages: WorldBuilding = {
      id: 'garages', height: 3, properties: {},
      rings: [[{ x: -20, z: 4.6 }, { x: 420, z: 4.6 }, { x: 420, z: 7.3 }, { x: -20, z: 7.3 }]],
    };
    const lights = generateStreetLights([street], [garages]);
    expect(lights).toHaveLength(generateStreetLights([street]).length);
    for (const lamp of lights) expect(lamp.z).toBeLessThan(0);
  });

  it('lights a dual carriageway from its outer kerbs, not its other carriageway', () => {
    // Two one-way ways 8m apart, each 7m wide: the inner kerb of each is the other.
    const north: WorldRoad = { id: 'north', kind: 'secondary', width: 7, points: [{ x: 0, z: 4 }, { x: 400, z: 4 }] };
    const south: WorldRoad = { id: 'south', kind: 'secondary', width: 7, points: [{ x: 400, z: -4 }, { x: 0, z: -4 }] };
    const alone = generateStreetLights([north]).length;
    const lights = generateStreetLights([north, south]);
    for (const lamp of lights) expect(Math.abs(lamp.z)).toBeGreaterThan(7.5);
    // Every post due stands, the inner ones across on the outer kerb, so neither way's
    // outer kerb loses its rhythm to every other post.
    expect(lights.filter((lamp) => lamp.z > 0)).toHaveLength(alone);
    expect(lights.filter((lamp) => lamp.z < 0)).toHaveLength(alone);
  });

  it('leaves a post out where neither kerb nor anywhere behind them has room', () => {
    // A street between two walls of building: nowhere to stand on either side.
    const lane: WorldRoad = { id: 'lane', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 200, z: 0 }] };
    const walls: WorldBuilding[] = [1, -1].map((side, index) => ({
      id: `wall-${index}`, height: 12, properties: {},
      rings: [[{ x: -50, z: 4.2 * side }, { x: 250, z: 4.2 * side }, { x: 250, z: 40 * side }, { x: -50, z: 40 * side }]],
    }));
    expect(generateStreetLights([lane], walls)).toHaveLength(0);
  });

  it('keeps a verge lamp out of water beside the road, and out of nothing else', () => {
    const road: WorldRoad = { id: 'shore', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 400, z: 0 }] };
    // The lake starts a metre past the kerb on the +z side.
    const lake: WorldArea = {
      id: 'lake', kind: 'water',
      rings: [[{ x: -50, z: 5 }, { x: 450, z: 5 }, { x: 450, z: 200 }, { x: -50, z: 200 }]],
    };
    const dry = generateStreetLights([road]);
    const wet = generateStreetLights([road], [], { water: [lake] });
    expect(dry.some((lamp) => lamp.z > 0)).toBe(true);
    for (const lamp of wet) expect(pointInRing(lamp, lake.rings[0])).toBe(false);
    // The dry kerb's own posts are untouched, and each of the lake side's crossed to it at
    // the point it was due, facing the road from there, rather than leave that stretch dark.
    expect(wet).toEqual(expect.arrayContaining(dry.filter((lamp) => lamp.z < 0)));
    expect(wet).toHaveLength(dry.length);
    for (const lamp of wet) {
      expect(lamp.z).toBeLessThan(0);
      expect(Math.cos(lamp.facing)).toBeCloseTo(1, 6);
    }
    const crossed = dry.filter((lamp) => lamp.z > 0).map((lamp) => lamp.x);
    for (const x of crossed) expect(wet.some((lamp) => Math.abs(lamp.x - x) < 1e-6)).toBe(true);
  });

  it('does not hoist a lamp onto a deck that merely passes overhead', () => {
    // The street under a viaduct has its own profile only where it is genuinely lifted;
    // asking per road (rather than per point) is what keeps its verge lamps on the ground.
    const under: WorldRoad = { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    const lights = generateStreetLights([under], [], {
      groundHeightAt: () => 0,
      deckHeightAlong: (road) => (road.id === 'under' ? null : 6),
    });
    expect(lights.length).toBeGreaterThan(0);
    for (const lamp of lights) {
      expect(lamp.onDeck).toBe(false);
      expect(lamp.y).toBe(0);
      expect(Math.abs(lamp.z)).toBeGreaterThan(4);
    }
  });

  it('reads the deck height at the lamp\'s own distance along the road, not at the road\'s start', () => {
    const span: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    };
    // A ramp climbing at a constant rate: each post should be higher than the last.
    const lights = generateStreetLights([span], [], { deckHeightAlong: (_road, along) => 2 + along * 0.03 });
    expect(lights.length).toBeGreaterThan(2);
    for (let index = 1; index < lights.length; index += 1) {
      expect(lights[index].y).toBeGreaterThan(lights[index - 1].y);
    }
    // A bridge's first post is half a spacing in, not on its first vertex.
    expect(lights[0].y).toBeCloseTo(2 + (LAMP_SPACING / 2) * 0.03);
    expect(lights[1].y).toBeCloseTo(2 + (LAMP_SPACING * 1.5) * 0.03);
  });

  it('lights no pier, which is a boardwalk over the water rather than a street', () => {
    const pier: WorldRoad = { id: 'pier', kind: 'pier', width: 3, points: [{ x: 0, z: 0 }, { x: 200, z: 0 }] };
    expect(generateStreetLights([pier])).toEqual([]);
  });

  it('puts no post in the running lane of a culvert the ground ways already light', () => {
    // OSM maps every stream crossing as its own short bridge way; a post on its first
    // vertex stood inside a narrow street's lane, beside the ground way's own end post.
    const culvert: WorldRoad = {
      id: 'culvert', kind: 'minor', width: 6, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 18, z: 0 }],
    };
    expect(generateStreetLights([culvert], [], { deckHeightAlong: () => 0.6 })).toEqual([]);
  });

  it('is deterministic for the same input', () => {
    const road: WorldRoad = {
      id: 'road', kind: 'primary', width: 10,
      points: [{ x: -30, z: 12 }, { x: 40, z: -18 }, { x: 90, z: 5 }],
    };
    expect(generateStreetLights([road])).toEqual(generateStreetLights([road]));
  });

  it('carries lamps continuously across a multi-segment road without resetting at each vertex', () => {
    const road: WorldRoad = {
      id: 'bend', kind: 'residential', width: 6,
      points: [{ x: 0, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 50 }],
    };
    const lights = generateStreetLights([road]);
    // Total path length is 100m; spacing should hold across the corner, not restart.
    expect(lights.length).toBe(Math.floor(100 / LAMP_SPACING) + 1);
  });

  it('ignores degenerate roads', () => {
    expect(generateStreetLights([{ id: 'a', kind: 'residential', width: 6, points: [{ x: 0, z: 0 }] }])).toHaveLength(0);
    expect(generateStreetLights([{ id: 'b', kind: 'residential', width: 6, points: [] }])).toHaveLength(0);
  });
});

describe('generateStreetLightsJob', () => {
  /** A grid of 100m blocks, `lines` streets each way, every block face its own way. */
  function blockGrid(lines: number): WorldRoad[] {
    const roads: WorldRoad[] = [];
    for (let line = 0; line < lines; line += 1) {
      for (let block = 0; block < lines - 1; block += 1) {
        roads.push({
          id: `h${line}:${block}`, kind: 'minor', width: 6,
          points: [{ x: block * 100, z: line * 100 }, { x: block * 100 + 100, z: line * 100 }],
        });
        roads.push({
          id: `v${line}:${block}`, kind: 'minor', width: 6,
          points: [{ x: line * 100, z: block * 100 }, { x: line * 100, z: block * 100 + 100 }],
        });
      }
    }
    return roads;
  }

  function drain<T>(job: Generator<void, T, void>): { value: T; steps: number; worstMs: number } {
    let steps = 0;
    let worstMs = 0;
    for (;;) {
      const started = performance.now();
      const step = job.next();
      worstMs = Math.max(worstMs, performance.now() - started);
      if (step.done) return { value: step.value, steps, worstMs };
      steps += 1;
    }
  }

  it('hands the frame back while walking a district, and places exactly what the eager walk does', () => {
    const roads = blockGrid(6);
    expect(roads.length).toBeGreaterThanOrEqual(50);
    const sliced = drain(generateStreetLightsJob(roads));
    expect(sliced.steps).toBeGreaterThan(1);
    expect(sliced.value).toEqual(generateStreetLights(roads));
  });

  it('keeps every slice of a 400-road walk short', () => {
    const roads = blockGrid(15);
    expect(roads.length).toBeGreaterThanOrEqual(400);
    const buildings: WorldBuilding[] = [];
    for (let x = 0; x < 1400; x += 100) {
      for (let z = 0; z < 1400; z += 100) {
        buildings.push({
          id: `b${x}:${z}`, height: 12, properties: {},
          rings: [[{ x: x + 20, z: z + 20 }, { x: x + 80, z: z + 20 }, { x: x + 80, z: z + 80 }, { x: x + 20, z: z + 80 }]],
        });
      }
    }
    const { worstMs, steps, value } = drain(generateStreetLightsJob(roads, buildings));
    expect(value.length).toBeGreaterThan(0);
    // A pause every few dozen roads at most, however the clock behaves on this machine...
    expect(steps).toBeGreaterThanOrEqual(roads.length / 32);
    // ...and generously short slices: an order of magnitude over what one costs, far
    // under the tens of milliseconds the eager walk took as one block on a real snapshot.
    expect(worstMs).toBeLessThan(40);
  });

  it('caps to the lamps nearest the player, whichever road the walk reached first', () => {
    // The far road is listed first: a plain slice kept its lamps and none of the near one's.
    const far: WorldRoad = { id: 'far', kind: 'minor', width: 6, points: [{ x: 0, z: 600 }, { x: 600, z: 600 }] };
    const near: WorldRoad = { id: 'near', kind: 'minor', width: 6, points: [{ x: 0, z: 0 }, { x: 600, z: 0 }] };
    const lights = generateStreetLights([far, near]);
    const anchor = { x: 0, z: 0 };
    const kept = keepNearest(lights, anchor, 8);
    expect(kept).toHaveLength(8);
    const distance = (lamp: { x: number; z: number }) => Math.hypot(lamp.x - anchor.x, lamp.z - anchor.z);
    const dropped = lights.filter((lamp) => !kept.includes(lamp));
    const furthestKept = Math.max(...kept.map(distance));
    for (const lamp of dropped) expect(distance(lamp)).toBeGreaterThanOrEqual(furthestKept);
    expect(kept.every((lamp) => Math.abs(lamp.z) < 50)).toBe(true);
  });
});

describe('generateStreetLights with what already stands beside the road', () => {
  // Posts at x = 0, 45, 90, 135, 180, alternating z = +5.4 and -5.4.
  const street: WorldRoad = { id: 'street', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 200, z: 0 }] };
  const tree = (x: number, z: number, radius: number, height = 7): TreePlacement => ({
    x, z, y: 0, kind: 'broadleaf', height, radius, yaw: 0, tint: 0,
  });
  const withTrees = (...trees: TreePlacement[]) => {
    const occupancy = new PavementOccupancy();
    for (const placed of trees) occupancy.occupyTree(placed);
    return generateStreetLights([street], [], { occupancy });
  };
  const xs = (lights: { x: number }[]) => lights.map((lamp) => Math.round(lamp.x * 10) / 10);

  it('moves a post off a trunk standing where it was due, and keeps the rhythm', () => {
    expect(xs(generateStreetLights([street]))).toEqual([0, 45, 90, 135, 180]);
    const lights = withTrees(tree(90, 5.4, 0.5, 6));
    expect(xs(lights)).toEqual([0, 45, 91.5, 135, 180]);
    expect(lights[2].z).toBeCloseTo(5.4, 9);
  });

  it('moves a post out of a shelter in its way', () => {
    const occupancy = new PavementOccupancy();
    occupancy.occupy(90, 5.4, 2, 'shelter');
    expect(xs(generateStreetLights([street], [], { occupancy }))).toEqual([0, 45, 93, 135, 180]);
  });

  it('takes a gap between the crowns over a post rather than putting its head in the leaves', () => {
    // A crown 2.5m across centred 2m back along the kerb: the post due at x=90 would stand
    // with its lantern in it, and a step further on it is clear.
    expect(xs(withTrees(tree(88, 5.4, 2.5)))).toEqual([0, 45, 91.5, 135, 180]);
  });

  it('still lights a street that is under a canopy wherever the post could move', () => {
    // One wide crown over every spot in reach: the post stands where it was due.
    expect(xs(withTrees(tree(90, 9, 6)))).toEqual([0, 45, 90, 135, 180]);
  });

  it('puts one post on a junction where four ways start, not one per way', () => {
    const arm = (id: string, x: number, z: number): WorldRoad => ({
      id, kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x, z }],
    });
    const lights = generateStreetLights([arm('east', 200, 0), arm('north', 0, 200), arm('west', -200, 0), arm('south', 0, -200)]);
    for (let i = 0; i < lights.length; i += 1) {
      for (let j = i + 1; j < lights.length; j += 1) {
        expect(Math.hypot(lights[i].x - lights[j].x, lights[i].z - lights[j].z)).toBeGreaterThanOrEqual(LAMP_MIN_SEPARATION);
      }
    }
    expect(lights.filter((lamp) => Math.hypot(lamp.x, lamp.z) < 15)).toHaveLength(1);
  });

  it('leaves out the first post of a way that carries on from another, a few metres past its last', () => {
    const first: WorldRoad = { id: 'first', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    const next: WorldRoad = { id: 'next', kind: 'residential', width: 8, points: [{ x: 100, z: 0 }, { x: 200, z: 0 }] };
    // The second way's first post was due at x=100, ten metres past the first way's at
    // x=90 on the same kerb; moved, it would only have been the same pair further apart.
    expect(xs(generateStreetLights([first, next]))).toEqual([0, 45, 90, 145, 190]);
  });

  it('adds every verge post to the occupancy it is handed, and every deck post without its pavement', () => {
    const occupancy = new PavementOccupancy();
    const lights = generateStreetLights([street], [], { occupancy });
    for (const lamp of lights) expect(occupancy.hasKindWithin(lamp.x, lamp.z, 'lamp', 0.1)).toBe(true);
    const deck = new PavementOccupancy();
    const bridge: WorldRoad = { ...street, id: 'span', structure: 'bridge', layer: 1 };
    const deckLights = generateStreetLights([bridge], [], { deckHeightAlong: () => 6, occupancy: deck });
    expect(deckLights.length).toBeGreaterThan(0);
    for (const lamp of deckLights) {
      expect(deck.hasKindWithin(lamp.x, lamp.z, 'lamp', 1)).toBe(false);
      expect(deck.hasKindWithin(lamp.x, lamp.z, 'deck-lamp', 0.1)).toBe(true);
      // A street under the deck is not in its way.
      expect(deck.isClear(lamp.x, lamp.z, 0.25)).toBe(true);
    }
  });

  it('files a verge post up to its lantern\'s cap, for a scattered tree to keep its crown off', () => {
    const occupancy = new PavementOccupancy();
    const [lamp] = generateStreetLights([street], [], { occupancy });
    // A lime whose crown comes down to 4.83m, over the 4.6m column but into the cap at 4.99m.
    const lime = tree(lamp.x + 1.2, lamp.z, 3, 10.5);
    expect(occupancy.treeStandsClear(lime)).toBe(false);
    // A step further off, it clears the cap too.
    expect(occupancy.treeStandsClear({ ...lime, x: lamp.x + 1.6 })).toBe(true);
  });

  it('lights both of two narrow parallel ways, whose posts face each other across a carriageway', () => {
    // Two 6m ways 9m apart, posts in step: every post of the second stands 9m across a
    // carriageway from one of the first's. Counted against every lamp within 12m, the
    // second way lost all of them.
    const near: WorldRoad = { id: 'near', kind: 'minor', width: 6, points: [{ x: 0, z: 0 }, { x: 900, z: 0 }] };
    const far: WorldRoad = { id: 'far', kind: 'minor', width: 6, points: [{ x: 0, z: 9 }, { x: 900, z: 9 }] };
    const both = generateStreetLights([near, far]);
    const onFar = both.filter((lamp) => Math.abs(Math.abs(lamp.z - 9) - 4.4) < 1e-6);
    expect(onFar).toHaveLength(generateStreetLights([far]).length);
    expect(both).toHaveLength(generateStreetLights([near]).length + generateStreetLights([far]).length);
  });

  it('leaves out a post doubling another in a dual carriageway\'s central reservation', () => {
    // Two 14m carriageways 20m apart: their inner posts stand 3.2m apart across the
    // reservation, and the second way's fall in step with the first's.
    const east: WorldRoad = { id: 'east', kind: 'primary', width: 14, points: [{ x: 0, z: 0 }, { x: 900, z: 0 }] };
    const west: WorldRoad = { id: 'west', kind: 'primary', width: 14, points: [{ x: 45, z: 20 }, { x: 945, z: 20 }] };
    const lights = generateStreetLights([east, west]);
    const reservation = lights.filter((lamp) => lamp.z > 1 && lamp.z < 19);
    for (let i = 0; i < reservation.length; i += 1) {
      for (let j = i + 1; j < reservation.length; j += 1) {
        expect(Math.hypot(reservation[i].x - reservation[j].x, reservation[i].z - reservation[j].z))
          .toBeGreaterThanOrEqual(LAMP_MIN_SEPARATION);
      }
    }
    // The outer kerbs keep every post.
    const outer = (lamps: typeof lights) => lamps.filter((lamp) => lamp.z < -1 || lamp.z > 21).length;
    expect(outer(lights)).toBe(outer(generateStreetLights([east])) + outer(generateStreetLights([west])));
    expect(lights.length).toBeLessThan(generateStreetLights([east]).length + generateStreetLights([west]).length);
  });

  it('leaves out the first post past a bridge\'s end when its last deck post is a few metres back', () => {
    const before: WorldRoad = { id: 'before', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    const span: WorldRoad = {
      id: 'span', kind: 'residential', width: 8, structure: 'bridge', layer: 1, points: [{ x: 100, z: 0 }, { x: 130, z: 0 }],
    };
    const after: WorldRoad = { id: 'after', kind: 'residential', width: 8, points: [{ x: 130, z: 0 }, { x: 300, z: 0 }] };
    const lights = generateStreetLights([before, span, after], [], { deckHeightAlong: (road) => (road === span ? 6 : null) });
    // The deck post at x=122.5, then the next way's first post would have been at x=130.
    expect(lights.filter((lamp) => lamp.onDeck).map((lamp) => lamp.x)).toEqual([122.5]);
    expect(lights.some((lamp) => !lamp.onDeck && lamp.x > 122.5 && lamp.x < 134)).toBe(false);
    expect(lights.some((lamp) => Math.abs(lamp.x - 175) < 1e-6)).toBe(true);
  });

  it('keeps the same posts on a street a tile seam cut in two, whichever copy is listed first', () => {
    // Each tile clips its own copy of a street crossing its edge, and the copies overlap in
    // the tiles' buffer. The snapshot lists tiles out from the centre one, so a restream
    // that moves the centre swaps them.
    const west: WorldRoad = { id: 'tile-a:street', kind: 'residential', width: 8, points: [{ x: -390, z: 0 }, { x: 20, z: 0 }] };
    const east: WorldRoad = { id: 'tile-b:street', kind: 'residential', width: 8, points: [{ x: -20, z: 0 }, { x: 400, z: 0 }] };
    const listed = generateStreetLights([west, east]);
    expect(generateStreetLights([east, west])).toEqual(listed);
    for (let i = 0; i < listed.length; i += 1) {
      for (let j = i + 1; j < listed.length; j += 1) {
        expect(Math.hypot(listed[i].x - listed[j].x, listed[i].z - listed[j].z)).toBeGreaterThanOrEqual(LAMP_MIN_SEPARATION);
      }
    }
  });
});
