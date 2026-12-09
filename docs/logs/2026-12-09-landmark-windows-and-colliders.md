# Landmark windows reflect the sky, and landmarks collide as they are shaped

Date: 2026-12-09
Branch: `claude/landmark-parts-colliders` (open)
Worktree: none (in place)

## Scope

1. Mapbox part-id styling on landmarks: windows metallic. (Lamps emissive and Mapbox's
   door lights were built, then dropped at the requester's word: no light emission.)
2. Windows reflect a scene-wide environment (the requester's choice over a
   landmarks-only map).
3. Landmark collision boxes shaped like the models, as stepped roof heights (chosen over
   3D voxels).

## Sky environment (`src/world/render/skyEnvironment.ts`)

There was no environment map, so any metalness drew black. `createSkyEnvironment` turns
the dome's own gradient (horizon to zenith with the dome's `pow(h, 0.55)` easing, then the
horizon fading into the hemisphere's ground colour at 0.35 over the first ~9 degrees below)
into a 64x32 float equirect and PMREMs it into one reused target, hung on
`scene.environment` by the runtime. It is rebuilt from the clock rounded to 0.1 h
(`skyEnvironmentHours`), so it is a function of the clock, not of how often the clock
ticks: under a second of real time between rebuilds by day.

Reflections only. Three adds an environment's irradiance to every standard material's
diffuse, and the HemisphereLight already is the sky's diffuse light: left in, the city
would have been lit by the sky twice. `installSpecularOnlyEnvironment` (run by
`rendererSetup.ts`, like the shadow-edge patch) replaces
`vec3 indirectDiffuse = diffuse * cosineWeightedIrradiance;` in three's
`lights_physical_pars_fragment` with zero; a test pins the line against the installed
three. Without an environment that term was already zero, so nothing that does not reflect
changes. Measured on the Hötorget tile at 13:00: ground, roof and wall pixels moved by 1-3
of 255 (the sky's specular sheen); the glass went from (7, 8, 9) to (7, 69, 122).

No sun in the map: the DirectionalLight already draws its highlight.

## Windows (`landmarkGeometry.ts`)

Part ids are the low four bits of the feature word's upper half, read by value like the
colour (`decodeFeaturePartIds`). `groupTrianglesByPart` reorders a feature-coloured mesh's
index so window triangles (part 4) are contiguous and adds a draw group for them; the
window material is the base clone with metalness 1 and roughness 0.25, still tinted by the
vertex colour. A mesh that is all windows takes the window material alone: three draws
nothing of a material array without groups. Lamps (part 5) stay in the base slot.

## Colliders (`src/world/landmarks/landmarkColliders.ts`)

A landmark collided as its footprint extruded to its tallest point. Hötorgsskraporna is
one landmark (111 x 206 m, five towers on a podium), so the whole block was a 66 m wall.
`landmarkColliderBlocks` rasterises the landmark's own triangles onto a 2 m grid square to
its footprint (`dominantFrame`, now exported from footprintBoxes.ts), keeping the highest
surface over each cell centre (walls cover none, so this is the roof heightmap), drops
cells under 1 m (plazas and forecourts the model draws at street level), and merges runs
of cells within a 0.5 m height step into rectangles, each topped at its highest cell.
`landmarkColliderBuildings` emits one synthetic building per block, its height measured
from the ground at the block's own centroid to the model's roof over the landmark's
snapped base, since that ground is where `buildingColliderDescriptor` starts the box.
A landmark with no roof to sample falls back to the old footprint prism.

Measured on the real tiles: 1,968 blocks for the 13 landmarks of tile 9014/4817 (17 ms of
heightmap work, once at parse), 3,387 for the 30 of 9014/4818. A 1 m step only cut that by
a fifth, so the 0.5 m step stays (a body stands at most half a metre over a pitched
roof). Bodies only exist within the building layer's 140 m radius, and static adds
reindex once per tick behind a dirty flag.

## Trade-offs and things left undone

- An overhang or an arcade is solid to the ground: a heightmap only knows what is on top.
- Features thinner than a cell (masts, spires) may get no collider.
- Windows at night reflect a dark sky; no window glow (declined).
- The environment is the sky only, no city: a mirror pass is still on the rendering todo.

## Verification

- Rendered the real Hötorget tile through `loadLandmarkTile` in headless Chromium with the
  environment installed (day: tinted glass reflecting the sky), and its collider blocks
  overlaid: five towers with their plant rooms and the podium between them.
- `pnpm check`: lint and typecheck clean; Vitest 320 files, 3738 passed, 3 skipped.
- `pnpm test:lean`: 10 @lean Playwright specs passed (9.8 min).
