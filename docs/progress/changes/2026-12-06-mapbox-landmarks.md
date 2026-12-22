# Mapbox 3D landmark models over the loaded environment

Date: 2026-12-06

Mapbox 3D landmark models (`mapbox.mapbox-3dbuildings-v1-meshopt` z14 GLB
tiles) stream over the loaded environment via `/api/mapbox/landmarks` (with optional
`VITE_MAPBOX_ACCESS_TOKEN` fallback), snap to terrain, suppress overlapping procedural
OSM buildings using embedded `mapbox:footprint:id` footprints, generate matching solid
colliders, and toggle under World settings (`3D landmarks`)
([log](../../logs/2026-12-06-mapbox-landmarks.md)).
