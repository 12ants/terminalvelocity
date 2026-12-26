/** Hands a speed test's report to api/speed-test/report.ts, which puts it in a gist. */
const ENDPOINT = '/api/speed-test/report';
const TIMEOUT_MS = 20_000;

export type PostedReport = { ok: true; url: string } | { ok: false; why: string };

export async function postSpeedTestReport(report: string, fetchImpl: typeof fetch = fetch): Promise<PostedReport> {
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ report }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = await response.json().catch(() => null) as { url?: unknown; error?: unknown } | null;
    if (response.ok && typeof answer?.url === 'string') return { ok: true, url: answer.url };
    if (response.status === 503) return { ok: false, why: 'Posting is not set up on this server yet.' };
    return { ok: false, why: typeof answer?.error === 'string' ? `It was not posted: ${answer.error}.` : 'It was not posted: the server has no place for it.' };
  } catch {
    return { ok: false, why: 'It was not posted: no answer from the server.' };
  }
}
