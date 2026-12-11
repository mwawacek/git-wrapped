import { isCountedFile } from '../analysis/file-filter.js';
import { mapWithLimit } from '../git/map-with-limit.js';
import type { Commit } from '../shared/types.js';
import { RateLimitError, type GhClient } from './gh-client.js';

export const LARGE_COMMIT_LINES = 2000;
export const MAX_LARGE_COMMIT_LOOKUPS = 100;
const CONCURRENCY = 8;

interface CommitDetail {
  stats: { additions: number; deletions: number };
  files: { filename: string; additions: number; deletions: number }[];
}

const ZERO = { added: 0, deleted: 0 };

function total(commit: Commit): number {
  return (commit.lineTotals?.added ?? 0) + (commit.lineTotals?.deleted ?? 0);
}

/** Line totals without uncounted files, or null when GitHub cut the file list. */
function countedTotals(detail: CommitDetail): { added: number; deleted: number } | null {
  let added = 0;
  let deleted = 0;
  let allAdded = 0;
  let allDeleted = 0;
  for (const file of detail.files) {
    allAdded += file.additions;
    allDeleted += file.deletions;
    if (isCountedFile(file.filename)) {
      added += file.additions;
      deleted += file.deletions;
    }
  }
  if (allAdded !== detail.stats.additions || allDeleted !== detail.stats.deletions) return null;
  return { added, deleted };
}

/**
 * Returns the commits in the same order. Commits with more than LARGE_COMMIT_LINES changed
 * lines get their lineTotals recomputed from the file list, without lockfiles and generated files.
 */
export async function filterLargeCommitLines(
  client: GhClient,
  commits: Commit[],
): Promise<{ commits: Commit[]; uncounted: number }> {
  const large = commits
    .filter((commit) => total(commit) > LARGE_COMMIT_LINES)
    .sort((a, b) => total(b) - total(a));
  const lookedUp = new Set(large.slice(0, MAX_LARGE_COMMIT_LOOKUPS));
  const replaced = new Map<Commit, { added: number; deleted: number }>();
  for (const commit of large) if (!lookedUp.has(commit)) replaced.set(commit, ZERO);

  await mapWithLimit([...lookedUp], CONCURRENCY, async (commit) => {
    try {
      const detail = await client.rest<CommitDetail>(`repos/${commit.repo}/commits/${commit.hash}`);
      replaced.set(commit, countedTotals(detail) ?? ZERO);
    } catch (error) {
      // Anything else, a response of unexpected shape included, leaves only this commit uncounted.
      if (error instanceof RateLimitError) throw error;
      replaced.set(commit, ZERO);
    }
  });

  let uncounted = 0;
  const result = commits.map((commit) => {
    const lineTotals = replaced.get(commit);
    if (!lineTotals) return commit;
    if (lineTotals === ZERO) uncounted += 1;
    return { ...commit, lineTotals: { ...lineTotals } };
  });
  return { commits: result, uncounted };
}
