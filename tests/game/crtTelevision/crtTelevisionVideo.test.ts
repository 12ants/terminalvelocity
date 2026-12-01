import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCrtVideo, type CrtVideo } from '@/game/crtTelevision/crtTelevisionVideo';

const BLOB_URL = 'blob:http://localhost/clip';

/** A fetch whose answer the test hands over when it likes, and that records the signal. */
function deferredFetch() {
  let resolve: (response: Response) => void = () => {};
  let signal: AbortSignal | undefined;
  const fetcher = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    signal = init?.signal ?? undefined;
    return new Promise<Response>((done) => { resolve = done; });
  }) as unknown as typeof fetch;
  return { fetcher, answer: (response: Response) => resolve(response), signal: () => signal };
}

const okResponse = () => new Response('clip', { headers: { 'Content-Type': 'video/mp4' } });

describe('createCrtVideo', () => {
  let play: ReturnType<typeof vi.spyOn>;
  let pause: ReturnType<typeof vi.spyOn>;
  let created: CrtVideo | null = null;
  const createObjectURL = vi.fn(() => BLOB_URL);
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  afterEach(() => {
    created?.dispose();
    created = null;
    vi.restoreAllMocks();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
  });

  it('plays the clip muted, looping and inline from a blob', async () => {
    const fetcher = vi.fn(async () => okResponse()) as unknown as typeof fetch;
    created = createCrtVideo('/clip.mp4', fetcher);
    const { video } = created;
    await vi.waitFor(() => expect(play).toHaveBeenCalled());
    expect(fetcher).toHaveBeenCalledWith('/clip.mp4', expect.anything());
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.getAttribute('src')).toBe(BLOB_URL);
  });

  it('retries a refused autoplay on the next key press', async () => {
    play.mockRejectedValueOnce(new DOMException('autoplay refused', 'NotAllowedError'));
    created = createCrtVideo('/clip.mp4', vi.fn(async () => okResponse()) as unknown as typeof fetch);
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    // The refusal is caught on a later microtask; let it land before the key press.
    await new Promise((done) => setTimeout(done, 0));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  });

  // A touch grants the activation play() needs on touchend, not on pointerdown.
  it('retries a refused autoplay on the next tap', async () => {
    play.mockRejectedValueOnce(new DOMException('autoplay refused', 'NotAllowedError'));
    created = createCrtVideo('/clip.mp4', vi.fn(async () => okResponse()) as unknown as typeof fetch);
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 0));
    window.dispatchEvent(new Event('touchend'));
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  });

  it('retries on a press another handler stops from bubbling', async () => {
    play.mockRejectedValueOnce(new DOMException('autoplay refused', 'NotAllowedError'));
    created = createCrtVideo('/clip.mp4', vi.fn(async () => okResponse()) as unknown as typeof fetch);
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 0));
    const key = document.createElement('button');
    key.addEventListener('keydown', (event) => event.stopPropagation());
    document.body.append(key);
    key.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }));
    key.remove();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  });

  it('does not retry a clip the browser cannot play', async () => {
    play.mockRejectedValue(new DOMException('no decoder', 'NotSupportedError'));
    created = createCrtVideo('/clip.mp4', vi.fn(async () => okResponse()) as unknown as typeof fetch);
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 0));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
    await new Promise((done) => setTimeout(done, 0));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('stays dark when the download fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    created = createCrtVideo('/clip.mp4', vi.fn(async () => { throw new TypeError('offline'); }) as unknown as typeof fetch);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(created.video.getAttribute('src')).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it('stays dark when the server has no clip', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    created = createCrtVideo('/clip.mp4', vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch);
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(created.video.getAttribute('src')).toBeNull();
  });

  it('dispose before the download ends cancels it and sets no source', async () => {
    const pending = deferredFetch();
    const video = createCrtVideo('/clip.mp4', pending.fetcher);
    video.dispose();
    expect(pending.signal()?.aborted).toBe(true);
    pending.answer(okResponse());
    await new Promise((done) => setTimeout(done, 0));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(video.video.getAttribute('src')).toBeNull();
  });

  it('dispose stops playback and frees the blob', async () => {
    const video = createCrtVideo('/clip.mp4', vi.fn(async () => okResponse()) as unknown as typeof fetch);
    await vi.waitFor(() => expect(play).toHaveBeenCalled());
    video.dispose();
    expect(pause).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith(BLOB_URL);
    expect(video.video.getAttribute('src')).toBeNull();
  });
});
