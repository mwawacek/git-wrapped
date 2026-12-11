import { describe, expect, it, vi } from 'vitest';
import type { Commit } from '../shared/types.js';
import { GhRequestError, RateLimitError, type GhClient } from './gh-client.js';
import { filterLargeCommitLines } from './large-commits.js';

function commit(hash: string, added: number, deleted: number): Commit {
  return {
    hash,
    repo: 'acme/shop',
    authorEmail: 'a@example.com',
    authorDate: '2026-03-06T10:00:00+01:00',
    subject: 's',
    body: '',
    files: [],
    lineTotals: { added, deleted },
  };
}

interface Detail {
  stats: { additions: number; deletions: number };
  files: { filename: string; additions: number; deletions: number }[];
}

function fakeClient(rest: (path: string) => Promise<unknown>): GhClient & { rest: ReturnType<typeof vi.fn> } {
  return {
    graphql: vi.fn(),
    rest: vi.fn(rest) as never,
  } as never;
}

const lockfileCommit: Detail = {
  stats: { additions: 5000, deletions: 100 },
  files: [
    { filename: 'package-lock.json', additions: 4900, deletions: 90 },
    { filename: 'src/a.ts', additions: 100, deletions: 10 },
  ],
};

describe('filterLargeCommitLines', () => {
  it('leaves a commit of exactly 2000 lines alone', async () => {
    const client = fakeClient(async () => lockfileCommit);
    const input = [commit('a', 1500, 500)];
    const result = await filterLargeCommitLines(client, input);
    expect(client.rest).not.toHaveBeenCalled();
    expect(result.commits[0]).toBe(input[0]);
    expect(result.uncounted).toBe(0);
  });

  it('recomputes the totals without lockfiles', async () => {
    const client = fakeClient(async () => lockfileCommit);
    const result = await filterLargeCommitLines(client, [commit('abc', 5000, 100)]);
    expect(client.rest).toHaveBeenCalledWith('repos/acme/shop/commits/abc');
    expect(result.commits[0]?.lineTotals).toEqual({ added: 100, deleted: 10 });
    expect(result.uncounted).toBe(0);
  });

  it('zeroes the totals when GitHub cut the file list', async () => {
    const client = fakeClient(async () => ({
      stats: { additions: 5000, deletions: 100 },
      files: [{ filename: 'src/a.ts', additions: 100, deletions: 10 }],
    }));
    const result = await filterLargeCommitLines(client, [commit('a', 5000, 100)]);
    expect(result.commits[0]?.lineTotals).toEqual({ added: 0, deleted: 0 });
    expect(result.uncounted).toBe(1);
  });

  it('zeroes a commit whose lookup fails and still processes the others', async () => {
    const client = fakeClient(async (path) => {
      if (path.endsWith('/bad')) throw new GhRequestError('nope', 404, false);
      return lockfileCommit;
    });
    const result = await filterLargeCommitLines(client, [commit('bad', 5000, 100), commit('good', 5000, 100)]);
    expect(result.commits[0]?.lineTotals).toEqual({ added: 0, deleted: 0 });
    expect(result.commits[1]?.lineTotals).toEqual({ added: 100, deleted: 10 });
    expect(result.uncounted).toBe(1);
  });

  it('zeroes a commit whose response has an unexpected shape and still processes the others', async () => {
    const client = fakeClient(async (path) =>
      path.endsWith('/odd') ? { stats: { additions: 5000, deletions: 100 } } : lockfileCommit,
    );
    const result = await filterLargeCommitLines(client, [commit('odd', 5000, 100), commit('good', 5000, 100)]);
    expect(result.commits[0]?.lineTotals).toEqual({ added: 0, deleted: 0 });
    expect(result.commits[1]?.lineTotals).toEqual({ added: 100, deleted: 10 });
    expect(result.uncounted).toBe(1);
  });

  it('looks up only the 100 largest commits', async () => {
    const client = fakeClient(async () => lockfileCommit);
    const input = Array.from({ length: 101 }, (_, i) => commit(`c${i}`, 3000 + i, 0));
    const result = await filterLargeCommitLines(client, input);
    expect(client.rest).toHaveBeenCalledTimes(100);
    expect(client.rest).not.toHaveBeenCalledWith('repos/acme/shop/commits/c0');
    expect(result.commits[0]?.lineTotals).toEqual({ added: 0, deleted: 0 });
    expect(result.uncounted).toBe(1);
  });

  it('lets a rate limit end the call', async () => {
    const client = fakeClient(async () => {
      throw new RateLimitError(new Date('2026-12-10T12:00:00Z'));
    });
    await expect(filterLargeCommitLines(client, [commit('a', 5000, 0)])).rejects.toBeInstanceOf(RateLimitError);
  });

  it('keeps order and identity of untouched commits and does not mutate the input', async () => {
    const client = fakeClient(async () => lockfileCommit);
    const small = commit('s', 10, 1);
    const big = commit('b', 5000, 100);
    const input = [small, big, commit('t', 20, 2)];
    const result = await filterLargeCommitLines(client, input);
    expect(result.commits.map((c) => c.hash)).toEqual(['s', 'b', 't']);
    expect(result.commits[0]).toBe(small);
    expect(result.commits[2]).toBe(input[2]);
    expect(big.lineTotals).toEqual({ added: 5000, deleted: 100 });
    expect(input[1]).toBe(big);
  });
});
