# Lamps and trees come in a cell at a time, and stay while unchanged

Date: 2026-12-13

Lamps and trees in cells (`src/world/props/propCells.ts`, `propCellLayer.ts`):
the street layer places them, and they are drawn a 128 m cell a batch outside it. A cell
whose contents are unchanged is kept from one street layer to the next; the rest are built
nearest first, a few a frame, after the layer goes in. Placement is clipped by whole cell.
([log](../../logs/2026-12-13-lamp-and-tree-cells.md))
