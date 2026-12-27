# Boats you can drive

Date: 2026-12-27
Branch: `claude/project-thread-xmxl6g`
Worktree: none (in place)

## Scope

leonel: "add boats, map generated and driveable boats, scattered like the cars". The landmark
half of the same message is another change.

## Where they lie (`boatField.ts`)

As the parked cars: the world is cut into squares, and what is in one is a function of its
coordinates and the map, so a quay keeps its boats. A square with a jetty (`kind: 'pier'`) has a row of
up to three alongside 85 times in 100, one with a shore 40, and open water one at anchor 14.
At most nine at once, within 230 m. The shores are filed in slices, one a quarter second,
because the Baltic is thousands of edges. An edge does not say which side is wet, so both are
tried against the water itself. Pools and ponds under 5000 m2 are left out.

## How they go (`boatMotion.ts`)

A boat is one more kind of the spawned vehicles, so boarding, the camera, the gas gauge, damage
and rooms with other players all work as for a car. It is moved by its own velocities, as the
helicopter is, and spared the physics ground (`carried`): that ground runs on under the water
at the water's level, and carries a quay's height some metres out over it, so a hull left to
it climbs the quay. What stops a boat is water too shallow for it under a point of its hull. A
deck less than 1.2 m over the water is a jetty and stops it too; higher ones are bridges.

A moored boat asks the map what is under it twice a second, not every tick.

## Looks (`boatModel.ts`, `boatWake.ts`)

Built in code, colours in the vertices, one material: a boat is one draw, two with a
windscreen, and nothing to download. Lamps are only drawn once somebody has been aboard. The
floor inside is over the waterline, or the sheet of water would show in the boat. The wake is
one ribbon with a material of three's own, so no new shader.

## Trade-offs and things left undone

- Nine boats in view are 8 to 14 more draws a frame by the water.
- Each player has their own moored boats; only the one being driven, or just left, is shared.
- Teleporting leaves the boat behind, since the place asked for is most likely a street.
- Auto drive refuses in a boat: it follows roads.

## Verification

- `pnpm typecheck` and `pnpm lint`: no errors. Vitest: 5195 passed, 3 skipped, 468 files.
- `@lean` Playwright: 13 passed, `e2e/boats.spec.ts` (board, drive, leave at Nybroviken) among them.
- Played at Nybroviken: boarding, driving, turning, stepping off onto the quay and into the
  water, climbing back aboard, lamps at night, all five models.
- Cost there with nine boats, by hiding their two materials and showing them again: 74 to 82 and
  139 to 153 draws a frame in two views, 5,000 and 8,000 triangles; geometries stay level.
  Frame time under software WebGL did not separate the two. Not measured on a phone.

## Follow-ups

In [`docs/todo/vehicles.md`](../todo/vehicles.md).
