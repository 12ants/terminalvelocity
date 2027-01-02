import { describe, expect, it } from 'vitest';

import { getFacadeProfile, type FacadeProfile } from '@/world/buildings/buildingFacade';
import {
  resolveStoreys,
  selectWindowArchetype,
  solveFacadeLayout,
  STOREY_GROUND_RESERVE,
  STOREY_HEIGHT,
  STOREY_ROOF_RESERVE,
  storeyGridProfile,
  WINDOW_ARCHETYPES,
  windowModulesOf,
  type WindowArchetype,
  WINDOW_SILL_HEIGHT,
} from '@/world/buildings/facadeLayout';

const profile: FacadeProfile = {
  firstFloorHeight: 4,
  roofPadding: 0.8,
  sidePadding: 1.2,
  windowWidth: 0.9,
  windowHeight: 1.5,
  windowSpacingX: 1.8,
  windowSpacingY: 3,
  wallColor: '#000000',
  windowColor: '#ffffff',
  doorColor: '#9A603F',
  litRatio: 0.5,
};

const allModules = (Object.keys(WINDOW_ARCHETYPES) as WindowArchetype[]).flatMap(windowModulesOf);

describe('solveFacadeLayout', () => {
  it('centers complete columns and rows within the corner, ground, and roof reserves', () => {
    const layout = solveFacadeLayout(12, 16, profile);

    expect(layout).not.toBeNull();
    expect(layout?.columns).toBe(5);
    expect(layout?.rows).toBe(4);
    expect(layout?.startX).toBeCloseTo(1.95);
    expect(layout?.endX).toBeCloseTo(10.05);
    expect(layout?.startY).toBeCloseTo(4.35);
    expect(layout?.endY).toBeCloseTo(14.85);
    expect(layout?.startX).toBeCloseTo(12 - layout!.endX);
    expect(layout!.startY - profile.firstFloorHeight).toBeCloseTo(
      16 - profile.roofPadding - layout!.endY,
    );
  });

  it('never creates a partial module at a wall boundary', () => {
    for (let width = 0.5; width <= 100; width += 0.5) {
      for (let height = 1; height <= 80; height += 1) {
        const layout = solveFacadeLayout(width, height, profile);
        if (!layout) continue;

        const occupiedWidth = (layout.columns - 1) * profile.windowSpacingX + profile.windowWidth;
        const occupiedHeight = (layout.rows - 1) * profile.windowSpacingY + profile.windowHeight;
        const respectsBounds =
          layout.startX >= profile.sidePadding &&
          layout.endX <= width - profile.sidePadding + 1e-9 &&
          layout.startY >= profile.firstFloorHeight &&
          layout.endY <= height - profile.roofPadding + 1e-9;
        const usesCompleteModules =
          Math.abs(layout.endX - layout.startX - occupiedWidth) <= 1e-9 &&
          Math.abs(layout.endY - layout.startY - occupiedHeight) <= 1e-9;

        if (!respectsBounds || !usesCompleteModules) {
          throw new Error(
            `Invalid facade layout at ${width}m × ${height}m: ${JSON.stringify(layout)}`,
          );
        }
      }
    }
  });

  it('rejects walls without room for one complete window', () => {
    expect(solveFacadeLayout(3, 16, profile)).toBeNull();
    expect(solveFacadeLayout(12, 6, profile)).toBeNull();
  });

  it('rejects invalid dimensions and profiles', () => {
    expect(solveFacadeLayout(Number.NaN, 16, profile)).toBeNull();
    expect(solveFacadeLayout(12, Number.POSITIVE_INFINITY, profile)).toBeNull();
    expect(solveFacadeLayout(12, 16, { ...profile, windowSpacingX: 0 })).toBeNull();
    expect(solveFacadeLayout(12, 16, { ...profile, litRatio: 2 })).toBeNull();
  });
});

describe('resolveStoreys', () => {
  it('recovers the storey count OpenMapTiles rounded a height up from', () => {
    expect(resolveStoreys(19)).toEqual({ levels: 5, floorHeight: 3.8 });
    expect(resolveStoreys(4)).toEqual({ levels: 1, floorHeight: 4 });
    expect(resolveStoreys(22)?.levels).toBe(6);
  });

  it('prefers an explicit storey count over the estimate', () => {
    expect(resolveStoreys(12, 4)).toEqual({ levels: 4, floorHeight: 3 });
  });

  it('declines heights no plausible floor height explains, so the profile path keeps them', () => {
    // OMT's flat default for an untagged footprint: one storey of 5m is not a storey.
    expect(resolveStoreys(5)).toBeNull();
    expect(resolveStoreys(12, 1)).toBeNull();
    expect(resolveStoreys(12, 6)).toBeNull();
    expect(resolveStoreys(0)).toBeNull();
    expect(resolveStoreys(Number.NaN)).toBeNull();
  });
});

describe('storeyGridProfile', () => {
  const residential = getFacadeProfile({ type: 'apartments' });
  const variantScales = [0.96, 1, 1.04];
  const scaled = (scale: number): FacadeProfile => ({
    ...residential,
    windowWidth: residential.windowWidth * scale,
    windowHeight: residential.windowHeight * scale,
    windowSpacingX: residential.windowSpacingX * scale,
    windowSpacingY: residential.windowSpacingY * scale,
  });

  it('draws exactly one window row per storey at every OMT height, for every variant', () => {
    for (let levels = 1; levels <= 14; levels += 1) {
      const height = Math.ceil(levels * STOREY_HEIGHT);
      const storeys = resolveStoreys(height);
      expect(storeys?.levels, `${height}m`).toBe(levels);
      for (const scale of variantScales) {
        const layout = solveFacadeLayout(20, height, storeyGridProfile(scaled(scale), storeys!));
        expect(layout?.rows, `${height}m at scale ${scale}`).toBe(levels);
        // Row 0 sits on the ground floor, over the ground reserve and no more.
        expect(layout?.startY).toBeGreaterThan(WINDOW_SILL_HEIGHT);
        expect(layout?.startY).toBeLessThanOrEqual(WINDOW_SILL_HEIGHT + STOREY_GROUND_RESERVE + 1e-9);
        // And the top head stays the roof reserve under the eaves.
        expect(height - layout!.endY).toBeGreaterThan(STOREY_ROOF_RESERVE * 0.5);
      }
    }
  });

  it('keeps the top row on a height that is an exact multiple of the storey height', () => {
    const height = 5 * STOREY_HEIGHT;
    const storeys = resolveStoreys(height);
    expect(storeys?.levels).toBe(5);
    for (const scale of variantScales) {
      expect(solveFacadeLayout(20, height, storeyGridProfile(scaled(scale), storeys!))?.rows).toBe(5);
    }
  });

  it('keeps the window on a one-storey wall at any height, not only whole metres', () => {
    // The building height setting and mapped heights land between OMT's whole metres; the
    // exact-fit padding then fell a hair short of the window in floating point and the
    // whole house was drawn blank.
    const modules = [residential, ...allModules];
    for (let centimetres = 260; centimetres <= 480; centimetres += 1) {
      const height = centimetres / 100;
      const storeys = resolveStoreys(height, 1);
      if (!storeys) continue;
      for (const module of modules) {
        for (const scale of variantScales) {
          const sized = storeyGridProfile({
            ...residential,
            windowWidth: module.windowWidth * scale,
            windowHeight: module.windowHeight * scale,
            windowSpacingX: module.windowSpacingX * scale,
          }, storeys);
          expect(solveFacadeLayout(20, height, sized)?.rows, `${height}m at scale ${scale}`).toBe(1);
        }
      }
    }
  });

  it('shortens a window that would not fit its floor rather than losing a row', () => {
    const storeys = resolveStoreys(2.6 * 4, 4)!;
    const tall = storeyGridProfile({ ...residential, windowHeight: 2.4, windowSpacingY: 2.4 }, storeys);
    expect(tall.windowHeight).toBeLessThan(storeys.floorHeight - WINDOW_SILL_HEIGHT);
    expect(solveFacadeLayout(20, 2.6 * 4, tall)?.rows).toBe(4);
  });
});

describe('window archetypes', () => {
  it('bands residential window modules by storeys, height and wall length', () => {
    const pick = (levels: number, height: number, longestWall: number, roll = 0.9) =>
      selectWindowArchetype({ levels, height, longestWall, roll });
    expect(pick(1, 4, 12)).toBe('villa');
    expect(pick(2, 8, 60)).toBe('villa');
    expect(pick(4, 15, 25)).toBe('classic');
    expect(pick(4, 15, 25, 0.1)).toBe('slab');
    expect(pick(4, 15, 65)).toBe('slab');
    expect(pick(9, 33, 20, 0.2)).toBe('tower');
    expect(pick(9, 33, 20, 0.8)).toBe('slab');
    expect(pick(13, 48, 22)).toBe('tower');
  });

  it('keeps one row per storey whichever module a building is built with', () => {
    for (const module of allModules) {
      for (let levels = 1; levels <= 14; levels += 1) {
        const height = Math.ceil(levels * STOREY_HEIGHT);
        for (const scale of [0.96, 1, 1.04]) {
          const profile = storeyGridProfile({
            ...getFacadeProfile({ type: 'apartments' }),
            windowWidth: module.windowWidth * scale,
            windowHeight: module.windowHeight * scale,
            windowSpacingX: module.windowSpacingX * scale,
          }, resolveStoreys(height)!);
          expect(solveFacadeLayout(30, height, profile)?.rows, `${height}m`).toBe(levels);
        }
      }
    }
  });
});
