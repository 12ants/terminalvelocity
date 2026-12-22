# Where house load-in time goes

Date: 2026-12-03

Measured where house load-in time goes (`pnpm perf:build`): a full build is
~8 s, of which the near tier + skyline (the houses) are ~2-3% and surfaces the rest; the
first-load world swaps in only at commit, so the lever is total build work, not build
order. `buildBuildingsInto` was trimmed (one `buildingRecord` per building, memoized
terrain index reused), fingerprint unchanged.
