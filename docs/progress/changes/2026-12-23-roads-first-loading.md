# Roads load first and farther out; lamps and trees arrive one by one

Date: 2026-12-23

Buildings wait for the roads under them, and a streamed world's ground and roads swap in
ahead of its buildings and street layer. Streamed streets reach 1995 m (from 1570 m) and
footpaths 1120 m (from 920 m). Lamps and trees come in singly, nearest the player first
(`src/world/props/propArrivals.ts`).
([log](../../logs/2026-12-23-roads-first-loading.md))
