import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpeedTestReport } from '@/ui/components/SpeedTestReport';

const show = async (answer: () => Promise<Response>, postAtOnce = true) => {
  const fetchImpl = vi.fn(answer);
  vi.stubGlobal('fetch', fetchImpl);
  await act(async () => {
    render(<StrictMode><SpeedTestReport title="T" report="the report" postAtOnce={postAtOnce} closeLabel="Close" onClose={() => {}} /></StrictMode>);
  });
  return fetchImpl;
};

describe('SpeedTestReport', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('posts the automatic report once, and links to it', async () => {
    const fetchImpl = await show(async () => Response.json({ url: 'https://gist/abc' }, { status: 201 }));
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith('/api/speed-test/report', expect.objectContaining({ method: 'POST', body: '{"report":"the report"}' }));
    expect(screen.getByRole('link', { name: 'the speed test gist' })).toHaveAttribute('href', 'https://gist/abc');
    expect(screen.getByRole('button', { name: 'Posted' })).toBeDisabled();
  });

  it('says what went wrong, and posts again when asked', async () => {
    const fetchImpl = await show(async () => Response.json({ configured: false }, { status: 503 }));
    expect(screen.getByRole('alert')).toHaveTextContent('not set up on this server yet');
    fetchImpl.mockImplementation(async () => new Response('<html>', { status: 404 }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Post again' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('no place for it');
  });

  it('leaves the player’s own report to be posted by hand', async () => {
    const fetchImpl = await show(async () => Response.json({ url: 'https://gist/abc' }), false);
    expect(fetchImpl).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Post report' })); });
    expect(screen.getByRole('status')).toHaveTextContent('Posted');
  });
});
