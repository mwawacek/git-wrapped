import { mapWithLimit } from '../git/map-with-limit.js';
import type { Commit } from '../shared/types.js';
import { GhRequestError, RateLimitError, type GhClient, type GraphqlResult } from './gh-client.js';
import { toZonedIso, yearBounds } from './timezone.js';

export interface Viewer {
  id: string;
  login: string;
}

export interface GithubCollectResult {
  commits: Commit[];
  /** Repositories in the list, read or skipped. */
  listedRepos: number;
  skipped: { repo: string; reason: string }[];
  ssoOwners: string[];
  ssoPartial: boolean;
  /** A month of the fallback returned the 100 repositories GitHub sends at most. */
  repoListTruncated: boolean;
}

interface RepoRef {
  nameWithOwner: string;
  owner: string;
}

interface RepoListData {
  viewer: {
    contributionsCollection: {
      totalRepositoriesWithContributedCommits: number;
      commitContributionsByRepository: Array<{
        repository: { nameWithOwner: string; owner: { login: string } } | null;
      } | null>;
    };
  };
}

interface HistoryNode {
  id: string;
  oid: string;
  authoredDate: string;
  message: string;
  parents: { totalCount: number };
}

interface LineTotalsData {
  nodes: Array<{ oid?: string; additions?: number; deletions?: number } | null>;
}

interface LineTotals {
  added: number;
  deleted: number;
}

interface HistoryData {
  repository: {
    defaultBranchRef: {
      target: {
        history?: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: Array<HistoryNode | null>;
        };
      } | null;
    } | null;
  } | null;
}

const VIEWER_QUERY = 'query { viewer { id login } }';

const MAX_REPOSITORIES = 100;
const REPO_CONCURRENCY = 4;

const REPO_LIST_QUERY = `query($from: DateTime!, $to: DateTime!) {
  viewer {
    contributionsCollection(from: $from, to: $to) {
      totalRepositoriesWithContributedCommits
      commitContributionsByRepository(maxRepositories: ${MAX_REPOSITORIES}) {
        repository { nameWithOwner owner { login } }
      }
    }
  }
}`;

const HISTORY_QUERY = `query($owner: String!, $name: String!, $cursor: String, $viewerId: ID!, $since: GitTimestamp!, $until: GitTimestamp!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef {
      target {
        ... on Commit {
          history(first: 100, after: $cursor, author: { id: $viewerId }, since: $since, until: $until) {
            pageInfo { hasNextPage endCursor }
            nodes { id oid authoredDate message parents { totalCount } }
          }
        }
      }
    }
  }
}`;

// Asked apart from the history: a history page with line totals is several times slower, and
// batches of different pages can run in parallel while the history pages cannot.
const LINE_TOTALS_QUERY = `query($ids: [ID!]!) { nodes(ids: $ids) { ... on Commit { oid additions deletions } } }`;

export async function fetchViewer(client: GhClient): Promise<Viewer> {
  const result = await client.graphql<{ viewer: Viewer }>(VIEWER_QUERY);
  if (!result.data) throw new GhRequestError(firstMessage(result, 'GitHub returned no viewer'), 0, hasSaml(result));
  return { id: result.data.viewer.id, login: result.data.viewer.login };
}

function firstMessage(result: GraphqlResult<unknown>, fallback: string): string {
  return result.errors[0]?.message || fallback;
}

function hasSaml(result: GraphqlResult<unknown>): boolean {
  return result.errors.some((e) => e.saml);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

async function listRepos(
  client: GhClient,
  year: number,
): Promise<{ repos: RepoRef[]; ssoPartial: boolean; truncated: boolean }> {
  let ssoPartial = false;
  const fetchRange = async (from: string, to: string) => {
    const result = await client.graphql<RepoListData>(REPO_LIST_QUERY, { from, to });
    if (result.ssoPartial || hasSaml(result)) ssoPartial = true;
    if (!result.data) throw new GhRequestError(firstMessage(result, 'GitHub returned no repositories'), 0, hasSaml(result));
    const collection = result.data.viewer.contributionsCollection;
    const entries = collection.commitContributionsByRepository;
    const repos: RepoRef[] = [];
    for (const entry of entries) {
      const repository = entry?.repository;
      if (repository) repos.push({ nameWithOwner: repository.nameWithOwner, owner: repository.owner.login });
    }
    // `entries` counts null entries (organizations hidden by SSO) as GitHub does in its total.
    return { total: collection.totalRepositoriesWithContributedCommits, entries: entries.length, repos };
  };

  const bounds = yearBounds(year);
  const whole = await fetchRange(bounds.from, bounds.to);
  if (whole.total <= whole.entries) return { repos: whole.repos, ssoPartial, truncated: false };

  const union = new Map<string, RepoRef>();
  for (const repo of whole.repos) union.set(repo.nameWithOwner, repo);
  let truncated = false;
  const months = await Promise.all(
    Array.from({ length: 12 }, (_, i) => {
      const month = i + 1;
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      return fetchRange(`${year}-${pad(month)}-01T00:00:00Z`, `${year}-${pad(month)}-${pad(lastDay)}T23:59:59Z`);
    }),
  );
  for (const { entries, repos } of months) {
    if (entries >= MAX_REPOSITORIES) truncated = true;
    for (const repo of repos) if (!union.has(repo.nameWithOwner)) union.set(repo.nameWithOwner, repo);
  }
  return { repos: [...union.values()], ssoPartial, truncated };
}

function splitMessage(message: string): { subject: string; body: string } {
  const lines = message.replace(/\r\n/g, '\n').split('\n');
  const subject = lines[0] ?? '';
  const body = lines.slice(1).join('\n').replace(/^\n+/, '').trimEnd();
  return { subject, body };
}

class RepoSkipped extends Error {
  constructor(
    message: string,
    readonly saml: boolean,
  ) {
    super(message);
  }
}

async function fetchLineTotals(client: GhClient, ids: string[]): Promise<Map<string, LineTotals>> {
  const result = await client.graphql<LineTotalsData>(LINE_TOTALS_QUERY, { ids });
  if (!result.data) throw new RepoSkipped(firstMessage(result, 'line totals not readable'), hasSaml(result));
  const byOid = new Map<string, LineTotals>();
  for (const node of result.data.nodes) {
    if (node?.oid) byOid.set(node.oid, { added: node.additions ?? 0, deleted: node.deletions ?? 0 });
  }
  return byOid;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Never rejects, so a batch left behind by a failing history loop cannot become an unhandled rejection. */
function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  );
}

async function readRepo(
  client: GhClient,
  repo: RepoRef,
  viewer: Viewer,
  opts: { year: number; timeZone: string },
): Promise<Commit[]> {
  const commits: Commit[] = [];
  const batches: Array<{ commits: Commit[]; totals: Promise<Settled<Map<string, LineTotals>>> }> = [];
  let historyError: unknown;
  // Set where a batch failure is observed; the repository is skipped anyway, so more pages are wasted requests.
  let batchFailed = false;
  try {
    await readHistory(
      client,
      repo,
      viewer,
      opts,
      (page, ids) => {
        commits.push(...page);
        const totals = settle(fetchLineTotals(client, ids)).then((outcome) => {
          if (!outcome.ok) batchFailed = true;
          return outcome;
        });
        batches.push({ commits: page, totals });
      },
      () => batchFailed,
    );
  } catch (error) {
    historyError = error;
  }

  const outcomes = await Promise.all(batches.map((batch) => batch.totals));
  const failures = outcomes.flatMap((outcome) => (outcome.ok ? [] : [outcome.error]));
  // The rate limit ends the whole run, so it wins over any error of this repository.
  const rateLimit = [historyError, ...failures].find((error) => error instanceof RateLimitError);
  if (rateLimit) throw rateLimit;
  if (historyError !== undefined) throw historyError;
  if (failures.length > 0) throw failures[0];

  batches.forEach((batch, i) => {
    const outcome = outcomes[i];
    // Every failed batch was thrown above, so each batch has an outcome and it is ok.
    if (!outcome?.ok) throw new Error('line totals batch outcome missing after failures were thrown');
    for (const commit of batch.commits) commit.lineTotals = outcome.value.get(commit.hash) ?? { added: 0, deleted: 0 };
  });
  return commits;
}

/**
 * Reads the history page by page and hands the kept commits of each page with their node ids to `onPage`.
 * Stops before the next page once `shouldStop` answers true.
 */
async function readHistory(
  client: GhClient,
  repo: RepoRef,
  viewer: Viewer,
  opts: { year: number; timeZone: string },
  onPage: (commits: Commit[], ids: string[]) => void,
  shouldStop: () => boolean,
): Promise<void> {
  let cursor: string | null = null;
  for (;;) {
    const result: GraphqlResult<HistoryData> = await client.graphql<HistoryData>(HISTORY_QUERY, {
      owner: repo.owner,
      name: repo.nameWithOwner.slice(repo.owner.length + 1),
      cursor,
      viewerId: viewer.id,
      since: `${opts.year - 1}-12-31T00:00:00Z`,
      until: `${opts.year + 1}-01-31T23:59:59Z`,
    });
    if (!result.data?.repository) {
      throw new RepoSkipped(firstMessage(result, 'repository not accessible'), hasSaml(result));
    }
    const history = result.data.repository.defaultBranchRef?.target?.history;
    // Without errors, a missing history means an empty repository; with them, it was not readable.
    if (!history && result.errors.length > 0) throw new RepoSkipped(firstMessage(result, ''), hasSaml(result));
    if (!history) return;
    const page: Commit[] = [];
    const ids: string[] = [];
    for (const node of history.nodes) {
      if (!node || node.parents.totalCount > 1) continue;
      const authorDate = toZonedIso(node.authoredDate, opts.timeZone);
      if (!authorDate.startsWith(`${opts.year}-`)) continue;
      const { subject, body } = splitMessage(node.message);
      // Zero totals for now; the line totals batch of this page fills them in.
      page.push({
        hash: node.oid,
        repo: repo.nameWithOwner,
        authorEmail: '',
        authorDate,
        subject,
        body,
        files: [],
        lineTotals: { added: 0, deleted: 0 },
      });
      ids.push(node.id);
    }
    // Not awaited: the next history page is requested while GitHub counts the lines of this one.
    if (page.length > 0) onPage(page, ids);
    if (!history.pageInfo.hasNextPage || !history.pageInfo.endCursor || shouldStop()) return;
    cursor = history.pageInfo.endCursor;
  }
}

export async function collectGithubCommits(
  client: GhClient,
  viewer: Viewer,
  opts: { year: number; timeZone: string },
  onProgress?: (done: number, total: number) => void,
): Promise<GithubCollectResult> {
  const { repos, ssoPartial, truncated } = await listRepos(client, opts.year);
  const perRepo: Commit[][] = repos.map(() => []);
  const skipped: { repo: string; reason: string }[] = [];
  const ssoOwners = new Set<string>();
  let done = 0;

  await mapWithLimit(repos, REPO_CONCURRENCY, async (repo, index) => {
    try {
      perRepo[index] = await readRepo(client, repo, viewer, opts);
    } catch (error) {
      if (error instanceof RateLimitError) throw error;
      // Anything else, a response of unexpected shape included, costs only this repository.
      skipped.push({ repo: repo.nameWithOwner, reason: error instanceof Error ? error.message : String(error) });
      if ((error instanceof RepoSkipped || error instanceof GhRequestError) && error.saml) ssoOwners.add(repo.owner);
    }
    done += 1;
    onProgress?.(done, repos.length);
  });

  const seen = new Set<string>();
  const commits: Commit[] = [];
  for (const list of perRepo) {
    for (const commit of list) {
      if (seen.has(commit.hash)) continue;
      seen.add(commit.hash);
      commits.push(commit);
    }
  }

  return {
    commits,
    listedRepos: repos.length,
    skipped: skipped.sort((a, b) => a.repo.localeCompare(b.repo)),
    ssoOwners: [...ssoOwners].sort(),
    ssoPartial,
    repoListTruncated: truncated,
  };
}
