import { describe, expect, it } from 'vitest';
import {
  atGradeAround,
  attachRoadSurfaces,
  setDrawnRoadSurfaces,
  sampleRoadLift,
  bridgeDeckLift,
  BRIDGE_MIN_DECK_LIFT,
  buildRoadElevationProfiles,
  closeSeamsJob,
  COVERED_DIG_DEPTH,
  CROSSING_VERTICAL_CLEARANCE,
  DIG_PIN_GRADE,
  findRoadCrossings,
  normalizeRoadStructure,
  PIER_FREEBOARD,
  resolveCrossing,
  ROAD_BASE_ELEVATION,
  roadElevationAtPoint,
  sampleRoadElevation,
  structureInfo,
  buildRoadElevationProfilesJob,
  prepareRoadElevationQueriesJob,
  TUNNEL_DEPTH,
  levelPairedDecks,
  type RoadCrossing,
  type RoadElevationProfile,
} from '@/world/roads/roadElevationProfile';
import { buildTerrainIndex, computeTerrainClearance, terrainHeightAt } from '@/world/terrain/terrain';
import { ElevationSampler, type WorldElevation } from '@/world/terrain/elevation';
import type { WorldArea, WorldRoad } from '@/world/types';

describe('normalizeRoadStructure', () => {
  it('reads brunnel=bridge/tunnel/ford first', () => {
    expect(normalizeRoadStructure({ brunnel: 'bridge' }).structure).toBe('bridge');
    expect(normalizeRoadStructure({ brunnel: 'tunnel' }).structure).toBe('tunnel');
    expect(normalizeRoadStructure({ brunnel: 'ford' }).structure).toBe('ford');
  });

  it('falls back to boolean bridge/tunnel/ford tags when brunnel is absent', () => {
    expect(normalizeRoadStructure({ bridge: 'yes' }).structure).toBe('bridge');
    expect(normalizeRoadStructure({ tunnel: 'yes' }).structure).toBe('tunnel');
    expect(normalizeRoadStructure({ ford: 'yes' }).structure).toBe('ford');
  });

  it('defaults to ground/layer 0 for missing or unrecognized tags', () => {
    expect(normalizeRoadStructure(undefined)).toEqual({ structure: 'ground', layer: 0 });
    expect(normalizeRoadStructure({})).toEqual({ structure: 'ground', layer: 0 });
    expect(normalizeRoadStructure({ brunnel: 'nonsense' }).structure).toBe('ground');
  });

  it('parses a finite layer and ignores a non-numeric one', () => {
    expect(normalizeRoadStructure({ layer: '2' }).layer).toBe(2);
    expect(normalizeRoadStructure({ layer: 'not-a-number' }).layer).toBe(0);
  });

  it('bridge takes precedence over a conflicting boolean tunnel tag when brunnel says bridge', () => {
    expect(normalizeRoadStructure({ brunnel: 'bridge', tunnel: 'yes' }).structure).toBe('bridge');
  });
});

describe('structureInfo', () => {
  it('reads a road\'s own normalized fields, defaulting missing ones', () => {
    expect(structureInfo({ structure: 'bridge', layer: 1 })).toEqual({ structure: 'bridge', layer: 1 });
    expect(structureInfo({})).toEqual({ structure: 'ground', layer: 0 });
  });
});

describe('resolveCrossing', () => {
  it('ranks bridge above ground/ford above tunnel regardless of layer', () => {
    expect(resolveCrossing({ structure: 'bridge', layer: 0 }, { structure: 'ground', layer: 5 })).toBe('road');
    expect(resolveCrossing({ structure: 'ground', layer: 0 }, { structure: 'tunnel', layer: 5 })).toBe('road');
    expect(resolveCrossing({ structure: 'tunnel', layer: 5 }, { structure: 'bridge', layer: 0 })).toBe('other');
  });

  it('breaks a same-structure tie by layer', () => {
    expect(resolveCrossing({ structure: 'ground', layer: 1 }, { structure: 'ground', layer: 0 })).toBe('road');
    expect(resolveCrossing({ structure: 'bridge', layer: 2 }, { structure: 'bridge', layer: 3 })).toBe('other');
  });

  it('is unresolved when structure and layer both tie', () => {
    expect(resolveCrossing({ structure: 'ground', layer: 0 }, { structure: 'ground', layer: 0 })).toBe('unresolved');
  });
});

function crossRoads(): { bridge: WorldRoad; ground: WorldRoad } {
  return {
    bridge: {
      id: 'bridge-road', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: -50, z: 0 }, { x: 50, z: 0 }],
    },
    ground: {
      id: 'ground-road', kind: 'residential', width: 8, structure: 'ground', layer: 0,
      points: [{ x: 0, z: -50 }, { x: 0, z: 50 }],
    },
  };
}

describe('findRoadCrossings', () => {
  it('finds a perpendicular crossing between two roads with differing structure', () => {
    const { bridge, ground } = crossRoads();
    const crossings = findRoadCrossings([bridge, ground]);
    // One entry from each road's own perspective.
    expect(crossings).toHaveLength(2);
    const fromBridge = crossings.find((c) => c.roadId === 'bridge-road')!;
    expect(fromBridge.point.x).toBeCloseTo(0);
    expect(fromBridge.point.z).toBeCloseTo(0);
    expect(fromBridge.distanceAlong).toBeCloseTo(50);
    expect(fromBridge.resolution).toBe('road');
    const fromGround = crossings.find((c) => c.roadId === 'ground-road')!;
    expect(fromGround.resolution).toBe('other');
  });

  it('does not flag an ordinary at-grade crossing between two plain roads (no ordering evidence)', () => {
    const roadA: WorldRoad = { id: 'a', kind: 'residential', width: 8, points: [{ x: -50, z: 0 }, { x: 50, z: 0 }] };
    const roadB: WorldRoad = { id: 'b', kind: 'residential', width: 8, points: [{ x: 0, z: -50 }, { x: 0, z: 50 }] };
    expect(findRoadCrossings([roadA, roadB])).toHaveLength(0);
  });

  it('takes a way that ends on another for a junction, not a crossing', () => {
    const bridge: WorldRoad = { id: 'canal-bridge', kind: 'minor', width: 6, structure: 'bridge', layer: 1, points: [{ x: 0, z: 0 }, { x: 0, z: 16 }] };
    // The quay street runs past the bridge's foot, and a cycle track ends on its deck.
    const quay: WorldRoad = { id: 'quay', kind: 'minor', width: 6, points: [{ x: -40, z: 0 }, { x: 40, z: 0 }] };
    const track: WorldRoad = { id: 'track', kind: 'path', width: 2.5, points: [{ x: -20, z: 8 }, { x: 0, z: 8 }] };
    expect(findRoadCrossings([bridge, quay, track])).toHaveLength(0);
  });

  it('still finds a way crossing another just inside its end', () => {
    const bridge: WorldRoad = { id: 'bridge', kind: 'minor', width: 6, structure: 'bridge', layer: 1, points: [{ x: 0, z: 0 }, { x: 0, z: 30 }] };
    const under: WorldRoad = { id: 'under', kind: 'path', width: 2.5, points: [{ x: -20, z: 1 }, { x: 20, z: 1 }] };
    expect(findRoadCrossings([bridge, under])).toHaveLength(2);
  });

  it('finds nothing for roads that never cross', () => {
    const { bridge } = crossRoads();
    const farAway: WorldRoad = { id: 'far', kind: 'residential', width: 8, structure: 'tunnel', layer: -1, points: [{ x: 500, z: -50 }, { x: 500, z: 50 }] };
    expect(findRoadCrossings([bridge, farAway])).toHaveLength(0);
  });
});

describe('buildRoadElevationProfiles', () => {
  it('lifts the bridge to clear the ground road\'s vehicle envelope at the crossing, and leaves the ground road untouched', () => {
    const { bridge, ground } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    const bridgeProfile = profiles.get('bridge-road')!;
    const groundProfile = profiles.get('ground-road')!;

    const bridgeHeightAtCrossing = sampleRoadElevation(bridgeProfile, 50);
    const groundHeightAtCrossing = sampleRoadElevation(groundProfile, 50);
    expect(bridgeHeightAtCrossing - groundHeightAtCrossing).toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 1e-6);

    // The ground road passes underneath unmodified — it never gained a tunnel dig
    // because it wasn't tagged as one.
    expect(groundProfile.samples.every((s) => s.height === groundProfile.samples[0].height)).toBe(true);
  });

  it('leaves a short canal bridge at its own deck lift where the quay street meets its foot', () => {
    const bridge: WorldRoad = { id: 'canal-bridge', kind: 'minor', width: 6, structure: 'bridge', layer: 1, points: [{ x: 0, z: 0 }, { x: 0, z: 16 }] };
    const quayA: WorldRoad = { id: 'quay-a', kind: 'minor', width: 6, points: [{ x: -40, z: 0 }, { x: 40, z: 0 }] };
    const quayB: WorldRoad = { id: 'quay-b', kind: 'minor', width: 6, points: [{ x: -40, z: 16 }, { x: 40, z: 16 }] };
    const profiles = buildRoadElevationProfiles([bridge, quayA, quayB]);
    const top = Math.max(...profiles.get('canal-bridge')!.samples.map((sample) => sample.height));
    expect(top).toBeLessThanOrEqual(ROAD_BASE_ELEVATION + BRIDGE_MIN_DECK_LIFT + 1e-6);
  });

  it('asks nothing of a street crossing a hidden way on a lower layer, nor of two such ways', () => {
    // A station's passages, mapped under the street with no tunnel tag: not drawn.
    const street: WorldRoad = { id: 'street', kind: 'secondary', width: 9, points: [{ x: -60, z: 0 }, { x: 60, z: 0 }] };
    const passage: WorldRoad = { id: 'passage', kind: 'path', width: 3, layer: -1, points: [{ x: 0, z: -40 }, { x: 0, z: 40 }] };
    const deeper: WorldRoad = { id: 'deeper', kind: 'path', width: 3, layer: -3, points: [{ x: -30, z: -30 }, { x: 30, z: 30 }] };
    const profiles = buildRoadElevationProfiles([street, passage, deeper]);
    for (const id of ['street', 'passage', 'deeper']) {
      const profile = profiles.get(id);
      const top = profile ? Math.max(...profile.samples.map((sample) => sample.height)) : 0;
      expect(top).toBeLessThan(ROAD_BASE_ELEVATION + 0.5);
    }
  });

  it('digs a tunnel below whatever it resolves under', () => {
    const ground: WorldRoad = {
      id: 'ground-road', kind: 'primary', width: 10,
      points: [{ x: -50, z: 0 }, { x: 50, z: 0 }],
    };
    const tunnel: WorldRoad = {
      id: 'tunnel-road', kind: 'residential', width: 8, structure: 'tunnel', layer: -1,
      points: [{ x: 0, z: -50 }, { x: 0, z: 50 }],
    };
    const profiles = buildRoadElevationProfiles([ground, tunnel]);
    const groundHeight = sampleRoadElevation(profiles.get('ground-road')!, 50);
    const tunnelHeight = sampleRoadElevation(profiles.get('tunnel-road')!, 50);
    expect(groundHeight - tunnelHeight).toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 1e-6);
  });

  it('keeps approach ramps within the configured max grade', () => {
    const { bridge, ground } = crossRoads();
    const maxGrade = 0.06;
    const profiles = buildRoadElevationProfiles([bridge, ground], [], { maxGrade });
    const samples = profiles.get('bridge-road')!.samples;
    for (let i = 1; i < samples.length; i += 1) {
      const rise = Math.abs(samples[i].height - samples[i - 1].height);
      const run = Math.hypot(samples[i].point.x - samples[i - 1].point.x, samples[i].point.z - samples[i - 1].point.z);
      expect(rise / run).toBeLessThanOrEqual(maxGrade + 1e-9);
    }
  });

  it('extends the ramp beyond the tagged span rather than jumping straight down at the endpoint', () => {
    // A short bridge tag (just the crossing segment) still needs its neighbors, from a
    // longer surrounding way, to ramp down gradually rather than stepping.
    const bridge: WorldRoad = {
      id: 'bridge-road', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: -50, z: 0 }, { x: -5, z: 0 }, { x: 5, z: 0 }, { x: 50, z: 0 }],
    };
    const ground: WorldRoad = {
      id: 'ground-road', kind: 'residential', width: 8,
      points: [{ x: 0, z: -50 }, { x: 0, z: 50 }],
    };
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    const samples = profiles.get('bridge-road')!.samples;
    // First and last point should have settled back toward ground level, not still be
    // at the lifted crossing height.
    expect(samples[0].height).toBeLessThan(samples[1].height);
    expect(samples[samples.length - 1].height).toBeLessThan(samples[samples.length - 2].height);
  });

  it('stands a tagged bridge off the ground even where nothing crosses beneath it', () => {
    // The common case in a city built on water: the bridge spans a channel, so the
    // crossing search finds no road under it at all and used to leave the deck lying flat
    // on the surface it was meant to carry traffic over.
    const bridge: WorldRoad = {
      id: 'over-water', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 120, z: 0 }],
    };
    const profile = buildRoadElevationProfiles([bridge])!.get('over-water')!;
    expect(profile).toBeDefined();
    for (const sample of profile.samples) {
      expect(sample.height).toBeGreaterThanOrEqual(BRIDGE_MIN_DECK_LIFT);
    }
  });

  it('scales a short span\'s lift to what its own length can ramp out, rather than to the ceiling', () => {
    // A six-metre footbridge over a ditch carries the same OSM tag as a viaduct. Lifting
    // it the full ceiling would push a 37m earthwork into the paths at both of its ends.
    const short: WorldRoad = {
      id: 'ditch', kind: 'residential', width: 4, structure: 'bridge',
      points: [{ x: 0, z: 0 }, { x: 6, z: 0 }],
    };
    const long: WorldRoad = {
      id: 'viaduct', kind: 'residential', width: 4, structure: 'bridge',
      points: [{ x: 0, z: 500 }, { x: 120, z: 500 }],
    };
    const profiles = buildRoadElevationProfiles([short, long]);
    const peak = (id: string) => Math.max(...profiles.get(id)!.samples.map((sample) => sample.height));
    expect(peak('ditch')).toBeLessThan(1);
    expect(peak('viaduct')).toBeGreaterThanOrEqual(BRIDGE_MIN_DECK_LIFT);
    // What the cap actually means: each approach is no longer than the span it serves.
    expect(bridgeDeckLift(6, 0.06) / 0.06).toBeLessThanOrEqual(6 + 1e-9);
  });

  it('leaves a crossing\'s own clearance in charge where it asks for more than the deck lift', () => {
    const { bridge, ground } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    const atCrossing = sampleRoadElevation(profiles.get('bridge-road')!, 50);
    expect(atCrossing - sampleRoadElevation(profiles.get('ground-road')!, 50))
      .toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 1e-6);
    expect(atCrossing).toBeGreaterThan(BRIDGE_MIN_DECK_LIFT);
  });

  it('carries a deck across between two decks it clears rather than sagging back down between them', () => {
    // Over two lower bridges, each wanting a deck and a clearance under this one: tents
    // twice the deck's own lift, with the deck fallen back to its own lift between them.
    const bridge: WorldRoad = {
      id: 'long-bridge', kind: 'primary', width: 10, structure: 'bridge', layer: 2,
      points: Array.from({ length: 31 }, (_, index) => ({ x: -150 + index * 10, z: 0 })),
    };
    const lower = (id: string, x: number): WorldRoad => ({
      id, kind: 'residential', width: 8, structure: 'bridge', layer: 1, points: [{ x, z: -150 }, { x, z: 150 }],
    });
    const profiles = buildRoadElevationProfiles([bridge, lower('west-deck', -45), lower('east-deck', 45)]);
    const deck = profiles.get('long-bridge')!;
    // Level from one to the other: no dip between them...
    const atStreet = sampleRoadElevation(deck, 105);
    for (let along = 105; along <= 195; along += 5) expect(sampleRoadElevation(deck, along)).toBeGreaterThanOrEqual(atStreet - 1e-6);
    // ...and over the whole span it climbs, then falls, and never climbs again.
    let falling = false;
    for (let index = 1; index < deck.samples.length; index += 1) {
      const step = deck.samples[index].height - deck.samples[index - 1].height;
      if (step < -1e-6) falling = true;
      else if (falling) expect(step).toBeLessThanOrEqual(1e-6);
    }
  });

  it('does not create a profile for either side of an ordinary at-grade junction (no evidence, nothing to resolve)', () => {
    const roadA: WorldRoad = { id: 'a', kind: 'residential', width: 8, points: [{ x: -50, z: 0 }, { x: 50, z: 0 }] };
    const roadB: WorldRoad = { id: 'b', kind: 'residential', width: 8, points: [{ x: 0, z: -50 }, { x: 0, z: 50 }] };
    const profiles = buildRoadElevationProfiles([roadA, roadB]);
    expect(profiles.size).toBe(0);
  });

  it('surfaces an unresolved crossing rather than guessing a height, when both sides tie on structure and layer', () => {
    // Two bridges on the same layer crossing each other: real separation evidence (both
    // are bridges, not ground), but nothing to decide which one is physically above.
    const bridgeA: WorldRoad = { id: 'bridge-a', kind: 'primary', width: 10, structure: 'bridge', layer: 1, points: [{ x: -50, z: 0 }, { x: 50, z: 0 }] };
    const bridgeB: WorldRoad = { id: 'bridge-b', kind: 'primary', width: 10, structure: 'bridge', layer: 1, points: [{ x: 0, z: -50 }, { x: 0, z: 50 }] };
    const profiles = buildRoadElevationProfiles([bridgeA, bridgeB]);
    expect(profiles.get('bridge-a')!.unresolvedCrossings).toHaveLength(1);
    expect(profiles.get('bridge-b')!.unresolvedCrossings).toHaveLength(1);
    expect(profiles.get('bridge-a')!.unresolvedCrossings[0].resolution).toBe('unresolved');
  });

  it('ramps the road a deck hands over to, so the two meet at the same height instead of at a cliff', () => {
    // The shape OSM actually produces: the bridge way is tagged over the span alone, far
    // shorter than the ~75m a 4.5m lift needs to ramp out at 6%, and ordinary streets
    // continue from each of its ends.
    const bridge: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: -15, z: 0 }, { x: 15, z: 0 }],
    };
    const under: WorldRoad = {
      id: 'under', kind: 'residential', width: 8,
      points: [{ x: 0, z: -50 }, { x: 0, z: 50 }],
    };
    const approach: WorldRoad = {
      id: 'approach', kind: 'primary', width: 10,
      points: [{ x: 15, z: 0 }, { x: 200, z: 0 }],
    };
    const profiles = buildRoadElevationProfiles([bridge, under, approach]);

    const deckEnd = sampleRoadElevation(profiles.get('span')!, 30);
    // The approach was a plain, evidence-free road: it only has a profile at all because
    // the deck's lift has to ramp out through it.
    const approachProfile = profiles.get('approach')!;
    expect(approachProfile.samples[0].height).toBeCloseTo(deckEnd, 6);
    // ...and it gets back to street level by its far end rather than staying up.
    expect(approachProfile.samples[approachProfile.samples.length - 1].height).toBeLessThan(0.5);
  });

  it('carries the ramp through a chain of ways, still within the max grade at every step', () => {
    const bridge: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: -15, z: 0 }, { x: 15, z: 0 }],
    };
    const under: WorldRoad = { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -50 }, { x: 0, z: 50 }] };
    // Two short ways in sequence off the deck's east end — neither is long enough on its
    // own to absorb the lift, so the second only settles if the first passed it on.
    const first: WorldRoad = { id: 'first', kind: 'primary', width: 10, points: [{ x: 15, z: 0 }, { x: 45, z: 0 }] };
    const second: WorldRoad = { id: 'second', kind: 'primary', width: 10, points: [{ x: 45, z: 0 }, { x: 200, z: 0 }] };
    const maxGrade = 0.06;
    const profiles = buildRoadElevationProfiles([bridge, under, first, second], [], { maxGrade });

    expect(profiles.has('second')).toBe(true);
    const firstProfile = profiles.get('first')!;
    const secondProfile = profiles.get('second')!;
    expect(secondProfile.samples[0].height).toBeCloseTo(firstProfile.samples[firstProfile.samples.length - 1].height, 6);

    for (const profile of profiles.values()) {
      for (let index = 1; index < profile.samples.length; index += 1) {
        const previous = profile.samples[index - 1];
        const current = profile.samples[index];
        const run = current.distanceAlong - previous.distanceAlong;
        expect(Math.abs(current.height - previous.height) / run).toBeLessThanOrEqual(maxGrade + 1e-9);
      }
    }
  });

  it('brings a park path off a ramp at a path\'s grade, and keeps a sidewalk at the road\'s', () => {
    const bridge: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: -15, z: 0 }, { x: 15, z: 0 }],
    };
    const under: WorldRoad = { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -50 }, { x: 0, z: 50 }] };
    const approach: WorldRoad = {
      id: 'approach', kind: 'primary', width: 10,
      points: [{ x: 15, z: 0 }, { x: 30, z: 0 }, { x: 200, z: 0 }],
    };
    // Both join the approach where it is still well up. The park path leaves it across; the
    // sidewalk turns along it, 8 m off its centreline.
    // A vertex every 10 m, as a mapped path has: a profile's grade is limited between them.
    const park: WorldRoad = {
      id: 'park', kind: 'footway', width: 2,
      points: Array.from({ length: 13 }, (_, step) => ({ x: 30, z: -10 * step })),
    };
    const sidewalk: WorldRoad = {
      id: 'sidewalk', kind: 'footway', width: 2,
      points: [{ x: 30, z: 0 }, { x: 32, z: 8 }, { x: 200, z: 8 }],
    };
    const maxGrade = 0.06;
    const profiles = buildRoadElevationProfiles([bridge, under, approach, park, sidewalk], [], { maxGrade });
    const steepest = (id: string) => {
      const samples = profiles.get(id)!.samples;
      let grade = 0;
      for (let index = 1; index < samples.length; index += 1) {
        const run = samples[index].distanceAlong - samples[index - 1].distanceAlong;
        if (run > 1e-6) grade = Math.max(grade, Math.abs(samples[index].height - samples[index - 1].height) / run);
      }
      return grade;
    };
    const joint = sampleRoadElevation(profiles.get('approach')!, 15);
    expect(joint).toBeGreaterThan(1);
    expect(sampleRoadElevation(profiles.get('park')!, 0)).toBeCloseTo(joint, 6);
    expect(sampleRoadElevation(profiles.get('sidewalk')!, 0)).toBeCloseTo(joint, 6);
    // The park path is back on the lawn in half the run the road takes.
    expect(steepest('park')).toBeGreaterThan(maxGrade * 1.5);
    // (By the next vertex past where 12% runs out: between two, the profile is straight.)
    expect(sampleRoadElevation(profiles.get('park')!, joint / 0.12 + 10)).toBeLessThan(0.05);
    expect(sampleRoadElevation(profiles.get('sidewalk')!, joint / 0.12 + 10)).toBeGreaterThan(0.5);
    // The sidewalk stays with the road beside it.
    // (Within a tenth: the bend rounding at its corner steepens a metre of it a little.)
    expect(steepest('sidewalk')).toBeLessThan(maxGrade * 1.1);
  });

  it('trims the stub where a lifted way carries straight on into the next, so it stands over neither', () => {
    // A stub stands flat at its end's height. Over the next way down a 6% ramp, a 5m one
    // stood 30cm proud of it: a ledge drawn across the road and a step under the wheels.
    const bridge: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: -15, z: 0 }, { x: 15, z: 0 }],
    };
    const under: WorldRoad = { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -50 }, { x: 0, z: 50 }] };
    const first: WorldRoad = { id: 'first', kind: 'primary', width: 10, points: [{ x: 15, z: 0 }, { x: 45, z: 0 }] };
    const second: WorldRoad = { id: 'second', kind: 'primary', width: 10, points: [{ x: 45, z: 0 }, { x: 200, z: 0 }] };
    const profiles = buildRoadElevationProfiles([bridge, under, first, second], [], { maxGrade: 0.06 });
    const span = profiles.get('span')!;
    const firstProfile = profiles.get('first')!;
    const secondProfile = profiles.get('second')!;
    expect(firstProfile.samples[firstProfile.samples.length - 1].height).toBeGreaterThan(1);
    // Straight on, end to end: only the margin left of each, at the deck's end and between
    // the two ramps.
    expect(span.stubs?.end).toBeCloseTo(0.25, 6);
    expect(firstProfile.stubs).toEqual({ start: expect.closeTo(0.25, 6), end: expect.closeTo(0.25, 6) });
    expect(secondProfile.stubs?.start).toBeCloseTo(0.25, 6);
    // Its far end is back at grade, where its stub dissolves into whatever it meets.
    expect(secondProfile.stubs?.end).toBe(5);
    // What physics stands on climbs the ramp in steps of its grade, with no ledge at either
    // joint.
    let previous = roadElevationAtPoint(5, 0, profiles)!;
    for (let x = 5.25; x <= 60; x += 0.25) {
      const height = roadElevationAtPoint(x, 0, profiles)!;
      expect(Math.abs(height - previous)).toBeLessThan(0.04);
      previous = height;
    }

    // Turning sharply onto a way at the node, the corner outside it is open: the stub
    // stays whole.
    const side: WorldRoad = { id: 'side', kind: 'primary', width: 10, points: [{ x: 45, z: 0 }, { x: 70, z: 43 }] };
    const forked = buildRoadElevationProfiles([bridge, under, first, second, side], [], { maxGrade: 0.06 });
    expect(forked.get('first')!.stubs?.end ?? 5).toBe(5);
    // Nor where a third way runs through the node, here one coming up from the side and
    // turning on alongside: its node is no end to measure a turn from.
    const through: WorldRoad = { id: 'through', kind: 'primary', width: 10, points: [{ x: 45, z: -30 }, { x: 45, z: 0 }, { x: 60, z: 1 }, { x: 90, z: 2 }] };
    const crossed = buildRoadElevationProfiles([bridge, under, first, second, through], [], { maxGrade: 0.06 });
    expect(crossed.get('first')!.stubs?.end ?? 5).toBe(5);

    // At grade, a street split into two ways between two bridges it passes under: the tips
    // dissolve into each other over their full stubs, as on any street.
    const other: WorldRoad = { ...bridge, id: 'other', points: [{ x: -15, z: 30 }, { x: 15, z: 30 }] };
    const south: WorldRoad = { id: 'south', kind: 'residential', width: 8, points: [{ x: 0, z: -50 }, { x: 0, z: 15 }] };
    const north: WorldRoad = { id: 'north', kind: 'residential', width: 8, points: [{ x: 0, z: 15 }, { x: 0, z: 50 }] };
    const split = buildRoadElevationProfiles([bridge, other, south, north], [], { maxGrade: 0.06 });
    expect(split.has('south') && split.has('north')).toBe(true);
    expect(split.get('south')!.stubs?.end ?? 4).toBe(4);
    expect(split.get('north')!.stubs?.start ?? 4).toBe(4);
  });

  it('does not flatten a crossing into a junction: roads that cross without sharing a node stay separated', () => {
    // The two roads cross at (0,0) but neither has a vertex there — which is exactly how
    // OSM records grade separation. The ramp propagation keys off shared vertices, so it
    // must not treat this as a place the two have to agree on a height.
    const { bridge, ground } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    const groundProfile = profiles.get('ground-road')!;
    expect(groundProfile.samples.every((sample) => sample.height === groundProfile.samples[0].height)).toBe(true);
    expect(sampleRoadElevation(profiles.get('bridge-road')!, 50) - groundProfile.samples[0].height)
      .toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 1e-6);
  });

  it('keeps the grade limit rather than the connection when a junction is over-constrained', () => {
    // Real Stockholm data contains junctions where a dig and a lift meet within a few
    // metres of each other - a footpath ducking under one road and climbing onto a bridge
    // deck almost immediately after. No profile can satisfy both at maxGrade: the data is
    // asking for several metres of climb inside a few metres of run. When that happens the
    // upper bound (the clearance something else needs to pass underneath) wins and the
    // connection does not, which is the conservative half to keep - a deck end that does
    // not line up looks wrong, but a dig that quietly fills in puts a road through
    // whatever was passing under it.
    const tunnel: WorldRoad = {
      id: 'tunnel', kind: 'residential', width: 8, structure: 'tunnel', layer: -1,
      points: [{ x: -40, z: 0 }, { x: -4, z: 0 }],
    };
    const over: WorldRoad = { id: 'over', kind: 'primary', width: 10, points: [{ x: -20, z: -40 }, { x: -20, z: 40 }] };
    // Joins the tunnel's own east end, then reaches a bridge deck four metres later.
    const link: WorldRoad = { id: 'link', kind: 'path', width: 3, points: [{ x: -4, z: 0 }, { x: 0, z: 0 }] };
    const deck: WorldRoad = {
      id: 'deck', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 0, z: 0 }, { x: 60, z: 0 }],
    };
    const under: WorldRoad = { id: 'under', kind: 'residential', width: 8, points: [{ x: 30, z: -40 }, { x: 30, z: 40 }] };

    const maxGrade = 0.06;
    const profiles = buildRoadElevationProfiles([tunnel, over, link, deck, under], [], { maxGrade });

    // The grade limit holds everywhere, which is the guarantee being protected: a dig
    // climbing out to what holds it at grade (here the deck's end) at DIG_PIN_GRADE...
    for (const profile of profiles.values()) {
      for (let index = 1; index < profile.samples.length; index += 1) {
        const run = profile.samples[index].distanceAlong - profile.samples[index - 1].distanceAlong;
        if (run < 1e-9) continue;
        const rise = Math.abs(profile.samples[index].height - profile.samples[index - 1].height);
        expect(rise / run).toBeLessThanOrEqual(Math.max(maxGrade, DIG_PIN_GRADE) + 1e-9);
      }
    }
    // ...and the tunnel still clears the road passing over it, rather than being filled in
    // by the deck's ramp reaching back through the link.
    const tunnelProfile = profiles.get('tunnel')!;
    expect(Math.min(...tunnelProfile.samples.map((sample) => sample.height))).toBeLessThan(0);
  });

  it('leaves an ordinary junction alone: a road at its own ground level propagates nothing', () => {
    // A bridge somewhere else in the snapshot must not drag every street that happens to
    // share a node with another street into the profile map.
    const bridge: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: 900, z: 0 }, { x: 940, z: 0 }],
    };
    const streetA: WorldRoad = { id: 'a', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 50, z: 0 }] };
    const streetB: WorldRoad = { id: 'b', kind: 'residential', width: 8, points: [{ x: 50, z: 0 }, { x: 50, z: 50 }] };
    const profiles = buildRoadElevationProfiles([bridge, streetA, streetB]);
    expect(profiles.has('a')).toBe(false);
    expect(profiles.has('b')).toBe(false);
  });

  it('is deterministic: rebuilding from the same input yields identical profiles regardless of road order', () => {
    const { bridge, ground } = crossRoads();
    const first = buildRoadElevationProfiles([bridge, ground]);
    const second = buildRoadElevationProfiles([ground, bridge]);
    for (const id of ['bridge-road', 'ground-road']) {
      expect(second.get(id)!.samples.map((s) => s.height)).toEqual(first.get(id)!.samples.map((s) => s.height));
    }
  });

  it('relaxes ramps to the same heights whichever road the propagation starts from', () => {
    const span: WorldRoad = {
      id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
      points: [{ x: -15, z: 0 }, { x: 15, z: 0 }],
    };
    const under: WorldRoad = { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -50 }, { x: 0, z: 50 }] };
    const east: WorldRoad = { id: 'east', kind: 'primary', width: 10, points: [{ x: 15, z: 0 }, { x: 120, z: 0 }] };
    const west: WorldRoad = { id: 'west', kind: 'primary', width: 10, points: [{ x: -120, z: 0 }, { x: -15, z: 0 }] };

    const forward = buildRoadElevationProfiles([span, under, east, west]);
    const reversed = buildRoadElevationProfiles([west, east, under, span]);
    expect([...reversed.keys()].sort()).toEqual([...forward.keys()].sort());
    for (const id of forward.keys()) {
      expect(reversed.get(id)!.samples.map((s) => s.height)).toEqual(forward.get(id)!.samples.map((s) => s.height));
    }
  });
});

describe('sampleRoadElevation', () => {
  it('interpolates linearly between samples and clamps at the ends', () => {
    const profile = {
      roadId: 'r', structure: 'ground' as const, layer: 0, width: 8, unresolvedCrossings: [],
      samples: [
        { distanceAlong: 0, point: { x: 0, z: 0 }, height: 1 },
        { distanceAlong: 10, point: { x: 10, z: 0 }, height: 3 },
      ],
    };
    expect(sampleRoadElevation(profile, 5)).toBeCloseTo(2);
    expect(sampleRoadElevation(profile, -5)).toBe(1);
    expect(sampleRoadElevation(profile, 50)).toBe(3);
  });
});

describe('atGradeAround', () => {
  // A street at grade for its first 40m, then a ramp up to a 5m deck at 60m: lifted 0 at
  // 40m, 2.5 at 50m, 5 at 60m. Grade 0.04 throughout, sampled only at its vertices.
  const grade = 0.04;
  const profile = {
    roadId: 'r', structure: 'ground' as const, layer: 0, width: 8, unresolvedCrossings: [],
    samples: [0, 40, 60, 100].map((distanceAlong) => ({
      distanceAlong,
      point: { x: distanceAlong, z: 0 },
      height: grade + (distanceAlong <= 40 ? 0 : 5),
      grade,
    })),
  };

  it('answers for the window, not the road: the start is a street', () => {
    expect(atGradeAround(profile, 0, 20, grade)).toBe(true);
    expect(atGradeAround(profile, 19, 20, grade)).toBe(true);
  });

  it('sees the ramp between two vertices, at the window\'s own end', () => {
    // [25, 45] holds no lifted vertex, but at 45m the ramp has climbed 1.25m already.
    expect(atGradeAround(profile, 25, 20, grade)).toBe(false);
    expect(atGradeAround(profile, 100, 20, grade)).toBe(false);
  });

  it('counts a dig as much as a lift', () => {
    const dug = { ...profile, samples: profile.samples.map((sample) => ({ ...sample, height: grade - (sample.distanceAlong > 40 ? 3 : 0) })) };
    expect(atGradeAround(dug, 0, 20, grade)).toBe(true);
    expect(atGradeAround(dug, 90, 20, grade)).toBe(false);
  });
});

describe('piers', () => {
  // A quay along z = 0 with the water north of it, its surface 2cm up; a pier runs from
  // 5m back on the quay 40m out over the water.
  const surfaceAt = (_x: number, z: number) => (z > 0 ? 0.02 : null);
  const pier: WorldRoad = { id: 'jetty', kind: 'pier', width: 3, points: [{ x: 0, z: -5 }, { x: 0, z: 5 }, { x: 0, z: 40 }] };
  const quay: WorldRoad = { id: 'quay', kind: 'residential', width: 8, points: [{ x: -40, z: -5 }, { x: 40, z: -5 }] };
  const build = () => buildRoadElevationProfiles([quay, pier], [], {
    baseElevation: () => ROAD_BASE_ELEVATION,
    waterDeck: { carries: (road) => road.kind === 'pier', surfaceAt },
  });

  it('stands a pier on a deck clear of the water, so a body out on it is not swimming', () => {
    const profiles = build();
    expect(profiles.has('jetty')).toBe(true);
    // 20m out: the runtime swims a body whose ground is within 10cm of the water surface.
    const deck = roadElevationAtPoint(0, 20, profiles, 0, 1)!;
    expect(deck).toBeCloseTo(0.02 + PIER_FREEBOARD, 6);
    expect(deck).toBeGreaterThan(0.02 + 0.1);
  });

  it('ramps up from the quay in steps a walker\'s feet can find', () => {
    const profiles = build();
    // A body finds ground no more than 30cm above its feet. Walk out from the quay and the
    // deck is never further above where the last step stood.
    let feet = ROAD_BASE_ELEVATION;
    for (let z = -5; z <= 30; z += 0.5) {
      const ground = roadElevationAtPoint(0, z, profiles, 0, feet + 0.3);
      expect(ground).not.toBeNull();
      expect(ground!).toBeGreaterThan(feet - 0.3);
      feet = ground!;
    }
    expect(feet).toBeCloseTo(0.02 + PIER_FREEBOARD, 6);
  });

  it('keeps a two-node jetty clear of the water from the shoreline out, not just at its far end', () => {
    // Half a metre of it on the quay, the rest over the water. Only the vertex over the
    // water used to be lifted, so the deck ramped up from street height across the
    // shoreline and its first ten metres were inside the runtime's swim band.
    const jetty: WorldRoad = { id: 'jetty', kind: 'pier', width: 3, points: [{ x: 0, z: -0.5 }, { x: 0, z: 30 }] };
    const profiles = buildRoadElevationProfiles([jetty], [], {
      baseElevation: () => ROAD_BASE_ELEVATION,
      waterDeck: { carries: (road) => road.kind === 'pier', surfaceAt },
    });
    for (let z = 0.25; z <= 30; z += 0.25) {
      expect(roadElevationAtPoint(0, z, profiles, 0, 1)!).toBeGreaterThan(0.02 + 0.1);
    }
  });

  it('leaves a pier at street level where no water is known', () => {
    const profiles = buildRoadElevationProfiles([quay, pier], [], { baseElevation: () => ROAD_BASE_ELEVATION });
    expect(profiles.has('jetty')).toBe(false);
  });
});

describe('the ground where a profiled road meets a plain one', () => {
  it('steps by no more than a few centimetres, the way physics reads it', () => {
    // The plain residential street is profiled only because the bridge crosses it; the
    // street carrying on past its north end is not profiled at all. Physics stands on the
    // profile on one side of that node and on bare terrain on the other.
    const { bridge, ground } = crossRoads();
    const onward: WorldRoad = {
      id: 'onward', kind: 'residential', width: 8, points: [{ x: 0, z: 50 }, { x: 0, z: 120 }],
    };
    const profiles = buildRoadElevationProfiles([bridge, ground, onward], [], {
      baseElevation: (road) => ROAD_BASE_ELEVATION + (road.kind === 'primary' ? 0.03 : 0.012),
    });
    expect(profiles.has('ground-road')).toBe(true);
    expect(profiles.has('onward')).toBe(false);
    const physicsGround = (x: number, z: number) => Math.max(0, roadElevationAtPoint(x, z, profiles, 0, 1) ?? 0);
    const before = physicsGround(0, 45);
    const after = physicsGround(0, 60);
    expect(before).toBeGreaterThan(0);
    expect(Math.abs(before - after)).toBeLessThan(0.06);
  });
});

describe('roadElevationAtPoint', () => {
  it('returns the profiled height for a point on a road\'s paved surface', () => {
    const { bridge, ground } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    const height = roadElevationAtPoint(0, 0, profiles);
    expect(height).not.toBeNull();
    // At the crossing, the higher (bridge) surface wins.
    const bridgeHeightAtCrossing = sampleRoadElevation(profiles.get('bridge-road')!, 50);
    expect(height).toBeCloseTo(bridgeHeightAtCrossing, 1);
  });

  it('selects the lower road beneath a bridge and the deck when already on it', () => {
    const { bridge, ground } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    expect(roadElevationAtPoint(0, 0, profiles, 0, 0.5)).toBeCloseTo(ROAD_BASE_ELEVATION);
    expect(roadElevationAtPoint(0, 0, profiles, 0, 6)).toBeGreaterThan(4);
  });

  it('supports the rendered endpoint overlap without inventing pavement beyond its cap', () => {
    const { bridge } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge]);
    expect(roadElevationAtPoint(54, 4, profiles)).toBeGreaterThan(2);
    expect(roadElevationAtPoint(56, 0, profiles)).toBeNull();
  });

  it('returns null far from every road', () => {
    const { bridge, ground } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    expect(roadElevationAtPoint(1000, 1000, profiles)).toBeNull();
  });

  it('leaves out the road it is told to', () => {
    const { bridge, ground } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge, ground]);
    // Over the crossing, with the deck left out, only the street under it answers.
    expect(roadElevationAtPoint(0, 0, profiles, 0, Infinity, -Infinity, 'bridge-road')).toBeCloseTo(ROAD_BASE_ELEVATION);
    expect(roadElevationAtPoint(30, 0, profiles, 0, Infinity, -Infinity, 'bridge-road')).toBeNull();
  });

  it('finds a long deck all along it, however many cells one stretch of it covers', () => {
    // Two kilometres of viaduct in four straight stretches, each several hundred metres
    // of one quad: filed by the quad, a stretch like that covers a great many cells, and
    // a diagonal one more than any one quad is filed under.
    const viaduct: WorldRoad = {
      id: 'viaduct', kind: 'motorway', width: 18, structure: 'bridge', layer: 2,
      points: [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 1100, z: 500 }, { x: 1100, z: 1100 }, { x: 1700, z: 1100 }],
    };
    const profiles = buildRoadElevationProfiles([viaduct]);
    const profile = profiles.get('viaduct')!;
    for (const [x, z, along] of [[300, 0, 300], [850, 250, 600 + 250 * Math.SQRT2], [1100, 800, 600 + 500 * Math.SQRT2 + 300]]) {
      expect(roadElevationAtPoint(x, z, profiles)).toBeCloseTo(sampleRoadElevation(profile, along), 3);
    }
    expect(roadElevationAtPoint(850, 300, profiles)).toBeNull();
  });

  it('answers the same through an index prepared in slices as through one built on demand', () => {
    const { bridge, ground } = crossRoads();
    const prepared = buildRoadElevationProfiles([bridge, ground]);
    const onDemand = buildRoadElevationProfiles([bridge, ground]);
    const job = prepareRoadElevationQueriesJob(prepared, 0.15);
    let slices = 0;
    while (!job.next().done) slices += 1;
    expect(slices).toBeGreaterThan(0);
    for (let x = -60; x <= 60; x += 3.7) {
      for (let z = -60; z <= 60; z += 3.7) {
        expect(roadElevationAtPoint(x, z, prepared, 0.15)).toBe(roadElevationAtPoint(x, z, onDemand, 0.15));
      }
    }
  });
});

describe('the terrain index option', () => {
  // The ground query behind these profiles runs once per point of every road profiled,
  // and a linear scan per query was the dominant cost of the whole step — see
  // docs/performance/2026-09-04-road-elevation-terrain-index.md. The option exists so a
  // caller that already holds an index does not build a second one; what must not change
  // is the answer.
  const parks: WorldArea[] = [];
  for (let index = 0; index < 24; index += 1) {
    const x = -300 + (index % 6) * 120;
    const z = -300 + Math.floor(index / 6) * 120;
    parks.push({
      id: `wood${index}`,
      kind: index % 2 === 0 ? 'forest' : 'park',
      rings: [[{ x, z }, { x: x + 90, z }, { x: x + 90, z: z + 90 }, { x, z: z + 90 }]],
    });
  }
  const terrain = computeTerrainClearance(parks);

  const roads: WorldRoad[] = [
    { id: 'span', kind: 'primary', width: 12, structure: 'bridge', layer: 1,
      points: [{ x: -40, z: 0 }, { x: 0, z: 0 }, { x: 40, z: 0 }] },
    { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -120 }, { x: 0, z: 120 }] },
    { id: 'approach', kind: 'primary', width: 12, points: [{ x: 40, z: 0 }, { x: 260, z: 0 }] },
  ];

  it('gives byte-identical profiles whether the index is supplied or built internally', () => {
    const internal = buildRoadElevationProfiles(roads, terrain);
    const supplied = buildRoadElevationProfiles(roads, terrain, { terrainIndex: buildTerrainIndex(terrain) });
    expect([...supplied.keys()].sort()).toEqual([...internal.keys()].sort());
    for (const [roadId, profile] of internal) {
      expect(supplied.get(roadId)!.samples, roadId).toEqual(profile.samples);
    }
  });

  it('actually reads the terrain — a road over a mound sits above one on flat ground', () => {
    // Guards the plumbing against the failure that would make the test above pass
    // vacuously: an index that answered 0 everywhere.
    const overMound = buildRoadElevationProfiles(roads, terrain, { terrainIndex: buildTerrainIndex(terrain) });
    const onFlat = buildRoadElevationProfiles(roads, []);
    const highest = (profiles: ReturnType<typeof buildRoadElevationProfiles>) =>
      Math.max(...(profiles.get('under')?.samples ?? []).map((sample) => sample.height));
    expect(highest(overMound)).toBeGreaterThan(highest(onFlat));
  });
});

describe('slicing the build', () => {
  // This is the largest single step in the road phase, and CLAUDE.md's invariant is that
  // build work stays sliced — heavy work between two yields is a dropped frame. See
  // docs/performance/2026-09-04-road-elevation-slicing.md for the measured before/after.
  function corridor(count: number): WorldRoad[] {
    const roads: WorldRoad[] = [];
    for (let index = 0; index < count; index += 1) {
      const z = index * 12;
      roads.push({
        id: `ew${index}`, kind: 'residential', width: 8,
        points: [{ x: -400, z }, { x: 0, z }, { x: 400, z }],
      });
    }
    // Short spans, as OSM actually tags them, each crossing the ways beneath it.
    for (let index = 0; index < Math.max(1, Math.floor(count / 8)); index += 1) {
      const x = -300 + index * 90;
      roads.push({
        id: `br${index}`, kind: 'primary', width: 12, structure: 'bridge', layer: 1,
        points: [{ x, z: -40 }, { x, z: count * 6 }, { x, z: count * 12 + 40 }],
      });
    }
    return roads;
  }

  it('returns exactly what running it whole returns', () => {
    // The eager function drains this same generator, so what is really being checked is
    // that stopping and resuming at a yield cannot leave half-applied state behind.
    const roads = corridor(40);
    const job = buildRoadElevationProfilesJob(roads);
    let step = job.next();
    let yields = 0;
    while (!step.done) {
      yields += 1;
      step = job.next();
    }
    expect(yields).toBeGreaterThan(1);

    const eager = buildRoadElevationProfiles(roads);
    expect([...step.value.keys()].sort()).toEqual([...eager.keys()].sort());
    for (const [roadId, profile] of eager) {
      expect(step.value.get(roadId)!.samples, roadId).toEqual(profile.samples);
    }
  });

  it('yields more often on more roads, so the loops are sliced and not just the phases', () => {
    const countYields = (roads: WorldRoad[]) => {
      const job = buildRoadElevationProfilesJob(roads);
      let yields = 0;
      for (let step = job.next(); !step.done; step = job.next()) yields += 1;
      return yields;
    };
    // A fixed set of phase boundaries would give the same count either way.
    expect(countYields(corridor(700))).toBeGreaterThan(countYields(corridor(40)));
    // 700 roads take 2.6 s on an idle machine, which a full parallel run can stretch past
    // the default 5 s; a check that gates merges must not fail for that.
  }, 20_000);
});

describe('stacked bridge clearance', () => {
  it('clears the lower deck rather than its terrain baseline regardless of input order', () => {
    const { bridge, ground } = crossRoads();
    const lower = { ...ground, structure: 'bridge' as const, layer: 1 };
    const upper = { ...bridge, layer: 2 };
    for (const roads of [[lower, upper], [upper, lower]]) {
      const profiles = buildRoadElevationProfiles(roads);
      const low = sampleRoadElevation(profiles.get(lower.id)!, 50);
      const high = sampleRoadElevation(profiles.get(upper.id)!, 50);
      expect(high - low).toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 0.001);
    }
  });
});

describe('bent bridge footprint', () => {
  it('supports the outer miter and excludes the empty inner corner', () => {
    const road: WorldRoad = { id: 'bend', kind: 'primary', structure: 'bridge', width: 10,
      points: [{ x: -30, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 30 }] };
    const profiles = buildRoadElevationProfiles([road]);
    expect(roadElevationAtPoint(4, -4, profiles)).toBeGreaterThan(2);
    expect(roadElevationAtPoint(-6, 6, profiles)).toBeNull();
  });
});

describe('sampleRoadLift', () => {
  it('measures a road against its own at-grade surface along its length', () => {
    const profile = {
      roadId: 'ramp', structure: 'ground' as const, layer: 0, width: 8, unresolvedCrossings: [],
      samples: [
        { point: { x: 0, z: 0 }, distanceAlong: 0, height: 0.05 },
        { point: { x: 0, z: 40 }, distanceAlong: 40, height: 4.95, grade: 0.05 },
        { point: { x: 0, z: 80 }, distanceAlong: 80, height: 4.95, grade: 0.05 },
      ],
    };
    expect(sampleRoadLift(profile, 0, 0.05)).toBeCloseTo(0, 9);
    expect(sampleRoadLift(profile, 20, 0.05)).toBeCloseTo(2.45, 9);
    expect(sampleRoadLift(profile, 60, 0.05)).toBeCloseTo(4.9, 9);
    // Clamped to its own span at either end.
    expect(sampleRoadLift(profile, 500, 0.05)).toBeCloseTo(4.9, 9);
  });
});


describe('decks side by side', () => {
  // A bridge drawn as two carriageways 15m apart, and a street under the middle of the
  // bridge that only the first one's way crosses: its far end stops short of the second.
  const carriageways = (): WorldRoad[] => [
    { id: 'east', kind: 'trunk', width: 12, structure: 'bridge', layer: 1, oneway: 1, points: [{ x: -100, z: 0 }, { x: 100, z: 0 }] },
    { id: 'west', kind: 'trunk', width: 12, structure: 'bridge', layer: 1, oneway: 1, points: [{ x: 100, z: 15 }, { x: -100, z: 15 }] },
    { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -40 }, { x: 0, z: 7 }] },
  ];

  it('stands both carriageways of one bridge as high as the one a crossing lifted', () => {
    const profiles = buildRoadElevationProfiles(carriageways());
    const east = sampleRoadElevation(profiles.get('east')!, 100);
    const west = sampleRoadElevation(profiles.get('west')!, 100);
    expect(east).toBeGreaterThan(CROSSING_VERTICAL_CLEARANCE);
    expect(west).toBeCloseTo(east, 6);
  });

  it('leaves a bridge on another layer, or far off, at its own height', () => {
    const roads = carriageways();
    roads[1] = { ...roads[1], layer: 2 };
    const profiles = buildRoadElevationProfiles(roads);
    expect(sampleRoadElevation(profiles.get('west')!, 100)).toBeLessThan(CROSSING_VERTICAL_CLEARANCE);
    const apart = carriageways();
    apart[1] = { ...apart[1], points: [{ x: 100, z: 40 }, { x: -100, z: 40 }] };
    const apartProfiles = buildRoadElevationProfiles(apart);
    expect(sampleRoadElevation(apartProfiles.get('west')!, 100)).toBeLessThan(CROSSING_VERTICAL_CLEARANCE);
  });

  it('does not carry a lift on from partner to partner across a whole interchange', () => {
    // A third deck beside the second but not the first: the first's lift is the second's,
    // and stops there.
    const roads = [
      ...carriageways(),
      { id: 'slip', kind: 'trunk', width: 12, structure: 'bridge' as const, layer: 1, oneway: 1 as const, points: [{ x: 100, z: 30 }, { x: -100, z: 30 }] },
    ];
    const profiles = buildRoadElevationProfiles(roads);
    expect(sampleRoadElevation(profiles.get('slip')!, 100)).toBeLessThan(CROSSING_VERTICAL_CLEARANCE);
  });
});

describe('paired carriageways landing', () => {
  // One bridge drawn as two carriageways 15 m apart, and a street under its east end that
  // only the first one's way crosses. Off the east end, the first runs on 200 m without a
  // junction; the second meets a crossroads 20 m out, as Västerbron's southbound does.
  const roads = (patch: Partial<WorldRoad> = {}): WorldRoad[] => [
    { id: 'north', kind: 'secondary', width: 10, structure: 'bridge', layer: 1, oneway: 1, points: [{ x: -100, z: 0 }, { x: 0, z: 0 }, { x: 100, z: 0 }] },
    // Vertices every 50 m, as a bridge's ways have: beside one 200 m segment a lift is handed
    // to both its ends, and the whole of it stands at the lift (a known limit).
    { id: 'south', kind: 'secondary', width: 10, structure: 'bridge', layer: 1, oneway: 1, points: [100, 50, 0, -50, -100].map((x) => ({ x, z: 15 })), ...patch },
    { id: 'under', kind: 'residential', width: 8, points: [{ x: 85, z: -40 }, { x: 85, z: 7 }] },
    { id: 'north-on', kind: 'secondary', width: 10, points: [{ x: 100, z: 0 }, { x: 300, z: 0 }] },
    { id: 'south-on', kind: 'secondary', width: 10, points: [{ x: 120, z: 15 }, { x: 100, z: 15 }] },
    { id: 'cross-a', kind: 'residential', width: 8, points: [{ x: 120, z: 15 }, { x: 120, z: 80 }] },
    { id: 'cross-b', kind: 'residential', width: 8, points: [{ x: 120, z: 15 }, { x: 200, z: 15 }] },
    { id: 'north-off', kind: 'secondary', width: 10, points: [{ x: -100, z: 0 }, { x: -300, z: 0 }] },
    { id: 'south-off', kind: 'secondary', width: 10, points: [{ x: -100, z: 15 }, { x: -300, z: 15 }] },
  ];
  const heightAt = (profiles: Map<string, RoadElevationProfile>, id: string, x: number) => {
    const profile = profiles.get(id)!;
    const reversed = profile.samples[0].point.x > profile.samples[profile.samples.length - 1].point.x;
    const start = profile.samples[0].point.x;
    return sampleRoadElevation(profile, reversed ? start - x : x - start);
  };

  it('lands both carriageways at the higher one, letting go the junction that cut one short', () => {
    const profiles = buildRoadElevationProfiles(roads());
    const north = heightAt(profiles, 'north', 100);
    expect(north).toBeGreaterThan(2);
    // Within a kerb's height, so the two are one deck sheet (bridgeDecks.ts's SAME_LEVEL).
    expect(Math.abs(heightAt(profiles, 'south', 100) - north)).toBeLessThan(0.3);
    // The crossroads stands on the approach, and its streets ramp down from it.
    const crossroads = sampleRoadElevation(profiles.get('cross-a')!, 0);
    expect(crossroads).toBeGreaterThan(ROAD_BASE_ELEVATION + 0.5);
    expect(sampleRoadElevation(profiles.get('cross-a')!, 65)).toBeCloseTo(ROAD_BASE_ELEVATION, 2);
  });

  it('stands the two decks at one height along the span', () => {
    const profiles = buildRoadElevationProfiles(roads());
    // Within half a kerb's height (bridgeDecks.ts's SAME_LEVEL), so they are one sheet; the
    // most is near the west end, where the levelling eases back to the approach.
    for (let x = -90; x <= 90; x += 10) {
      expect(Math.abs(heightAt(profiles, 'south', x) - heightAt(profiles, 'north', x))).toBeLessThan(0.15);
    }
  });

  it('leaves a way of another class beside the deck at its own level', () => {
    const profiles = buildRoadElevationProfiles(roads({ kind: 'service' }));
    expect(heightAt(profiles, 'south', 100)).toBeLessThan(heightAt(profiles, 'north', 100) - 1);
    const crossroads = profiles.get('cross-a');
    if (crossroads) expect(sampleRoadElevation(crossroads, 0)).toBeCloseTo(ROAD_BASE_ELEVATION, 2);
  });
});

describe('levelPairedDecks', () => {
  /** A straight bridge along x at `z`, sampled every 5 m, `heightAt` high. */
  const deckProfile = (roadId: string, z: number, length: number, heightAt: (x: number) => number): RoadElevationProfile => ({
    roadId,
    structure: 'bridge',
    layer: 1,
    width: 12,
    samples: Array.from({ length: length / 5 + 1 }, (_, index) => ({
      distanceAlong: index * 5, point: { x: index * 5, z }, height: heightAt(index * 5), grade: 0,
    })),
    unresolvedCrossings: [],
  });
  const level = (list: RoadElevationProfile[], crossings: Parameters<typeof levelPairedDecks>[5] = [], pinned: number[] = []) => {
    const profiles = new Map(list.map((profile) => [profile.roadId, profile]));
    const partners = new Map([
      ['high', [{ vertex: 0, partner: 'low', from: 0, to: 1 }]],
      ['low', [{ vertex: 0, partner: 'high', from: 0, to: 1 }]],
    ]);
    const job = levelPairedDecks(profiles, ['high', 'low'], partners, new Map([['low', { pinned }]]), (id) => {
      const profile = profiles.get(id)!;
      return { id, kind: 'motorway', width: 12, structure: 'bridge', layer: 1, points: profile.samples.map((sample) => sample.point) };
    }, crossings);
    while (!job.next().done) { /* to completion */ }
    return (x: number) => sampleRoadElevation(profiles.get('low')!, x);
  };
  // Gröndal's: level on the hill at each end, 8 m under the other over the valley between.
  const high = () => deckProfile('high', 0, 600, () => 36);
  const sagging = () => deckProfile('low', 15, 600, (x) => 36 - 8 * Math.sin((Math.PI * x) / 600));

  it('lifts a carriageway out of a sag deeper than a crossing asks', () => {
    const low = level([high(), sagging()]);
    for (let x = 0; x <= 600; x += 20) expect(low(x)).toBeCloseTo(36, 1);
  });

  it('leaves one beside the other for less than most of its way at its own height there', () => {
    // The low one's far half bends away: what is beside is more than the clearance under.
    const low = sagging();
    for (const sample of low.samples) if (sample.distanceAlong > 300) sample.point = { x: sample.point.x, z: 80 };
    expect(level([high(), low])(300)).toBeCloseTo(28, 1);
  });

  it('never lifts one into the clearance of a deck passing over it', () => {
    const over = deckProfile('over', 0, 100, () => 38);
    over.width = 10;
    const crossing: RoadCrossing = {
      roadId: 'over', otherRoadId: 'low', point: { x: 300, z: 15 }, distanceAlong: 50, otherDistanceAlong: 300, resolution: 'road',
    };
    const turned: RoadCrossing = { ...crossing, roadId: 'low', otherRoadId: 'over', distanceAlong: 300, otherDistanceAlong: 50, resolution: 'other' };
    for (const listed of [crossing, turned]) {
      expect(level([high(), sagging(), over], [listed])(300)).toBeLessThanOrEqual(38 - CROSSING_VERTICAL_CLEARANCE + 1e-6);
    }
  });

  it('puts one sagging a couple of metres on the other\'s line, not part way to it', () => {
    // Essingeleden's: eased all along at a sixth of the road grade, it stayed 2 m low.
    const low = level([high(), deckProfile('low', 15, 300, (x) => 36 - 3 * Math.sin((Math.PI * x) / 300))]);
    for (let x = 0; x <= 300; x += 20) expect(low(x)).toBeCloseTo(36, 1);
  });

  describe('where it ends in a fork it has sagged to', () => {
    // Gullmarsplan's: down to 28 m at 400, where it forks into a deck straight on and a slip
    // road, both back up at 36 m 200 m further.
    const falling = () => deckProfile('low', 15, 400, (x) => 36 - x / 50);
    const from = (roadId: string, turn: number, heightAt = (x: number) => 28 + x / 25) => {
      const deck = deckProfile(roadId, 15, 200, heightAt);
      for (const sample of deck.samples) sample.point = { x: 400 + sample.point.x, z: 15 + sample.distanceAlong * turn };
      return deck;
    };
    const fork = (extra: RoadElevationProfile[] = [], crossings: RoadCrossing[] = [], on = from('on', 0)) => {
      const slip = from('slip', 0.4);
      const profiles = new Map([high(), falling(), on, slip, ...extra].map((profile) => [profile.roadId, profile]));
      const partners = new Map([['high', [{ vertex: 0, partner: 'low', from: 0, to: 1 }]], ['low', [{ vertex: 0, partner: 'high', from: 0, to: 1 }]]]);
      const job = levelPairedDecks(profiles, ['high', 'low', 'on', 'slip'], partners, new Map([['low', { pinned: [400] }], ['on', { pinned: [0] }], ['slip', { pinned: [0] }]]), (id) => {
        const profile = profiles.get(id)!;
        return { id, kind: 'motorway', width: 12, structure: 'bridge', layer: 1, points: profile.samples.map((sample) => sample.point) };
      }, crossings);
      while (!job.next().done) { /* to completion */ }
      return (id: string, x: number) => sampleRoadElevation(profiles.get(id)!, x);
    };

    it('brings the decks it forks into up with it, each level to its own far end', () => {
      const height = fork();
      for (const x of [100, 200, 300, 400]) expect(height('low', x)).toBeCloseTo(36, 1);
      for (const id of ['on', 'slip']) for (const x of [0, 50, 100, 200]) expect(height(id, x)).toBeCloseTo(36, 1);
    });

    it('leaves the fork where it is with anything else attached to it', () => {
      const street = from('street', -0.4);
      street.structure = 'ground';
      const height = fork([street]);
      expect(height('low', 400)).toBeCloseTo(28, 1);
      expect(height('slip', 0)).toBeCloseTo(28, 1);
    });

    it('dips a deck under what passes over it on the way', () => {
      const over = deckProfile('over', 0, 100, () => 39);
      const crossing: RoadCrossing = {
        roadId: 'over', otherRoadId: 'on', point: { x: 500, z: 15 }, distanceAlong: 50, otherDistanceAlong: 100, resolution: 'road',
      };
      const height = fork([over], [crossing]);
      expect(height('on', 0)).toBeCloseTo(36, 1);
      expect(height('on', 100)).toBeLessThanOrEqual(39 - CROSSING_VERTICAL_CLEARANCE + 1e-6);
      expect(height('slip', 100)).toBeCloseTo(36, 1);
    });

    it('ramps it up to what it clears on the way, without a step', () => {
      // Up over a road at 33 m half way, and back down: over the line it is raised to.
      const on = from('on', 0, (x) => (x < 100 ? 28 + x * 0.1 : 38 - (x - 100) * 0.02));
      const under = deckProfile('under', 0, 100, () => 33);
      const crossing: RoadCrossing = {
        roadId: 'on', otherRoadId: 'under', point: { x: 500, z: 15 }, distanceAlong: 100, otherDistanceAlong: 50, resolution: 'road',
      };
      const height = fork([under], [crossing], on);
      expect(height('on', 0)).toBeCloseTo(36, 1);
      expect(height('on', 100)).toBeGreaterThanOrEqual(33 + CROSSING_VERTICAL_CLEARANCE - 1e-6);
      for (let x = 0; x < 200; x += 5) expect(Math.abs(height('on', x + 5) - height('on', x)) / 5).toBeLessThan(0.0601);
    });

    it('brings every deck at a joint to one height', () => {
      // Held 95 m short of the fork, the deck itself can not climb all the way back to it.
      const profiles = new Map([high(), falling(), from('on', 0), from('slip', 0.4)].map((profile) => [profile.roadId, profile]));
      const beside = (partner: string) => [{ vertex: 0, partner, from: 0, to: 1 }];
      const holds = new Map([['low', { pinned: [305, 400] }], ['on', { pinned: [0] }], ['slip', { pinned: [0] }]]);
      const job = levelPairedDecks(profiles, [...profiles.keys()], new Map([['high', beside('low')], ['low', beside('high')]]), holds, (id) => {
        const profile = profiles.get(id)!;
        return { id, kind: 'motorway', width: 12, structure: 'bridge', layer: 1, points: profile.samples.map((sample) => sample.point) };
      }, []);
      while (!job.next().done) { /* to completion */ }
      const at = (id: string, x: number) => sampleRoadElevation(profiles.get(id)!, x);
      expect(at('low', 400)).toBeGreaterThan(30);
      expect(at('on', 0)).toBeCloseTo(at('low', 400), 2);
      expect(at('slip', 0)).toBeCloseTo(at('low', 400), 2);
      expect(at('low', 305)).toBeCloseTo(29.9, 2);
    });
  });

  it('does not lift one half way that is held low in the middle', () => {
    // A slip road meets it there, so the deck keeps its height at 300 m: raised either side
    // of that, it would dip to it between two humps.
    const low = level([high(), sagging()], [], [300]);
    expect(low(300)).toBeCloseTo(28, 1);
    // No steeper than a road's ramps on the way down to it.
    for (let x = 0; x < 600; x += 5) expect(Math.abs(low(x + 5) - low(x)) / 5).toBeLessThan(0.0601);
  });
});

describe('attachRoadSurfaces', () => {
  it('answers point queries on a surface drawn between two decks, as drawn', () => {
    const { bridge } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge]);
    // A quad from z=5 to z=8 along the deck's +z kerb, at 2m.
    const corners = [[-20, 2, 5], [20, 2, 5], [20, 2, 8], [-20, 2, 8]];
    attachRoadSurfaces(profiles, [{ id: 'fill', triangles: [...corners[0], ...corners[1], ...corners[2], ...corners[0], ...corners[2], ...corners[3]] }]);
    expect(roadElevationAtPoint(0, 7, profiles)).toBeCloseTo(2, 6);
    // The margin a railing asks at does not grow it: it already reaches under the deck.
    expect(roadElevationAtPoint(0, 8.1, profiles, 0.15)).toBeNull();
    // It is no road's own, so a railing leaving out its deck still finds it.
    expect(roadElevationAtPoint(0, 7, profiles, 0, Infinity, -Infinity, 'bridge-road')).toBeCloseTo(2, 6);
  });
});

describe('setDrawnRoadSurfaces', () => {
  it('answers for a road from the faces it was drawn with, not its profile\'s ribbon', () => {
    const { bridge } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge]);
    const onProfile = roadElevationAtPoint(0, 0, profiles)!;
    expect(onProfile).toBeGreaterThan(1);
    // Drawn 30cm under the profile's deck, and only from x=-10 to x=10.
    const y = onProfile - 0.3;
    setDrawnRoadSurfaces(profiles, [{ id: 'bridge-road', triangles: [-10, y, -5, 10, y, -5, 10, y, 5, -10, y, -5, 10, y, 5, -10, y, 5] }]);
    expect(roadElevationAtPoint(0, 0, profiles)).toBeCloseTo(y, 6);
    // Where nothing of it was drawn, nothing of it is stood on.
    expect(roadElevationAtPoint(30, 0, profiles)).toBeNull();
    // Still its own: a query leaving it out finds nothing.
    expect(roadElevationAtPoint(0, 0, profiles, 0, Infinity, -Infinity, 'bridge-road')).toBeNull();
  });

  it('leaves a road the ground drew to the ground', () => {
    const { bridge } = crossRoads();
    const profiles = buildRoadElevationProfiles([bridge]);
    expect(roadElevationAtPoint(0, 0, profiles)).not.toBeNull();
    setDrawnRoadSurfaces(profiles, [], ['bridge-road']);
    expect(roadElevationAtPoint(0, 0, profiles)).toBeNull();
  });
});

describe('drivable tunnels', () => {
  const way = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
    id, kind: 'primary', width: 8, points: points.map(([x, z]) => ({ x, z })), ...patch,
  });
  const south = way('south', [[0, -150], [0, 0]]);
  const tube = way('tube', [[0, 0], [0, 100], [0, 200]], { structure: 'tunnel' });
  const north = way('north', [[0, 200], [0, 350]]);
  const drivable = { drivableTunnel: (road: WorldRoad) => road.id === 'tube' };

  /** Rise over run between each pair of samples. */
  const steepest = (profile: RoadElevationProfile) => {
    let worst = 0;
    for (let index = 1; index < profile.samples.length; index += 1) {
      const a = profile.samples[index - 1];
      const b = profile.samples[index];
      const run = b.distanceAlong - a.distanceAlong;
      if (run > 1e-6) worst = Math.max(worst, Math.abs(b.height - a.height) / run);
    }
    return worst;
  };

  /** A ground of `at(x, z)` metres on an 8 m grid over ±480 m, wide enough for the fixture. */
  const samplerOf = (at: (x: number, z: number) => number) => {
    const cellSize = 8;
    const columns = 121;
    const heights = new Float32Array(columns * columns);
    for (let row = 0; row < columns; row += 1) {
      for (let column = 0; column < columns; column += 1) heights[row * columns + column] = at(-480 + column * cellSize, -480 + row * cellSize);
    }
    const elevation: WorldElevation = { minX: -480, minZ: -480, cellSize, columns, rows: columns, heights };
    return new ElevationSampler(elevation, 1);
  };

  it('digs a drivable tunnel TUNNEL_DEPTH under flat ground along its whole length', () => {
    const profiles = buildRoadElevationProfiles([south, tube, north], [], drivable);
    const samples = profiles.get('tube')!.samples;
    expect(samples.length).toBeGreaterThan(1);
    for (const sample of samples) expect(sample.height).toBeLessThanOrEqual(-TUNNEL_DEPTH + 1e-6);
  });

  it('ramps its approaches back to grade at no more than the road grade', () => {
    const profiles = buildRoadElevationProfiles([south, tube, north], [], drivable);
    for (const id of ['south', 'north']) {
      const profile = profiles.get(id)!;
      expect(steepest(profile)).toBeLessThanOrEqual(0.06 + 1e-3);
    }
    expect(profiles.get('south')!.samples[0].height).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    const northSamples = profiles.get('north')!.samples;
    expect(northSamples[northSamples.length - 1].height).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
  });

  it('digs an approach a roof and the least headroom under a street at grade crossing over it', () => {
    // 75 m into its ramp the approach is 1.5 m down: roofed under the street, the tube's
    // ceiling stood over it. No node joins the two.
    const cross = way('cross', [[-40, -75], [40, -75]], { kind: 'residential', width: 7 });
    const profiles = buildRoadElevationProfiles([south, tube, north, cross], [], drivable);
    const under = sampleRoadElevation(profiles.get('south')!, 75);
    // Left on the ground, a street is not profiled at all.
    const crossProfile = profiles.get('cross');
    const street = crossProfile ? sampleRoadElevation(crossProfile, 40) : ROAD_BASE_ELEVATION;
    expect(street).toBeCloseTo(ROAD_BASE_ELEVATION, 2);
    expect(street - under).toBeGreaterThanOrEqual(COVERED_DIG_DEPTH - 0.06);
    // Still back at grade at its far end, and no steeper than the grade it ramps at.
    expect(profiles.get('south')!.samples[0].height).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    expect(steepest(profiles.get('south')!)).toBeLessThanOrEqual(0.06 + 1e-3);
    // A street crossing where the dig is already deeper than that is left as it was.
    const deepCross = way('deep-cross', [[-40, -20], [40, -20]], { kind: 'residential', width: 7 });
    const withDeep = buildRoadElevationProfiles([south, tube, north, deepCross], [], drivable);
    // 20 m out of the portal on the 6% ramp, 4.8 m down: not dug further.
    expect(sampleRoadElevation(withDeep.get('south')!, 130)).toBeCloseTo(-TUNNEL_DEPTH + 0.06 * 20, 2);
  });

  it('marks the tube and the roads its dig reaches', () => {
    const profiles = buildRoadElevationProfiles([south, tube, north], [], drivable);
    expect(profiles.get('tube')!.tunnel).toBe('tube');
    expect(profiles.get('south')!.tunnel).toBe('approach');
    expect(profiles.get('north')!.tunnel).toBe('approach');
  });

  it('holds a junction inside the ramp at grade, and the tube climbs to it', () => {
    // A side street meeting the approach 40 m out of the portal: the junction is on the
    // ground, so the dig is spent between it and the tube, which comes up to meet it.
    const outer = way('south-outer', [[0, -150], [0, -40]]);
    const inner = way('south-inner', [[0, -40], [0, 0]]);
    const side = way('side', [[0, -40], [60, -40]]);
    const profiles = buildRoadElevationProfiles([outer, inner, side, tube, north], [], drivable);
    expect(profiles.get('side')?.tunnel).toBeUndefined();
    for (const sample of profiles.get('side')?.samples ?? []) expect(sample.height).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    const approach = profiles.get('south-inner')!;
    expect(approach.samples[0].height).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    expect(steepest(approach)).toBeLessThanOrEqual(DIG_PIN_GRADE + 1e-3);
    // 40 m at an underpass's grade: the portal is 4 m down, and the tube deepens from there.
    expect(profiles.get('tube')!.samples[0].height).toBeCloseTo(ROAD_BASE_ELEVATION - 40 * DIG_PIN_GRADE, 2);
    expect(profiles.get('tube')!.samples[1].height).toBeLessThanOrEqual(-TUNNEL_DEPTH + 1e-6);
  });

  it('does not carry the dig into a footpath or another tunnel at a junction', () => {
    // A footway and an archway (a tunnel the world does not open) leaving the ramp where
    // it is already dug: neither is a carriageway into the tunnel, and opening either over
    // the ground was the footpath underpasses this world leaves hidden.
    const outer = way('south-outer', [[0, -150], [0, -40]]);
    const inner = way('south-inner', [[0, -40], [0, 0]]);
    const footway = way('footway', [[0, -40], [-60, -40]], { kind: 'footway', width: 3 });
    const arch = way('arch', [[0, -40], [60, -40]], { kind: 'service', width: 4, structure: 'tunnel' });
    const profiles = buildRoadElevationProfiles([outer, inner, footway, arch, tube, north], [], drivable);
    expect(profiles.get('south-inner')!.tunnel).toBe('approach');
    expect(profiles.get('footway')?.tunnel).toBeUndefined();
    expect(profiles.get('arch')?.tunnel).toBeUndefined();
  });

  it('digs under the ground there, not under the sea', () => {
    const wood: WorldArea = { id: 'wood', kind: 'wood', rings: [[{ x: -60, z: 50 }, { x: 60, z: 50 }, { x: 60, z: 150 }, { x: -60, z: 150 }]] };
    const terrain = computeTerrainClearance([wood]);
    const relief = terrainHeightAt({ x: 0, z: 100 }, terrain);
    expect(relief).toBeGreaterThan(0.2);
    const profiles = buildRoadElevationProfiles([south, tube, north], terrain, { ...drivable, terrainIndex: buildTerrainIndex(terrain) });
    const middle = profiles.get('tube')!.samples.find((sample) => Math.abs(sample.point.z - 100) < 1e-6)!;
    expect(middle.height).toBeLessThanOrEqual(relief - TUNNEL_DEPTH + 1e-6);
  });

  it('leaves a tunnel that is not drivable as it was', () => {
    const profiles = buildRoadElevationProfiles([south, tube, north], []);
    expect(profiles.has('tube')).toBe(false);
  });

  /** The fixture's approaches with a vertex every 5 m, as a mapped street has them: the
   * slope limit acts at vertices, and over two a 150 m street had none to act at. */
  const dense = (id: string, from: number, to: number) =>
    way(id, Array.from({ length: Math.abs(to - from) / 5 + 1 }, (_, step) => [0, from + Math.sign(to - from) * step * 5] as [number, number]));
  const southDense = dense('south', -150, 0);
  const northDense = dense('north', 200, 350);

  it('brings an approach out of a hillside to grade where the land falls away from the portal', () => {
    // A hill over the tube, 30 m high, its faces falling at 25% to a plain at 25 m: each
    // portal opens out of the hillside a metre under the plain. Ramped at 6% over the
    // ground, the approach carried the full dig out over the plain, metres under it for a
    // hundred metres; at 6% in the world it is out within about twenty.
    const face = (outside: number) => (outside <= 0 ? 30 : Math.max(25, 30 - outside * 0.25));
    const hillside = samplerOf((_x, z) => face(Math.max(-z, z - 200)));
    const terrainIndex = buildTerrainIndex([], undefined, hillside);
    const profiles = buildRoadElevationProfiles([southDense, tube, northDense], [], { ...drivable, terrainIndex });
    const southSamples = profiles.get('south')!.samples;
    const atPortal = southSamples.find((sample) => sample.point.z > -3)!;
    expect(atPortal.height).toBeLessThan((atPortal.grade ?? 0) - 3);
    for (const sample of southSamples.filter((point) => point.point.z < -40)) {
      expect(sample.height).toBeGreaterThan((sample.grade ?? 0) - 0.5);
    }
    for (const sample of profiles.get('north')!.samples.filter((point) => point.point.z > 240)) {
      expect(sample.height).toBeGreaterThan((sample.grade ?? 0) - 0.5);
    }
  });

  it('keeps the approach ramp over the ground where the land rises away from the portal', () => {
    // A tube under a hollow's floor, the ground rising away from each portal at 10%: in the
    // world's heights alone the cut would deepen all the way up; over the ground it is out
    // within a hundred metres, as on flat ground.
    const rising = samplerOf((_x, z) => 20 + Math.max(0, Math.max(-z, z - 200)) * 0.1);
    const terrainIndex = buildTerrainIndex([], undefined, rising);
    const profiles = buildRoadElevationProfiles([southDense, tube, northDense], [], { ...drivable, terrainIndex });
    for (const sample of profiles.get('south')!.samples.filter((point) => point.point.z < -110)) {
      expect(sample.height).toBeGreaterThan((sample.grade ?? 0) - 0.5);
    }
  });

  it('keeps a tube under a hill that rises far over the line between its portals', () => {
    // Portals on a plain at 10 m, a hill 30 m higher between them. The tube's datum is the
    // line between its portals, and 30 m under the hill the tube already lies deeper than
    // TUNNEL_DEPTH there: not dug by its datum's measure, it was laid at grade, on the hill.
    // Its vertices 220 m apart, as a mapped motorway tunnel's are: the dig at each portal,
    // eased back at the road grade, no longer reached the middle one.
    const long = way('tube', [[0, 0], [0, 220], [0, 440]], { structure: 'tunnel' });
    const beyond = way('north', [[0, 440], [0, 590]]);
    const hill = samplerOf((_x, z) => 10 + (z > 30 && z < 410 ? 30 : 0));
    const terrainIndex = buildTerrainIndex([], undefined, hill);
    const profiles = buildRoadElevationProfiles([south, long, beyond], [], { ...drivable, terrainIndex });
    for (const sample of profiles.get('tube')!.samples.filter((point) => point.point.z > 40 && point.point.z < 400)) {
      expect(sample.height).toBeLessThan(hill.heightAt(sample.point.x, sample.point.z) - TUNNEL_DEPTH);
    }
  });

  it('digs the approach over real ground only from a drivable tunnel', () => {
    const plateau = samplerOf(() => 20);
    const terrainIndex = buildTerrainIndex([], undefined, plateau);
    const dug = buildRoadElevationProfiles([south, tube, north], [], { ...drivable, terrainIndex });
    const nearPortal = dug.get('south')!.samples.find((sample) => sample.point.z > -5)!;
    expect(nearPortal.height).toBeLessThan((nearPortal.grade ?? 0) - 1);

    // A tunnel dug only at a crossing, as every tunnel was before: its streets keep to the
    // real ground, which already has the cut.
    const over = way('over', [[-50, 100], [50, 100]]);
    const crossed = buildRoadElevationProfiles([south, tube, north, over], [], { terrainIndex });
    for (const sample of crossed.get('south')?.samples ?? []) {
      expect(sample.height).toBeGreaterThanOrEqual((sample.grade ?? 0) - 1e-3);
    }
  });
});

describe('ground junctions', () => {
  const way = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
    id, kind: 'tertiary', width: 8, points: points.map(([x, z]) => ({ x, z })), ...patch,
  });
  /** Height of `id`'s profile at its sample nearest (x, z), or the road's base without one. */
  const heightNear = (profiles: Map<string, RoadElevationProfile>, id: string, x: number, z: number) => {
    const profile = profiles.get(id);
    if (!profile) return ROAD_BASE_ELEVATION;
    let best = Infinity;
    let height = ROAD_BASE_ELEVATION;
    for (const sample of profile.samples) {
      const distance = Math.hypot(sample.point.x - x, sample.point.z - z);
      if (distance < best) {
        best = distance;
        height = sample.height;
      }
    }
    return height;
  };
  /** A bridge over a motorway running east-west at z = 0, its north end 15 m short of a
   * roundabout's ring: Vikdalsvägen over Värmdöleden. */
  const vikdal = () => {
    const motorway = way('motorway', [[-400, 0], [-20, 0], [20, 0], [400, 0]], { kind: 'motorway', width: 14 });
    const bridge = way('bridge', [[0, 40], [0, -40]], { structure: 'bridge', layer: 1 });
    const approach = way('approach', [[0, -40], [0, -55]]);
    // The ring, a square for the fixture, entered at its south corner.
    const ring = way('ring', [[0, -55], [20, -75], [0, -95], [-20, -75], [0, -55]]);
    const east = way('east', [[20, -75], [120, -75]]);
    const south = way('south', [[0, 40], [0, 200]]);
    return [motorway, bridge, approach, ring, east, south];
  };

  it('keeps a roundabout at the end of a bridge on the ground', () => {
    const profiles = buildRoadElevationProfiles(vikdal());
    for (const [x, z] of [[0, -55], [20, -75], [0, -95], [-20, -75]] as const) {
      expect(heightNear(profiles, 'ring', x, z)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    }
    expect(heightNear(profiles, 'east', 120, -75)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
  });

  it('brings the bridge down to the junction without a step, at the road grade', () => {
    const profiles = buildRoadElevationProfiles(vikdal());
    const bridge = profiles.get('bridge')!;
    const approach = profiles.get('approach')!;
    expect(bridge.samples[bridge.samples.length - 1].height).toBeCloseTo(approach.samples[0].height, 3);
    for (const profile of [bridge, approach]) {
      for (let index = 1; index < profile.samples.length; index += 1) {
        const a = profile.samples[index - 1];
        const b = profile.samples[index];
        expect(Math.abs(b.height - a.height)).toBeLessThanOrEqual((b.distanceAlong - a.distanceAlong) * 0.06 + 1e-3);
      }
    }
  });

  it('digs the road under the bridge for the clearance the junction held it short of', () => {
    const profiles = buildRoadElevationProfiles(vikdal());
    const over = heightNear(profiles, 'bridge', 0, 0);
    const under = heightNear(profiles, 'motorway', 0, 0);
    expect(over - under).toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 0.06);
    expect(under).toBeLessThan(-1);
    expect(profiles.get('motorway')!.tunnel).toBe('approach');
    // And back to grade along it.
    expect(heightNear(profiles, 'motorway', -400, 0)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
  });

  it('still lifts a bridge the full clearance where its approach has room', () => {
    const roads = vikdal().filter((road) => road.id !== 'ring' && road.id !== 'east');
    roads.push(way('north', [[0, -55], [0, -300]]));
    const profiles = buildRoadElevationProfiles(roads);
    expect(heightNear(profiles, 'bridge', 0, 0) - ROAD_BASE_ELEVATION).toBeCloseTo(CROSSING_VERTICAL_CLEARANCE, 1);
    expect(heightNear(profiles, 'motorway', 0, 0)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    expect(profiles.get('motorway')?.tunnel).toBeUndefined();
  });

  it('carries a lift on through a motorway diverge, which is not a street junction', () => {
    const over = way('over', [[-200, 0], [200, 0]], { kind: 'motorway', structure: 'bridge', layer: 1, points: [{ x: -30, z: 0 }, { x: 30, z: 0 }] });
    const under = way('under', [[0, -100], [0, 100]]);
    const main = way('main', [[30, 0], [45, 0], [300, 0]], { kind: 'motorway' });
    const slip = way('slip', [[45, 0], [120, 12], [300, 40]], { kind: 'motorway', ramp: true });
    const back = way('back', [[-300, 0], [-30, 0]], { kind: 'motorway' });
    const profiles = buildRoadElevationProfiles([over, under, main, slip, back]);
    expect(heightNear(profiles, 'over', 0, 0) - ROAD_BASE_ELEVATION).toBeCloseTo(CROSSING_VERTICAL_CLEARANCE, 1);
    expect(heightNear(profiles, 'slip', 45, 0)).toBeGreaterThan(2);
    expect(profiles.get('under')?.tunnel).toBeUndefined();
  });

  it('does not let a garage ramp dig the junction it leaves from', () => {
    const tube = way('garage', [[0, 0], [0, 30]], { kind: 'service', structure: 'tunnel', layer: -1 });
    const ramp = way('ramp', [[0, -10], [0, 0]], { kind: 'service' });
    const street = way('street', [[-100, -10], [0, -10], [100, -10]], { kind: 'minor' });
    const profiles = buildRoadElevationProfiles([tube, ramp, street], [], { drivableTunnel: (road) => road.id === 'garage' });
    expect(heightNear(profiles, 'street', 0, -10)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    expect(heightNear(profiles, 'street', 60, -10)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    expect(profiles.get('street')?.tunnel).toBeUndefined();
    expect(heightNear(profiles, 'ramp', 0, 0)).toBeCloseTo(ROAD_BASE_ELEVATION - 10 * DIG_PIN_GRADE, 2);
  });

  it('digs a long straight road only under the bridge, not along the whole of its one segment', () => {
    // Värmdöleden mapped as one 800 m segment: a dig at the segment's two vertices sank
    // all of it.
    const roads = vikdal().map((road) => (road.id === 'motorway' ? way('motorway', [[-400, 0], [400, 0]], { kind: 'motorway', width: 14 }) : road));
    const profiles = buildRoadElevationProfiles(roads);
    expect(heightNear(profiles, 'bridge', 0, 0) - heightNear(profiles, 'motorway', 0, 0)).toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 0.06);
    const motorway = profiles.get('motorway')!;
    expect(sampleRoadElevation(motorway, 400)).toBeLessThan(-1);
    for (const along of [0, 150, 650, 800]) expect(sampleRoadElevation(motorway, along)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
  });

  it('brings a drivable tube up to the deck it comes out onto rather than digging the deck', () => {
    // The tube's dig carried into the deck flattened it onto the ground, under the street
    // it crosses, as Klaratunneln's approach did to Centralbron's upper deck.
    const deck = way('deck', [[0, 0], [100, 0]], { kind: 'primary', structure: 'bridge', layer: 1 });
    const under = way('under', [[50, -100], [50, 100]]);
    const link = way('link', [[100, 0], [140, 0]], { kind: 'primary' });
    const tube = way('tube', [[140, 0], [400, 0]], { kind: 'primary', structure: 'tunnel', layer: -1 });
    const west = way('west', [[-200, 0], [0, 0]], { kind: 'primary' });
    const profiles = buildRoadElevationProfiles([deck, under, link, tube, west], [], { drivableTunnel: (road) => road.id === 'tube' });
    expect(heightNear(profiles, 'deck', 50, 0) - ROAD_BASE_ELEVATION).toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 0.06);
    expect(profiles.get('deck')?.tunnel).toBeUndefined();
    expect(heightNear(profiles, 'deck', 100, 0)).toBeGreaterThanOrEqual(ROAD_BASE_ELEVATION - 1e-3);
    expect(heightNear(profiles, 'link', 100, 0)).toBeCloseTo(heightNear(profiles, 'deck', 100, 0), 2);
    expect(heightNear(profiles, 'tube', 140, 0)).toBeCloseTo(heightNear(profiles, 'link', 140, 0), 2);
    expect(heightNear(profiles, 'tube', 300, 0)).toBeLessThan(ROAD_BASE_ELEVATION - 1);
  });

  it('brings a deck down to the portal of the tube it runs straight into', () => {
    // Söderleden out of its tunnel onto the bridge at Slussen: the tube came up to its grade
    // at the portal and no further, and the deck stood its full lift over it there.
    const west = way('west', [[-200, 0], [0, 0]], { kind: 'trunk' });
    const deck = way('deck', [[0, 0], [60, 0]], { kind: 'trunk', structure: 'bridge', layer: 1 });
    const tube = way('tube', [[60, 0], [300, 0]], { kind: 'trunk', structure: 'tunnel', layer: -1 });
    const profiles = buildRoadElevationProfiles([west, deck, tube], [], { drivableTunnel: (road) => road.id === 'tube' });
    expect(heightNear(profiles, 'deck', 60, 0)).toBeCloseTo(heightNear(profiles, 'tube', 60, 0), 2);
    expect(heightNear(profiles, 'deck', 0, 0)).toBeCloseTo(heightNear(profiles, 'west', 0, 0), 2);
    expect(heightNear(profiles, 'tube', 200, 0)).toBeLessThan(ROAD_BASE_ELEVATION - 1);
  });

  it('carries a portal\'s hold on along a deck to the deck beyond it', () => {
    // Essingeleden's decks on Stora Essingen: the deck at the portal was brought down to it,
    // but never relaxed along its length afterwards, and the deck beyond stood 6.4 m over its
    // far end.
    const west = way('west', [[-200, 0], [0, 0]], { kind: 'motorway' });
    const far = way('far', [[0, 0], [30, 0]], { kind: 'motorway', structure: 'bridge', layer: 1 });
    const near = way('near', [[30, 0], [60, 0]], { kind: 'motorway', structure: 'bridge', layer: 1 });
    const tube = way('tube', [[60, 0], [300, 0]], { kind: 'motorway', structure: 'tunnel', layer: -1 });
    const profiles = buildRoadElevationProfiles([west, far, near, tube], [], { drivableTunnel: (road) => road.id === 'tube' });
    expect(heightNear(profiles, 'far', 30, 0)).toBeCloseTo(heightNear(profiles, 'near', 30, 0), 2);
    expect(heightNear(profiles, 'near', 60, 0)).toBeCloseTo(heightNear(profiles, 'tube', 60, 0), 2);
  });

  it('meets a tube and the decks at the two ends of a short street between them', () => {
    // At Tegelbacken a street 35 m long is dug at one end for a tunnel's approach and runs
    // onto two decks at the other. It cannot climb from the one to the other in its length,
    // and whichever end it met, it stepped at the other: the decks stood 3.5 m over it.
    const tube = way('tube', [[-300, 0], [0, 0]], { kind: 'secondary', structure: 'tunnel', layer: -1 });
    const street = way('street', [[0, 0], [35, 0]], { kind: 'secondary' });
    const deck = way('deck', [[35, 0], [200, 0]], { kind: 'trunk', structure: 'bridge', layer: 1 });
    const twin = way('twin', [[35, 0], [200, 10]], { kind: 'trunk', structure: 'bridge', layer: 1 });
    const beyond = way('beyond', [[200, 0], [200, 10], [400, 5]], { kind: 'trunk' });
    const under = way('under', [[60, -100], [60, 100]]);
    const profiles = buildRoadElevationProfiles([tube, street, deck, twin, beyond, under], [], { drivableTunnel: (road) => road.id === 'tube' });
    const end = heightNear(profiles, 'street', 35, 0);
    expect(heightNear(profiles, 'deck', 35, 0)).toBeCloseTo(end, 2);
    expect(heightNear(profiles, 'twin', 35, 0)).toBeCloseTo(end, 2);
    expect(heightNear(profiles, 'street', 0, 0)).toBeCloseTo(heightNear(profiles, 'tube', 0, 0), 2);
  });

  it('keeps a street out of a portal at the tube\'s height there, lifted to a deck beyond it', () => {
    // Skanstull: a short street from a tube's portal to a deck. Lifted to the deck, it handed
    // the tube its floor, the tube's ceiling held the tube at its grade, and the street stood
    // 1.7 m over the portal.
    const tube = way('tube', [[-300, 0], [0, 0]], { kind: 'trunk', structure: 'tunnel', layer: -2 });
    const street = way('street', [[0, 0], [20, 0]], { kind: 'trunk' });
    const deck = way('deck', [[20, 0], [200, 0]], { kind: 'trunk', structure: 'bridge', layer: 1 });
    const under = way('under', [[100, -100], [100, 100]]);
    const beyond = way('beyond', [[200, 0], [400, 0]], { kind: 'trunk' });
    const profiles = buildRoadElevationProfiles([tube, street, deck, under, beyond], [], { drivableTunnel: (road) => road.id === 'tube' });
    expect(heightNear(profiles, 'street', 0, 0)).toBeCloseTo(heightNear(profiles, 'tube', 0, 0), 2);
    expect(heightNear(profiles, 'street', 20, 0)).toBeCloseTo(heightNear(profiles, 'deck', 20, 0), 2);
  });

  it('does not join a rail tunnel to a street whose end falls on one of its vertices', () => {
    // Eight metres under Slussen a rail tunnel has a vertex within the node snap of a
    // street's end: joined there, the tube's dig was carried up into the street.
    const rail = way('rail', [[-200, 0], [0, 0], [200, 0]], { kind: 'subway', width: 6, structure: 'tunnel', layer: -3 });
    const street = way('street', [[0, 0.3], [0, 150]], { kind: 'minor' });
    const other = way('other', [[-80, 150], [0, 150], [80, 150]], { kind: 'minor' });
    const options = { drivableTunnel: (road: WorldRoad) => road.id === 'rail', track: (road: WorldRoad) => road.id === 'rail' };
    const profiles = buildRoadElevationProfiles([rail, street, other], [], options);
    expect(heightNear(profiles, 'rail', 0, 0)).toBeLessThan(-TUNNEL_DEPTH + 1e-3);
    expect(heightNear(profiles, 'street', 0, 0.3)).toBeCloseTo(ROAD_BASE_ELEVATION, 3);
    expect(profiles.get('street')?.tunnel).toBeUndefined();
  });

  it('does not join a street to a bridge it passes under where a vertex of each falls within the snap', () => {
    // At Järva krog a street runs under a ramp bridge at a shallow angle, a vertex of each
    // 0.7 m apart: joined there, the street was lifted to the deck and the deck pulled onto it.
    const bridge = way('bridge', [[-150, 0], [-60, 0], [0, 0], [60, 0], [150, 0]], { kind: 'tertiary', structure: 'bridge', layer: 1 });
    const street = way('street', [[-150, -40], [0, 0.6], [150, 40]], { kind: 'minor' });
    const westEnd = way('west', [[-150, -40], [-150, -120]], { kind: 'minor' });
    const eastEnd = way('east', [[150, 40], [150, 120]], { kind: 'minor' });
    const profiles = buildRoadElevationProfiles([bridge, street, westEnd, eastEnd], []);
    expect(heightNear(profiles, 'street', 0, 0.6)).toBeLessThan(ROAD_BASE_ELEVATION + 0.5);
    expect(heightNear(profiles, 'bridge', 0, 0) - heightNear(profiles, 'street', 0, 0.6)).toBeGreaterThan(CROSSING_VERTICAL_CLEARANCE - 0.5);
  });

  it('digs a tube a clearance under the tube it crosses, not under that tube\'s ground', () => {
    // Förbifart Stockholm's tubes at Skärholmen: each dug its depth, and the one under taken a
    // clearance below the other's baseline, two crossing tubes stood at one height.
    const upper = way('upper', [[-300, 0], [-100, 0], [100, 0], [300, 0]], { kind: 'motorway', structure: 'tunnel', layer: -1 });
    const lower = way('lower', [[0, -300], [0, -100], [0, 100], [0, 300]], { kind: 'motorway', structure: 'tunnel', layer: -2 });
    const tubes = { drivableTunnel: () => true };
    const profiles = buildRoadElevationProfiles([upper, lower], [], tubes);
    expect(heightNear(profiles, 'upper', 0, 0) - heightNear(profiles, 'lower', 0, 0)).toBeGreaterThan(CROSSING_VERTICAL_CLEARANCE - 0.05);
  });

  it('digs the bottom of a stack of tubes under the one over it once that one is dug', () => {
    // The crossings run lowest winner first, so the bottom tube was dug before the middle one
    // went under the top one, against a middle tube still at its first depth.
    const top = way('top', [[-300, 0], [-100, 0], [100, 0], [300, 0]], { kind: 'motorway', structure: 'tunnel', layer: -1 });
    const middle = way('middle', [[0, -300], [0, -100], [0, 100], [0, 300]], { kind: 'motorway', structure: 'tunnel', layer: -2 });
    const bottom = way('bottom', [[-300, 80], [-100, 80], [100, 80], [300, 80]], { kind: 'motorway', structure: 'tunnel', layer: -3 });
    const tubes = { drivableTunnel: () => true };
    const profiles = buildRoadElevationProfiles([top, middle, bottom], [], tubes);
    expect(heightNear(profiles, 'top', 0, 0) - heightNear(profiles, 'middle', 0, 0)).toBeGreaterThan(CROSSING_VERTICAL_CLEARANCE - 0.05);
    expect(heightNear(profiles, 'middle', 0, 80) - heightNear(profiles, 'bottom', 0, 80)).toBeGreaterThan(CROSSING_VERTICAL_CLEARANCE - 0.05);
  });

  it('holds a crossroads at grade where a motorway slip road ends in it', () => {
    // Roslagstull: the slip road off a deck runs straight on into one street and the other
    // two streets into each other, which read as a motorway merge, and the crossroads stood
    // 2.1 m up with the deck's lift.
    const deck = way('deck', [[-160, 0], [-100, 0], [-40, 0]], { kind: 'motorway', ramp: true, structure: 'bridge', layer: 1 });
    const slip = way('slip', [[-40, 0], [0, 0]], { kind: 'motorway', ramp: true });
    const east = way('east', [[0, 0], [120, 0]], { kind: 'secondary' });
    const north = way('north', [[0, 0], [0, 120]], { kind: 'secondary' });
    const south = way('south', [[0, 0], [0, -120]], { kind: 'primary' });
    const under = way('under', [[-48, -80], [-48, 80]], { kind: 'primary' });
    const profiles = buildRoadElevationProfiles([deck, slip, east, north, south, under], []);
    // Still up off the crossroads. Read at -53, a sample of its own: at -48 the nearest
    // sample used to be -53's, and a faired deck (deckFairing.ts) has one nearer, on the
    // same straight line down to the slip road, 2.9 m up.
    expect(heightNear(profiles, 'deck', -53, 0)).toBeGreaterThan(ROAD_BASE_ELEVATION + 3);
    expect(heightNear(profiles, 'east', 0, 0)).toBeLessThan(ROAD_BASE_ELEVATION + 0.15);
    expect(heightNear(profiles, 'slip', 0, 0)).toBeLessThan(ROAD_BASE_ELEVATION + 0.15);
  });

  it('closes a seam a little apart at a node or a ring to the higher way, and leaves a wide one', () => {
    // Roslagstull: a slip road out of its cutting met the ramp bridge it runs onto 0.4 m
    // under the bridge's end, all its grade could climb in the 12 m it had.
    const slip = way('slip', [[-12, 0], [-0.1, 0], [0, 0]], { kind: 'motorway', ramp: true });
    const deck = way('deck', [[0, 0], [60, 0]], { kind: 'motorway', ramp: true, structure: 'bridge', layer: 1 });
    const far = way('far', [[0, 50], [60, 50]], { kind: 'service' });
    const spur = way('spur', [[60, 50], [60, 90]], { kind: 'service' });
    const pier = way('pier', [[100, 100], [110, 100], [110, 110], [100, 100]], { kind: 'pier' });
    const stub = way('stub', [[200, 0], [210, 0]], { kind: 'service' });
    const onward = way('onward', [[210, 0], [220, 0]], { kind: 'service' });
    const lane = way('lane', [[210, 0], [210, 30]], { kind: 'service' });
    const roads = [slip, deck, far, spur, pier, stub, onward, lane];
    const finals = new Map([
      // 0.2 m under the deck's end: within SEAM_CLOSE_METERS, so the heights line up.
      // (At Roslagstull it was 0.4 m, which since 2026-12-15 is left as two ways.)
      ['slip', [-0.9, -0.11, -0.1]],
      ['deck', [0.1, 4]],
      ['far', [0, 0]],
      ['spur', [3, 3]],
      ['pier', [0, 0, 0, 0.2]],
      ['stub', [0, 0.5]],
      ['onward', [0, 0]],
    ]);
    const datumOf = new Map(roads.map((road) => [road.id, new Float64Array(road.points.length).fill(2)]));
    const roadIndexById = new Map(roads.map((road, at) => [road.id, at]));
    const cumDist = new Map(roads.map((road) => [road.id, road.points.map((point) => point.x - road.points[0].x + Math.abs(point.z - road.points[0].z))]));
    const nodesAt = (point: { x: number; z: number }, exclude: number) => roads.flatMap((road, roadIndex) => road.points.flatMap((other, vertex) => (roadIndex !== exclude && other.x === point.x && other.z === point.z ? [{ roadIndex, vertex }] : [])));
    const job = closeSeamsJob(finals, roads, roadIndexById, datumOf, cumDist, nodesAt);
    while (!job.next().done) { /* drained */ }
    // Raised at the node, and eased back down along the slip road rather than standing up
    // off the decimetre before it.
    const [start, before, atNode] = finals.get('slip')!;
    expect(atNode).toBeCloseTo(0.1, 9);
    expect(before).toBeCloseTo(0.1 - 0.1 * 0.1, 9);
    expect(start).toBe(-0.9);
    expect(finals.get('deck')).toEqual([0.1, 4]);
    expect(finals.get('far')).toEqual([0, 0]);
    expect(finals.get('spur')).toEqual([3, 3]);
    // A ring closes on itself.
    expect(finals.get('pier')![0]).toBeCloseTo(0.2, 9);
    // Nor is one closed where a way the builder left on the ground (no profile) meets it.
    expect(finals.get('onward')).toEqual([0, 0]);
  });

  it('still joins a street that ends on a vertex of a bridge, within the snap', () => {
    const deck = way('deck', [[-150, 0], [0, 0], [150, 0]], { kind: 'tertiary', structure: 'bridge', layer: 1 });
    const spur = way('spur', [[0, 0.5], [0, 80]], { kind: 'service' });
    const profiles = buildRoadElevationProfiles([deck, spur], []);
    expect(Math.abs(heightNear(profiles, 'spur', 0, 0.5) - heightNear(profiles, 'deck', 0, 0))).toBeLessThan(0.15);
  });
});
