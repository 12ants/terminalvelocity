# Smaller shadow maps at low quality, and no freeze for a new vehicle

Date: 2026-12-23

At the lowest automatic qualities the shadow maps are half as wide, and a surface whose
shader is not ready is left out for a moment instead of stopping the frame
([log](../../logs/2026-12-23-what-the-phone-said.md)).
