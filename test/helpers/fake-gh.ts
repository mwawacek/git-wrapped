// Canned GitHub answers for tests. `respondToGh` is the only place that turns a fixture into
// `gh` output: the in-process `Exec` fake calls it directly, and the `gh` script written by
// `writeFakeGh` imports this file (Node strips the types), so both always answer alike.
// So Node can run it as is: only node built-ins as runtime imports, only erasable TypeScript.
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Exec } from '../../src/commentary/providers.js';

export interface FakeGhRepo {
  nameWithOwner: string;
  commits: number;
  /**
   * 'sso': the organization requires SSO authorization. 'rate-limited': the primary limit is used up.
   * 'not-found': GitHub cannot resolve the repository.
   */
  access?: 'ok' | 'sso' | 'rate-limited' | 'not-found';
}

export interface FakeGhFixture {
  login: string;
  year: number;
  loggedOut?: boolean;
  repos: FakeGhRepo[];
  /** The repo list answers with an x-github-sso header: some organizations were left out. */
  ssoPartial?: boolean;
  /** `totalRepositoriesWithContributedCommits`; defaults to the number of repos. */
  repoListTotal?: number;
  /** Pull requests opened in the year; 'error' makes the query fail, 'malformed' returns a null collection. */
  pullRequests: { merged: boolean }[] | 'error' | 'malformed';
  /**
   * Submitted reviews; 'error' makes the query fail, 'malformed' returns a null collection.
   * `pullRequestAuthor` is the login of the reviewed pull request's author (default 'hubot').
   */
  reviews: { state: string; pullRequestId: string; pullRequestAuthor?: string | null }[] | 'error' | 'malformed';
}

export const RATE_LIMIT_RESET_EPOCH = 1_798_000_000;

export function fakeGhFixture(overrides: Partial<FakeGhFixture> = {}): FakeGhFixture {
  return {
    login: 'octo',
    year: 2026,
    repos: [{ nameWithOwner: 'octo/app', commits: 25 }],
    pullRequests: [{ merged: true }, { merged: true }, { merged: false }],
    reviews: [
      { state: 'APPROVED', pullRequestId: 'PR1' },
      { state: 'CHANGES_REQUESTED', pullRequestId: 'PR2' },
      { state: 'COMMENTED', pullRequestId: 'PR3', pullRequestAuthor: 'octo' },
    ],
    ...overrides,
  };
}

function http(status: number, body: unknown, headers: Record<string, string> = {}): { code: number; stdout: string } {
  const lines = [`HTTP/2.0 ${status} ${status === 200 ? 'OK' : 'Error'}`, 'Content-Type: application/json'];
  for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
  return { code: status >= 200 && status < 300 ? 0 : 1, stdout: `${lines.join('\n')}\n\n${JSON.stringify(body)}` };
}

const pad = (n: number): string => String(n).padStart(2, '0');

function historyNodes(repo: FakeGhRepo, year: number) {
  return Array.from({ length: repo.commits }, (_, i) => ({
    id: `C_${repo.nameWithOwner}-${i}`,
    oid: `${repo.nameWithOwner}-${i}`,
    authoredDate: `${year}-${pad(3 + (i % 8))}-${pad(1 + (i % 28))}T12:00:00Z`,
    message: i % 3 === 0 ? `fix: change ${i}` : `feat: change ${i}\n\nMore detail.`,
    parents: { totalCount: 1 },
  }));
}

/** Every commit has 10 added and 2 deleted lines; its node id is its oid with a `C_` prefix. */
function lineTotalNodes(ids: string[]) {
  return ids.map((id) => (id.startsWith('C_') ? { oid: id.slice(2), additions: 10, deletions: 2 } : null));
}

function connection<N>(nodes: N[]) {
  return { pageInfo: { hasNextPage: false, endCursor: null }, nodes };
}

const failedQuery = { data: null, errors: [{ type: 'INTERNAL', message: 'Something went wrong' }] };
const malformedQuery = { data: { viewer: { contributionsCollection: null } } };

function graphql(fixture: FakeGhFixture, input: string): { code: number; stdout: string } {
  const { query, variables } = JSON.parse(input) as { query: string; variables: Record<string, unknown> };
  if (query.includes('history(')) {
    const name = `${String(variables.owner)}/${String(variables.name)}`;
    const repo = fixture.repos.find((r) => r.nameWithOwner === name);
    if (repo?.access === 'rate-limited') {
      return http(
        403,
        { message: 'API rate limit exceeded' },
        { 'X-Ratelimit-Remaining': '0', 'X-Ratelimit-Reset': String(RATE_LIMIT_RESET_EPOCH) },
      );
    }
    if (repo?.access === 'not-found') {
      return http(200, {
        data: { repository: null },
        errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a Repository with the name '${name}'.` }],
      });
    }
    if (!repo || repo.access === 'sso') {
      return http(200, {
        data: { repository: null },
        errors: [
          {
            type: 'FORBIDDEN',
            message: 'Resource protected by organization SAML enforcement.',
            extensions: { saml_failure: true },
          },
        ],
      });
    }
    const history = connection(historyNodes(repo, fixture.year));
    return http(200, { data: { repository: { defaultBranchRef: { target: { history } } } } });
  }
  if (query.includes('nodes(ids:')) {
    return http(200, { data: { nodes: lineTotalNodes(variables.ids as string[]) } });
  }
  if (query.includes('commitContributionsByRepository')) {
    return http(
      200,
      {
        data: {
          viewer: {
            contributionsCollection: {
              totalRepositoriesWithContributedCommits: fixture.repoListTotal ?? fixture.repos.length,
              commitContributionsByRepository: fixture.repos.slice(0, 100).map((r) => ({
                repository: { nameWithOwner: r.nameWithOwner, owner: { login: r.nameWithOwner.split('/')[0] } },
              })),
            },
          },
        },
      },
      fixture.ssoPartial ? { 'X-GitHub-SSO': 'partial-results; organizations=21955855' } : {},
    );
  }
  if (query.includes('pullRequestContributions')) {
    if (fixture.pullRequests === 'error') return http(200, failedQuery);
    if (fixture.pullRequests === 'malformed') return http(200, malformedQuery);
    const nodes = fixture.pullRequests.map((pr, i) => ({
      pullRequest: {
        state: pr.merged ? 'MERGED' : 'OPEN',
        createdAt: `${fixture.year}-04-${pad(1 + i)}T10:00:00Z`,
        mergedAt: pr.merged ? `${fixture.year}-04-${pad(1 + i)}T16:00:00Z` : null,
      },
    }));
    return http(200, { data: { viewer: { contributionsCollection: { pullRequestContributions: connection(nodes) } } } });
  }
  if (query.includes('pullRequestReviewContributions')) {
    if (fixture.reviews === 'error') return http(200, failedQuery);
    if (fixture.reviews === 'malformed') return http(200, malformedQuery);
    const nodes = fixture.reviews.map((r) => {
      const login = r.pullRequestAuthor === undefined ? 'hubot' : r.pullRequestAuthor;
      return {
        pullRequestReview: { state: r.state },
        pullRequest: { id: r.pullRequestId, author: login === null ? null : { login } },
      };
    });
    return http(200, {
      data: { viewer: { contributionsCollection: { pullRequestReviewContributions: connection(nodes) } } },
    });
  }
  if (query.includes('viewer')) {
    return http(200, { data: { viewer: { id: `U_${fixture.login}`, login: fixture.login } } });
  }
  return http(200, { data: null, errors: [{ message: 'unknown query' }] });
}

/** What `gh <args>` prints and exits with for this fixture. */
export function respondToGh(fixture: FakeGhFixture, args: string[], input = ''): { code: number; stdout: string } {
  if (args[0] === 'auth') {
    const expected = ['auth', 'status', '--active', '--hostname', 'github.com'];
    const exact = args.length === expected.length && args.every((arg, i) => arg === expected[i]);
    return { code: exact && !fixture.loggedOut ? 0 : 1, stdout: '' };
  }
  if (args[0] === 'api' && args[1] === 'graphql') return graphql(fixture, input);
  if (args[0] === 'api') return http(404, { message: 'Not Found' });
  return { code: 1, stdout: '' };
}

/** An `Exec` whose `gh` answers from the fixture. Other commands are absent; fetch is offline. */
export function fakeGhExec(fixture: FakeGhFixture, opts: { installed?: boolean } = {}): Exec & { ghCalls: string[][] } {
  const ghCalls: string[][] = [];
  return {
    ghCalls,
    which: async (cmd) => cmd === 'gh' && opts.installed !== false,
    run: async (cmd, args, runOpts) => {
      if (cmd !== 'gh') return { code: 1, stdout: '' };
      ghCalls.push(args);
      return respondToGh(fixture, args, runOpts.input);
    },
    fetch: (() => Promise.reject(new Error('offline'))) as typeof fetch,
  };
}

/** Writes an executable `gh` into `dir` that answers from the fixture. */
export async function writeFakeGh(dir: string, fixture: FakeGhFixture): Promise<void> {
  const script = `#!/usr/bin/env node
import { respondToGh } from ${JSON.stringify(import.meta.url)};
let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const { code, stdout } = respondToGh(${JSON.stringify(fixture)}, process.argv.slice(2), input);
process.stdout.write(stdout);
process.exitCode = code;
`;
  const target = join(dir, 'gh');
  await writeFile(target, script);
  await chmod(target, 0o755);
}
