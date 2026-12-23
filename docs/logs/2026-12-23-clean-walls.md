# Clean walls: no pinpricks, no speckled corners, no black shade

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

"Take a lot of screenshots (even outside of Stockholm) and look for areas of improvement."
This is the part inside the saved map: twelve places at 14:00, four ways from eye height and
two from above, each the frame the game itself draws (72 pictures). Places outside Stockholm
are separate work.

## White pinpricks at eye level (`render/depthBias.ts`)

Ground, landuse and roads are drawn a pixel's worth of their own slope nearer than they are
(`SLOPE_PULL_PIXELS`), which keeps flush layers from flickering. Near the horizon a pixel
holds more ground than there is between it and the camera, from some 420 m at eye height, so
the pull put that ground in front of everything, walls beside the player included: a dashed
white line across every wall. The pull is now at most about half the distance
(`SLOPE_PULL_SHARE`), a little more for the layers that go over, so the order holds out
there. Nearer than some 200 m nothing changed. It costs a `min` per ground fragment.

## Speckled windows by the corners (`buildingFacade.ts`, `buildingSkyline.ts`)

A wall's count of window columns comes to the fragment blended across the wall, and 12
arrives as 12.000001 in some pixels. `cell < count` then drew a thirteenth window in those.
The counts are rounded.

## Black walls in shade (`render/timeOfDay.ts`)

The hemisphere light's ground colour was the colour of grass, a tenth of the sky's light. It
stands for light coming back up off sunlit ground, which is about two fifths of it. Only the
three daytime stops changed. Walls and undersides take it; the ground faces up and looks as
it did.

## Sunset (`render/timeOfDay.ts`)

The light filling the shade was as orange as the sun, and weak: everything went one red-brown
and the ground was nearly black. It is mauve now, as most of the sky is by then, and as strong
as at night. The sun itself is a little less red, so a white wall is not painted orange.

## One building, one colour (`buildingDuplicates.ts`)

A building mapped in parts often has its colour on the outline alone, and each part without
one picked its own: City Hall was beige, grey and red on a brick base. The overlap pass
already finds the lower building a tower stands in, so a tower with no colour of its own now
takes that building's mapped colour (`WorldBuilding.partOf`), at no extra sampling.

Passing on unmapped colours too was tried and dropped: Globen's two tiers each stand in
another piece of the ring round it, and came out striped yellow and beige.

## Trade-offs and things left undone

- Real far ground can still win over a wall that stands beyond about 40% of its distance
  within a pixel of the horizon. None showed in the photographs.
- A photo tool can stop the game before the ground and water are in: at 18:00 the bay looked
  like a flat orange sheet, which was the sky through the missing water. Wait for the vertex
  count to stand still for half a minute.
- Seen and left, in `docs/todo/rendering.md`: bare ground in woods, wide empty squares.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 4228 passed, 3 skipped, 1 failed on the shader's exact text;
                 # its expectation updated, that file re-run: passed
playwright @lean # 11 passed
```

The same places again with the change, side by side with before.

## Follow-ups

None beyond the todo.
