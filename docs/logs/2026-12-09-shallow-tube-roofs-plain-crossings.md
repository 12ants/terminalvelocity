# Shallow tube roofs stay under the ground; plain crossings left as they were

Date: 2026-12-09
Branch: `claude/bridge-crossings-1796774001543` (open)
Worktree: none (in place)

## Scope

The three follow-ups left by the 2026-12-08 pass
([log](2026-12-08-ramp-ends-railings-deck-curves.md)):

1. Railings with road at their height on both sides at the Nacka interchange (86, 47, -276).
2. The "two bridges on one layer crossing" at Västerbron north (-8218, -1069).
3. Portal headwalls standing over the ground at Slussen.

## 1. The Nacka railings are the gore nose's barrier

The seven sections stand where a slip road leaves the carriageway, between the two, both
still at the same height. That is a barrier a real interchange has there. No change; the
todo entry now says so.

## 2. Västerbron north: plain ways, not bridges, and levelling them made it worse

The todo named bridges 104330 and 306877222. With the browser's profiles dumped, the pair
at (-8218, -1069) is footway 45188260 and road 13000: plain layer-0 ways that the approach
ramp lifted through their junctions (0.7 m and 2.5 m). They cross without a shared node,
so the crossing search passes them over (no separation evidence) and each stands through
the other's surface, 1.8 m apart. Within 600 m, 11 crossings of this kind are 0.3 to 2.5 m
apart.

I tried levelling them in the profile builder: after the ramps' propagation, a plain
crossing off the ground raised the lower way to the higher (a path to a carriageway, either
way), then propagated again, for two rounds. Measured in the browser:

| | before | levelled |
| --- | --- | --- |
| crossings 0.3 to 2.5 m apart | 11 | 8 |
| plain ways lifted over 0.5 m | 77 | 98 |
| metres of plain way over 0.5 m up | 1,867 | 2,760 |
| metres over 1.5 m up | 611 | 1,053 |

Each raised way lifts its own junctions in turn, so the levelling spreads through the
park's footpaths: the screenshots showed a raised ring of path with walls around the oval
lawn beside the approach, and more railing clutter, while the original overlap is hard to
see at all. The ones left were mostly ways that end just on another (inside
`CROSSING_END_TOUCH`, a T-junction without a node) or were capped by a path yielding down
to a carriageway elsewhere. Reverted; the findings are in `docs/todo/streets-and-night.md`
with the two directions that look more promising (a lift that falls off from the crossing
instead of raising whole segments, or a ramp's propagation that stops at paths that are not
its own sidewalks).

## 3. A tube under thin cover keeps its roof under the ground

`kindAt` roofs a dig as a tube wherever a street or a building stands over it, from 1 m
deep (`STREET_COVER_MIN_DEPTH`), but the ceiling was always the full `TUNNEL_HEADROOM`
(5 m) over the road. Over a 2 to 4 m dig it stood up to 4.2 m over the ground. Seen from
outside, only the portal shows it: the frame's jambs and lintel come up to the ceiling,
white blocks out of the grass beside the road. The ceiling is back-faced from above and
the ground from below.

Around Slussen 33 of 269 portals had a ceiling more than 0.3 m over the ground at the
portal or 5 m either side. Asked which fix to take (lower the roof, clip the frame, or
leave it), the answer was to lower the roof.

`headroomAt` in `tunnelPlan.ts` is now the one height of a tube's ceiling over its road:
the full headroom, or under thinner cover the ground less a roof's thickness, never under
`TUNNEL_MIN_HEADROOM` (2.6 m, a van's height and a hand). The ground is the lowest of the
centre and both walls, so a ceiling across a slope stays under its low side. The walls'
tops, the ceilings and their edges, the lights, the portals and the ceiling another way's
cutting runs under (`tubeCeilingOver`) all read it, so they cannot disagree.

From the measured depths, about 11 of the 33 are dug less than 2.6 m and still stand over
the ground, the worst 1.8 m instead of 4.2 m. The screenshots of three portals (Slussen,
the Söder approach at (-6660, -2184) and Norrmalm at (-5767, 356)) lost their white blocks,
or most of them.

## Trade-offs and things left undone

- **A lower ceiling is a collider.** Ceilings are on the bridge layer (`tunnelGround.ts`),
  so a vehicle taller than 2.6 m meets it under thin cover. Nothing in the game is that tall
  today but a bus; these stretches are short and mostly under buildings.
- **Digs shallower than 2.6 m still stand over the ground.** That is the road profile
  being too shallow under a street that crosses it, not the roof; fixing it means digging
  deeper or raising the street, both profile work.
- **The Västerbron crossings are unchanged** (above).

## Verification

```
pnpm check      # lint, typecheck, Vitest: 317 files, 3716 passed, 3 skipped
pnpm test:lean  # the same, and the @lean slice: 10 passed (one earlier run lost
                # performance-capture to a scratch dev server competing for the CPU;
                # alone and in the rerun it passed)
```

The new test (`tunnelPlan.test.ts`, "keeps the roof over a shallow dig under the ground")
fails with the old full headroom and passes with `headroomAt`. In the browser on real
ground (dev server, `?dev=1`): the Västerbron counts above from the profiles, and the
Slussen portals from `__TERMINALVELOCITY_TUNNELS__.ends()` against `terrainAt`.

## Follow-ups

- Plain ways crossing at two heights off the ground (in `docs/todo/streets-and-night.md`).
- Digs under a crossing street shallower than the least headroom (in
  `docs/todo/tunnels-and-rails.md`).
