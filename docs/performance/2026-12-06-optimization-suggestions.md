# Optimization suggestions (2026-12-06)

Suggestions drawn from [`todo/performance.md`](../todo/performance.md). Ranked: measure first, then the largest wins. Each should be checked with `pnpm perf:baseline` or `perf:drive` before and after.

### 0. Measurement first
- Record a hardware baseline (`pnpm perf:baseline -- --hardware`) — every frame figure is SwiftShader; nothing GPU-side can be ranked until this exists. Re-baseline `initial-default` now that Balanced is default (2026-12-05).
- Wall-clock-paced capture sampler (samples collapse when frames are slowest).
- `schemaVersion: 2` capture: JS heap, instanced-mesh counts, draw calls, triangles, program count.

### 1. Stop rebuilding what didn't change (largest CPU win)
- World rebuilds every ~5 s while driving. Check replacement count vs distance from the streaming anchor; add hysteresis so small moves don't trigger a full replacement.
- Carry per-way results across snapshots (pavement plans, road ribbons, corridors, junctions) keyed by a content hash of the way + its neighbourhood cell. Pavements ≈25%, corridors 11%, road geometry 10%, junctions 7% of a rebuild.
- Make the pavement plan cache cross-snapshot instead of per-snapshot.

### 2. Move heavy build work off the main thread
- The `*Job.ts` pattern (`mergeGeometriesJob`, `splitGeometryJob`) suggests job boundaries already exist; run corridor/junction planning, polygon partitioning (Clipper) and geometry merge in a Web Worker pool, transferring typed arrays. Eliminates slice overruns (worst 72–186 ms) rather than chopping them finer.
- Remaining single-slice hotspots if staying on main thread: `orderRoadDrawing`, water loop cold run, `indexRoads`, deck quad index filing.
- Replace Clipper's strictly-simple pass in `partitionPolygons` with our own pinch splitter (9 ms vs 110 ms on the Sydney case).

### 3. GPU upload and frame spikes
- Spread a swapped-in world's GPU upload over several frames (upload N buffers/frame before making it visible; reuse `revealFade`).
- Warm the boxman and shadow-depth programs in `shaderWarmup.ts` (1.2–3.3 s link each after the curtain). Use `KHR_parallel_shader_compile` / `renderer.compileAsync` where available.

### 4. Draw calls and shadows
- Trees: instanced batch per kind *per cell* (like the skyline) so the shadow camera culls far cells; props registry already addresses by batch+index.
- Surface patterns: put the per-polygon pattern frame into a vertex attribute or a data texture so landuse merges back to one mesh per tile/variant (~480 draws at Nacka).
- Shadow map: cascade or update the shadow pass every other frame for static casters (`shadowCasterMotion.ts` already separates motion); cull shadow casters by distance.
- Consider `BatchedMesh` (three r159+) for near-tier buildings to collapse material buckets further.

### 5. Memory and allocation
- Audit per-frame allocations (Vector3/Matrix4 temps in vehicle and camera code) with a heap snapshot during a drive; hoist to module scratch.
- Dispose geometry of replaced snapshots promptly and pool typed arrays between rebuilds.
- Tile cache: decode vector tiles/terrain WebP in a worker, cache in IndexedDB for repeat visits.

### 6. Loading
- Prefetch tiles along `streamPrediction.ts`'s predicted path with priorities.
- Compress model/texture assets (KTX2/Basis, Draco/meshopt) if not already.
- Check curtained preview frame cost (+4–5 s under SwiftShader) on hardware; drop it if it costs the same there.

### 7. Adaptive quality
- Dynamic resolution scale driven by frame time (`renderBudget.ts`), and auto-tier selection on first run from a short GPU probe.

