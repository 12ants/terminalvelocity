# Ran every performance harness, and fixed two that measured the wrong tier

Date: 2026-12-06

Ran every performance harness on a low-end CPU and compared against
2026-12-01: the world build is ~27% slower than five days ago, central Stockholm builds
in twice the start area's time, and the main chunk is 1,263 KB
([report](../../performance/2026-12-06-benchmark-run.md),
[log](../../logs/2026-12-06-benchmark-run.md)). Fixed two harness bugs: `perf:baseline`'s
Performance captures measured Balanced, and `perf:build --quality` did not apply the
tier's preset.
