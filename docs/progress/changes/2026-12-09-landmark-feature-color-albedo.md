# Mapbox landmarks with feature colors no longer render black (Hötorgsskraporna)

Date: 2026-12-09

Mapbox landmarks with per-vertex feature colors (Hötorgsskraporna among them)
take their albedo from those colors alone, as Mapbox does, instead of multiplying them by
the glTF placeholder material, which painted them black; the color word is read by value
([log](../../logs/2026-12-09-landmark-feature-color-albedo.md)).
