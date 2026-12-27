import { renderHook } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveGuideRoute } from '@/game/vehicles/busCorridor';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import { useGpsRoute } from '@/ui/hooks/useGpsRoute';
import { localToLngLat } from '@/world/geo';

vi.mock('@/game/vehicles/busCorridor', () => ({ resolveGuideRoute: vi.fn() }));

const at = (x: number, z: number) => localToLngLat(WORLD_ORIGIN, { x, z });
const PATH = [{ x: 0, z: 0 }, { x: 0, z: -1000 }];
const goal = { id: 'tower', ...at(0, -1000) };

describe('useGpsRoute', () => {
  let here = at(0, 0);
  const setRoute = vi.fn();
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  beforeEach(() => {
    vi.useFakeTimers();
    here = at(0, 0);
    setRoute.mockClear();
    vi.mocked(resolveGuideRoute).mockReset().mockResolvedValue({ ok: true, path: PATH, lengthMeters: 1000 } as never);
  });
  afterEach(() => vi.useRealTimers());

  it('finds the way once, and again only when the player has left it', async () => {
    renderHook(() => useGpsRoute(goal, () => here, setRoute));
    await pass(20_000);
    expect(setRoute.mock.calls).toEqual([[PATH]]);
    expect(resolveGuideRoute).toHaveBeenCalledTimes(1);
    here = at(200, -300);
    await pass(2000);
    expect(resolveGuideRoute).toHaveBeenCalledTimes(2);
  });

  it('takes the way away at the place, and when nothing is led to', async () => {
    const { rerender } = renderHook(({ to }: { to: typeof goal | null }) => useGpsRoute(to, () => here, setRoute), { initialProps: { to: goal as typeof goal | null } });
    await pass(100);
    here = at(0, -970);
    await pass(1500);
    expect(setRoute).toHaveBeenLastCalledWith(null);
    here = at(0, -500);
    await pass(12_000);
    expect(setRoute).toHaveBeenLastCalledWith(PATH);
    rerender({ to: null });
    expect(setRoute).toHaveBeenLastCalledWith(null);
  });

  it('does not ask for a way across half the county, nor again at once after a failure', async () => {
    here = at(0, 9000);
    renderHook(() => useGpsRoute(goal, () => here, setRoute));
    await pass(3000);
    expect(resolveGuideRoute).not.toHaveBeenCalled();
    here = at(0, 0);
    vi.mocked(resolveGuideRoute).mockResolvedValue({ ok: false, reason: 'no' } as never);
    await pass(5000);
    expect(resolveGuideRoute).toHaveBeenCalledTimes(1);
    await pass(9000);
    expect(resolveGuideRoute).toHaveBeenCalledTimes(2);
  });
});
