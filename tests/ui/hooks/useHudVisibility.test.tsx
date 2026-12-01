import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useHudVisibility } from '@/ui/hooks/useHudVisibility';

describe('useHudVisibility', () => {
  it('always boots fully hidden, regardless of prior state', () => {
    const { result } = renderHook(() => useHudVisibility());
    expect(result.current.visibility).toEqual({
      status: false,
      actions: false,
      context: false,
      controls: false,
    });
  });

  it('boots a touch device with its controls on, the only way it has to move', () => {
    const { result } = renderHook(() => useHudVisibility(true));
    expect(result.current.visibility).toEqual({
      status: false,
      actions: false,
      context: false,
      controls: true,
    });
  });

  it('reveals the whole HUD from a touch boot on Z, and then hides all of it', () => {
    const { result } = renderHook(() => useHudVisibility(true));
    act(() => result.current.toggleAll());
    expect(Object.values(result.current.visibility).every(Boolean)).toBe(true);
    act(() => result.current.toggleAll());
    expect(Object.values(result.current.visibility).every((visible) => !visible)).toBe(true);
  });

  it('toggleAll restores full visibility from a zen boot, then hides again', () => {
    const { result } = renderHook(() => useHudVisibility());
    act(() => result.current.toggleAll());
    expect(result.current.visibility).toEqual({
      status: true,
      actions: true,
      context: true,
      controls: true,
    });
    act(() => result.current.toggleAll());
    expect(Object.values(result.current.visibility).every((visible) => !visible)).toBe(true);
  });

  it('setRegion updates a single region without touching the others', () => {
    const { result } = renderHook(() => useHudVisibility());
    act(() => result.current.toggleAll());
    act(() => result.current.setRegion('context', false));
    expect(result.current.visibility).toMatchObject({ context: false, status: true });
  });
});
