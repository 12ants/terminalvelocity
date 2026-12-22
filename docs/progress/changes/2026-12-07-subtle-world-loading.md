# Subtle terrain, seamless sidewalks, and staged world reveal

Date: 2026-12-07

Softer ground and seamless sidewalks (`feat/subtle-world-loading`): lowered
elevation grids one tier (`coarse` 32/16 m, `fine` 16/8 m, `ultra` 8/4 m), brought
ground, landuse, pattern, and fog tones closer together, widened sidewalks (`5.8` m /
`8.0` m major) with non-warping world-space concrete seams, subtler `0.06` m kerbs, and
verge blending, staged primary surfaces before curtain reveal with 1.2 s layer dissolves,
and fixed status log spam and post-teleport street/place stand-in scheduling under
software WebGL ([log](../../logs/2026-12-07-subtle-world-loading.md)).
