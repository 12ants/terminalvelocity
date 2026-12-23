# The performance baseline's default scenario

Date: 2026-12-03

`perf:baseline`'s default scenario is `initial-default` (the Performance
tier, the default since 2026-11-29), with `initial-balanced` kept as an explicit
Balanced-tier scenario; the Playwright dev server now ignores `.worktrees/` so creating
a worktree mid-run no longer full-reloads the page under a spec.
