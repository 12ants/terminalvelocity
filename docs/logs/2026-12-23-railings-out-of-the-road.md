# Railings out of the road

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 121)
Worktree: none (in place)

## Scope

More of "smooth, flat, driveable roads". A photo of Tegelbacken taken for
[both lanes level](2026-12-23-both-lanes-level.md) showed a guardrail three metres out into a
junction.

## How common it is

Every railing section at the 40 surveyed places was tested against every carriageway at its
own height: 113 643 sections, two spots with one 0.8 m or more in from the edge, Tegelbacken
and Sickla. A scratch check, not kept in `road-survey.mjs`.

## The rule

A deck's parapet asks everywhere whether another deck carries the road on past its foot
(`carriesOnPastRailing`), except within half a metre of a cut between two pieces of deck: the
next piece always begins underfoot there, and asked, every joint had a gap in its parapet.
But a side street is cut where its line ends, and that is the middle of the road it joins.

At a joint the question is now asked the strict way the same function already had: only where
the other deck lies 0.6 m out all round the foot is the foot in its lanes. End to end, the
next deck's edge is 0.3 m outside the foot, and the parapet runs right up to the joint as
before.

Of all the sections at the 40 places, exactly the two at Tegelbacken went.

## Trade-offs and things left undone

- Sickla's is a garage ramp that coils back past itself and is one torn deck; the railing
  there follows the tear (`docs/todo/rendering.md`).

## Verification

Photographed at Tegelbacken before and after.

```
pnpm check       # 0 errors, 377 files, 4351 passed, 3 skipped
playwright @lean # 11 passed
```
