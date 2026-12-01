# Design for animated gta11 vehicle interactions and physics

Date: 2026-10-31
Branch: `feat/gta-vehicle-transitions` (open)
Worktree: none (in place)

## Scope

The user requested deeper integration with gta1111 and identified entry/exit animations and physics as the priority.

## Proposed integration

Inspected Snacka's existing model metadata reader, boxman animation API, vehicle ownership and frame loop, and compared them with gta1111's seat, door, transition and car handling implementations. Wrote the [proposed design](../specs/2026-10-31-gta-vehicle-integration-design.md). A separate builder review found no blocking questions.

Adaptation keeps a single physics world and Snacka's existing movement contracts. The proposed scope adds driver transitions, seated poses, door dynamics, inherited exit velocity and dedicated sedan handling. It remains subject to design approval; no product behavior changed.

## Trade-offs and things left undone

Passenger selection, seat switching, replacement aircraft handling, water behavior and persistence are outside this proposed first integration.

## Verification

Read real GLB metadata and animation names, source transition code and existing physics tests. Checked documentation diff for whitespace errors. No build or gameplay tests were run for this documentation-only change.

## Follow-ups

Approve scope, then produce an implementation plan and implement/test the integration. Browser validation still depends on the pending map tile network access.
