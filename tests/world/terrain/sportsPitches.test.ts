import { describe, expect, it } from 'vitest';
import {
  buildPitchMarkingsGeometry,
  createPitchEquipmentGroup,
  pitchEquipmentWithin,
  planSportsPitches,
} from '@/world/terrain/sportsPitches';
import type { LocalPoint, WorldArea, WorldObject } from '@/world/types';

function rect(cx: number, cz: number, w: number, d: number): LocalPoint[] {
  return [
    { x: cx - w / 2, z: cz - d / 2 },
    { x: cx + w / 2, z: cz - d / 2 },
    { x: cx + w / 2, z: cz + d / 2 },
    { x: cx - w / 2, z: cz + d / 2 },
  ];
}

describe('sportsPitches', () => {
  it('classifies soccer, tennis, basketball, and running track areas and plans equipment', () => {
    const areas: WorldArea[] = [
      { id: 'soccer', kind: 'pitch', rings: [rect(0, 0, 90, 55)] },
      { id: 'tennis', kind: 'pitch', rings: [rect(100, 0, 26, 13)] },
      { id: 'bball', kind: 'pitch', rings: [rect(150, 0, 26, 15)] },
      { id: 'track', kind: 'track', rings: [rect(0, 120, 110, 65)] },
    ];
    const objects: WorldObject[] = [
      { id: 'poi-bball', kind: 'basketball', point: { x: 150, z: 0 }, properties: {} },
    ];

    const plans = planSportsPitches(areas, objects);
    expect(plans.map((plan) => [plan.areaId, plan.sport])).toEqual([
      ['soccer', 'soccer'],
      ['tennis', 'tennis'],
      ['bball', 'basketball'],
      ['track', 'track'],
    ]);
    expect(plans[0].equipment.filter((item) => item.kind === 'soccer-goal')).toHaveLength(2);
    expect(plans[1].equipment.filter((item) => item.kind === 'tennis-net')).toHaveLength(1);
    expect(plans[2].equipment.filter((item) => item.kind === 'basketball-hoop')).toHaveLength(2);

    const markings = buildPitchMarkingsGeometry(plans, () => 0);
    expect(markings).not.toBeNull();
    expect(markings!.index!.count).toBeGreaterThan(100);
    // Single-sided paint: a line wound the other way faces the ground and is never drawn.
    const position = markings!.getAttribute('position');
    const index = markings!.index!;
    let facingDown = 0;
    for (let corner = 0; corner < index.count; corner += 3) {
      const [a, b, c] = [0, 1, 2].map((step) => index.getX(corner + step));
      const up = (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a))
        - (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a));
      if (up <= 0) facingDown += 1;
    }
    expect(facingDown).toBe(0);
    markings!.dispose();

    const group = createPitchEquipmentGroup(pitchEquipmentWithin(plans, { x: 0, z: 0 }, 300, () => 0));
    expect(group).not.toBeNull();
    expect(group!.getObjectByName('world:pitch-props:goals')).toBeDefined();
    expect(group!.getObjectByName('world:pitch-props:tennis-nets')).toBeDefined();
    expect(group!.getObjectByName('world:pitch-props:hoop-boards')).toBeDefined();
  });
});
