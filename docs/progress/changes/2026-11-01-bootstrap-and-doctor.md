# Bootstrap and doctor scripts

Date: 2026-11-01

`scripts/bootstrap.sh` sets up a fresh checkout and `pnpm doctor` checks one;
a SessionStart hook runs the bootstrap in Claude Code cloud sessions and points e2e at the
container's own Chromium when Playwright's pinned revision is missing.
