# Rendering

Roads, junctions, water, signals and neon: what is drawn wrong or not at all. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- Road survey findings (2026-10-21, measured on the shipped tile cache; see
  `docs/logs/2026-10-21-cinematic-opening.md`):
  - ~~The opening ride's first ~760 m ran through the hidden Södra länken tunnel.~~ Done
    2026-10-21: the bus routes over drawn roads and with one-way traffic
    (`docs/logs/2026-10-21-bus-routes-over-drawn-roads.md`). Still open from it: the ride
    now ends at the destination tunnel's drawn portal ~200 m from the camp, after an
    850 m overshoot; `busway` still passes `isBusDrivableKind` and is drawn
    (`UNDRAWN_KINDS` names `bus`, which is not an OpenMapTiles class). Check whether a
    route depends on a busway before dropping them.
  - ~~One-way carriageways and slip roads are drawn with two-way markings.~~ Done
    2026-10-29: a one-way way paints lanes across its width, and the strip between two
    opposite carriageways is a median with a double line
    (`docs/logs/2026-10-29-roads-merge-side-by-side.md`). Slip roads are a lane wide since
    the same day's second round (`rampWidth`). One-way carriageways are still drawn at
    full two-way width, so a divided road's carriageways overlap by up to 6m on bridges
    and 5m on the ground. Where they overlap, a strip over the shared band covers each
    one's inner lines and grime and paints a double line between the two directions
    (`docs/logs/2026-10-29-divided-roads-overlap.md`). Since 2026-11-16 the two
    carriageways are one surface and there is no strip or double line (see the road
    surface entry below). Still open: each carriageway keeps its own lane dividers, so
    the lanes where the two overlap can be narrower than the outer ones.
  - Where two decks part at different heights the parapets still end in a blunt nose between
    the lanes (Liljeholmen, local -8964, 576): there is no asphalt between them to hatch
    (`docs/logs/2026-12-24-every-bridge-connection.md`).
  - Specks of sky by the walls at Häggvik (local -14119, -14470; -14135, -14450; -14176, -14361)
    and by those at Hötorget (-6324, -2871) and Liljeholmen (-8579, -93), each a few pixels.
  - Tram ballast in the lanes of service ways, at Hammarby (-4064, 592) and Tegelbacken (-6722, -2158).
  - A pavement on the ground meets a deck's sidewalk with a seam of 1 to 4 cm (Skanstull).
  - A slit of 3 cm, 2 m long, in the asphalt of a deck at local -10059, -2643, and one of 1 cm, 3 m
    long, at -6900, -2224 (`docs/logs/2026-12-25-no-slits-in-the-decks.md`).
  - Left from `docs/logs/2026-12-27-roads-that-come-together.md`: 108 m of deck edge over 0.7 m up
    without a railing where two decks run side by side at different heights (Gullmarsplan, local
    -5393, 1100; Stadshuset, -6883, -2208; the start, 177, -58); a garage ramp at Sickla
    (-2679, 343) and a dead end at Skanstull (-5742, 354) that end under a road;
    no zebra crossing on a street that climbs (Stadshuset, -6793, -2130).
  - A street at grade over the edge of a cutting has no railing toward the drop.
  - Left from `docs/logs/2026-12-27-streets-level-over-the-ones-below.md`: pavements
    in a cutting are 1 m wide; at Danvikstull (-3958, -362) the strip between two ramps ends
    bluntly where one is 1.4 m over the other; a short roofed piece between two bridges shows
    its lit wall by day (Marieberg, -8802, -2156).
  - Footpaths and platforms that run out over water are drawn as gravel on the lake (24
    on the map); they could become piers.
  - ~~Every road crossing a tile edge is drawn twice for ~39 m.~~ Done 2026-10-29: each
    copy is cut at its own tile edge where the neighbour tile was fetched
    (`clipToOwnTile`). The two copies still restart their dash phase at the seam, as any
    two ways meeting at a node do. Water is cut the same way since the same day's third
    round, its cut edges seams and not shores (`docs/logs/2026-10-29-water-across-seams.md`).
    Landuse copies of one feature are joined into one polygon since 2026-12-18, and a copy
    only one tile carries is cut like water (`joinLandusePiecesJob`).
    ~~The same seam disconnected the road graph (Skuru, Ektorp, Orminge).~~ Done
    2026-10-24: `joinSeamCopies` in `busRouting.ts`, see
    `docs/logs/2026-10-24-tile-seam-routing.md`. 85 interior seam ends stay unjoined
    (one copy cuts across the other's curve 0.9–3.9 m off it); Saltsjöbadsleden's
    outbound carriageway routes but 2935 m against traffic under the 2x wrong-way cost;
    re-run the opening-start search now Värmdöleden from Skuru is routable.
  - The tile cache mixes OpenFreeMap builds: 11 tiles fetched 2026-10-24 (build of
    2026-10-18) beside the rest from 2026-08-09. Re-fetch from one build.
- The car still drives through a red without noticing, and there is no cross traffic to
  be stopped by one — the bus itself now obeys signals (see `docs/progress/rendering-roads.md`), which
  was the smaller half of this. Giving the world other vehicles is the larger, still
  entirely open, half.
- Neon signs carry no lettering. The shader draws a rhythm of strokes, which reads from a
  vehicle but not from the pavement — the shop's name is in the POI and unused. Real
  lettering needs a build-time text-to-texture atlas plus new per-instance shader
  attributes to keep the single-draw-call design (`neonSigns.ts`) — scoped as a
  standalone feature, not attempted yet.
- Roads still pop in at the terrain draw distance when driving fast on a straight.
  Checked the fog math (2026-08-03): at `MAX_TERRAIN_DRAW_DISTANCE` (2200m), fog opacity
  is already >99% under every quality tier's current `buildingDistance` tuning, so this
  may already be largely masked — no reproduction was found, but none was tried under
  real GPU rendering either (only this sandbox's software-rendered headless Chromium).
  Worth re-checking on a real device before spending more time on it.
- Water reflects the hour's sky (2026-10-13: horizon colour at grazing angles, zenith
  looking down, through a Fresnel term on the rippling normal) but not the city: no
  `WebGLRenderTarget`/mirror-camera pass exists anywhere in this codebase yet, so
  buildings and lamps on the quay have no reflection.
- From the light, water, buildings and greenery review
  (2026-12-23, `docs/logs/2026-12-23-walls-and-shores-at-night.md`):
  - ~~**Rain wets nothing**~~ Done 2026-12-24 ([log](../logs/2026-12-24-weather-you-can-see.md)).
    Rings, wet walls, roofs, trees and cars, spray, grip and sound done 2026-12-25
    ([log](../logs/2026-12-25-rain-that-lands.md)). Open: housefronts, cars and headlights in the
    reflections, dry ground under bridges, snow, and the cost of rain and wet streets on a real GPU.
  - ~~**The sky has no clouds**~~ Done 2026-12-23 ([log](../logs/2026-12-23-clouds.md)). Open
    from it: their shadows on the ground, their reflection in glass (water has it since
    2026-12-24, [log](../logs/2026-12-24-clouds-in-the-water.md)), and their cost on a real GPU.
  - ~~A shore is drawn across open water south-east of Gamla Stan~~: gone when looked for on
    2026-12-24; the edge there is a tile's, and is flagged as a seam.
  - ~~**A gravel path away from the lamps is pale at night**~~ Done 2026-12-23
    ([log](../logs/2026-12-23-one-haze.md)).
- From the thinner haze and the far ad boards
  (2027-01-02, `docs/logs/2027-01-02-clear-air-and-lights-that-fade-in.md`):
  - Time it on a phone: more is drawn, and automatic quality no longer lowers the resolution.
  - The flat night fill beyond the lamps' reach still changes at once when the pools move.
- From the places outside Stockholm
  (2026-12-23, `docs/logs/2026-12-23-rivers-that-fall.md`):
  - Walls, roofs and trees follow the region since
    `docs/logs/2026-12-23-a-look-per-region.md`. Still Swedish everywhere: window shapes and
    trim. Office walls stay blue-grey. (The ground follows since
    `docs/logs/2026-12-23-ground-per-region.md`.)
  - A tall building in Oak Park, Chicago (-87.796, 41.892) hangs in the air with nothing
    under it.
  - ~~**Monuments are office blocks**~~: pyramids have slopes since 2027-01-02
    ([log](../logs/2027-01-02-gardens-and-pyramids.md)).
  - A falling river can end up to about a metre over the lake it runs into (Årsta).
- From the big cities (2027-01-02, `docs/logs/2027-01-02-big-cities-take-shape.md`):
  - Metro entrances look like cottages (Shibuya).
  - Hong Kong's flyovers dig 16 streets more than 2 m down, 5.7 m at the most, 473 m in all
    (surveyed 2027-01-02 from an origin of its own).
  - Nobody can climb a pyramid: it is solid to 3 m and a roof over that.
- From the gardens (2027-01-02, `docs/logs/2027-01-02-gardens-and-pyramids.md`): no hedges, and the
  new trees are not timed on a phone.
- Water sheets have no vertex wave motion. They come from a `ShapeGeometry` with a handful
  of triangles, so there is nothing to displace — doing it properly means tessellating
  them, with its own cost.
- The road surface (`roads/roadSurface.ts`, `roadSurfaceMesh.ts`, `roadMarkings.ts`,
  `sidewalks.ts`, `bridgeDecks.ts`, 2026-11-16) replaced the junction patches
  (`roadJunctions.ts`) and the fills between ways (`roadCorridors.ts`).
  Open from it:
  - **A first build is about 0.5 s slower** than before the surface (1.9-2.1 s against
    1.4-1.7 s at the start location, measured side by side on 2026-11-17), all of it
    behind the loading curtain; a streamed rebuild's street layer is faster. The clipper's
    unions and the closing are most of it. Deck sheets are planned again every build: kept
    across snapshots like the tiles, a streamed rebuild would skip them. The worst slices
    are back near what they were (2026-11-17,
    `logs/2026-11-17-road-surface-follow-ups.md`);
    the 4 ms left on a streamed rebuild's worst is single clipper calls.
  - ~~**Sidewalks go where their width takes them**: under a building's corner, out over
    water.~~ Measured 2026-11-17 and left alone: at most 23 m² in water and 0.3-3% in
    footprints, where the paving runs up to a facade and under its wall, unseen.
  - ~~**No sidewalk on a bridge deck**~~ Done 2026-11-17: a band inside each outer edge of
    a street's sheet, and the ground's sidewalk cut square where a street leaves the ground
    (it used to ring across the road at every ramp foot and bridge head). The kerb drops
    where a path meets it since 2026-11-27. Still none: tactile paving, a lowered kerb
    across a driveway. See [`streets-and-night.md`](streets-and-night.md).
  - **Deck heights move with the snapshot.** The elevation profile a bridge stands on comes
    out differently from one snapshot to the next: at Gamla Stan 10 of 17 sheets moved
    between two streamed snapshots, by decimetres and in places 1.4-2.7 m. A bridge can
    change height when the world restreams round the player, and a kept sheet
    (`DeckSheetCache`) cannot be reused for it.
  - **Parapets over open ground with Hills at Real**, north-east of the raised roundabout
    830 m west of the start (about -700, -230): a tangle of railing loops with no deck
    visible under them. On `main` as well as after 2026-11-17.
  - ~~**A deck is a black lid from under it.**~~ Done 2026-12-19: a road deck's walls and
    underside are concrete, lit by the ground's bounce
    ([log](../logs/2026-12-19-deck-concrete-parks-over-cuttings.md)). Left: a rail
    viaduct's deck and the piers are standard materials lit by the scene alone, so beside
    a road deck (Skanstull) their soffit is darker.
  - **Ripples across a bridge near its ends** (2026-12-23): gone at Gröndal and Tegelbacken
    since `levelPairedApproachesJob` levels the raised streets too. Left where the two
    carriageways are over 1.5 m apart, or where a road runs through one on the ground:
    Gullmarsplan.
  - ~~**A ramp that coils back past itself is one torn deck.**~~ Done 2026-12-24: a way is cut
    where it runs beside itself at another height
    ([log](../logs/2026-12-24-a-ramp-past-itself.md)). The 2 m without a railing at the
    top of Sickla's (-2676,346) are down to under one
    ([log](../logs/2026-12-24-gutters-over-the-bridges.md)).
  - **Two carriageways' rows of piers are out of step** (Essingeleden): each deck's are
    placed alone, since lining them up would hang on the order the roads are built in.
  - **A pier through a lower deck** at Gullmarsplan: a column of an upper deck stands
    through the deck under it, which stands where the stacked decks' profiles put it
    (`todo/elevation.md`).
  - ~~**Lamps on a deck stand 0.7 m in from their carriageway's edge.**~~ Done 2026-12-27: they
    stand in the railing ([log](../logs/2026-12-27-roads-that-come-together.md)).
  - **A dead end is a round end**, not a turning circle, and still ignores OSM's
    `turning_circle` / `turning_loop` nodes and their size. The tiles do not carry those
    nodes (checked 2026-12-19), and a dead end alone is as often a tile edge's cut or a
    street ending at a park.
  - ~~**No line down a median.**~~ Since 2026-12-19 opposite one-way carriageways that
    overlap get a double line where they meet (`roadMarkings.ts`); with a verge between
    them each keeps its edge lines. Not yet seen in a screenshot.
  - **Squares and platforms** (2026-11-27, `logs/2026-11-27-squares-streets-platforms.md`): the map's
    pedestrian areas are paved with the sidewalk and its platforms raised by their track.
    Still dropped: bridge outlines (`class=bridge`, 140 on the tiles), pier areas (127), and
    any square on a structure or more than a layer up.
  - ~~**A road into a building passage ends round**~~ Done 2026-11-28: it ends square at the
    passage's mouth (`passageMouths`), where no other street is within reach.
  - ~~**A deck has no gutter along its kerbs.**~~ Done 2026-12-24
    ([log](../logs/2026-12-24-gutters-over-the-bridges.md)).
  - **A way that passes through another's bend end** keeps its corner: `roadCurves.ts` rounds
    a node only where no carriageway goes through it. The spiral ramp in Sickla lands on
    itself in a crumpled wall, before and after the bends were rounded.
  - **Gravel and asphalt are two layers.** A gravel path beside a street is not joined to
    it, and ends square on the kerb.
  - **Tunnels, cuttings and footbridges are still ribbons** of their own, overlapping at
    their ends as before. Carriageways on decks are joined into sheets, and since
    2026-11-28 so is a footway deck beside a street's, as its sidewalk;
    a footbridge on its own is not.
  - **A few triangles under a bank.** 58 of 125,000 points sampled over 700 m round the
    start are more than 6 mm under the ground, all in triangles under 0.5 m across; the
    depth pull (`GROUND_SURFACE_PULL`) covers them. The pull is capped at 8 cm: raise the
    cap and the road paints up the houses in front of it from the air.
  - **A sheet is not railed inside** where two of its ways part in height over real
    ground. The blend covers the usual decimetres; a real step would want a wall.
  - **Lifting is one hop** (`sideBySideDecks`, 2026-10-29). A deck takes the lift of the
    deck beside it, not of the one beyond that. Chained, the lifts ran through the whole
    interchange at Tegelbacken and stood Centralbron 7-10m up. A bridge drawn as three
    ways leans on the sheet's blend for the step between the outer two.
  - **Interchanges stay busy.** The ramps north of Centralbron still cross at odd
    heights, as they did before.
  - ~~**A hidden way on a lower layer lifts the street over it.**~~ Done 2026-11-28: a
    crossing with one asks nothing of either side (`isHiddenGround`), so neither a street
    over a station's passage nor two passages stacked under each other are lifted.
  - **A tunnel approach dips into the junction it climbs out to**: at Slussen's portal the
    dig is 0.6 m down at the junction node, and the streets meeting there dip with it.
- Road wear where it belongs (2026-12-26, `logs/2026-12-26-road-wear-where-it-belongs.md`). Open:
  paint worn more where wheels cross it; drains along the kerbs.
- Asphalt that does not repeat (2026-12-26, `logs/2026-12-26-asphalt-that-does-not-repeat.md`).
  Open: no relaid rectangles or manhole covers; a sidewalk's cracks still repeat every 12 m.
- Road edges that blend (2026-12-25, `logs/2026-12-25-road-edges-in-the-grounds-colour.md`): off since
  2026-12-27 by leonel's word (`logs/2026-12-27-roads-end-in-a-clean-line.md`). A road with no
  pavement ends in a clean line on purpose.
- A shade at every foot (2026-12-25, `logs/2026-12-25-a-shade-at-every-foot.md`). Open: goals on
  pitches, swimming pools and doorsteps have none. Houses (2026-12-26), trees and bus shelters
  (2026-12-27, `logs/2026-12-27-fewer-dark-circles.md`) have none on purpose.
- Forest roads that blend (2026-12-25, `logs/2026-12-25-forest-roads-that-blend.md`).
  - **`track` ways have no ruts**: the markings leave the path family out.
- Ground that blends (2026-12-24, `logs/2026-12-24-ground-that-blends.md`).
  - **Only the ground, grass and trees are muted.** Sky, light, facades and roofs keep their
    colours; Roy Andersson's flat overcast light would be a weather or a grade of its own.
  - **The cost of its extra texture read on a phone** is unmeasured.
- Ground surface patterns (2026-11-28, `logs/2026-11-28-ground-surface-patterns.md`).
  Open from it:
  - **`suburb`, `neighbourhood` and `quarter` landuse is still drawn**, in the residential
    colour. Like the protected areas the provider drops, it says where a district is, not what
    covers it; dropping it changes the terrain index, so it was left.
  - **A flower seen at a grazing angle is a smear** a few pixels long; a cluster of dots would
    read better close to.
  - **Stripes and plots follow a smallest enclosing rectangle**, arbitrary for an L-shaped
    golf course; allotment plots are a grid, not the mapped plots.
  - **Trees go by class, not cover**: scrub could have bushes, a meadow taller tufts.
- Grass (2026-12-27, `logs/2026-12-27-grass-that-costs-what-is-seen.md`; 2026-12-28,
  `logs/2026-12-28-grass-like-breath-of-the-wild.md`). Open from it:
  - **Not timed on a phone**, and the field costs far more than the small circle did.
  - **The field ends 16 m out**: the ground past it is muted on purpose, so its edge shows in
    open country.
  - **Only the player parts it**: horses and animals stand in it as it is.
  - **Trees stand still in the wind.** The crowns could sway with the same uniforms.
  - **A new street layer asks every patch again** for its pavements; only those near a pavement
    that came or went need it.
  - **A tuft can stand through a bin or a bench**: nothing keeps the grass off props.

- Post effects (2026-12-12, `docs/logs/2026-12-12-post-effects.md`), still open:
  - No measured GPU cost on real hardware yet: only checked under SwiftShader, where the
    numbers say nothing. Measure with `pnpm perf:drive` on a GPU at Balanced, with the PS2
    look off and all effects on, against all off.
  - The grade numbers were set by eye from a few frames; a day/night pass over them with the
    time slider held still would be worth it.
  - Antialiasing (2026-12-12): measure MSAA through the pass against the old canvas MSAA
    on a GPU; FXAA's edge thresholds were not tuned beyond the reference values.

- Twelve places photographed (2026-12-23, `docs/logs/2026-12-23-clean-walls.md`), seen and left:
  - ~~**Woods have a bare floor.**~~ Done 2026-12-25 (`logs/2026-12-25-denser-woods.md`): bushes
    between the trunks and a darker ground. Still open: stones, fallen trunks, and bushes along
    a wood's edge rather than only at its trees.
  - **Wide yards are one flat colour** (City Hall's court, part of Globen's): the map gives them
    no pedestrian area, or one on a structure. The mapped squares are paved since 2026-12-23
    (`docs/logs/2026-12-23-paved-squares.md`), still with no furniture of their own.
  - ~~**No cloud shadows** on the ground.~~ Done 2026-12-25 (`docs/logs/2026-12-25-cloud-shadows.md`).
    Still open: rail beds, pitch lines and platforms stay in the sun, and the cost is not
    measured on a phone.

- Artworks and trees (2026-12-23, `docs/logs/2026-12-23-artworks-and-trees.md`), still open:
  - **Murals and indoor art**: an artwork point inside a building draws nothing. One within a
    step of an outside wall could be a painted panel on it.
  - ~~**Far trees are drawn in full.**~~ Done 2026-12-24 (`logs/2026-12-24-trees-to-the-haze.md`).
    Still open: a far tree is not cleared for a lamp or bench, so a few vanish as the player
    nears them, and none of this is timed on a phone.
  - Nothing measured on a GPU.

- Roofs and spires (2026-12-24, `docs/logs/2026-12-24-roofs-and-spires.md`), still open:
  - ~~A building with a courtyard cut out of it has a flat lid~~: open since 2026-12-24
    ([log](../logs/2026-12-24-open-courtyards.md)). No way in is drawn: the tiles carry no
    passages.
  - **No dormers**: old roofs have rows of them toward the street.
  - Not measured on a phone.
