/**
 * Procedurally places lamp posts along road centerlines — independent of whatever
 * street-lamp nodes a data source happens to map — so every street reads as lit
 * instead of only the rare OSM way that was manually tagged `highway=street_lamp`.
 * Pure geometry in, placements out; threeWorld turns placements into instanced meshes.
 */
import { getRoadFamily, PIER_KIND } from '@/world/roads/roadStyle';
import { PavementOccupancy } from './pavementOccupancy';
import { isInAnyWater, isInsideAnyBuilding, isPavementClear, isPointOnAnyRoad, roadReaches } from '@/world/roads/roadClearance';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

/**
 * What kind of lamp stands at a placement. Stockholm lights its main roads from tall
 * columns with an outreach arm that hangs the luminaire over the lane, its side streets
 * from short post-top lanterns, and its bridges from low posts along the parapet. One
 * shape for all three made a motorway and a cul-de-sac read the same by day, and gave a
 * lamp's yaw nothing to show: a cylinder with a ball on top looks the same from every side.
 */
export type LampStyle = 'arm' | 'post' | 'deck';

interface LampShape {
  /** Height of the column above the surface the post stands on, in meters. */
  poleHeight: number;
  /** How far the luminaire hangs out from the column toward the carriageway. */
  outreach: number;
  /** The highest point drawn above that surface: a lantern's cap, a luminaire's top. What
   * a tree's crown must clear, which the column alone understates by the head on top of
   * it. streetLightMeshes.test.ts holds it to what the meshes draw. */
  top: number;
}

/**
 * Column height and outreach per style. The arm is long enough to carry the head past
 * LAMP_SETBACK and over the first lane, which is the point of a column standing that far
 * back; a deck post is short because it stands inside the parapet line, where a full
 * column would tower over the railing it is meant to belong to.
 */
export const LAMP_SHAPES: Readonly<Record<LampStyle, LampShape>> = {
  arm: { poleHeight: 8, outreach: 2.1, top: 8.04 },
  post: { poleHeight: 4.6, outreach: 0, top: 4.99 },
  deck: { poleHeight: 3.5, outreach: 0, top: 3.83 },
};

/** Which style a lamp beside `kind` takes. A deck wins over the road's rank: a main road
 * crossing a bridge has no verge out there for a tall column to stand on. */
function lampStyleFor(kind: string, onDeck: boolean): LampStyle {
  if (onDeck) return 'deck';
  return getRoadFamily(kind) === 'major' ? 'arm' : 'post';
}

/** Lens centre relative to the column's top, in meters: an arm lamp's lens is the
 * underside of the luminaire hung from the arm, a lantern's sits on top of its post. */
const LENS_DROP: Readonly<Record<LampStyle, number>> = { arm: -0.12, post: 0.14, deck: 0.12 };

/**
 * Where a lamp's lens is: over the column for a post, at the tip of the arm for an arm
 * lamp. The mesh, its halo and anything else that wants to know where the light comes
 * from ask this, so they cannot drift apart.
 */
export function lampLensPosition(lamp: LampPlacement): { x: number; y: number; z: number } {
  const shape = LAMP_SHAPES[lamp.style];
  return {
    x: lamp.x + Math.sin(lamp.facing) * shape.outreach,
    y: lamp.y + shape.poleHeight + LENS_DROP[lamp.style],
    z: lamp.z + Math.cos(lamp.facing) * shape.outreach,
  };
}

export interface LampPlacement {
  /** Stable prop id matching registerWorldProps.ts, assigned when the street layer finalizes lamps. */
  id?: string;
  x: number;
  z: number;
  /** Height of the surface the post stands on: the terrain under it, or the deck it is
   * bolted to. Posts used to be planted at y=0 regardless, which left every lamp beside a
   * bridge hanging in mid-air next to a deck several meters above it. */
  y: number;
  /** Yaw (radians) of the road segment the lamp sits beside, for orienting its pole. */
  yaw: number;
  /**
   * Yaw (radians) pointing from the post toward the carriageway it lights, in the same
   * convention as `yaw` ((sin, cos) is the direction in local x/z). A lamp is aimed at
   * the road, not at the verge it stands on: its pool of light is centred over the lane
   * (lampLightMap.ts), and without this the walk's side was thrown away and nothing
   * downstream could tell which way a post faces.
   */
  facing: number;
  /** True where the post stands *on* a road deck rather than on the ground beside the
   * road — it is set inboard of the paved edge, inside the parapet, because there is no
   * verge out there to plant it in. */
  onDeck: boolean;
  /** Which kind of lamp this is — see LampStyle and lampStyleFor. */
  style: LampStyle;
}

/**
 * What the placement walk needs to know about the surfaces under it. Both are optional:
 * without them lamps fall back to standing at y=0 beside the road, which is what they did
 * before decks existed and is still right for a preview grid or a fixture with no terrain.
 */
export interface LampSurface {
  /** Metres between posts along one side, LAMP_SPACING unless the caller asks for more
   * (the game's build does: STREET_LAMP_SPACING). */
  spacing?: number;
  /** Ground height beside the road — the landuse extrusion under this point. */
  groundHeightAt?: (x: number, z: number) => number;
  /**
   * Surface height of *this* road at `distanceAlong` meters from its own start and `across`
   * its width — a fraction of the half-width toward `(-dirZ, dirX)` of the segment walked,
   * the side roadRibbonFrames puts the `+offset` kerb on, and 0 on the centreline — or null
   * where the road has no elevation profile at all, which is the overwhelming majority of
   * them and means "at grade, wherever the terrain is".
   *
   * Keyed to the road being walked rather than to a point in space on purpose. A point
   * query answers with the highest deck covering it, so a lamp planted beside the street
   * that runs *under* a viaduct would have been handed the viaduct's height and hoisted
   * onto a deck it has nothing to do with.
   */
  deckHeightAlong?: (road: WorldRoad, distanceAlong: number, across: number) => number | null;
  /** The top of a deck's sidewalk at (x, z) on the deck that is `deck` high there, or null
   * where none is. Where a footway is part of a street's deck (bridgeDecks.ts) the sidewalk
   * is outside the carriageway, and a lamp stands on it rather than in the lane. */
  deckSidewalkAt?: (x: number, z: number, deck: number) => number | null;
  /** Whether a railing stands by (x, z), given where the raised roads have theirs. Those are
   * lit from their railings (bridgeLamps.ts): this walk then leaves out every deck, and the
   * verge beside a ramp's foot that a railing already runs along. */
  railedAt?: (x: number, z: number) => boolean;
  /** Water a verge lamp must not stand in. A shore road's verge is often a metre from
   * the lake, and a post planted there stands on the lake bed. */
  water?: readonly WorldArea[];
  /** What already stands beside the road (pavementOccupancy.ts). A verge lamp keeps out
   * of it and adds itself to it. A deck lamp takes no pavement there, since nothing else
   * stands on a deck and what stands under one is not in its way, but it still counts
   * among the lamps for LAMP_MIN_SEPARATION. */
  occupancy?: PavementOccupancy;
}

/** Meters between consecutive posts along one side of a qualifying road. Real streets
 * are lit more sparsely than a dense downtown grid's lamp count once suggested. */
export const LAMP_SPACING = 45;
/**
 * The spacing the game lights its streets at. Wider spacing keeps per-street lamp posts,
 * shadow casters and light-map splats lower while still reading as lit streets.
 */
export const STREET_LAMP_SPACING = 55;
/** Clearance beyond the road's paved edge before planting a post. */
const LAMP_SETBACK = 1.4;
/** The pavement a verge post takes, base plate included. */
export const LAMP_FOOTPRINT = 0.25;
/**
 * Two posts this near each other are one too many, when they light the same carriageway.
 * A way that continues another put its first post a few metres past the last one's final
 * post; a street crossing a tile seam arrives as two clipped copies overlapping in the
 * tiles' buffer, each lighting it; the inner posts of a dual carriageway's two ways fell
 * side by side in its reservation; and every way that starts at a junction put its first
 * post there, so where three or four met, as many stood on the one corner. Well under
 * LAMP_SPACING, so a road's own rhythm never trips it.
 *
 * The same carriageway means no carriageway between the two posts, or (for the junction)
 * the other post's road running through this one's own point on its centreline. A
 * parallel way's posts stand across a carriageway from this way's and light that one:
 * counted against every lamp, a service road beside a street lost most of its posts.
 */
export const LAMP_MIN_SEPARATION = 12;
/** How near a post's own point on the centreline another lamp's road must pass to run
 * through it: a shared junction node, a continuation's end. */
const THROUGH_REACH = 1;
/** How far along the kerb, and in what steps, a post may move from its spacing to find a
 * spot it can stand on: past a tree's trunk, a shelter's end or a building's corner. Small
 * against LAMP_SPACING, so the rhythm still reads as even. */
const LAMP_SHIFT = 4.5;
const LAMP_SHIFT_STEP = 1.5;
/**
 * How much further back than LAMP_SETBACK a post may stand when the kerb has no spot in
 * reach: far enough to clear a pavement the map draws as its own way, a couple of metres
 * wide and running right along the kerb, which no shift along the kerb gets off. Only then,
 * and only after that, the kerb across the road: the inner kerb of a dual carriageway is
 * the other carriageway. On the cached map those two cost 131 of the 350 posts due
 * (pavements 48, carriageways 83), and every other post down a dual carriageway.
 */
const LAMP_SETBACK_STEPS: readonly number[] = [0.9, 1.8, 2.7];
/** Spacing of the points between the kerb's spot and one stepped back from it that must be
 * out of every building: thinner than any footprint a map draws, a garage row's included. */
const SETBACK_PROBE = 0.3;

/**
 * How far the road surface has to stand over the ground beside it before a lamp is treated
 * as a deck lamp. Matches `ROAD_DECK_LIFT`'s own reasoning — a landuse mound tops out
 * around 1.2m, so anything past this is a structure, not a road riding over a park border.
 */
const DECK_LAMP_MIN_LIFT = 1.5;

/**
 * Meters in from the paved edge a deck lamp stands. Just inboard of the railing line
 * (`bridgeRailings.ts`'s RAILING_INSET, 0.3m) so the post stands against the parapet
 * rather than inside it — and no further, because every extra centimetre is taken out of
 * the running lane a deck has no verge to spare beside.
 */
const LAMP_DECK_INSET = 0.7;
/** Metres past the carriageway's edge a deck lamp stands where the deck's sidewalk is out
 * there: behind the kerb stone, not on it. */
const LAMP_DECK_OUTSET = 0.6;

/** Road indices sorted by each road's first point, then its last, then its id: a function
 * of the roads alone, whatever order the snapshot listed them in. */
function walkOrder(roads: readonly WorldRoad[]): number[] {
  const order = roads.map((_road, index) => index);
  const coordinate = (road: WorldRoad, end: number, axis: 'x' | 'z') => {
    const point = road.points[end < 0 ? road.points.length - 1 : 0];
    return point ? point[axis] : 0;
  };
  return order.sort((a, b) => {
    const ra = roads[a];
    const rb = roads[b];
    return coordinate(ra, 0, 'x') - coordinate(rb, 0, 'x')
      || coordinate(ra, 0, 'z') - coordinate(rb, 0, 'z')
      || coordinate(ra, -1, 'x') - coordinate(rb, -1, 'x')
      || coordinate(ra, -1, 'z') - coordinate(rb, -1, 'z')
      || (ra.id < rb.id ? -1 : ra.id > rb.id ? 1 : 0);
  });
}

/** What a spot along the kerb offers a verge post. */
type SpotVerdict = 'blocked' | 'under-crown' | 'clear';

/**
 * Where along the segment a post goes: the shift from `traveled`, nearest first and never
 * off the segment, of the first spot `judge` calls clear, else of the first it will at
 * least stand on (in a crown's leaves), else null.
 */
function vergeSpot(traveled: number, segmentLength: number, judge: (shift: number) => SpotVerdict): number | null {
  let fallback: number | null = null;
  const attempts = 2 * Math.floor(LAMP_SHIFT / LAMP_SHIFT_STEP);
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    // 0, then +1, -1, +2, -2... steps.
    const shift = attempt === 0 ? 0 : (attempt & 1 ? 1 : -1) * ((attempt + 1) >> 1) * LAMP_SHIFT_STEP;
    if (traveled + shift < 0 || traveled + shift > segmentLength) continue;
    const verdict = judge(shift);
    if (verdict === 'clear') return shift;
    if (verdict === 'under-crown' && fallback === null) fallback = shift;
  }
  return fallback;
}

/**
 * Roads walked between two yields. All of the walk's state (spacing, side, distance
 * along) resets at every road, so where it pauses cannot change what it places; and at a
 * few dozen candidates per road, sixteen roads sit well inside one frame's build slice.
 */
const ROADS_PER_YIELD = 16;
/**
 * Spots judged between two yields as well, counted across roads and between posts. A post
 * with nowhere at its kerb searches up to eight rows of spots (LAMP_SETBACK_STEPS, both
 * kerbs) where it used to search one, and sixteen roads of blocked posts, a dual
 * carriageway's or a street with its pavements mapped, ran 6-7ms at the 95th percentile.
 * At this many, the cached map's slices are back to the 3ms they were before.
 */
const CHECKS_PER_YIELD = 100;

/**
 * Walks each road's polyline and drops a lamp every LAMP_SPACING meters, alternating
 * sides so the street reads as evenly lit rather than one-sided. Footways/cycleways
 * are skipped — pedestrian paths get ambiance from nearby street lighting instead of
 * their own posts, keeping density sane in parks and along riverside trails.
 *
 * Where the road at that point is a deck, the post moves *inboard* of the paved edge and
 * stands on the deck itself. Outboard is where a lamp belongs on a street and is thin air
 * on a bridge; and the clearance check that keeps a street lamp off the carriageway is
 * exactly wrong there, since the deck is the only ground the post has.
 *
 * A post due within LAMP_MIN_SEPARATION of another lighting the same carriageway is left
 * out. A verge post that cannot stand where it was due
 * (on a carriageway, in a building or the water, or in what `surface.occupancy` holds)
 * moves up to LAMP_SHIFT along the kerb to the nearest spot it can, preferring one with its
 * column and head out of the trees the occupancy holds, and otherwise standing in their
 * leaves. With nowhere there, it tries further back from the kerb, behind a pavement mapped
 * as its own way, and then the kerb across the road (LAMP_SETBACK_STEPS); with nowhere to
 * stand at all, it is left out too. (The world build puts only the
 * surveyed trees in it: the scattered ones give way to the posts instead.) The rhythm carries on from where the post was due,
 * so a shift never accumulates down the street.
 *
 * A generator because a snapshot's worth of candidates is tens of milliseconds of
 * clearance tests, which as one call was a dropped frame on every surface rebuild.
 */
export function* generateStreetLightsJob(
  roads: WorldRoad[],
  buildings: WorldBuilding[] = [],
  surface: LampSurface = {},
): Generator<void, LampPlacement[], void> {
  const lights: LampPlacement[] = [];
  const spacing = surface.spacing ?? LAMP_SPACING;
  const groundAt = surface.groundHeightAt ?? (() => 0);
  const deckAt = surface.deckHeightAlong ?? (() => null);
  const deckSidewalkAt = surface.deckSidewalkAt ?? (() => null);
  const water = surface.water ?? [];
  const occupancy = surface.occupancy ?? new PavementOccupancy();
  // The clearance grids are built on first use: each in a slice of its own, rather than
  // stacked on top of the first road's candidates.
  if (roads.length) {
    isPointOnAnyRoad(0, 0, roads, 0);
    yield;
  }
  if (buildings.length) {
    isInsideAnyBuilding(0, 0, buildings);
    yield;
  }
  if (water.length) {
    isInAnyWater(0, 0, water);
    yield;
  }
  /**
   * Whether a post on `road` at (x, z), due at (centreX, centreZ) on its centreline, is one
   * too many: see LAMP_MIN_SEPARATION. Between a deck post and a ground one only the
   * junction case counts: whatever stands within a few metres of a deck post in plan and
   * shares no carriageway with it is under the deck, lighting something else.
   */
  const crowded = (road: WorldRoad, x: number, z: number, centreX: number, centreZ: number, onDeck: boolean) => {
    const due = { x: centreX, z: centreZ };
    const through = (tag: object | null) => tag !== null && roadReaches(tag as WorldRoad, due, THROUGH_REACH);
    const sameCarriageway = (tag: object | null, otherX: number, otherZ: number) => {
      if (through(tag)) return true;
      const between = { x: (x + otherX) / 2, z: (z + otherZ) / 2 };
      const other = tag as WorldRoad | null;
      return !roadReaches(road, between, road.width / 2) && !(other && roadReaches(other, between, other.width / 2));
    };
    return occupancy.hasKindWithin(x, z, onDeck ? 'deck-lamp' : 'lamp', LAMP_MIN_SEPARATION, sameCarriageway)
      || occupancy.hasKindWithin(x, z, onDeck ? 'lamp' : 'deck-lamp', LAMP_MIN_SEPARATION, through);
  };
  // Which of two crowding posts stands is whichever was walked first, so the walk goes in an
  // order of the roads' own geometry rather than the snapshot's. That order follows the
  // tiles out from the centre one, and swapped two seam copies every time a restream moved
  // the centre, moving their posts with it.
  const order = walkOrder(roads);
  yield;
  let checks = 0;
  for (let orderIndex = 0; orderIndex < order.length; orderIndex += 1) {
    if (orderIndex > 0 && orderIndex % ROADS_PER_YIELD === 0) {
      checks = 0;
      yield;
    }
    const road = roads[order[orderIndex]];
    if (getRoadFamily(road.kind) === 'path') continue;
    // A pier is a timber deck over open water: a 4.6m street post every 45m along it,
    // planted in the sea beside a 3m boardwalk, was the loudest thing in a harbour view.
    if (road.kind === PIER_KIND) continue;
    if (road.points.length < 2) continue;
    const half = road.width / 2;
    const offset = half + LAMP_SETBACK;
    // Never past the centreline, however narrow the carriageway is — a deck lamp planted
    // in the middle of a single-lane bridge would be an obstacle rather than a verge post.
    const deckOffset = Math.max(half * 0.5, half - LAMP_DECK_INSET);
    // A tagged bridge is a deck along its whole length, however little it was lifted.
    // Lift is capped by span (bridgeDeckLift), so every bridge shorter than about 25m
    // stays under DECK_LAMP_MIN_LIFT, and its lamps went outboard: over whatever it
    // spans, outside its own railings. Keyed to the walked road's own tag rather than a
    // point query, for the same reason `deckHeightAlong` is.
    const bridge = road.structure === 'bridge';
    const groundStyle = lampStyleFor(road.kind, false);
    // A ground way gets its first post at its start. A bridge way starts half a spacing in:
    // OSM maps every culvert and stream crossing as its own short bridge way, and a post at
    // its first vertex stood at the deck offset, inside the running lane of a narrow street,
    // right where the ground way beside it had already put one.
    let sinceLast = bridge ? spacing / 2 : spacing;
    let side = 1;
    /** Distance from the road's first point to the start of the segment being walked —
     * the frame `deckHeightAlong` (and the profile behind it) is expressed in. */
    let alongRoad = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segmentLength = Math.hypot(dx, dz);
      if (segmentLength < 1e-6) continue;
      const dirX = dx / segmentLength;
      const dirZ = dz / segmentLength;
      const normalX = -dirZ;
      const normalZ = dirX;
      let traveled = 0;
      while (sinceLast + (segmentLength - traveled) >= spacing) {
        if (checks >= CHECKS_PER_YIELD) {
          checks = 0;
          yield;
        }
        traveled += spacing - sinceLast;
        const centerX = a.x + dirX * traveled;
        const centerZ = a.z + dirZ * traveled;
        const ground = groundAt(centerX, centerZ);
        const deck = deckAt(road, alongRoad + traveled, 0);
        const onDeck = bridge || (deck !== null && deck - ground > DECK_LAMP_MIN_LIFT);
        // On a deck, out on the sidewalk past the carriageway's edge where the deck has one
        // there (a footway joined to it); else in from its edge, against the parapet.
        const outX = centerX + normalX * (half + LAMP_DECK_OUTSET) * side;
        const outZ = centerZ + normalZ * (half + LAMP_DECK_OUTSET) * side;
        const kerbside = onDeck && deck !== null ? deckSidewalkAt(outX, outZ, deck) : null;
        const reach = onDeck ? (kerbside !== null ? half + LAMP_DECK_OUTSET : deckOffset) : offset;
        const x = centerX + normalX * reach * side;
        const z = centerZ + normalZ * reach * side;
        const yaw = Math.atan2(dirX, dirZ);
        // Back across the offset, toward the centreline: the same direction whether the
        // post stands on the verge outboard of the edge or on a deck inboard of it.
        const facing = Math.atan2(-normalX * side, -normalZ * side);
        if (surface.railedAt && (onDeck || surface.railedAt(x, z))) {
          // Its railing's to light.
        } else if (onDeck) {
          // Asked again out where the post stands: a deck lying across a bank falls from
          // one kerb to the other (RoadElevationSample.tilt), and a post planted at the
          // centreline's height floated over the low side and was buried in the high one.
          // A bridge with no profile at all lies on the ground, so the ground is its deck.
          const y = kerbside ?? (deck === null ? ground : deckAt(road, alongRoad + traveled, side * reach / half) ?? deck);
          if (!crowded(road, x, z, centerX, centerZ, true)) {
            const lamp: LampPlacement = { x, z, y, yaw, facing, onDeck: true, style: 'deck' };
            lights.push(lamp);
            occupancy.mark(x, z, 'deck-lamp', { owner: lamp, tag: road });
          }
        } else if (!crowded(road, x, z, centerX, centerZ, false)) {
          // (One lamp too many where it was due is one too many a step away too: moved,
          // it was the second post of a doubled pair, a few metres further apart.)
          /** Where along the kerb on `postSide`, `back` metres further from it than the
           * setback, a post can stand, or null. */
          const standOn = (postSide: number, back: number) => {
            const baseX = centerX + normalX * (offset + back) * postSide;
            const baseZ = centerZ + normalZ * (offset + back) * postSide;
            const postFacing = Math.atan2(-normalX * postSide, -normalZ * postSide);
            const shift = vergeSpot(traveled, segmentLength, (along) => {
              checks += 1;
              const spotX = baseX + dirX * along;
              const spotZ = baseZ + dirZ * along;
              // The per-road setback keeps a post off *this* road; a bend or a second road
              // running close alongside can still put that point back on pavement, and a
              // building whose footprint reaches the kerb can too — every candidate is
              // checked against the whole network and every building before it is kept.
              if (!isPavementClear(spotX, spotZ, roads, 0, buildings) || isInAnyWater(spotX, spotZ, water)) return 'blocked';
              // Behind a pavement, not behind a building: stepped back over a garage row
              // along the kerb, a post stood in the yard facing its back wall, its pool on
              // the roof, where the far kerb was open.
              for (let behind = 0; behind < back; behind += SETBACK_PROBE) {
                if (isInsideAnyBuilding(spotX - normalX * postSide * (back - behind), spotZ - normalZ * postSide * (back - behind), buildings)) return 'blocked';
              }
              if (!occupancy.isClear(spotX, spotZ, LAMP_FOOTPRINT)
                || crowded(road, spotX, spotZ, centerX + dirX * along, centerZ + dirZ * along, false)) return 'blocked';
              // A post may stand under a street tree; it would rather not put its head in
              // the leaves, and on an avenue there is usually a gap a step or two away.
              const shape = LAMP_SHAPES[groundStyle];
              const lensX = spotX + Math.sin(postFacing) * shape.outreach;
              const lensZ = spotZ + Math.cos(postFacing) * shape.outreach;
              return occupancy.isClear(spotX, spotZ, LAMP_FOOTPRINT, shape.top)
                && !occupancy.inCrown(lensX, lensZ, shape.poleHeight + LENS_DROP[groundStyle]) ? 'clear' : 'under-crown';
            });
            return shift === null ? null : { x: baseX + dirX * shift, z: baseZ + dirZ * shift, facing: postFacing };
          };
          // The kerb it was due at; behind a pavement there; then the kerb across the road
          // (LAMP_SETBACK_STEPS). The rhythm and the sides carry on as if it stood where due.
          let stand = standOn(side, 0);
          for (let step = 0; !stand && step < LAMP_SETBACK_STEPS.length; step += 1) stand = standOn(side, LAMP_SETBACK_STEPS[step]);
          for (let step = -1; !stand && step < LAMP_SETBACK_STEPS.length; step += 1) stand = standOn(-side, step < 0 ? 0 : LAMP_SETBACK_STEPS[step]);
          if (stand) {
            const { x: spotX, z: spotZ, facing: postFacing } = stand;
            const lamp: LampPlacement = { x: spotX, z: spotZ, y: groundAt(spotX, spotZ), yaw, facing: postFacing, onDeck: false, style: groundStyle };
            lights.push(lamp);
            const shape = LAMP_SHAPES[groundStyle];
            // As a column up to the top of its head. An arm's head hangs out over the lane,
            // where no scattered tree stands, so a crown that reaches it has reached the
            // column first; a lantern's sits on the column.
            occupancy.occupy(spotX, spotZ, LAMP_FOOTPRINT, 'lamp', { owner: lamp, tag: road, top: shape.top });
          }
        }
        side = -side;
        sinceLast = 0;
      }
      sinceLast += segmentLength - traveled;
      alongRoad += segmentLength;
    }
  }
  return lights;
}

/** The whole walk in one call, for anything outside the sliced world build. One
 * implementation, so a sliced build and an eager one can never place different lamps. */
export function generateStreetLights(
  roads: WorldRoad[],
  buildings: WorldBuilding[] = [],
  surface: LampSurface = {},
): LampPlacement[] {
  const job = generateStreetLightsJob(roads, buildings, surface);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
