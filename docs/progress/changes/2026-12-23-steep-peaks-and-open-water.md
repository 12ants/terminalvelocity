# Real ground by default again, steep peaks, no shores at sea

Date: 2026-12-23

Hills defaults to Real, and a stored Flat is moved onto it once. The OSM peaks are steepest
just under their tops. The ground is cut open over the water, with a bank and a bed
(`src/world/terrain/waterOpening.ts`, `waterBasin.ts`), and tile borders across open water no
longer draw a shore or a step (`waterLevels.ts`). Water lies level with its shore, as before.
([log](../../logs/2026-12-23-steep-peaks-and-open-water.md))
