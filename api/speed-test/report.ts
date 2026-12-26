/**
 * Puts a speed test's report in a gist, where whoever works on the game's speed can read
 * what a player's own phone measured. A Vercel function (and, under `pnpm dev`, the same
 * handler mounted by vite.config.ts), because the GitHub token cannot be in the page.
 *
 * Needs SPEED_TEST_GITHUB_TOKEN in the environment: a classic token with the `gist` scope and
 * nothing else. All reports go in one secret gist, a file each, found by its description and
 * made by the first report. POST adds a report; GET says where the gist is and what is in it.
 *
 * The page has no sign-in, so anyone can post here. What that can do is kept small: one plain
 * text file of bounded size and printable characters, not more often than every few seconds,
 * and only the newest are kept. What is in the gist is therefore never to be trusted as more
 * than numbers somebody sent.
 */
export const GIST_DESCRIPTION = 'Terminal Velocity speed tests';
const REPORT_START = 'Terminal Velocity ';
const MAX_REPORT_LENGTH = 24_000;
/** Reports kept; past it the oldest go. */
const KEPT = 40;
const MIN_GAP_MS = 10_000;
const GISTS_PAGE = 100;
const REPORT_FILE = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)Z\.txt$/;

export interface ReportRequest {
  method?: string;
  body?: unknown;
}
export interface ReportResponse {
  status(code: number): ReportResponse;
  setHeader(name: string, value: string): unknown;
  json(body: unknown): unknown;
}
export interface ReportResult {
  status: number;
  body: Record<string, unknown>;
}

interface Gist {
  id: string;
  html_url: string;
  description: string | null;
  files: Record<string, { raw_url?: string } | null>;
}

const failure = (status: number, error: string, more: Record<string, unknown> = {}): ReportResult => ({ status, body: { error, ...more } });

const fileNameAt = (time: number): string => `${new Date(time).toISOString().slice(0, 19).replace(/:/g, '-')}Z.txt`;
function timeOfFile(name: string): number {
  const match = REPORT_FILE.exec(name);
  return match ? Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`) : Number.NaN;
}
/** Newest first. A name sorts as its time does. */
const reportFiles = (gist: Gist): string[] => Object.keys(gist.files).filter((name) => REPORT_FILE.test(name)).sort().reverse();

/** The report as it may be stored, or null for what is not one. */
export function cleanReport(body: unknown): string | null {
  let fields = body;
  if (typeof body === 'string') {
    try {
      fields = JSON.parse(body);
    } catch {
      return null;
    }
  }
  const report = fields && typeof fields === 'object' ? (fields as { report?: unknown }).report : undefined;
  if (typeof report !== 'string' || report.length > MAX_REPORT_LENGTH || !report.startsWith(REPORT_START)) return null;
  return report.replace(/[^\n\x20-\x7e]/g, '?');
}

export async function handleReport(
  request: ReportRequest,
  token: string | undefined,
  now: number = Date.now(),
  fetchImpl: typeof fetch = fetch,
): Promise<ReportResult> {
  if (request.method !== 'POST' && request.method !== 'GET') return failure(405, 'GET or POST only');
  const report = request.method === 'POST' ? cleanReport(request.body) : null;
  if (request.method === 'POST' && report === null) return failure(400, 'not a speed test report');
  if (!token?.trim()) return failure(503, 'not configured: set SPEED_TEST_GITHUB_TOKEN', { configured: false });

  const github = async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token.trim()}`,
        'User-Agent': 'terminal-velocity-speed-test',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    // The status only: what GitHub says of a refused token is for the log, not the page.
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return await response.json() as T;
  };

  try {
    // By description rather than by an id in the environment, so the token is all there is
    // to set up. It is written to with every report, so it stays on the first page.
    const gists = await github<Gist[]>(`/gists?per_page=${GISTS_PAGE}`);
    const gist = gists.find(({ description }) => description === GIST_DESCRIPTION);
    if (report === null) {
      return {
        status: 200,
        body: {
          url: gist?.html_url ?? null,
          reports: gist ? reportFiles(gist).map((name) => ({ name, url: gist.files[name]?.raw_url })) : [],
        },
      };
    }
    const name = fileNameAt(now);
    const content = { content: report };
    if (!gist) {
      const made = await github<Gist>('/gists', 'POST', { description: GIST_DESCRIPTION, public: false, files: { [name]: content } });
      return { status: 201, body: { url: made.html_url, name } };
    }
    const names = reportFiles(gist);
    if (names.length && now - timeOfFile(names[0]) < MIN_GAP_MS) return failure(429, 'another report has just been posted');
    const dropped = Object.fromEntries(names.slice(KEPT - 1).map((old) => [old, null]));
    await github<Gist>(`/gists/${gist.id}`, 'PATCH', { files: { ...dropped, [name]: content } });
    return { status: 201, body: { url: gist.html_url, name } };
  } catch (error) {
    return failure(502, error instanceof Error && error.message.startsWith('GitHub answered') ? error.message : 'GitHub could not be reached');
  }
}

export default async function handler(request: ReportRequest, response: ReportResponse): Promise<void> {
  const { status, body } = await handleReport(request, process.env.SPEED_TEST_GITHUB_TOKEN);
  response.setHeader('Cache-Control', 'no-store');
  response.status(status).json(body);
}
