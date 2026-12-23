# Phase 1 of the threeWorld.ts decomposition

Date: 2026-12-05

Phase 1 of the `threeWorld.ts` decomposition (branch
`refactor/decompose-threeworld`): the exported geometry builders moved into
`world/build/geometry/` (`roadGeometry`, `repave`, `buildingGeometry`, `shoreGeometry`,
`groundGeometry`, `instanceMeshes`), re-exported from `threeWorld.ts` so no consumer
changed; `threeWorld.ts` 6,857 → 5,382 lines, `perf:build` fingerprints unchanged. The
`createThreeWorld` monolith and its shared state remain for phases 2–7.
