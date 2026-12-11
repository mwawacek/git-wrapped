import { describe, expect, it, vi } from 'vitest';
import { collectGithubCommits, fetchViewer } from './commits.js';
import { GhRequestError, RateLimitError, type GhClient, type GraphqlResult } from './gh-client.js';

const viewer = { id: 'U1', login: 'me' };
const opts = { year: 2026, timeZone: 'Europe/Berlin' };

interface NodeInit {
  oid: string;
  authoredDate?: string;
  message?: string;
  parents?: number;
}

function node(init: NodeInit) {
  return {
    id: `N_${init.oid}`,
    oid: init.oid,
    authoredDate: init.authoredDate ?? '2026-05-01T10:00:00Z',
    message: init.message ?? 'feat: x',
    parents: { totalCount: init.parents ?? 1 },
  };
}

function ok<T>(data: T, extra: Partial<GraphqlResult<T>> = {}): GraphqlResult<T> {
  return { data, errors: [], ssoPartial: false, ...extra };
}

function repoList(names: Array<string | null>, total = names.length) {
  return ok({
    viewer: {
      contributionsCollection: {
        totalRepositoriesWithContributedCommits: total,
        commitContributionsByRepository: names.map((n) =>
          n === null ? null : { repository: { nameWithOwner: n, owner: { login: n.split('/')[0] } } },
        ),
      },
    },
  });
}

function history(nodes: unknown[], next: string | null = null) {
  return ok({
    repository: {
      defaultBranchRef: { target: { history: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } },
    },
  });
}

type Vars = Record<string, unknown>;
type Handler = (query: string, vars: Vars) => GraphqlResult<unknown> | Promise<GraphqlResult<unknown>>;

const isList = (q: string) => q.includes('contributionsCollection');
const isTotals = (q: string) => q.includes('nodes(ids:');
const isHistory = (q: string) => q.includes('history(');

/** Answers a line-totals batch with 3 added and 2 deleted lines for every id. */
function totals(vars: Vars, lines: (oid: string) => { additions: number; deletions: number } = () => ({ additions: 3, deletions: 2 })) {
  return ok({
    nodes: (vars.ids as string[]).map((id) => {
      const oid = id.replace(/^N_/, '');
      return { oid, ...lines(oid) };
    }),
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** `handler` answers history and repo-list queries; `onTotals` answers line-totals batches. */
function fakeClient(handler: Handler, onTotals: Handler = (_q, vars) => totals(vars)) {
  const calls: Array<{ query: string; vars: Vars }> = [];
  const client: GhClient = {
    graphql: (async (query: string, vars: Vars = {}) => {
      calls.push({ query, vars });
      return isTotals(query) ? onTotals(query, vars) : handler(query, vars);
    }) as GhClient['graphql'],
    rest: async () => {
      throw new Error('rest not expected');
    },
  };
  return { client, calls };
}

async function collectUnhandledRejections(run: () => Promise<void>): Promise<unknown[]> {
  const seen: unknown[] = [];
  const listener = (reason: unknown) => seen.push(reason);
  process.on('unhandledRejection', listener);
  try {
    await run();
    // Let Node report rejections that lost their handler.
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    process.off('unhandledRejection', listener);
  }
  return seen;
}

describe('fetchViewer', () => {
  it('returns id and login', async () => {
    const { client } = fakeClient(() => ok({ viewer }));
    expect(await fetchViewer(client)).toEqual(viewer);
  });

  it('throws when data is null', async () => {
    const { client } = fakeClient(() => ({
      data: null,
      errors: [{ message: 'Bad credentials', saml: false }],
      ssoPartial: false,
    }));
    await expect(fetchViewer(client)).rejects.toBeInstanceOf(GhRequestError);
  });
});

describe('collectGithubCommits', () => {
  it('follows history pages with the end cursor', async () => {
    const { client, calls } = fakeClient((q, vars) => {
      if (isList(q)) return repoList(['acme/shop', 'acme/api']);
      if (vars.name === 'api') return history([node({ oid: 'c' })]);
      return vars.cursor === 'CUR1'
        ? history([node({ oid: 'b' })])
        : history([node({ oid: 'a' })], 'CUR1');
    });
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.commits.map((c) => c.hash)).toEqual(['a', 'b', 'c']);
    expect(result.listedRepos).toBe(2);
    expect(calls.filter((c) => c.vars.name === 'shop').map((c) => c.vars.cursor)).toEqual([null, 'CUR1']);
    expect(calls.find((c) => c.vars.name === 'shop')?.vars.viewerId).toBe('U1');
  });

  it('maps a node to a commit', async () => {
    const { client } = fakeClient((q) =>
      isList(q) ? repoList(['acme/shop']) : history([node({ oid: 'a', authoredDate: '2026-12-10T10:57:02Z' })]),
    );
    const { commits } = await collectGithubCommits(client, viewer, opts);
    expect(commits).toEqual([
      {
        hash: 'a',
        repo: 'acme/shop',
        authorEmail: '',
        authorDate: '2026-12-10T11:57:02+01:00',
        subject: 'feat: x',
        body: '',
        files: [],
        lineTotals: { added: 3, deleted: 2 },
      },
    ]);
  });

  it('applies the year in the requested time zone', async () => {
    const make = () =>
      fakeClient((q) =>
        isList(q) ? repoList(['acme/shop']) : history([node({ oid: 'a', authoredDate: '2026-12-31T23:30:00Z' })]),
      ).client;
    expect((await collectGithubCommits(make(), viewer, opts)).commits).toHaveLength(0);
    expect((await collectGithubCommits(make(), viewer, { year: 2026, timeZone: 'UTC' })).commits).toHaveLength(1);
  });

  it('drops merge commits', async () => {
    const { client } = fakeClient((q) =>
      isList(q) ? repoList(['acme/shop']) : history([node({ oid: 'm', parents: 2 }), node({ oid: 'a' })]),
    );
    expect((await collectGithubCommits(client, viewer, opts)).commits.map((c) => c.hash)).toEqual(['a']);
  });

  it('splits subject and body', async () => {
    const messages = ['fix: a', 'feat: b\n\nline 1\n\nCo-Authored-By: X\n', 'feat: c\r\n\r\nbody', ''];
    const { client } = fakeClient((q) =>
      isList(q)
        ? repoList(['acme/shop'])
        : history(messages.map((message, i) => node({ oid: `h${i}`, message }))),
    );
    const { commits } = await collectGithubCommits(client, viewer, opts);
    expect(commits.map((c) => [c.subject, c.body])).toEqual([
      ['fix: a', ''],
      ['feat: b', 'line 1\n\nCo-Authored-By: X'],
      ['feat: c', 'body'],
      ['', ''],
    ]);
  });

  it('returns a shared hash once, for the first repo', async () => {
    const { client } = fakeClient((q) =>
      isList(q) ? repoList(['acme/shop', 'acme/api']) : history([node({ oid: 'same' })]),
    );
    const { commits } = await collectGithubCommits(client, viewer, opts);
    expect(commits.map((c) => [c.hash, c.repo])).toEqual([['same', 'acme/shop']]);
  });

  it('ignores null entries and reports ssoPartial', async () => {
    const { client } = fakeClient((q) =>
      isList(q) ? { ...repoList(['acme/shop', null]), ssoPartial: true } : history([node({ oid: 'a' })]),
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.ssoPartial).toBe(true);
    expect(result.listedRepos).toBe(1);
  });

  it('skips a repo behind SAML and records its owner', async () => {
    const { client } = fakeClient((q, vars) => {
      if (isList(q)) return repoList(['acme/locked', 'other/ok']);
      if (vars.name === 'locked') {
        return {
          data: { repository: null },
          errors: [{ type: 'FORBIDDEN', message: 'Resource protected by organization SAML enforcement', saml: true }],
          ssoPartial: false,
        };
      }
      return history([node({ oid: 'a' })]);
    });
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toEqual([
      { repo: 'acme/locked', reason: 'Resource protected by organization SAML enforcement' },
    ]);
    expect(result.ssoOwners).toEqual(['acme']);
    expect(result.commits.map((c) => c.hash)).toEqual(['a']);
    expect(result.listedRepos).toBe(2);
  });

  it('skips a repo that is not found without an SSO owner', async () => {
    const { client } = fakeClient((q) =>
      isList(q)
        ? repoList(['acme/gone'])
        : {
            data: { repository: null },
            errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository', saml: false }],
            ssoPartial: false,
          },
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toEqual([{ repo: 'acme/gone', reason: 'Could not resolve to a Repository' }]);
    expect(result.ssoOwners).toEqual([]);
  });

  it('skips a repo when the request fails', async () => {
    const { client } = fakeClient((q) => {
      if (isList(q)) return repoList(['acme/shop']);
      throw new GhRequestError('boom', 500, false);
    });
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toEqual([{ repo: 'acme/shop', reason: 'boom' }]);
  });

  it('skips a repo whose response has an unexpected shape and keeps the others', async () => {
    const { client } = fakeClient((q, vars) => {
      if (isList(q)) return repoList(['acme/odd', 'acme/shop']);
      if (vars.name === 'odd') {
        return ok({
          repository: { defaultBranchRef: { target: { history: { pageInfo: { hasNextPage: false, endCursor: null } } } } },
        });
      }
      return history([node({ oid: 'a' })]);
    });
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.repo).toBe('acme/odd');
    expect(result.skipped[0]?.reason).toMatch(/nodes/);
    expect(result.commits.map((c) => c.hash)).toEqual(['a']);
  });

  it('treats a missing default branch as no commits, not a skip', async () => {
    const { client } = fakeClient((q) =>
      isList(q) ? repoList(['acme/empty']) : ok({ repository: { defaultBranchRef: null } }),
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.commits).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it('skips a repo whose response carries errors and no history', async () => {
    const { client } = fakeClient((q) =>
      isList(q)
        ? repoList(['acme/broken'])
        : {
            data: { repository: { defaultBranchRef: null } },
            errors: [{ type: 'INTERNAL', message: 'Something went wrong', saml: false }],
            ssoPartial: false,
          },
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toEqual([{ repo: 'acme/broken', reason: 'Something went wrong' }]);
  });

  it('queries every month when the list is cut off', async () => {
    const { client, calls } = fakeClient((q, vars) => {
      if (!isList(q)) return history([]);
      const from = String(vars.from);
      if (from === '2026-01-01T00:00:00Z' && vars.to === '2026-12-31T23:59:59Z') {
        return repoList(['acme/a', 'acme/b'], 150);
      }
      return repoList(from.startsWith('2026-02') ? ['acme/b', 'acme/c'] : ['acme/a']);
    });
    const result = await collectGithubCommits(client, viewer, opts);
    const monthly = calls.filter((c) => isList(c.query)).slice(1);
    expect(monthly).toHaveLength(12);
    expect(monthly[1]?.vars).toEqual({ from: '2026-02-01T00:00:00Z', to: '2026-02-28T23:59:59Z' });
    expect(result.listedRepos).toBe(3);
    expect(result.repoListTruncated).toBe(false);
  });

  it('reports a month that returns 100 repositories as truncated', async () => {
    const hundred = Array.from({ length: 100 }, (_, i) => `acme/r${i}`);
    const { client } = fakeClient((q, vars) => {
      if (!isList(q)) return history([]);
      if (String(vars.from) === '2026-01-01T00:00:00Z' && vars.to === '2026-12-31T23:59:59Z') {
        return repoList(hundred, 250);
      }
      return repoList(String(vars.from).startsWith('2026-03') ? hundred : ['acme/r0']);
    });
    expect((await collectGithubCommits(client, viewer, opts)).repoListTruncated).toBe(true);
  });

  it('counts null entries when deciding whether the list was cut off', async () => {
    const { client, calls } = fakeClient((q) =>
      isList(q) ? repoList(['acme/shop', null], 2) : history([node({ oid: 'a' })]),
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(calls.filter((c) => isList(c.query))).toHaveLength(1);
    expect(result.repoListTruncated).toBe(false);
  });

  it('rejects when a repo hits the rate limit', async () => {
    const { client } = fakeClient((q) => {
      if (isList(q)) return repoList(['acme/shop']);
      throw new RateLimitError(new Date('2026-12-10T12:00:00Z'));
    });
    await expect(collectGithubCommits(client, viewer, opts)).rejects.toBeInstanceOf(RateLimitError);
  });

  it('reports progress up to the total', async () => {
    const { client } = fakeClient((q) => (isList(q) ? repoList(['acme/a', 'acme/b']) : history([])));
    const seen: Array<[number, number]> = [];
    await collectGithubCommits(client, viewer, opts, (d, t) => seen.push([d, t]));
    expect(seen.at(-1)).toEqual([2, 2]);
  });
});

describe('line totals', () => {
  it('does not ask the history for additions or deletions', async () => {
    const { client, calls } = fakeClient((q) => (isList(q) ? repoList(['acme/shop']) : history([node({ oid: 'a' })])));
    await collectGithubCommits(client, viewer, opts);
    const query = calls.find((c) => isHistory(c.query))?.query ?? '';
    expect(query).toContain(' id ');
    expect(query).not.toMatch(/additions|deletions/);
  });

  it('sends one batch per page with the ids of the kept commits and matches totals by oid', async () => {
    const lines: Record<string, { additions: number; deletions: number }> = {
      a: { additions: 1, deletions: 10 },
      b: { additions: 2, deletions: 20 },
      c: { additions: 3, deletions: 30 },
    };
    const { client, calls } = fakeClient(
      (q, vars) => {
        if (isList(q)) return repoList(['acme/shop']);
        return vars.cursor === 'CUR1'
          ? history([node({ oid: 'c' }), node({ oid: 'old', authoredDate: '2025-12-30T10:00:00Z' })])
          : history([node({ oid: 'a' }), node({ oid: 'm', parents: 2 }), node({ oid: 'b' })], 'CUR1');
      },
      (_q, vars) => {
        // Answer in reverse order: totals must be matched by oid, not by position.
        const answer = totals(vars, (oid) => lines[oid] ?? { additions: 99, deletions: 99 });
        return ok({ nodes: [...(answer.data?.nodes ?? [])].reverse() });
      },
    );
    const { commits } = await collectGithubCommits(client, viewer, opts);
    expect(calls.filter((c) => isTotals(c.query)).map((c) => c.vars.ids)).toEqual([['N_a', 'N_b'], ['N_c']]);
    expect(commits.map((c) => [c.hash, c.lineTotals])).toEqual([
      ['a', { added: 1, deleted: 10 }],
      ['b', { added: 2, deleted: 20 }],
      ['c', { added: 3, deleted: 30 }],
    ]);
  });

  it('requests the next history page before the first batch resolves', async () => {
    const first = deferred<GraphqlResult<unknown>>();
    let batches = 0;
    const { client, calls } = fakeClient(
      (q, vars) => {
        if (isList(q)) return repoList(['acme/shop']);
        return vars.cursor === 'CUR1' ? history([node({ oid: 'b' })]) : history([node({ oid: 'a' })], 'CUR1');
      },
      (_q, vars) => {
        batches += 1;
        return batches === 1 ? first.promise : totals(vars);
      },
    );
    const run = collectGithubCommits(client, viewer, opts);
    await vi.waitFor(() => expect(calls.some((c) => c.vars.cursor === 'CUR1')).toBe(true), { timeout: 500 });
    first.resolve(totals({ ids: ['N_a'] }));
    const { commits } = await run;
    expect(commits.map((c) => [c.hash, c.lineTotals])).toEqual([
      ['a', { added: 3, deleted: 2 }],
      ['b', { added: 3, deleted: 2 }],
    ]);
  });

  it('gives a commit missing from the answer zero lines', async () => {
    const { client } = fakeClient(
      (q) => (isList(q) ? repoList(['acme/shop']) : history([node({ oid: 'a' }), node({ oid: 'b' })])),
      () => ok({ nodes: [null, { oid: 'b', additions: 5, deletions: 1 }] }),
    );
    const { commits } = await collectGithubCommits(client, viewer, opts);
    expect(commits.map((c) => [c.hash, c.lineTotals])).toEqual([
      ['a', { added: 0, deleted: 0 }],
      ['b', { added: 5, deleted: 1 }],
    ]);
  });

  it('skips a repo whose batch answers without data and keeps the others', async () => {
    const { client } = fakeClient(
      (q, vars) => (isList(q) ? repoList(['acme/bad', 'acme/shop']) : history([node({ oid: String(vars.name) })])),
      (_q, vars) =>
        (vars.ids as string[]).includes('N_bad')
          ? { data: null, errors: [{ type: 'INTERNAL', message: 'Something went wrong', saml: false }], ssoPartial: false }
          : totals(vars),
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toEqual([{ repo: 'acme/bad', reason: 'Something went wrong' }]);
    expect(result.commits.map((c) => c.hash)).toEqual(['shop']);
  });

  it('rejects when a batch hits the rate limit and leaves no unhandled rejection', async () => {
    const second = deferred<GraphqlResult<unknown>>();
    const { client, calls } = fakeClient(
      (q, vars) => {
        if (isList(q)) return repoList(['acme/shop']);
        return vars.cursor === 'CUR1' ? second.promise : history([node({ oid: 'a' })], 'CUR1');
      },
      () => Promise.reject(new RateLimitError(new Date('2026-12-10T12:00:00Z'))),
    );
    const unhandled = await collectUnhandledRejections(async () => {
      const run = collectGithubCommits(client, viewer, opts);
      run.catch(() => {});
      // The batch rejects while the history loop still waits for its next page.
      await vi.waitFor(() => expect(calls.some((c) => c.vars.cursor === 'CUR1')).toBe(true), { timeout: 500 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      second.resolve(history([]));
      await expect(run).rejects.toBeInstanceOf(RateLimitError);
    });
    expect(unhandled).toEqual([]);
  });

  it('leaves no unhandled rejection when the history fails before a batch rejects', async () => {
    const batch = deferred<GraphqlResult<unknown>>();
    const { client, calls } = fakeClient(
      (q, vars) => {
        if (isList(q)) return repoList(['acme/shop']);
        if (vars.cursor === 'CUR1') throw new GhRequestError('boom', 500, false);
        return history([node({ oid: 'a' })], 'CUR1');
      },
      () => batch.promise,
    );
    const unhandled = await collectUnhandledRejections(async () => {
      const run = collectGithubCommits(client, viewer, opts);
      await vi.waitFor(() => expect(calls.some((c) => c.vars.cursor === 'CUR1')).toBe(true), { timeout: 500 });
      batch.reject(new GhRequestError('late', 500, false));
      const result = await run;
      expect(result.skipped).toEqual([{ repo: 'acme/shop', reason: 'boom' }]);
    });
    expect(unhandled).toEqual([]);
  });

  it('requests no further history page once a batch has failed', async () => {
    const page2 = deferred<GraphqlResult<unknown>>();
    const { client, calls } = fakeClient(
      (q, vars) => {
        if (isList(q)) return repoList(['acme/shop']);
        if (vars.cursor === 'CUR2') return history([node({ oid: 'c' })]);
        return vars.cursor === 'CUR1' ? page2.promise : history([node({ oid: 'a' })], 'CUR1');
      },
      () => Promise.reject(new GhRequestError('batch failed', 500, false)),
    );
    const run = collectGithubCommits(client, viewer, opts);
    await vi.waitFor(() => expect(calls.some((c) => c.vars.cursor === 'CUR1')).toBe(true), { timeout: 500 });
    // Let the failed batch settle before page 2 is handed out.
    await new Promise((resolve) => setTimeout(resolve, 20));
    page2.resolve(history([node({ oid: 'b' })], 'CUR2'));
    const result = await run;
    expect(calls.some((c) => c.vars.cursor === 'CUR2')).toBe(false);
    expect(result.skipped).toEqual([{ repo: 'acme/shop', reason: 'batch failed' }]);
  });

  it('skips a repo whose batch rejects with a request error', async () => {
    const { client } = fakeClient(
      (q) => (isList(q) ? repoList(['acme/shop']) : history([node({ oid: 'a' })])),
      () => Promise.reject(new GhRequestError('gh exploded', 500, false)),
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toEqual([{ repo: 'acme/shop', reason: 'gh exploded' }]);
    expect(result.ssoOwners).toEqual([]);
    expect(result.commits).toEqual([]);
  });

  it('records the owner when a batch fails behind SAML', async () => {
    const { client } = fakeClient(
      (q) => (isList(q) ? repoList(['acme/shop']) : history([node({ oid: 'a' })])),
      () => ({
        data: null,
        errors: [{ type: 'FORBIDDEN', message: 'Resource protected by organization SAML enforcement.', saml: true }],
        ssoPartial: false,
      }),
    );
    const result = await collectGithubCommits(client, viewer, opts);
    expect(result.skipped).toEqual([{ repo: 'acme/shop', reason: 'Resource protected by organization SAML enforcement.' }]);
    expect(result.ssoOwners).toEqual(['acme']);
  });

  it('sends no batch for a page without kept commits', async () => {
    const { client, calls } = fakeClient((q) =>
      isList(q)
        ? repoList(['acme/shop'])
        : history([node({ oid: 'm', parents: 2 }), node({ oid: 'old', authoredDate: '2025-12-30T10:00:00Z' })]),
    );
    const { commits } = await collectGithubCommits(client, viewer, opts);
    expect(commits).toEqual([]);
    expect(calls.filter((c) => isTotals(c.query))).toHaveLength(0);
  });
});
