# Lamp shadow passes drew the whole city; the street-name lookup scanned every road

Date: 2026-12-13

**The lamp lights' shadow passes draw only what moves, and the street-name
lookup no longer scans every road.** three tests shadow casters' layers against the main
camera, never the shadow camera, so the four lamp lights' "movers only" layer did nothing
and each lamp pass drew the near city again; `render/layeredShadowPasses.ts` runs the pass
once per shadow-camera layer mask. At Nacka by night while moving: 633 to 386 draw calls
and 3.8 M to 1.8 M vertices a frame, the shadow pass's main-thread JS 5.6 to 2.0 ms
(dev build). `resolveCurrentStreet` (4-12 times a second) rejects roads by a cached box:
9.1 to 0.08 ms a call at Sergels torg, 4.8 to 0.02 ms at Nacka, the same answers
([log](../../logs/2026-12-13-deep-performance-pass.md)).
