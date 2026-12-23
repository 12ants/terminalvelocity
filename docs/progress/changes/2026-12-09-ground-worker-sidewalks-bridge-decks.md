# The ground in a worker on one 64 m grid, sidewalks laid ahead, bridge decks without dents

Date: 2026-12-09

A snapshot's ground is fetched, decoded and graded in a worker
(`providers/ground.worker.ts`), where on the main thread each slice waited behind a
drawn frame; the default ground (Performance and Balanced) is one 64 m grid, each node
the mean of its cell; a street layer's sidewalks are kept per piece, laid and indexed,
and laid ahead of the player in a frame's spare time (street layers while driving
50-105 ms, from 82-225). Bridge decks are smooth: a deck sheet's top is fitted to the
heights it blends (5 cm) rather than taken for planes, which stood up to 1.26 m off
them at the seams, and a bridge's profile is filled to its upper hull, so it no longer
sags between two crossings. Over 94 bridges in central Stockholm the worst change of
grade under the wheels went from 28% to 6% (90th percentile) and the surface's turns
from 147 to 46 ([log](../../logs/2026-12-09-ground-worker-sidewalks-bridge-decks.md)).
