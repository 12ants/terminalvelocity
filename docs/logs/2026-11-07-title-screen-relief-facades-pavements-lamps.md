# A title screen before the bus, height settings, quieter facades, raised pavements and real lamp light

Date: 2026-11-07
Branch: `claude/epic-cori-zen07z` (open)
Worktree: none (in place)

## Scope

1. The start screen comes before the bus intro, which becomes part of NEW GAME, with
   options like new game, load game, map and settings.
2. Map height differences, adjustable in settings, with options for when and how to use them.
3. (The request skipped a 3.)
4. Facades: no balconies; more wall between the windows and the ground and roof; more
   varied ornament; lit windows only one per ten buildings, at the top; more variation in
   the ground colour (grey in the dense city).
5. Pavements with a height step between them and the road, where appropriate.
6. Mood: street lights that are real lights, casting light and shadow, and more of them;
   the bus casting a shadow.

## 1. The title screen

`TitleScreen` (`ui/components/StartScreen.tsx`) is now the first thing shown: NEW GAME
(and CONTINUE when there is saved progress), LOAD GAME (when a slot holds a game), FREE
ROAM (walk, drive or fly, and where to start), MAP (the start-location list) and SETTINGS
(the world & camera panel, with the title hidden while it is open). The opening film plays
behind it, so the city is already moving while the player chooses.

NEW GAME or CONTINUE closes the title and the bus intro shows: the film with WAKE UP over
it (`StartScreen` is now just that, plus a way back to the title). WAKE UP comes in after
4 s rather than 11, since the film has already played behind the title. NEW GAME over
saved progress asks first, erases it and reloads; a one-shot session-storage flag
(`game/titleScreen.ts`) sends that reload straight to the intro rather than back to the
title the choice was made on. A load's resume skips the title as it skipped the start
screen. X still ends the film from anywhere, and ending the film closes the title too.

FREE ROAM is disabled until the world is up. If the film never holds (its route could not
be fetched) a free-roam start still works: the player is already on foot, so it teleports
and boards without leaving a bus.

The corner menu button keeps its old rule (hidden only while the film holds), so the
specs that open the menu during loading still find it.

## 2. Height differences in the player's settings

The relief machinery already existed (landuse mounds with ramps, read by the mesh, the
road drape and the physics alike) but was only reachable from the developer panel. The
World section of the settings now has:

- **Height differences**: Flat / Low / Mapped / Hilly / Steep (terrain off, or scale 0.5,
  1, 3, 6).
- **Slopes**: Gentle / Normal / Sharp (12, 6, 3 metres of run per metre of rise).
- **Rising ground** (new, `TerrainSettings.reach`): Wild (woods, rock, heath, shore and
  fields only), Green (the town's parks too) or All (every landuse polygon, the old
  behaviour and still the default). Flattening the town's green keeps the streets level
  while the woods round the city roll; "All" with Hilly is the full rolling city.

A stored setting from before `reach` existed normalizes to `'all'`, so nobody's world
changes. "When" was read as *where*: there is no per-mode or per-time switch, because the
ground is one surface shared by the renderer and the physics, and changing it under a
moving car would need a rebuild mid-drive.

## 4. Facades and the ground

- **Balconies off.** `buildFacadeRecord` only resolves them when its context asks
  (`balconies: true`); the game never does. The French-balcony railings drawn in the shader
  are zeroed in every recipe too. The resolver, renderer and their tests stay, so they can
  be switched back on.
- **More wall round the window grid.** A storey grid now keeps 0.5 m bare under its
  ground-floor sills and 0.75 m over its top heads (`STOREY_GROUND_RESERVE`,
  `STOREY_ROOF_RESERVE`), taken out of the storey pitch so there is still one row per
  storey. A low building gives the reserve up before its windows (the pitch never goes
  under 2.5 m). The ground storey's top, which shopfronts and belt courses hang off, is
  now measured from the reserve (`storeyGroundLine`). The no-storey-count fallback for
  small houses moved from 1.05/0.55 m to 1.25/0.75 m.
- **Ornament variety.** Each building has a *richness* (0.35 to 1.6, eased toward 1) that
  scales its period's chances and cornice depth, so a plain block and a lavish one stand
  side by side; 18% of ordinary blocks take a neighbouring period's dress (never funkis in
  the historic areas); 22% of light-trimmed buildings get darker dressing instead.
- **Lit windows.** The shader no longer lights a random share of every grid. One building
  in ten (`LIT_WINDOW_BUILDING_SHARE`) gets one lit window, on one wall, in the top row;
  `aFacadeParams.z` carries its column. The skyline's far share went from 5%/3% to 0.2%.
- **Ground colour.** `terrain/groundTone.ts` builds a coarse (80 m) building-coverage
  grid per snapshot. The 6 km ground plane is vertex-coloured from it (green out in the
  open, the old verge in the suburbs, worn grey in the dense city), and built landuse
  (residential, commercial, industrial...) greys toward the city colour with density.
  Parks and woods keep their colour.

## 5. Raised pavements

`roads/pavements.ts` lays a 2.4 m pavement, 12 cm above the carriageway, along each side
of a street where it belongs: on the ground (not a bridge, tunnel or its lifted ramp), a
street rather than a footway, pier or motorway, and where the ground is built up (density
at least 0.12). Each side is tested in 3 m pieces against every other carriageway, mapped
footways, buildings and water, so a pavement stops at a crossing street and resumes past
it; consecutive kept pieces merge into one slab with a kerb face, an outer face and end
faces. One merged mesh per build, sliced every 160 pieces.

It is not a collider, like a doorstep: a 12 cm slab on every street edge would be a kerb
strike for every wheel ray and the bus chassis. On foot it is footing
(`doorstepSurfaceAt` now also answers the pavement top), and lamps, signals, shelters,
post boxes, benches and signs stand on it (`streetGroundAt`).

## 6. Lamp light and the bus's shadow

The bus did already cast into the sun's shadow map. What it (and everything else that
moves) lacked was a shadow at night, where the lamps are baked pools in a light map. So:

- **Real lights.** `props/lampLightRig.ts` keeps four `SpotLight`s on the lamps nearest the
  player, fading each with its rank so a lamp takes the light over in the dark. They cast
  shadows, but their shadow cameras see only `LAMP_SHADOW_LAYER`, which the runtime enables
  on the bodies that move (player, blob, horse, car, bus, spawned vehicles): the city does
  not need re-shading per lamp, and a full city pass per lamp would not fit in a frame.
  The light count is fixed and lights are dimmed rather than removed by day, because a
  change in the light count recompiles every program.
- **Shadows in the custom shaders.** `dynamicLightsContribution` (roads, facades) now
  multiplies each shadowed spot light by its shadow map, so the bus's shadow falls on the
  road and not only on the MeshStandard ground.
- The ground decal shadows (`lightShadows.ts`) are left to the tier without shadow maps;
  with real lamp shadows on they would be a second shadow under the same body.
- **More lamps.** The game's build lights streets every 30 m (`STREET_LAMP_SPACING`, was
  45 m); `LAMP_SPACING` stays 45 as the generator's default, which its tests pin. The lamp
  caps went from 140/280/450 to 200/420/650 per tier.

## Trade-offs and things left undone

- Cars drive *through* the 12 cm pavement slab rather than up it. Making it a collider is
  the kerb-strike problem above; a wheel-only step-up would be the next thing.
- A pavement is flat across each run and follows the bank behind it only by its top
  height, so on a Hilly setting it can stand proud of a sloping verge at one end.
- The density grid is built in one unsliced pass over the snapshot's buildings, the same
  pattern as the building metrics cache: once per snapshot, a few milliseconds.
- Only four lamps are real lights. The rest keep their baked pools, so a car's shadow
  appears under the four nearest lamps and not the fifth.
- The lamp lights' per-fragment cost (four spot lights and their shadow lookups on every
  lit fragment) has only been seen under SwiftShader; it needs a measurement on a real GPU.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # see the PR / final report for the counts
pnpm test:e2e   # see the final report
```

Headless screenshots (SwiftShader) of the title screen over the opening film, and of
Nacka at 22:00 on foot, were checked by eye.

## Follow-ups

- Wheels stepping up a kerb onto the pavement.
- Measure the lamp lights on a real GPU and pick the count per quality tier.
- Real elevation data (a DEM) behind the relief, if a source can be cached offline.
