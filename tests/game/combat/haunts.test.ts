import { describe, expect, it } from 'vitest';
import { addEnemy, createEnemyDirector } from '@/game/combat/enemies';
import { createHaunts, hauntOf, NIGHT_MOST, pickNightKind } from '@/game/combat/haunts';
import type { WorldArea } from '@/world/types';

const square = (x: number, z: number, half: number) => [
  { x: x - half, z: z - half }, { x: x + half, z: z - half }, { x: x + half, z: z + half }, { x: x - half, z: z + half },
];
const area = (kind: string, x: number, z: number, half: number, cover?: string): WorldArea => ({ id: `${kind}:${x}`, kind, cover, rings: [square(x, z, half)] });

describe('haunts', () => {
  it('reads what an area is from its kind, or from what covers it', () => {
    expect(hauntOf({ kind: 'cemetery' })).toBe('graves');
    expect(hauntOf({ kind: 'railway' })).toBe('derelict');
    expect(hauntOf({ kind: 'wood' })).toBe('wood');
    expect(hauntOf({ kind: 'grass', cover: 'park' })).toBe('park');
    expect(hauntOf({ kind: 'residential' })).toBeNull();
  });

  it('answers for the point asked about, near and far, the churchyard before its trees', () => {
    const haunts = createHaunts();
    const parks = [area('wood', 0, 0, 50), area('cemetery', 0, 0, 20), area('industrial', 900, 0, 30)];
    expect(haunts.at(0, 0, parks)).toBe('graves');
    expect(haunts.at(35, 0, parks)).toBe('wood');
    expect(haunts.at(70, 0, parks)).toBeNull();
    expect(haunts.at(900, 0, parks)).toBe('derelict');
    expect(haunts.at(0, 0, [])).toBeNull();
  });

  it('leaves holes out', () => {
    const wood = { ...area('wood', 0, 0, 50), rings: [square(0, 0, 50), square(0, 0, 10)] };
    expect(createHaunts().at(0, 0, [wood])).toBeNull();
    expect(createHaunts().at(20, 0, [wood])).toBe('wood');
  });

  it('sends each its own, and nobody once all are up', () => {
    const director = createEnemyDirector();
    let n = 0;
    const random = () => { n = (n + 0.37) % 1; return n; };
    const seen: string[] = [];
    for (let kind = pickNightKind(director, 'wood', random); kind; kind = pickNightKind(director, 'wood', random)) {
      seen.push(kind);
      addEnemy(director, 0, 0, 0, 0, 1, 0, kind);
    }
    expect(seen.sort()).toEqual([...Array(NIGHT_MOST.stalker).fill('stalker'), ...Array(NIGHT_MOST.wolf).fill('wolf')]);
    expect(pickNightKind(director, 'graves', () => 0.99)).toBe('zombie');
    expect(pickNightKind(director, 'derelict', () => 0.99)).toBe('hazmat');
  });
});
