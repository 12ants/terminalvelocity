import { describe, expect, it } from 'vitest';
import { createAreaTracker, resolveDistrict } from '@/game/currentArea';
import type { WorldLabel } from '@/world/types';

const place = (text: string, detail: string, x: number, z = 0): WorldLabel => ({ id: `${detail}:${text}`, text, detail, category: 'Place', point: { x, z } });
const dry = () => false;

describe('resolveDistrict', () => {
  it('names the nearest for its kind, a block only from close by', () => {
    const districts = [place('Södermalm', 'suburb', 600), place('Zinkensdamm', 'neighbourhood', 400)];
    expect(resolveDistrict({ x: 0, z: 0 }, districts, dry)).toBe('Södermalm');
    expect(resolveDistrict({ x: 360, z: 0 }, districts, dry)).toBe('Zinkensdamm');
  });

  it('passes over the nearer one across the water', () => {
    const districts = [place('Kvarnholmen', 'suburb', 0, 790), place('Djurgården', 'island', -1_376)];
    const bay = (_: number, z: number) => z > 200 && z < 600;
    expect(resolveDistrict({ x: 0, z: 0 }, districts, dry)).toBe('Kvarnholmen');
    expect(resolveDistrict({ x: 0, z: 0 }, districts, bay)).toBe('Djurgården');
  });

  it('names the city only where nothing smaller is near, and says nothing in the middle of nowhere', () => {
    expect(resolveDistrict({ x: 0, z: 0 }, [place('Stockholm', 'city', 50), place('Gamla stan', 'suburb', 900)], dry)).toBe('Gamla stan');
    expect(resolveDistrict({ x: 0, z: 0 }, [place('Lima', 'city', 50)], dry)).toBe('Lima');
    expect(resolveDistrict({ x: 0, z: 0 }, [place('Nacka', 'town', 5_000), place('Rosendal', 'isolated_dwelling', 10)], dry)).toBeNull();
  });
});

describe('createAreaTracker', () => {
  const districts = [place('Södermalm', 'suburb', 300)];
  const start = () => {
    const tracker = createAreaTracker();
    return (time: number, street: string | null, x = 0) => tracker.update({ point: { x, z: 0 }, street, districts, isWaterAt: dry, time });
  };

  it('keeps the street through a gap in its names, and names the district once it is left', () => {
    const at = start();
    expect(at(0, 'Götgatan')).toBe('Götgatan');
    expect(at(1_000, null)).toBe('Götgatan');
    expect(at(3_000, 'Götgatan')).toBe('Götgatan');
    expect(at(4_000, null)).toBe('Götgatan');
    expect(at(8_000, null)).toBe('Södermalm');
  });

  it('does not name a street that is only crossed', () => {
    const at = start();
    at(0, 'Götgatan');
    expect(at(1_000, 'Folkungagatan')).toBe('Götgatan');
    expect(at(1_500, 'Götgatan')).toBe('Götgatan');
    at(2_000, 'Folkungagatan');
    expect(at(3_000, 'Folkungagatan')).toBe('Folkungagatan');
  });

  it('drops the old name at once when the player is put somewhere else', () => {
    const at = start();
    at(0, 'Götgatan');
    expect(at(250, null, 9_000)).toBeNull();
    expect(at(500, 'Sickla industriväg', 9_000)).toBe('Sickla industriväg');
  });
});
