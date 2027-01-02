# No sky under the edge of a street

Date: 2027-01-02
Branch: `claude/project-thread-h8q931`
Worktree: none (in place)

## Scope

"continue": the two small holes left at Liljeholmen after Gullmarsplan, and the same kind of
hole wherever else it is.

## What was wrong

`clearOfRoad` takes a cutting's wall out of the lanes of the street the road leaves, since a stub
of wall stood in the lanes at Nackarondellen. Three things were left open by it.

- **A wedge under the street's edge.** The street's asphalt stays level while the road beside it
  goes down, and with the wall gone there was nothing between the two: 1.2 m high at
  Liljeholmen, up to 4 m elsewhere. The wall's bare face stays there now (`lip`), with no
  coping, railing, lamp or collider, since traffic runs over its top.
- **A corner at the kerb.** The wall was cut at its last sample outside the lanes, up to some
  metres short of them. It goes on to the edge itself.
- **A shoulder that sank too early.** It was let down from one sample to the next, metres on. It
  goes down within 5 cm at the edge, and no further than out of the street's sight: where the
  road is half a metre down already it is an ordinary shoulder.

A stretch of wall under 6 m between two faces has no railing either: two posts stood alone at
the edge of a slip road at Hjulsta.

## How the other places were found

A probe in the survey's setup listed every face kept and how high it is, over 44 places: 13 over
half a metre, among them local (-8982, -2493), (-9368, 4033), (-6617, -2228), (-6317, -2573) and
(-15128, -9806). Ten were photographed before and after.

## Trade-offs and things left undone

- A hair's width of dark line in the pavement at the corner at Liljeholmen (local -8510, -52).
- Not timed on a phone. The faces are a few quads in a mesh that is there already.

## Verification

```
pnpm typecheck          # clean
eslint, changed files   # 0 errors
vitest run              # 493 files, 5411 passed, 3 skipped
playwright --grep @lean # 13 passed, in two shards
road survey, 12 places  # the same as main in every count, as it should be: no road moved
```
