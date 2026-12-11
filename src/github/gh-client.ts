import { tmpdir } from 'node:os';
import type { Exec } from '../commentary/providers.js';

export interface GhError {
  type?: string;
  message: string;
  saml: boolean;
}

export interface GraphqlResult<T> {
  data: T | null;
  errors: GhError[];
  /** The response carried an x-github-sso header: some organizations were left out. */
  ssoPartial: boolean;
}

export class RateLimitError extends Error {
  constructor(readonly resetAt: Date) {
    super(`GitHub rate limit used up, resets at ${resetAt.toISOString()}`);
    this.name = 'RateLimitError';
  }
}

export class GhRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly saml: boolean,
  ) {
    super(message);
    this.name = 'GhRequestError';
  }
}

export interface GhClient {
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<GraphqlResult<T>>;
  /** GET of a REST path such as "repos/acme/shop/commits/abc". Rejects on any non-2xx status. */
  rest<T>(path: string): Promise<T>;
}

const TIMEOUT_MS = 60_000;
// Measured: with 8 GraphQL queries in flight GitHub answers many of them only after 10 seconds or
// not at all, and a run takes twice as long as with 4. REST lookups do not slow down at 8.
const MAX_CONCURRENT_GRAPHQL = 4;
const MAX_CONCURRENT_REST = 8;
const MAX_RETRIES = 2;
const DEFAULT_RETRY_MS = 2_000;
const MAX_RETRY_AFTER_S = 10;

interface Parsed {
  status: number;
  headers: Map<string, string>;
  body: string;
}

function parseOutput(stdout: string): Parsed | null {
  const split = /\r?\n\r?\n/.exec(stdout);
  const head = split ? stdout.slice(0, split.index) : stdout;
  const body = split ? stdout.slice(split.index + split[0].length) : '';
  const [statusLine, ...headerLines] = head.split(/\r?\n/);
  const match = /^HTTP\/\S+\s+(\d{3})/.exec(statusLine ?? '');
  if (!match) return null;
  const headers = new Map<string, string>();
  for (const line of headerLines) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return { status: Number(match[1]), headers, body };
}

function resetDate(headers: Map<string, string>): Date {
  const seconds = Number(headers.get('x-ratelimit-reset'));
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000)
    : new Date(Date.now() + 3_600_000);
}

function messageOf(json: unknown): string {
  if (typeof json === 'object' && json !== null && 'message' in json) {
    const { message } = json as { message: unknown };
    if (typeof message === 'string') return message;
  }
  return '';
}

function toGhError(raw: unknown): GhError {
  const entry = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    type?: unknown;
    message?: unknown;
    extensions?: { saml_failure?: unknown };
  };
  const message = typeof entry.message === 'string' ? entry.message : '';
  return {
    ...(typeof entry.type === 'string' ? { type: entry.type } : {}),
    message,
    saml: entry.extensions?.saml_failure === true || /SAML/i.test(message),
  };
}

type Attempt =
  | { kind: 'done'; json: unknown; headers: Map<string, string> }
  | { kind: 'retry'; delayMs: number; status: number; message: string };

type Slots = <T>(task: () => Promise<T>) => Promise<T>;

/** Runs at most `limit` tasks at once, the rest in the order they arrived. */
function createSlots(limit: number): Slots {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async (task) => {
    if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    else active += 1;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

const graphqlSlots = createSlots(MAX_CONCURRENT_GRAPHQL);
const restSlots = createSlots(MAX_CONCURRENT_REST);

async function attempt(exec: Exec, args: string[], input?: string): Promise<Attempt> {
  const retry = (status: number, message: string, delayMs = DEFAULT_RETRY_MS): Attempt => ({
    kind: 'retry',
    delayMs,
    status,
    message,
  });
  let stdout: string;
  try {
    ({ stdout } = await exec.run('gh', args, { cwd: tmpdir(), timeoutMs: TIMEOUT_MS, input }));
  } catch (error) {
    return retry(0, `gh could not be run: ${error instanceof Error ? error.message : String(error)}`);
  }
  const parsed = parseOutput(stdout);
  if (!parsed) return retry(0, 'gh returned no HTTP response');
  const { status, headers, body } = parsed;
  const limited = status === 403 || status === 429;
  if (limited && headers.get('x-ratelimit-remaining') === '0') throw new RateLimitError(resetDate(headers));
  if (status >= 500) return retry(status, `GitHub answered with status ${status}`);
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return retry(status, 'GitHub returned a body that is not JSON');
  }
  if (limited) {
    const retryAfter = Number(headers.get('retry-after'));
    const hasRetryAfter = headers.has('retry-after');
    const message = messageOf(json);
    if (hasRetryAfter || /secondary rate limit/i.test(message)) {
      const delayMs =
        hasRetryAfter && Number.isFinite(retryAfter)
          ? Math.min(retryAfter, MAX_RETRY_AFTER_S) * 1000
          : DEFAULT_RETRY_MS;
      return retry(status, message || `GitHub answered with status ${status}`, delayMs);
    }
  }
  if (status < 200 || status >= 300) {
    throw new GhRequestError(
      messageOf(json) || `GitHub answered with status ${status}`,
      status,
      headers.has('x-github-sso'),
    );
  }
  return { kind: 'done', json, headers };
}

export function createGhClient(
  exec: Exec,
  opts: { sleep?: (ms: number) => Promise<void> } = {},
): GhClient {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  async function call(
    withSlot: Slots,
    args: string[],
    input?: string,
  ): Promise<{ json: unknown; headers: Map<string, string> }> {
    for (let tries = 0; ; tries += 1) {
      const result = await withSlot(() => attempt(exec, args, input));
      if (result.kind === 'done') return result;
      if (tries >= MAX_RETRIES) throw new GhRequestError(result.message, result.status, false);
      await sleep(result.delayMs);
    }
  }

  return {
    async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<GraphqlResult<T>> {
      const { json, headers } = await call(
        graphqlSlots,
        ['api', 'graphql', '-i', '--input', '-'],
        JSON.stringify({ query, variables }),
      );
      const body = (typeof json === 'object' && json !== null ? json : {}) as {
        data?: T | null;
        errors?: unknown;
      };
      const errors = Array.isArray(body.errors) ? body.errors.map(toGhError) : [];
      if (errors.some((e) => e.type === 'RATE_LIMITED')) throw new RateLimitError(resetDate(headers));
      return { data: body.data ?? null, errors, ssoPartial: headers.has('x-github-sso') };
    },
    async rest<T>(path: string): Promise<T> {
      const { json } = await call(restSlots, ['api', '-i', path]);
      return json as T;
    },
  };
}

export async function ghStatus(exec: Exec): Promise<'ok' | 'missing' | 'logged-out'> {
  if (!(await exec.which('gh'))) return 'missing';
  try {
    // Plain `gh auth status` exits 1 when any account on any host has an issue.
    const { code } = await exec.run('gh', ['auth', 'status', '--active', '--hostname', 'github.com'], {
      cwd: tmpdir(),
      timeoutMs: TIMEOUT_MS,
    });
    return code === 0 ? 'ok' : 'logged-out';
  } catch {
    return 'logged-out';
  }
}
