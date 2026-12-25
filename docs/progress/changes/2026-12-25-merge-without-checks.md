# Pull requests merge without waiting for the check

Date: 2026-12-25

A pull request merges as soon as it is ready, where it waited about 5 minutes for Check, or
10 if `main` had moved. Check runs on `main` after the merge instead
([log](../../logs/2026-12-25-merge-without-checks.md)).
