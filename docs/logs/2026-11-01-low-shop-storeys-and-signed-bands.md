# Shops in 3m storeys, awnings over head height, and no lettering beside a neon sign

Date: 2026-11-01
Branch: `ccr-746c7895-1baun6` (open)
Worktree: none (in place)

## Scope

A second "continue" on the facade follow-ups in `docs/TODO.md`, after
[`2026-11-01-mapped-shops-party-walls-balconies.md`](2026-11-01-mapped-shops-party-walls-balconies.md):

1. A shop in a storey under 3.1m got its door and its sign but no display glass.
2. The sign band's painted lettering ran on beside the neon sign hung on it.

Fixing the first showed that awnings hang too low in short storeys. That became a third
item.

## Shops in 3m storeys

`SHOPFRONT_METRICS.minStorey` was 3.1m. That fits an at-grade door, a transom, a 0.55m
band and the belt course. An explicit `building:levels` often makes the ground floor 3m
or a little under, so most mapped shops in such buildings drew as plain wall under a
neon sign.

The band now slims instead of the shopfront going. `shopfrontLevels` and the shader both
work out its depth from the storey:

```
fascia = clamp(fasciaTop - fasciaFloor, fasciaMin, fascia)
```

- `fasciaFloor` (2.36m) is the lowest the band's underside comes. That is the door head
  (2.22m), a 0.06m transom, and the 0.08m frame between the glass and the band.
- `fasciaMin` (0.36m) is the slimmest band. The smallest neon sign (1.1m wide, 0.24m
  tall) still fits on it with its margins.
- `minStorey` drops to 2.85m: the slimmest band standing on its floor, plus the belt.

From a storey of about 3.05m up, the band is its full 0.55m as before, so no existing
shopfront changed. A test sweeps 3.05 to 4.6m to check this.

**A flats door beside a shop is kept at grade under a slim band.** A glazed or solid
door on a shopfront wall stood on one 0.16m step, which put its head at 2.38m. That
cleared the old 2.42m band. It cuts 2cm into a slimmed one, which always sits at 2.36m.
`buildFacadeRecord` now gives such a door a landing whenever its stepped head would come
within 0.04m of the band. A door in a storey over 3.1m keeps its step. At exactly 3.1m,
where the old band left 0.04m, rounding puts it at grade. The test
fails without this fix; I checked by disabling it. A first version of the test used an
untagged entrance, which resolves to a shop door, already at grade, so it passed
regardless.

## Awnings over head height

The awning's valance hung a fixed 0.75m below its top. Over a 3.66m storey that left
2.2m beneath it. In a 3m storey the valance came down to 1.6m, across the shop door's
head. It was already under 2.2m in every storey under about 3.65m. The drop is now cut
so the valance stays at 2.25m, but never to less than 0.3m, below which an awning stops
reading as one. A store door with no shopfront hangs its awning 0.2m over the door head.
That awning now drops 0.3m where it dropped 0.75m.

## No lettering beside a neon sign

The shader letters a band across the middle of the shopfront, and the neon sign hangs
over the shop's POI. The two overlapped, so a shop showed two names. The TODO assumed
leaving the sign's stretch bare needed the sign's position in a tenth wall attribute,
past the budget. It does not: the band drops its lettering wherever a sign hangs on it,
and the sign is the shop's name. That needs one flag.

- **The flag is `ORNAMENT_BITS.signBoard`, bit 23.** That is the last bit a float32
  attribute carries exactly; the packing test already checks the whole field stays
  under 2^24.
- **The renderer sets it, not the record, from the signs actually placed.** Signs are
  capped at the 400 nearest the player and switch off with street furniture. If the
  record set the flag, a band could lose its lettering to a sign that is not there.
- **The plumbing:** each fascia sign carries `fascia: fasciaKey(building, wall)`.
  `threeWorld` stages the set with the signs (`SurfaceBuild.signBoards`) and commits it
  with them, then hands it to `renderer.replace(records, signBoards)`. A full rebuild
  passes the staged set, so a facade never loses its lettering to a sign that is not on
  screen yet. A buildings-only rebuild passes the committed set.

A test in `threeWorld.test.ts` checks the integration: a storefront gives exactly one
flagged wall, and turning street furniture off clears the flag.

## Trade-offs and things left undone

- **The bitfield is full.** The next per-wall flag needs a spare vec3 component
  (`aFacadeColor`, `aDoorGlass`), not a new bit. This is in TODO.
- **A storey under 2.85m** still gets no display glass. A 2.8m floor is as often a
  tagging artefact as a real shop storey.
- **A slimmed band is drawn the same as a full one.** At 0.36m it is close to the
  height of the belt course over it, and at a distance the two read as one stripe.
- **Stoop colliders** are still not done. See the previous log for why that is a design
  change.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 181 files, 2273 tests (8 new), all passing
pnpm test:e2e   # 30 passed (19.1m)
```

The e2e ran in the background with `NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium`. In
this sandbox it takes longer than a foreground command's ten minutes.

Visual checks in the throwaway preview page (git-ignored). Its new `low=1` gives the
terrace 3m floors:

- every block of the 3m terrace shows its display glass under a slimmer band, with a
  neon sign on it;
- the shop door's awning hangs above the door, not across it;
- the band under a sign carries no lettering. Last round's night shot had lettering
  running beside the sign.

## Follow-ups

In `docs/TODO.md` under "Facades, next steps".
