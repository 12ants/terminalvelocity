import { describe, expect, it } from 'vitest';
import { collectRooftopDetails } from '@/world/buildings/rooftopDetails';
import type { LocalPoint, WorldBuilding } from '@/world/types';

function rect(cx: number, cz: number, w: number, d: number): LocalPoint[] {
  return [
    { x: cx - w / 2, z: cz - d / 2 },
    { x: cx + w / 2, z: cz - d / 2 },
    { x: cx + w / 2, z: cz + d / 2 },
    { x: cx - w / 2, z: cz + d / 2 },
  ];
}

describe('collectRooftopDetails', () => {
  it('places chimneys on pitched houses, HVAC and skylights on flat blocks, and finials on spires', () => {
    const inputs = [
      ...Array.from({ length: 12 }, (_, index) => ({
        building: {
          id: `villa-${index}`,
          height: 6,
          rings: [rect(index * 20, 0, 10, 8)],
          properties: {},
        } satisfies WorldBuilding,
        baseY: 0,
        roofShape: 'gabled' as const,
        roofRise: 2.8,
        capLift: 0.04,
      })),
      {
        building: {
          id: 'office-block',
          height: 18,
          rings: [rect(0, 40, 26, 16)],
          properties: { type: 'office', class: 'office' },
        } satisfies WorldBuilding,
        baseY: 1,
        roofShape: 'flat' as const,
        roofRise: 0,
        capLift: 0.04,
      },
      {
        building: {
          id: 'church-spire',
          height: 16,
          rings: [rect(40, 40, 10, 10)],
          properties: { building: 'church' },
        } satisfies WorldBuilding,
        baseY: 0,
        roofShape: 'pyramidal' as const,
        roofRise: 9.5,
        capLift: 0.04,
      },
      {
        // Elevated skybridge should not collect rooftop furniture.
        building: {
          id: 'skybridge',
          height: 12,
          minHeight: 8,
          rings: [rect(80, 40, 24, 10)],
          properties: {},
        } satisfies WorldBuilding,
        baseY: 0,
        roofShape: 'flat' as const,
        roofRise: 0,
        capLift: 0.04,
      },
    ];

    const batch = collectRooftopDetails(inputs, { x: 0, z: 0, radius: 300 });
    expect(batch.chimneys.length).toBeGreaterThan(0);
    expect(batch.hvac.length).toBeGreaterThan(0);
    expect(batch.skylights).toHaveLength(1);
    expect(batch.finials).toHaveLength(1);
    expect(batch.finials[0].y).toBeCloseTo(16 + 0.15 + 9.5, 4);
    expect(batch.hvac.every((item) => item.y > 19)).toBe(true);
  });

  it('respects the anchor distance cutoff', () => {
    const batch = collectRooftopDetails([{
      building: {
        id: 'far-office',
        height: 18,
        rings: [rect(500, 0, 26, 16)],
        properties: { type: 'office', class: 'office' },
      },
      baseY: 0,
      roofShape: 'flat',
      roofRise: 0,
      capLift: 0.04,
    }], { x: 0, z: 0, radius: 160 });
    expect(batch.hvac).toHaveLength(0);
    expect(batch.skylights).toHaveLength(0);
  });
});
