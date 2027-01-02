# The player stays inside vehicles, seen from outside

Date: 2027-01-02
Branch: `claude/project-thread-4rcju0` (open)
Worktree: none (in place)

## Scope

leonel: "improve how the player character is shown from outside when in a vehicle so the model isn't
visible through walls or so feet aren't sticking out".

## Visible through walls

Characters are drawn a little nearer than they are, so the streets never cover their soles
(`applyStandingPull`, since 2026-12-27). That pull is reckoned from the camera's height over the
feet. From a camera near the height of the seat it is two metres at fourteen, and the whole
driver was painted over the door. At a phone's 360 lines it was some 15 cm from the chase camera too.

The pull now has a switch for each body, `BoxmanModel.setGrounded`: on for feet on the street, off in a
seat, a camper's cabin or roof, a boat's deck and the bus's aisle. A uniform rather than a second
program, so getting in compiles nothing.

## Feet sticking out

The seated clips are for a chair: boots 0.4 m under the seat. The 90s cars' seats are 0.17 m over
the floor, so the boots hung under the sills of all twelve, and under the helicopter's belly.

`GtaSeat.footwell` says where the floor is, and `tuckLegs` (riderRig.ts) stretches the legs ahead
until the heels are on it, by how far into the seat the body is (`seatedShare`), so they fold up as
it sits down. Read off the cars' own hull; given by hand for the helicopter, whose nose is so short
that it also needs `ahead`. The skiff's and the rowing boat's thwarts are low enough to need it too.

Moving the seats up instead was ruled out: the heads are 6 cm under the roofs.

## Other players

A remote driver was placed at the seat as if the vehicle were level: three metres ahead in an RV,
that is half a metre off on a ten degree slope. A passenger on their own page stayed upright in a
tipped car. Both now tip with the vehicle.

## Trade-offs and things left undone

- Knees are not fitted to the dashboards; they are out of sight behind the door and the dash.
- Multiplayer is checked in unit tests only, not in a room with two players.

## Verification

Every vehicle was drawn with its panes solid, from 8 sides, at 5 m and 14 m, level with the seat and from
above and below, and the driver's pixels counted, for all four characters. Level with the seat at 14 m
the cars went from about 1100 pixels to 0-12 over the eight views. What is left is slivers at window
edges. In the game, in the 90s estate at Hornstull, the boots are 5 cm over the sills.
`e2e/trafficRiderFit.spec.ts` now holds them to that. It used to allow 15 cm under, and measured the
hidden ball along with the body.

```
eslint src tests e2e  # clean
tsc --noEmit          # clean
vitest run            # 491 files, 5345 passed, 3 skipped
playwright @lean      # 13 passed, in two shards
playwright trafficRiderFit  # 1 passed
```
