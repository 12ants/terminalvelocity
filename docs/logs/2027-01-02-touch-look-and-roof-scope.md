# Touch look, solar panels, roof scope

Date: 2027-01-02
Branch: `claude/project-thread-ylnmj4` (open)
Worktree: none (in place)

## Scope

"Make the touch controls for looking around work like when you are armed even when you're not and
keep that scheme when on the RV, and make it possible to walk over the solar panels and to use the
sniper scope."

## Decisions

- Only the touch pad changed (`addLookDelta`'s `touch`). A mouse drag with empty hands still swings
  the camera off the body.
- The roof's walkable rects now cover the panels. They stand 6 cm proud and the feet are not
  raised onto them.
- The scope camera takes its heading from the RV's frame on the roof.

## Verification

Played in software WebGL with a touch viewport: a drag turned the walker and held, walked onto the
panels, fired the sniper through the scope. Test counts are in the pull request.
