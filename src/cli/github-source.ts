import { collectGithubCommits, fetchViewer } from '../github/commits.js';
import { createGhClient, GhRequestError, ghStatus, RateLimitError } from '../github/gh-client.js';
import { filterLargeCommitLines } from '../github/large-commits.js';
import { fetchPullRequestStats, fetchReviewStats } from '../github/pull-requests.js';
import type { CliArgs } from './args.js';
import { readingProgress } from './progress.js';
import type { RunDeps, SourceResult } from './run.js';

const LOCAL_HINT = 'or pass a folder to analyse local repositories: git-wrapped <path>';

function clockTime(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Never rejects, so a request started early cannot become an unhandled rejection when the run ends before it is read. */
function settle<T>(request: Promise<T>): Promise<Settled<T>> {
  return request.then(
    (value) => ({ ok: true, value }),
    (error: unknown) => ({ ok: false, error }),
  );
}

/** Returns undefined and logs a warning when the query failed for any reason but the rate limit. */
function optional<T>(what: string, outcome: Settled<T>, log: (line: string) => void): T | undefined {
  if (outcome.ok) return outcome.value;
  const { error } = outcome;
  if (error instanceof RateLimitError) throw error;
  log(`Warning: could not read your ${what}: ${error instanceof Error ? error.message : String(error)}`);
  return undefined;
}

export async function loadGithub(args: CliArgs, deps: RunDeps): Promise<SourceResult> {
  const { log, logError } = deps;
  const failed: SourceResult = { ok: false, exitCode: 1 };

  if (args.emails.length > 0) {
    log("Warning: --email only applies to local repositories; on GitHub your account's commits count.");
  }

  const status = await ghStatus(deps.exec);
  if (status === 'missing') {
    logError(
      'git-wrapped reads your GitHub activity through the GitHub CLI, but no gh command was found on your PATH. ' +
        `Install it from https://cli.github.com, ${LOCAL_HINT}`,
    );
    return failed;
  }
  if (status === 'logged-out') {
    logError(`git-wrapped: the GitHub CLI is not logged in. Run "gh auth login", ${LOCAL_HINT}`);
    return failed;
  }

  const client = createGhClient(deps.exec, { sleep: deps.sleep });
  const timeZone = args.timeZone ?? deps.timeZone;
  try {
    const viewer = await fetchViewer(client);
    log(`Reading GitHub activity of @${viewer.login} in ${args.year} (times in ${timeZone})`);

    // Started now and read at the end: their pages share the request slots with the commits instead of following them.
    const pullRequestsRead = settle(fetchPullRequestStats(client, args.year));
    const reviewsRead = settle(fetchReviewStats(client, args.year, viewer.login));

    const progress = readingProgress(log);
    const collected = await collectGithubCommits(
      client,
      viewer,
      { year: args.year, timeZone },
      progress.update,
    ).finally(progress.finish);
    if (collected.repoListTruncated) {
      log('Warning: you committed to more than 100 repositories in one month; some may be missing.');
    }
    const ssoOwners = new Set(collected.ssoOwners);
    for (const { repo, reason } of collected.skipped) {
      if (!ssoOwners.has(repo.split('/')[0]!)) log(`Warning: skipped ${repo}: ${reason}`);
    }
    for (const owner of collected.ssoOwners) {
      log(
        `Warning: skipped the repositories of ${owner}: the organization requires SSO authorization. ` +
          'Run "gh auth refresh" and authorize it.',
      );
    }
    if (collected.skipped.length > 0) {
      log(
        `Warning: ${collected.skipped.length} of ${collected.listedRepos} repositories could not be read; ` +
          'your story is based on the rest.',
      );
    }
    if (collected.ssoPartial) {
      log(
        `Warning: ${collected.ssoOwners.length > 0 ? 'other' : 'some'} organizations require SSO authorization ` +
          'and were left out. Run "gh auth refresh" and authorize them.',
      );
    }

    const { commits, uncounted } = await filterLargeCommitLines(client, collected.commits);
    if (uncounted > 0) {
      log(`Note: ${uncounted} very large ${uncounted === 1 ? 'commit is' : 'commits are'} left out of the line counts.`);
    }

    const pullRequests = optional('pull requests', await pullRequestsRead, log);
    const reviews = optional('reviews', await reviewsRead, log);

    return { ok: true, data: { commits, identities: [`@${viewer.login}`], pullRequests, reviews } };
  } catch (error) {
    if (error instanceof RateLimitError) {
      logError(`git-wrapped: GitHub's rate limit is used up. Try again after ${clockTime(error.resetAt)}.`);
      return failed;
    }
    if (error instanceof GhRequestError) {
      logError(`git-wrapped: GitHub request failed: ${error.message}`);
      return failed;
    }
    throw error;
  }
}
