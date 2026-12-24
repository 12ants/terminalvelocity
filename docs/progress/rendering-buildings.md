# Rendering: buildings and facades

Part of the [progress folder](README.md). 

- Quieter facades and a city-coloured ground (2026-11-07): no balconies; 0.5 m of bare wall
  under the ground-floor windows and 0.75 m over the top ones; per-building ornament
  richness, period mixing and dark trim; one lit window, top floor, in one building in ten;
  the ground plane and built landuse grey with building density (`terrain/groundTone.ts`).
  Height differences are a player setting (World: Height differences, Slopes, Rising
  ground).
- Buildings reach as far as the roads do (2026-11-01, `buildingSkyline.ts`). Past the near
  tier (200 m with the PS2 look, 250 m balanced) every building is part of the skyline:
  one merged mesh per 128 m cell, a box and its roof in its facade's colours, with a
  window grid lit at night, out to 600 m (PS2 look) or 650/1000/1200 m by tier. The fog
  follows the skyline instead of the near distance. The near tier is chosen by distance
  alone, a cell at a time with a release margin, so turning the camera rebuilds nothing,
  and its facade batches build in slices. A budget change no longer rebuilds the whole
  world on the spot (a 1-3.5 s freeze, at the moment the frame was already slow), the
  street lights are not cut by it, and the building distance stops at three quarters. The
  shadow map re-renders when a build is swapped in rather than on every frame of one.
  Snapshots keep buildings 1300 m round their centre (was 560 m, which left 140 m behind a
  player who had just restreamed), and building colliders keep their bodies across a new
  snapshot instead of all being dropped and re-added. Tree caps went up by about 70% and
  the scatter reaches as far as the skyline.
- Buildings draw one window row per storey with modules by building kind, per-wall lit
  window patterns, each door in its own colour, Stockholm wall colours (read from the
  tiles' `colour` or a weighted swatch) and gabled or hipped roofs on villas. A pill or blob
  that climbs a house walks up its pitched roof rather than standing in the attic
  (`roofVolumes.ts`). The facade cap
  is spent whole buildings at a time.
- **Facades are dressed by period** (`facadeOrnament.ts`, 2026-10-31). Each building
  reads as one of seven periods, from stone-city classic to the villa:
  - plinths, cornices with dentils, belt courses, and rusticated ground storeys;
  - window surrounds with caps, keystones and first-floor pediments;
  - quoins or corner boards on outside corners;
  - pilasters, board-and-batten cladding, glazing bars, and French balconies.

  Each feature is admitted only where the wall's own window grid leaves room for it.
- **Shops trade at street level.** A store is flats over a shopfront, and so are some
  stone-city blocks, commercial buildings and offices. A shopfront is display bays,
  continuous glazing or arched bays, with a lettered fascia and goods behind lit glass.
  Striped awnings match the fascia's colour. Any `shop=*` tag makes a store.
- **Doors get stoops** of one to three steps with handrails, and the door stands on top
  of its stoop. A door can also get:
  - a portal frame;
  - a square or arched fanlight;
  - a cap and a lamp that lights at night;
  - or a canopy.
- **Shops stand where the map has them** (`storefrontFrontage.ts`, 2026-11-01). Each
  storefront POI is matched to the building it fronts, inside a footprint first. That
  building is flats over a shop. The wall nearest the shop gets the shopfront and a shop
  door across from it. Buildings without a POI still roll for a shopfront.
- **Party walls are blank** (`partyWalls.ts`). A wall a neighbour's footprint stands
  against gets no windows, door, shopfront or sign. Above a lower neighbour it shows as
  the blank firewall it is.
- **Balconies stand out of the wall** (`balconies.ts`): concrete slabs with painted
  parapets on post-war blocks, light funkis balconies, and iron railings on the stone
  city's first floors. Never over the ground storey, the entrance's stack or a
  neighbour. Three instanced draws.
- **Shops fit 3m ground storeys.** The shop's sign band slims from 0.55m to 0.36m in a
  storey under about 3.05m, down to 2.85m, so a mapped shop in a building whose
  `building:levels` makes 3m floors gets its display windows. Awnings are cut shallower
  where a full one would hang below 2.25m. A sign band with a neon sign on it carries no
  painted lettering.
- **On foot, doorsteps and stoops are stood on**, tread by tread, instead of walked
  through. The pill, the blob and the ball all ask threeWorld's `doorstepSurfaceAt`. It
  answers for the doorsteps the current build drew, and it is not a collider, so
  vehicles and the camera are unaffected.
- **Doorsteps keep off the carriageway.** A stoop that would stand on a street the bus
  drives falls back to a single step, and in a lane that reaches the wall, to none. A
  per-snapshot index (`roads/carriagewayIndex.ts`) files only the carriageways beside
  buildings, in slices of under 2.5ms.
- **Awnings and door canopies keep off the street too**, cut to 0.6m or left off where a
  full one would reach over a carriageway. Awnings are solved once per facade record
  (`buildings/awnings.ts`) rather than on every buildings rebuild.
- Neon signs (`world/buildings/neonSigns.ts`) hang on the fascia of the shopfront each
  shop POI gives its building, one per wall, and that fascia is left unlettered. A
  building drawn without one gets its sign on the wall nearest the shop, above the
  ground storey. Drawn by a shader rather
  than by geometry or textures: one instanced draw for the whole city, seeded per sign,
  with a failing tube on a quarter of them. **Off since 2026-11-01**
  (`DEFAULT_WORLD_FEATURES.neonSigns` in `threeWorld.ts`), kept built and tested.
- Facades darken a fixed band at their real ground contact line, independent of the
  shadow map: normalBias (needed to stop a wall's own face from acning against itself)
  pushes the shadow sample point away from exactly the corner where a wall meets the
  ground, which without this read as a stray bright line at the base of every building.
- Buildings past 60% of the (budget-scaled) building draw distance skip the detailed
  facade batch and draw as the plain extruded box instead — a full window-grid/shopfront
  instance was being spent on a few pixels of silhouette out there. The cutover scales
  down with the render budget alongside the outer draw distance, so a struggling frame
  rate pulls both in together.
