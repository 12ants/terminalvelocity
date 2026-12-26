import { describe, expect, it, vi } from 'vitest';
import { cleanReport, GIST_DESCRIPTION, handleReport } from '../../api/speed-test/report';

const NOW = Date.parse('2026-12-26T02:03:04Z');
const REPORT = 'Terminal Velocity speed test\n30 fps';
const post = (report: unknown = REPORT) => ({ method: 'POST', body: { report } });

/** GitHub, holding one page of gists. */
const github = (gists: unknown[] = [], status = 200) => vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
  if (status !== 200) return Response.json({ message: 'Bad credentials' }, { status });
  return Response.json((init?.method ?? 'GET') === 'GET' ? gists : { id: 'new', html_url: 'https://gist/new', files: {} });
});
const ours = (...names: string[]) => ({
  id: 'abc', html_url: 'https://gist/abc', description: GIST_DESCRIPTION,
  files: Object.fromEntries(names.map((name) => [name, { raw_url: `https://raw/${name}` }])),
});
const sent = (fetchImpl: ReturnType<typeof github>) => {
  const [url, init] = fetchImpl.mock.calls.at(-1)!;
  return { url, method: init?.method, body: JSON.parse(String(init?.body)) as { public?: boolean; files: Record<string, unknown> } };
};

describe('speed test reports', () => {
  it('starts a secret gist with the first report', async () => {
    const fetchImpl = github([{ id: 'x', html_url: '', description: 'something else', files: {} }]);
    expect(await handleReport(post(), 'token', NOW, fetchImpl)).toMatchObject({ status: 201, body: { url: 'https://gist/new' } });
    expect(sent(fetchImpl)).toMatchObject({
      url: 'https://api.github.com/gists', method: 'POST',
      body: { public: false, files: { '2026-12-26T02-03-04Z.txt': { content: REPORT } } },
    });
  });

  it('adds the next one beside it, and lets go of the oldest of many', async () => {
    const names = Array.from({ length: 40 }, (_none, index) => `2026-12-25T01-00-${String(index).padStart(2, '0')}Z.txt`);
    const fetchImpl = github([ours('notes.md', ...names)]);
    expect((await handleReport(post(), 'token', NOW, fetchImpl)).body.url).toBe('https://gist/abc');
    expect(sent(fetchImpl)).toEqual({
      url: 'https://api.github.com/gists/abc', method: 'PATCH',
      body: { files: { [names[0]]: null, '2026-12-26T02-03-04Z.txt': { content: REPORT } } },
    });
  });

  it('takes one report every few seconds', async () => {
    const fetchImpl = github([ours('2026-12-26T02-03-00Z.txt')]);
    expect((await handleReport(post(), 'token', NOW, fetchImpl)).status).toBe(429);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('lists what is there, newest first', async () => {
    const result = await handleReport({ method: 'GET' }, 'token', NOW, github([ours('2026-12-25T01-00-00Z.txt', '2026-12-26T01-00-00Z.txt', 'notes.md')]));
    expect(result.body).toEqual({
      url: 'https://gist/abc',
      reports: [
        { name: '2026-12-26T01-00-00Z.txt', url: 'https://raw/2026-12-26T01-00-00Z.txt' },
        { name: '2026-12-25T01-00-00Z.txt', url: 'https://raw/2026-12-25T01-00-00Z.txt' },
      ],
    });
    expect((await handleReport({ method: 'GET' }, 'token', NOW, github())).body).toEqual({ url: null, reports: [] });
  });

  it('takes nothing but a report, of a report’s size, in plain characters', () => {
    expect(cleanReport({ report: 'buy this' })).toBeNull();
    expect(cleanReport({ report: 7 })).toBeNull();
    expect(cleanReport('not json')).toBeNull();
    expect(cleanReport({ report: `Terminal Velocity ${'x'.repeat(24_000)}` })).toBeNull();
    expect(cleanReport(JSON.stringify({ report: 'Terminal Velocity \u001b[1m\u202e\nok' }))).toBe('Terminal Velocity ?[1m?\nok');
  });

  it('says so without a token, and keeps quiet about one that is refused', async () => {
    const fetchImpl = github([], 401);
    expect(await handleReport(post(), undefined, NOW, fetchImpl)).toMatchObject({ status: 503, body: { configured: false } });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await handleReport(post(), 'secret', NOW, fetchImpl)).toEqual({ status: 502, body: { error: 'GitHub answered 401' } });
    expect((await handleReport({ method: 'DELETE' }, 'token', NOW, fetchImpl)).status).toBe(405);
  });
});
