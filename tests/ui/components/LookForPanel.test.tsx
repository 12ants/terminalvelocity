import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LookForBar, LookForPanel } from '@/ui/components/LookForPanel';
import { KAKNASTORNET } from '@/game/lookFor';
import { useLookFor } from '@/ui/hooks/useLookFor';

const { searchPlaces } = vi.hoisted(() => ({ searchPlaces: vi.fn() }));
vi.mock('@/world/providers/poiSearch', () => ({ searchPlaces, SEARCH_RADIUS: 4000 }));

const HERE = { lng: 18.07, lat: 59.31 };
/** Roughly `metres` north of HERE. */
const north = (id: string, name: string | null, metres: number) => ({
  id, name, class: 'fuel', subclass: 'fuel', lng: HERE.lng, lat: HERE.lat + metres / 111_320, distance: metres,
});

describe('looking for a type of place', () => {
  let here = HERE;
  const setTargets = vi.fn();
  const onClose = vi.fn();
  const Harness = () => {
    const look = useLookFor(() => here, setTargets);
    return <>
      <LookForPanel look={look} onClose={onClose} /><LookForBar look={look} onOpen={vi.fn()} />
      <button type="button" onClick={() => look.leadTo(KAKNASTORNET)}>the driver sends you</button>
    </>;
  };
  const press = async (name: string | RegExp) => {
    await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
  };
  const wait = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const panel = () => within(screen.getByRole('dialog', { name: 'Look for' }));
  const lastTargets = () => setTargets.mock.lastCall?.[0];

  beforeEach(() => {
    vi.useFakeTimers();
    here = HERE;
    setTargets.mockClear();
    onClose.mockClear();
    searchPlaces.mockReset().mockResolvedValue([north('a', 'Ingo', 200), north('b', null, 1500)]);
  });
  afterEach(() => { vi.useRealTimers(); });

  it('lists the nearest of the chosen type and hands them to the world', async () => {
    render(<Harness />);
    expect(lastTargets()).toBeNull();
    await press('Gas stations');
    const list = within(panel().getByRole('list'));
    // One the map has no name for goes by what it is.
    expect(list.getAllByRole('button').map((row) => row.textContent)).toEqual(['Ingo200 m', 'Gas station1.5 km']);
    expect(lastTargets()).toMatchObject({ pickedId: null, places: [{ id: 'a', name: 'Ingo' }, { id: 'b', name: 'Gas station' }] });
  });

  it('leads to the one picked, and gets out of the way', async () => {
    render(<Harness />);
    await press('Gas stations');
    await press(/^Gas station1/);
    expect(lastTargets()).toMatchObject({ pickedId: 'b' });
    expect(onClose).toHaveBeenCalled();
  });

  it('leads to the one place the story names, over what was looked for, until stopped', async () => {
    render(<Harness />);
    await press('Gas stations');
    await press('the driver sends you');
    expect(lastTargets()).toMatchObject({ pickedId: KAKNASTORNET.id, places: [{ name: 'Kaknästornet' }] });
    expect(within(screen.getByRole('group', { name: 'Looking for' })).getByText('Buy a GPS')).toBeInTheDocument();
    await press('Stop looking');
    expect(lastTargets()).toBeNull();
    expect(screen.queryByRole('group', { name: 'Looking for' })).not.toBeInTheDocument();
  });

  it('looks again once the player is some way on, and keeps the one picked', async () => {
    render(<Harness />);
    await press('Gas stations');
    await press(/^Ingo/);
    await wait(4000);
    expect(searchPlaces).toHaveBeenCalledTimes(1);
    here = { ...HERE, lat: HERE.lat + 0.01 };
    searchPlaces.mockResolvedValue([north('c', 'Preem', 1200)]);
    await wait(2000);
    expect(searchPlaces).toHaveBeenCalledTimes(2);
    expect(lastTargets()).toMatchObject({ pickedId: 'a', places: [{ id: 'c' }, { id: 'a' }] });
  });

  it('says when there are none, and when the map could not be read, which it tries again', async () => {
    searchPlaces.mockResolvedValue([]);
    render(<Harness />);
    await press('Hotels');
    expect(panel().getByText('None within 4 km')).toBeInTheDocument();
    searchPlaces.mockRejectedValue(new Error('offline'));
    await press('All types');
    await press('Parks');
    expect(panel().getByText(/could not be read/)).toBeInTheDocument();
    searchPlaces.mockResolvedValue([north('p', 'Vitabergsparken', 300)]);
    await wait(2000);
    expect(panel().getByText('Vitabergsparken')).toBeInTheDocument();
  });

  it('goes back to the types without giving up the search', async () => {
    render(<Harness />);
    await press('Gas stations');
    expect(panel().queryByRole('button', { name: 'Hotels' })).not.toBeInTheDocument();
    await press('All types');
    expect(panel().getByRole('button', { name: 'Gas stations' })).toHaveAttribute('aria-pressed', 'true');
    expect(lastTargets()).not.toBeNull();
  });

  it('finds a landmark by name, leads to it, and lists the rest behind it', async () => {
    render(<Harness />);
    const field = panel().getByRole('searchbox', { name: 'Search landmarks' });
    await act(async () => { fireEvent.change(field, { target: { value: 'globen' } }); });
    // What is typed takes the place of the types.
    expect(panel().queryByRole('button', { name: 'Hotels' })).not.toBeInTheDocument();
    await press(/^Avicii Arena/);
    expect(lastTargets()).toMatchObject({ pickedId: 'landmark:Avicii Arena' });
    expect(lastTargets().places.length).toBeGreaterThan(100);
    expect(onClose).toHaveBeenCalled();
    // A second one, with the landmarks already up, keeps them.
    await act(async () => { fireEvent.change(field, { target: { value: 'vasamuseet' } }); });
    await press(/^Vasamuseet/);
    expect(lastTargets()).toMatchObject({ pickedId: 'landmark:Vasamuseet' });
    expect(lastTargets().places.length).toBeGreaterThan(100);
    // From the list, not from the map's tiles.
    expect(searchPlaces).not.toHaveBeenCalled();
    await act(async () => { fireEvent.change(field, { target: { value: 'eiffel' } }); });
    expect(panel().getByText('No landmark by that name')).toBeInTheDocument();
  });

  it('takes the sights the map has for landmarks in a city with none listed', async () => {
    here = { lng: 139.7, lat: 35.68 };
    render(<Harness />);
    await press('Landmarks');
    expect(searchPlaces.mock.lastCall?.[1]({ class: 'castle', subclass: 'castle' })).toBe(true);
  });

  it('stops from the bar, and forgets what was found', async () => {
    render(<Harness />);
    await press('Gas stations');
    await press('Stop looking');
    expect(panel().getByRole('button', { name: 'Hotels' })).toBeInTheDocument();
    expect(lastTargets()).toBeNull();
    expect(panel().queryByRole('list')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop looking' })).not.toBeInTheDocument();
  });
});
