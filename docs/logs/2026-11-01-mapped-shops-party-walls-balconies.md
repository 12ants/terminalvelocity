# Shops where the map has them, blank party walls, and balconies with depth

Date: 2026-11-01
Branch: `ccr-746c7895-1baun6` (open; restarted from `main` after #3 merged)
Worktree: none (in place)

## Scope

A "continue" on the facade work of
[`2026-10-31-facade-ornament-shopfronts-stoops.md`](2026-10-31-facade-ornament-shopfronts-stoops.md),
taken as the follow-ups that log left in `docs/TODO.md`:

1. Shopfronts where OSM has shops, and the neon sign on the shopfront's fascia.
2. Balconies with depth.
3. Stoop colliders. Not done; see below.

Matching shops to walls showed something nothing handled: party walls. They became a
fourth item.

## Party walls (`partyWalls.ts`, new)

OSM traces two adjoining buildings along one shared edge, so each gets a facade wall
inside the other. Nothing knew this:

- The fallback door goes on the widest wall. In a terrace that is often the shared one,
  so the door was drawn inside the neighbour.
- A shopfront, and the shop's sign, could land there too.
- Above a lower neighbour the wall stands in view. A real one is a blank brandvägg; ours
  showed a grid of windows.

`sharedWalls` probes 0.4m either side of five points along each wall. A neighbour counts
where it holds the outside probe and **not** the inside one. Without that second
condition a duplicate footprint or a building part traced over the whole building would
blank every wall. Three of the five probes have to hit. A kiosk against a third of a long
wall leaves that wall its windows.

Cost: on a 600-building terrace grid in Node, a record took 0.070ms with the
neighbours to hand, against 0.055ms with none. The neighbours buy the party-wall probes,
the balconies' clearance and the doorsteps' overlap tests. Records are cached per
snapshot, so this is paid once per building.

A shared wall gets `blankFacadeLayout`: no windows. Its door candidate is made ineligible
(`minHeight` = wall height), so a mapped entrance on it maps to the nearest wall in view
instead. It never takes a shopfront, a shop or a balcony. It keeps its plinth and
cornice, which is right where it stands above a lower neighbour.

## Shops where the map has them (`storefrontFrontage.ts`, new)

**One match, two readers.** `matchStorefrontsJob` gives each storefront POI the building
it fronts, once per snapshot (`storefrontMatchFor` in threeWorld). The facade records
and the neon signs both read it, so a sign never hangs over a building that drew no
shop. It is camera-independent because the records are cached per snapshot. A shopfront
that came and went as the player turned would be worse than none.

**Inside first.** A footprint holding the POI wins over any that does not, however
close. A shop node in a deep block is often nearer the next block's wall than its own
street wall. Otherwise the nearest edge within 16m wins, ties to the lower building id.
The neon matcher used to reach 28m. Past 16m a POI is a kiosk or a café pavilion in a
square, and the block across the square has no shop because of it.

**The facade.**

- A residential building with a POI is resolved as a store: flats over a shop, as a
  `shop=*` tag would make it. Residential and store take their wall colour the same way,
  so the box past the facade radius, which knows nothing of POIs, keeps the same colour.
  A test checks this.
- Commercial and office keep their family but skip the shopfront roll (`mapped`).
- Each POI takes the nearest wall not shared with a neighbour. Those walls, and only
  those, are the shopfronts.
- Each shop wall gets a shop door (`source: 'storefront'`) across from the POI. A
  guessed door gives way to them; a mapped entrance stays.

**The sign.** `shopfrontFasciaSlot` finds the fascia nearest the shop. The sign hangs
centred on it:

- 0.12m proud, rather than the wall sign's 0.34. The awnings below slope away from the
  wall.
- 1.3 to 2.2m wide by the shop's seed, and no taller than the fascia leaves room for,
  which caps it near 2.05m.
- One per wall, so a corner shop gets one on each street.

Where the building has no shopfront to hang on (a storey under 3.1m, or facades off) the
sign falls back to the old placement on the same building: the wall nearest the shop,
5.6m up, one per building. With a facade record to hand, that fallback skips the party
walls, where a sign used to hang inside the next building.

`threeWorld` now solves a facade record for every building with a shop in draw distance,
not only in facade range, so the sign is already on the fascia the facade will draw
when the player comes near. Records are cached per snapshot and the neon job yields
every eight lookups, as the buildings layer does.

## Balconies (`balconies.ts`, new)

The shader's French balconies are paint. Along a street, a slab block with nothing
standing out of it read as a cliff.

Three kinds, by period:

| Kind | Period | Depth | Where |
|------|--------|-------|-------|
| `slab` | modern | 1.35m | concrete slab, painted parapet (white, rust, teal, ochre), whole height |
| `funkis` | functionalist | 0.95m | thinner slab, light parapet, in stacks |
| `iron` | classic, jugend | 0.55m | stone slab, wrought-iron railing, first one or two floors |

Patterns: alternate columns, pairs, stacks, or the centre window(s). Every wall of a
building agrees, and each wall rolls whether it carries them. A slab block's balconies
face its garden more often than its entrance.

**Fit rules**, each tested over a sweep of ids:

- never on the ground storey;
- the first slab's underside clears the ground storey's top (belt, fascia);
- over a shopfront, not before the second floor, so the slab never meets the sign;
- the top parapet stays under the wall top;
- never over the entrance's stack, which is the stairwell;
- two side by side keep a 0.3m gap;
- none where the ground 0.4m past its depth is inside another building, or inside a
  wing of this one across a notch.

Three instanced draws: slabs, solid parapets and iron railings. Colour is per instance,
capped at 2400 nearest-first. The railing is geometry (rails and ten balusters per unit),
not an alpha texture, which would shimmer at distance. Materials share the doorstep
cache, so they live and die with the renderer.

## Trade-offs and things left undone

- **Stoop colliders.** Not done. Building colliders come from footprints in
  `physics/buildingLayer.ts`, which never sees a facade record. Giving stoops bodies
  means solving facade records in the physics stream, or handing physics a doorstep list
  from the render side. Either is a design change, not a follow-up. Balconies are above
  head height and do not need one.
- **Painted lettering beside the sign.** The fascia's painted lettering runs on beside a
  neon sign, which covers part of it.
- **Fewer neon signs.** Shops further than 16m from any building no longer get a sign,
  and a shop whose building is too low and has no shopfront no longer passes its sign to
  a taller neighbour. Both were signs on the wrong building.
- **More records solved in the surfaces stage.** A shop between the facade radius and
  the building distance now costs a record solve there. It is cached, so the buildings
  layer pays nothing for it later.
- **The fallback door on a mapped-shop building goes** if any shop door can be placed.
  On a block with flats over a shop that leaves the flats' entrance unmarked unless OSM
  maps it.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 181 files, 2265 tests (39 new), all passing
pnpm test:e2e   # 30 passed (18.9m)
```

The e2e runs with `NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium`. In this sandbox the
whole suite takes longer than the ten-minute limit on a foreground command, so it ran in
the background. A first background run lost 28 specs to `ERR_CONNECTION_REFUSED`:
`reuseExistingServer` picked up a dev server orphaned by the timed-out foreground run,
and that server died under it. With no stray server left, the re-run passed all 30.

Visual checks with a throwaway preview page (git-ignored, under `.claude/preview/`). It
renders a terrace of stone-city blocks with shop POIs, and a slab block and a funkis block
across the street, at 13:00, 15:00 and 22:00:

- signs sat on the fascias over their shops;
- shop doors stood across from their POIs;
- iron railings on the first floors, slab balconies up the slab block;
- a 6-storey block's party wall stood blank above its 4-storey neighbour.

## Follow-ups

In `docs/TODO.md` under "Facades, next steps".
