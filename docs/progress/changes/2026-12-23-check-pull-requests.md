# The tests run on pull requests again

Date: 2026-12-23

The Check workflow (lint, typecheck, Vitest) runs on every pull request, merged with `main`
as it was when the run started, as well as on every push to `main`. It had run only after a
merge since 2026-12-22. Blocking merges until it passes is a ruleset in the
repository settings, added by hand. The road profile test that sometimes hit its 5 s limit in a full run
has 20 s ([log](../../logs/2026-12-23-check-pull-requests.md)).
