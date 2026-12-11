import { describe, expect, it, vi } from 'vitest';
import type { Exec } from '../commentary/providers.js';
import { GhRequestError, RateLimitError, createGhClient, ghStatus } from './gh-client.js';

function response(status: number, headers: Record<string, string>, body: unknown): string {
  const head = [`HTTP/2.0 ${status} Status`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return `${head.join('\r\n')}\r\n\r\n${text}`;
}

type RunResult = { code: number; stdout: string } | Error;

function fakeExec(results: RunResult[] | (() => Promise<RunResult>)) {
  const queue = Array.isArray(results) ? [...results] : null;
  const run = vi.fn(async (_cmd: string, _args: string[], _opts: { cwd: string; timeoutMs: number; input?: string }) => {
    const next = queue ? queue.shift()! : await (results as () => Promise<RunResult>)();
    if (next instanceof Error) throw next;
    return next;
  });
  const which = vi.fn(async () => true);
  const exec = { run, which, fetch: globalThis.fetch } as unknown as Exec;
  return { exec, run, which };
}

const ok = (body: unknown, headers: Record<string, string> = {}): RunResult => ({
  code: 0,
  stdout: response(200, headers, body),
});

describe('createGhClient', () => {
  it('sends query and variables on stdin and returns data', async () => {
    const { exec, run } = fakeExec([ok({ data: { viewer: { login: 'a' } } })]);
    const result = await createGhClient(exec).graphql<{ viewer: { login: string } }>('query { viewer }', { x: 1 });
    expect(result.data).toEqual({ viewer: { login: 'a' } });
    expect(result.errors).toEqual([]);
    expect(result.ssoPartial).toBe(false);
    const [cmd, args, opts] = run.mock.calls[0]!;
    expect(cmd).toBe('gh');
    expect(args).toEqual(['api', 'graphql', '-i', '--input', '-']);
    expect(JSON.parse(opts.input!)).toEqual({ query: 'query { viewer }', variables: { x: 1 } });
    expect(opts.timeoutMs).toBe(60_000);
  });

  it('resolves a partial result with data and errors', async () => {
    const { exec } = fakeExec([
      ok({ data: { a: 1 }, errors: [{ type: 'NOT_FOUND', message: 'Could not resolve' }] }),
    ]);
    const result = await createGhClient(exec).graphql('q');
    expect(result.data).toEqual({ a: 1 });
    expect(result.errors).toEqual([{ type: 'NOT_FOUND', message: 'Could not resolve', saml: false }]);
  });

  it('flags SAML errors and partial SSO results', async () => {
    const { exec } = fakeExec([
      ok(
        { data: null, errors: [{ message: 'blocked', extensions: { saml_failure: true } }] },
        { 'X-GitHub-SSO': 'partial-results; organizations=1' },
      ),
    ]);
    const result = await createGhClient(exec).graphql('q');
    expect(result.errors[0]!.saml).toBe(true);
    expect(result.ssoPartial).toBe(true);
  });

  it('throws RateLimitError on a used-up primary limit and does not retry', async () => {
    const { exec, run } = fakeExec([
      { code: 1, stdout: response(403, { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': '1796911092' }, { message: 'rate limit' }) },
    ]);
    const sleep = vi.fn(async () => {});
    const error = await createGhClient(exec, { sleep }).graphql('q').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).resetAt.getTime()).toBe(1796911092000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('throws RateLimitError for a RATE_LIMITED graphql error', async () => {
    const { exec } = fakeExec([ok({ data: null, errors: [{ type: 'RATE_LIMITED', message: 'limit' }] })]);
    await expect(createGhClient(exec).graphql('q')).rejects.toBeInstanceOf(RateLimitError);
  });

  it('retries server errors after 2 seconds', async () => {
    const bad: RunResult = { code: 1, stdout: response(502, {}, { message: 'Bad Gateway' }) };
    const { exec, run } = fakeExec([bad, bad, ok({ data: { a: 1 } })]);
    const sleep = vi.fn(async () => {});
    const result = await createGhClient(exec, { sleep }).graphql('q');
    expect(result.data).toEqual({ a: 1 });
    expect(run).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[2000], [2000]]);
  });

  it('honors retry-after capped at 10 seconds, then gives up', async () => {
    const limited: RunResult = {
      code: 1,
      stdout: response(403, { 'Retry-After': '30' }, { message: 'slow down' }),
    };
    const { exec, run } = fakeExec([limited, limited, limited]);
    const sleep = vi.fn(async () => {});
    const error = await createGhClient(exec, { sleep }).graphql('q').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GhRequestError);
    expect(run).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[10_000], [10_000]]);
  });

  it.each([
    ['empty output', (): RunResult => ({ code: 1, stdout: '' })],
    ['html output', (): RunResult => ({ code: 0, stdout: '<html>' })],
    ['a rejected run', (): RunResult => new Error('spawn failed')],
  ])('turns %s into a GhRequestError with status 0 after retries', async (_name, make) => {
    const { exec, run } = fakeExec([make(), make(), make()]);
    const sleep = vi.fn(async () => {});
    const error = await createGhClient(exec, { sleep }).graphql('q').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GhRequestError);
    expect((error as GhRequestError).status).toBe(0);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('rejects rest calls on a 404 with the message and no retry', async () => {
    const { exec, run } = fakeExec([{ code: 1, stdout: response(404, {}, { message: 'Not Found' }) }]);
    const error = await createGhClient(exec).rest('repos/a/b/commits/c').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GhRequestError);
    expect((error as GhRequestError).status).toBe(404);
    expect((error as GhRequestError).message).toContain('Not Found');
    expect((error as GhRequestError).saml).toBe(false);
    expect(run.mock.calls[0]![1]).toEqual(['api', '-i', 'repos/a/b/commits/c']);
  });

  it('marks errors with an SSO header as saml', async () => {
    const { exec } = fakeExec([
      { code: 1, stdout: response(403, { 'X-GitHub-SSO': 'required; url=https://x' }, { message: 'Forbidden' }) },
    ]);
    const error = await createGhClient(exec).rest('repos/a/b').catch((e: unknown) => e);
    expect((error as GhRequestError).saml).toBe(true);
  });

  it('returns the parsed body of a successful rest call', async () => {
    const { exec } = fakeExec([ok({ sha: 'abc' })]);
    await expect(createGhClient(exec).rest('repos/a/b/commits/abc')).resolves.toEqual({ sha: 'abc' });
  });

  it('runs at most 4 GraphQL queries at once', async () => {
    let inFlight = 0;
    let peak = 0;
    const { exec } = fakeExec(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return ok({ data: {} });
    });
    const client = createGhClient(exec);
    await Promise.all(Array.from({ length: 10 }, () => client.graphql('q')));
    expect(peak).toBe(4);
  });

  it('runs at most 8 REST calls at once, apart from the GraphQL queries', async () => {
    let inFlight = 0;
    let peak = 0;
    const { exec } = fakeExec(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return ok({ data: {} });
    });
    const client = createGhClient(exec);
    await Promise.all([
      ...Array.from({ length: 12 }, () => client.rest('repos/a/b/commits/abc')),
      ...Array.from({ length: 6 }, () => client.graphql('q')),
    ]);
    expect(peak).toBe(12);
  });
});

describe('ghStatus', () => {
  it('reports missing when gh is not installed', async () => {
    const { exec, which } = fakeExec([]);
    which.mockResolvedValue(false);
    await expect(ghStatus(exec)).resolves.toBe('missing');
  });

  it('reports ok when auth status of the active github.com account succeeds', async () => {
    const { exec, run } = fakeExec([{ code: 0, stdout: '' }]);
    await expect(ghStatus(exec)).resolves.toBe('ok');
    expect(run.mock.calls[0]![1]).toEqual(['auth', 'status', '--active', '--hostname', 'github.com']);
  });

  it('reports logged-out on a non-zero exit or a rejection', async () => {
    await expect(ghStatus(fakeExec([{ code: 1, stdout: '' }]).exec)).resolves.toBe('logged-out');
    await expect(ghStatus(fakeExec([new Error('boom')]).exec)).resolves.toBe('logged-out');
  });
});
