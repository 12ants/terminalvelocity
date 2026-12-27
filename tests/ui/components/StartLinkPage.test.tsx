import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readResume } from '@/game/saveGame';
import { readSpeedTestRun, SPEED_TEST_LEGS } from '@/game/speedTestRun';
import { StartLinkPage } from '@/ui/components/StartLinkPage';

const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

describe('the page a start link opens on', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('leaves the place found to start at, and opens the game', async () => {
    vi.stubGlobal('fetch', vi.fn(answer([{ lat: '35.68', lon: '139.76' }])));
    const open = vi.fn();
    render(<StartLinkPage link={{ kind: 'place', name: 'tokyo' }} open={open} />);
    expect(screen.getByRole('status')).toHaveTextContent('Finding tokyo');
    await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('/'));
    expect(readResume(localStorage)?.place).toEqual({ lng: 139.76, lat: 35.68 });
  });

  it('says when there is no such place, and leads to the title', async () => {
    vi.stubGlobal('fetch', vi.fn(answer([])));
    const open = vi.fn();
    render(<StartLinkPage link={{ kind: 'place', name: 'zzqqxx' }} open={open} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No place called zzqqxx was found.');
    expect(screen.getByRole('link', { name: 'To the title screen' })).toHaveAttribute('href', '/');
    expect(open).not.toHaveBeenCalled();
    expect(readResume(localStorage)).toBeNull();
  });

  it('tries again when the search failed', async () => {
    const fetchImpl = vi.fn(answer({}, 503));
    vi.stubGlobal('fetch', fetchImpl);
    const open = vi.fn();
    render(<StartLinkPage link={{ kind: 'place', name: 'tokyo' }} open={open} />);
    const again = await screen.findByRole('button', { name: 'Try again' }, { timeout: 4_000 });
    fetchImpl.mockImplementation(answer([{ lat: '35.68', lon: '139.76' }]));
    fireEvent.click(again);
    await waitFor(() => expect(open).toHaveBeenCalledOnce());
  });

  it('starts where the player is, and asks for leave when that was refused', async () => {
    const getCurrentPosition = vi.fn((_ok: PositionCallback, no: PositionErrorCallback) => no({ code: 1 } as GeolocationPositionError));
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { geolocation: { getCurrentPosition } }));
    const open = vi.fn();
    render(<StartLinkPage link={{ kind: 'me' }} open={open} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Allow location for this site');
    // Without a fix from the satellites, the network's guess will do.
    getCurrentPosition
      .mockImplementationOnce((_ok, no) => no({ code: 3 } as GeolocationPositionError))
      .mockImplementationOnce((ok) => ok({ coords: { longitude: 18.07, latitude: 59.32 } } as GeolocationPosition));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('/'));
    expect(readResume(localStorage)?.place).toEqual({ lng: 18.07, lat: 59.32 });
  });

  it('leaves the speed test to run, with the title to go back to', async () => {
    const open = vi.fn();
    render(<StartLinkPage link={{ kind: 'test' }} open={open} />);
    await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith('/'));
    expect(readResume(localStorage)?.place).toEqual(SPEED_TEST_LEGS[0].from);
    expect(readSpeedTestRun(sessionStorage)).toEqual({ back: null });
  });
});
