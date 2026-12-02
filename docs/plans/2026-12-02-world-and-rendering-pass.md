# Plan: world and rendering pass (6 tasks)

Status: completed 2026-12-02 on branch `feat/world-and-rendering-pass`.

Six items implemented in dependency order:

1. Street lights and ad signs (plus traffic signals) turn off when knocked over
2. Traffic lights at zebra crossings (vehicle and pedestrian heads, bus obedience, stop lines)
3. Increase terrain height resolution (higher-zoom tiles with overzoom fallback + nested multi-resolution grid)
4. Load longer roads and train tracks (connected bridge/rail chains, stable datums, tram/rail reach, unbroken train runs)
5. Make building doors (and enterable places) reachable from the outside (steps always emitted, dog-leg flights, slope/plinth/physics fixes, prop keep-out)
6. Match building LODs across the dithered crossfade (shared base grid, edge-cell context upgrade, shader parity, Bayer decorrelation, standoff pinhole and attachment fade fixes)

See [`docs/logs/2026-12-02-world-and-rendering-pass.md`](../logs/2026-12-02-world-and-rendering-pass.md) for measurements, verification counts, and trade-offs.
