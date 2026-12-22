# The sun's shadow map keeps the still city's depth between passes

Date: 2026-12-13

**The sun's shadow map keeps the still city's depth.** A pass where only
bodies moved copies the city's depth back (a depth blit) and draws only them; the city is
drawn again when it, the light or the frustum changes, when a prop moves, and at least
every 30 passes. Main-thread time of the pass 1.8-2.3 to 0.7-0.9 ms (dev build), the same
image; at 60 fps an estimated 80% of passes cached walking, 58% in a car at 15 m/s
([log](../../logs/2026-12-13-static-shadow-cache.md)).
