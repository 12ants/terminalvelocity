# Faster ground and road build: WebAssembly Clipper, surface workers, no hypot garbage

Date: 2026-12-09

The ground and road build is faster. Clipper is the C++ library compiled to
WebAssembly (`roads/clipperNative.ts`, js-angusj-clipper) instead of the clipper-lib
JavaScript port: a Nacka build 2.56 → 1.95 s and a streamed one 1.49 → 1.07 s (Node),
301 of 303 meshes identical and the other two centimetres apart. A streamed snapshot's
road-surface tiles are clipped in a pool of workers (`roads/surfacePlanClient.ts`) while
the build draws the decks, which took a teleport's rebuild from 17.0-18.9 s to
15.2-15.9 s under SwiftShader and the planner's main-thread time from 337 to about 50 ms;
a flushed build, and Node, plan here.
`Math.hypot`, which allocates in V8, is an exact two- and three-argument copy in the hot
geometry (`world/hypot.ts`), with every `perf:build` fingerprint unchanged
([log](../../logs/2026-12-09-faster-ground-and-road-build.md)).
