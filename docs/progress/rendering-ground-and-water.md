# Rendering: ground, landuse and water

Part of the [progress folder](README.md). 

- **Grass blades round the player, in a wind that changes** (2026-12-27,
  `terrain/grassPatches.ts`, `terrain/grassTufts.ts`, `render/wind.ts`; the first version was
  2026-11-29's). On by default, a setting ("Grass"), never at the performance tier. The ground
  within 1.4 m of a player on foot is planted in 1 m patches, 1.5 m ahead, as it comes within reach, a slice a frame,
  and what is drawn is one instanced draw of the tufts in view: some 1,270 on open ground, four
  triangles each, none at all on a bare street. They get shorter and thin out away from the player, and
  their colour goes over into the ground's. How tall and how many go by the surface
  (`SurfacePattern.tufts`: a mown lawn short, a meadow long, a wood sparse, a lawn's patches in
  the yards), none on roads, paving, buildings or water. They part round the player's feet. A low
  automatic quality draws them to 0.8 m. In a vehicle or on the horse there are none (`setOnFoot`).
  Sliders set its size, height, density, blade width, wind and contrast, without a rebuild. Area
  takes it from 0.3 to 42 m out with the blades as they are, thinner far out where the whole would
  be over 40,960 tufts (`fullFor`), and it stands round the camera instead where "Grass around" says
  so. Its wind has a strength and a speed of its own (`grassWind`, `grassWindSpeed`). One wind for the world, wandering and gusting as a
  pure function of the clock; on High its gusts roll across a meadow's colour past the blades.
- **The ground and its landuse have patches, stripes, plots and flowers** (2026-11-28,
  `terrain/surfacePattern.ts`). A world-space tint in the shader the ground and every landuse
  polygon share, per kind and per OSM tag under the class (`WorldArea.cover`: a `grass` is a
  park, meadow, scrub, flowerbed, allotments or a golf course): broad light, dry and damp
  patches, clumps near to, a pitch's mowing stripes and a field's rows along their own sides,
  allotment plots with bare soil, flowers in beds and meadows, and lawn in the yards and the
  bare ground of the suburbs, thinning toward the city. Shows under the PS2 look, from a 128²
  noise tile; off at the performance tier. Bare rock, kindergartens and district outlines
  are no longer drawn as lawn.
- The world is flat by design and its landuse extrusions are deliberately small (a wood
  banks up to ~1.1m, everything else a 6-16cm kerb). Ground height is one function,
  `terrainHeightAt`, which tests real polygon containment rather than a bounding box —
  roads and trees both read the ground from it.
- Landuse polygon edges are bevelled, not a hard vertical wall — `buildParkGeometry`
  compensates for `ExtrudeGeometry`'s bevel extending past both ends of the requested
  depth, so the final height and ground contact point match the unbevelled version
  exactly, just with sloped rather than vertical top and bottom edges.
- Water gets a foam shoreline: `buildShorelineGeometry` offsets a band inward from each
  water polygon's own boundary (never outward over land) with vertex colour fading from
  near-white at the true shoreline to the water's own tint at the band's inner edge, so
  it blends into the plain surface mesh beneath. No reflection yet — that needs its own
  render-to-texture pass, which nothing in this renderer has built yet.
- Water moves: two normal-map layers scroll against each other (one layer alone reads as a
  sheet sliding sideways), the surface is tinted towards the sky at grazing angles and left
  more transparent looking straight down, and the foam band washes along the shore in slow
  bands. All of it is a pure function of `setAnimationTime`'s clock, and one water material
  plus one foam material is shared by every polygon in a build. Each pixel of water is
  drawn once, by whichever sheet gets there first (a stencil, 2026-10-29): the map overlaps
  polygons of one stretch of water, and a second sheet over the first was a darker patch.
- **The shallows are drawn**, so the depth model is visible rather than only felt: a wash
  of pale bottom-colour runs in from every shore and fades to nothing at exactly the shelf
  width the gameplay uses, so where the wash ends is where you can no longer stand. A seam,
  where the water goes on in another polygon, is no shore, and a band meeting one runs
  its full width right up to it (2026-10-29). Both
  water bands come from one builder that clamps its width to what the polygon can hold —
  `insetRing` has no notion of a ring running out of interior, and a 7m band on a 6m
  stream folds inside-out.
- **Water has an implied depth** (`src/world/terrain/waterIndex.ts`). There is no bathymetry in the
  source and no elevation model at all, so a sheet drawn 2cm over the flat ground would
  make every lake ankle-deep. Depth is derived the way terrain relief is: a point is as
  deep as it is far from the nearest shore, shelving to 3.2m over 7m through the same
  smoothstep a landuse bank uses. Island rings shelve too. This is the surface bodies stand
  on inside water, and it meets the land exactly at the shoreline.
- **The player swims.** Wading is slower than walking and gets slower as it deepens; past
  1.15m of water the body lifts off the bottom and floats with its head out, and stands
  back up below 0.85m (two thresholds, so a body at chest depth does not flip every tick).
  The float height is pinned to the entry depth, so the changeover has no step in it. The
  pill and the blob both swim, through one shared `stepWaterMovement`. The horse wades the
  shallows and refuses deeper water — it does not swim, so the water's edge is a wall it
  can turn away from rather than a surprise.
- **A car driven into water drowns**: `entering` (still steerable, reversible) →
  `disabled` (no control, damped) → `sinking` (the player is put out, on the shore if the
  search finds one and swimming beside the car if it does not) → `submerged`, nose down.
  It runs every tick in every mode, so a car pushed in or abandoned in the water sinks the
  same way. Recalling the car is the explicit recovery. Car mode itself is currently
  disabled (`CAR_ENABLED`), so none of this is reachable by playing until it is put back.
