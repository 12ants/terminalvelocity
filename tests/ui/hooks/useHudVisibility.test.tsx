import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useHudVisibility } from '@/ui/hooks/useHudVisibility';

describe('useHudVisibility', () => {
  it('boots with the speed and clock and the places and speech, and without the list of keys', () => {
    const { result } = renderHook(() => useHudVisibility());
    expect(result.current.visibility).toEqual({
      status: true,
      context: true,
      controls: false,
    });
  });

  it('boots a touch device with its controls on, the only way it has to move', () => {
    const { result } = renderHook(() => useHudVisibility(true));
    expect(result.current.visibility).toEqual({
      status: true,
      context: true,
      controls: true,
    });
  });

  it('hides everything on the first Z on a touch device, which boots with everything', () => {
    const { result } = renderHook(() => useHudVisibility(true));
    act(() => result.current.toggleAll());
    expect(Object.values(result.current.visibility).every((visible) => !visible)).toBe(true);
    act(() => result.current.toggleAll());
    expect(Object.values(result.current.visibility).every(Boolean)).toBe(true);
  });

  it('toggleAll brings up the rest from the boot state, then hides again', () => {
    const { result } = renderHook(() => useHudVisibility());
    act(() => result.current.toggleAll());
    expect(result.current.visibility).toEqual({
      status: true,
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
