# No frame lost to a shadow

Date: 2026-12-27

At night the frame in which the shadows were redrawn went to the screen's buffer and not to the
post pass, which showed the frame before it again and had the browser warn
([log](../../logs/2026-12-27-no-frame-lost-to-a-shadow.md)).
