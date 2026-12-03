# Fix formatClock's minute carry and add its first test

Date: 2026-12-03
Branch: `improve-clarity-and-hygiene` (open)
Worktree: none (in place)

## Scope

Analyze and improve. Found a real bug in a pure, untested module and fixed it with the
module's first test.

## The bug

`formatClock` (the HUD/save-slot time-of-day readout) computed minutes as
`Math.round((wrapped - h) * 60) % 60`. When the minutes rounded up to 60 the `% 60`
wrapped them to 0 without carrying into the hour, so 23.999h (23:59.64) printed "23:00"
instead of "00:00", and 0.9999h printed "00:00" instead of "01:00". A minute of the day at
each rounding boundary was wrong.

## The fix

Carry a rounded-up minute into the hour (mod 24). `tests/game/formatClock.test.ts` pins the
normal cases, the out-of-range wrap, and both carry boundaries.

## Verification

```
pnpm typecheck   # clean
pnpm lint        # clean
pnpm vitest run tests/game/formatClock.test.ts  # 4 passed
```

## Follow-ups

- None; the module is now covered.