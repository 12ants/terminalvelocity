# Cut the worst build slices at dense Stockholm spots, not just Nacka

Date: 2026-12-13

Dense-area build slices: Sergels Torg (central Stockholm) was much worse
than Nacka's usual benchmark spot. A sidewalk/carriageway check now caches each road's
line segments instead of rebuilding them per call, and the road-elevation index's
spatial-grid build is sliced instead of run whole. Worst build slice at Sergels Torg:
57-100 ms → 47 ms ([log](../../logs/2026-12-13-dense-area-slices.md)).
