# The start area is preloaded with the page

Date: 2026-12-22

A production build's `index.html` starts downloading the areas manifest and the start area
as it is read, instead of after the bundle has run. On two throttled connections the map
data is ready 0.4 s sooner and the first world about 0.3 s sooner; the loading screen's
first paint is 0.05 s (50 Mbit/s) to 0.2 s (10 Mbit/s) later
([log](../../logs/2026-12-22-start-area-preload.md)).
