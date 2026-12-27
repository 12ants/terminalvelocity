# One lasting shadow a building, boards that stay put, clean dry walls

Date: 2026-12-27
Branch: `claude/project-thread-8y80xg` (merged to `main`)
Worktree: none (in place)

## Scope

leonel: "when the player is approaching a buildings the shadows pop in and out. optimize how
shadows are cast and keep the buildings shadowmap even when switching facades. sometimes nosigns
switch places after loading in. [...] disable wet and dirty facades for now." The rest of that
message is other threads'.

## Shadows

The walls on screen cast for themselves, and only the near tier did: chosen by whole 128 m cells,
by the facade distance (24% of the building distance in Balanced, 15% in Performance) and by the
frame budget. The shadow map reaches some 150 m ahead of the player, further along a low sun. So a
block's shadow came in all at once as its cell became near, and came and went on the spot whenever
the automatic quality moved.

Now each skyline cell has one plain volume of its buildings (`buildings/buildingShadows.ts`), out
to 320 m, that is all they cast. It is not touched when facades are swapped; it is built again only
when the cell's buildings, or the ground under them, are others. It stands on a layer no camera
looks at, which the sun's pass has added (`SHADOW_ONLY_LAYER`), so it never costs a draw in the
picture. Flat lids are left out: the map is drawn from the backs of its casters, and light let in
through a lid leaves by a far wall.

The other half of the pop was on the walls: a skyline wall took no shadow in the PS2 look or in
Performance, and none past the near tier at any quality, so a shaded wall went dark as it got its
facade. Every skyline cell takes the sun's shadows now.

Awnings, balconies and rooftop details still cast for themselves, and still come in with the detail
radius.

## The "no" boards

Not neon signs, which are off in the game. Where a board stands depends on the roads and what
stands by them, and more of both comes in after the first street layer, so the second one picked
other places. The world now remembers the boards the player has been near (400 at most) and stands
them again first, before the shelters, lamps and boxes are placed; new ones keep 120 m from them.
One goes only if a house, water, a road or a surveyed thing turns out to be on its spot, or no
street is beside it any more. Not kept over a reload.

## Dirt and rain on housefronts

`WEATHERED_FACADES` in `render/wear.ts` is false: no soot, fallen plaster, sill stains, splashed
doors or soaked walls, near or far, nor on doorsteps, plinths and balconies. It is a compile-time
switch, so off costs no fetch. True brings all of it back. Roofs, chimneys, streets and street
furniture wear and get wet as before.

## Trade-offs and things left undone

- Under a low sun, houses 100 to 320 m away now lay shadows they did not lay before.
- The volumes are a second, small copy of the buildings near the player, in memory.
- Two players in a room can see boards in different places, as they could before.

## Verification

Photographed Hornstull from one camera with the player loaded beside it and 200 m off, before and
after: the shadow in the square was missing from afar before, and is the same in both now
(`/mnt/project-files/building-shadows/before-after.jpg`). In software rendering at the same quality
a frame took 158 ms before and 163 after, within the noise. Not measured on a phone.

```
pnpm lint        0 errors, 391 warnings
pnpm typecheck   clean
pnpm test        447 files, 4966 passed, 3 skipped
@lean slice      12 of 12 passed; the first six ran before the menu change (PR 217) was merged in
```

## Follow-ups

- A phone's speed report with this in.
