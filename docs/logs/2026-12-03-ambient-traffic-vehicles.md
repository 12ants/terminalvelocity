# Ambient parked cars from the model library, streamed along the roads

Date: 2026-12-03
Branch: `feature/ambient-traffic-vehicles` (open)
Worktree: none (in place)

## Scope

Procedurally add the vehicles from `assets/models/vehicles` sparsely around the roads and
make them drivable. Two choices were confirmed with the requester: the cars are parked
(queuing as real rigid bodies you can enter and drive, not moving traffic), and they stream
in and out with the world so the body count stays bounded.

## The model library has no markers

The gta11 GLBs (`assets/models/gta/*`, `winnebago.glb`) carry Sketchbook extras — `wheel`,
`seat`, `collision` nodes — which `gtaVehicleModel.ts` reads into the metadata the physics
and the boarding interaction need. The `assets/models/vehicles/*.glb` are plain models: most
have no wheel nodes at all (the wheels are part of the mesh), and none have seats or a
collision hull. So the obvious "just load them through `createGtaVehicle`" does not work.

Rather than edit fifteen binary GLBs to add markers, `trafficVehicles.ts` synthesizes the
metadata from each model's bounding box: one box hull, a generic four-wheel layout with the
front axle steered, and a driver's seat with an entrance on the car's left. The scene is
normalized to metres and to a forward = +z body frame first (a model authored longer in x is
turned a quarter turn), so nothing downstream knows the asset was authored at another scale
or facing.

## Reusing the gta11 path

`gtaVehicles.createGtaVehicle` was split into a metadata-agnostic `buildGtaVehicle` plus the
existing gta11 entry point and a new `createTrafficVehicle`. A traffic car is therefore a
`GtaVehicle` in every respect: a real dynamic body, the sedan's five-speed transmission and
spring steering (`gtaSedanPhysics.ts`), and boarded through the same seat/entrance
interaction as any other car. `'traffic'` is a new `GtaVehicleKind` (handling `'car'`, mass
1200, scale 1); it is deliberately not in `GTA_VEHICLE_KINDS`, so the spawn menu never lists
it. The camera rig, vehicle health and control legend all gained a traffic entry (framed and
tuned like the sedan).

## Streaming

Ambient cars live in their own `trafficVehiclesRef`, apart from the hand-spawned
`gtaVehiclesRef`, so the `MAX_GTA_VEHICLES` cap and CLEAR VEHICLES never mistake one for a
spawned car. A quarter-second tick (`streamTraffic`) drops cars left beyond
`TRAFFIC_DESPAWN_RADIUS` (240 m) and, at most once per `TRAFFIC_SPAWN_INTERVAL_MS` (900 ms),
fills the nearest seeded cell round the player that has a car but is not yet filled, within
`TRAFFIC_SPAWN_RADIUS` (170 m). Water and non-finite ground are skipped, and a spot is only
stood on once its footprint is clear. `TRAFFIC_TARGET` is 7. The GLB load is the only async
part; everything else is a slice of work on the tick.

## Deterministic seeding

Placement is not random: the world is divided into `TRAFFIC_CELL_SIZE` (80 m) cells, and each
cell's spot, side and model are a pure function of its coordinates (`resolveTrafficCellSpot`
in trafficVehicles.ts, a mulberry32 seeded from a cell hash). A cell either has a car
(`trafficCellHasCar`, ~28%) or does not. So a street keeps the same cars however the player
approaches it, and a car that despawns and is refilled comes back the same. The runtime only
decides which cell to fill next (the nearest seeded, unfilled one) and tracks the fill in
`trafficCellsRef`.

## Testing hook

`trafficDebugBridge.ts` installs `window.__NACKA_TRAFFIC__` (`count()` and `list()`) under
`?dev=1`, like the tunnel and bus rider bridges, so `e2e/traffic.spec.ts` can wait for the
first car to appear and check the list is real bodies. A player never receives it.

## Trade-offs and things left undone

- The synthesized wheels are empty pivots on the models whose wheels are part of the body
  mesh (all but two), so those wheels do not visibly spin or steer; the car still drives and
  the body leans on its springs. The DeLorean and the Shenmue carry their own wheel nodes,
  and those are lifted into pivots at the hub (`Object3D.attach`, so the wheel stays put) and
  spun and steered from the nearest physics wheel.
- The hull is one box, so the collision is coarser than the drawn bodywork.
- A spot is only stood on once the model's real footprint is known to be clear: the car's
  world AABB (inset a little) is tested against every body in the physics world, buildings
  and lamps included, and a blocked spot is skipped for another. The check is per attempt,
  not a full swept test, so a car can still end up nosed into a wall it was not overlapping
  when placed.
- Ambient cars are not saved across a reload, but deterministic seeding means the same
  streets refill with the same cars, so there is nothing player-specific to persist.

## Verification

```
pnpm lint      # clean
pnpm typecheck # clean
pnpm build     # ok; all 15 vehicle GLBs emitted as assets
vitest tests/game/vehicles tests/game/camera tests/game/combat
               # 43 files, 549 tests passed
vitest tests/game/vehicles/trafficVehicles.test.ts
               # 12 tests passed (metadata synthesis, orientation, scaling, driving,
               # wheel-node lift on the real DeLorean and Shenmue, deterministic seeding)
playwright test e2e/traffic.spec.ts --grep @lean
               # 1 passed (the running app spawns ambient cars along the roads)
```

The full `vitest run` was attempted but exceeded 10 minutes on this host; the only failures
seen were three pre-existing world/render tests unrelated to vehicles
(`buildingFacade` ShaderMaterial caching, `worldPipelineScale` lamp placement, and
`mergeGeometriesJob`'s known 5 s timeout). `pnpm test:e2e` was not run (it needs an ask);
the single lean traffic spec above was.

## Follow-ups

- None outstanding; the cars are seeded deterministically, so no persistence is needed.