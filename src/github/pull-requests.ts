import type { PullRequestStats, ReviewStats } from '../shared/types.js';
import { GhRequestError, type GhClient } from './gh-client.js';
import { yearBounds } from './timezone.js';

export interface PullRequestNode {
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  createdAt: string;
  mergedAt: string | null;
}

export interface ReviewNode {
  state: string;
  pullRequestId: string;
}

const HOUR_MS = 3_600_000;

function median(sorted: number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** `undefined` when the list is empty. */
export function summarizePullRequests(nodes: PullRequestNode[]): PullRequestStats | undefined {
  if (nodes.length === 0) return undefined;
  const hours = nodes
    .filter((node) => node.state === 'MERGED' && node.mergedAt !== null)
    .map((node) => (Date.parse(node.mergedAt!) - Date.parse(node.createdAt)) / HOUR_MS)
    .sort((a, b) => a - b);
  return {
    opened: nodes.length,
    merged: hours.length,
    mergedShare: hours.length / nodes.length,
    medianHoursToMerge: hours.length === 0 ? null : Math.round(median(hours) * 10) / 10,
  };
}

/** `undefined` when no review was submitted. Pending reviews are not counted. */
export function summarizeReviews(nodes: ReviewNode[]): ReviewStats | undefined {
  const submitted = nodes.filter((node) => node.state !== 'PENDING');
  if (submitted.length === 0) return undefined;
  return {
    total: submitted.length,
    approvals: submitted.filter((node) => node.state === 'APPROVED').length,
    changesRequested: submitted.filter((node) => node.state === 'CHANGES_REQUESTED').length,
    reviewedPullRequests: new Set(submitted.map((node) => node.pullRequestId)).size,
  };
}

interface Connection<N> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: (N | null)[] | null;
}

type Response<K extends string, N> = {
  viewer: { contributionsCollection: Record<K, Connection<N>> };
};

// additions and deletions are left out on purpose: they make a page take about 10 seconds.
const PULL_REQUESTS_QUERY = `query($from: DateTime!, $to: DateTime!, $cursor: String) {
  viewer {
    contributionsCollection(from: $from, to: $to) {
      pullRequestContributions(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { pullRequest { state createdAt mergedAt } }
      }
    }
  }
}`;

const REVIEWS_QUERY = `query($from: DateTime!, $to: DateTime!, $cursor: String) {
  viewer {
    contributionsCollection(from: $from, to: $to) {
      pullRequestReviewContributions(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { pullRequestReview { state } pullRequest { id author { login } } }
      }
    }
  }
}`;

async function fetchNodes<K extends string, N>(
  client: GhClient,
  query: string,
  field: K,
  year: number,
): Promise<N[]> {
  const { from, to } = yearBounds(year);
  const collected: N[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: Awaited<ReturnType<GhClient['graphql']>> = await client.graphql<Response<K, N>>(query, {
      from,
      to,
      cursor,
    });
    const data = result.data as Response<K, N> | null;
    if (!data) {
      throw new GhRequestError(result.errors[0]?.message || 'GitHub returned no data', 200, false);
    }
    const connection = data.viewer.contributionsCollection[field];
    for (const node of connection.nodes ?? []) if (node) collected.push(node);
    if (!connection.pageInfo.hasNextPage || !connection.pageInfo.endCursor) return collected;
    cursor = connection.pageInfo.endCursor;
  }
}

export async function fetchPullRequestStats(
  client: GhClient,
  year: number,
): Promise<PullRequestStats | undefined> {
  const nodes = await fetchNodes<'pullRequestContributions', { pullRequest: PullRequestNode | null }>(
    client,
    PULL_REQUESTS_QUERY,
    'pullRequestContributions',
    year,
  );
  return summarizePullRequests(nodes.flatMap((node) => (node.pullRequest ? [node.pullRequest] : [])));
}

/**
 * Reviews on pull requests of `viewerLogin` are left out: GitHub counts a comment on your own
 * pull request as a COMMENTED review. A pull request without an author (deleted account) counts.
 */
export async function fetchReviewStats(
  client: GhClient,
  year: number,
  viewerLogin: string,
): Promise<ReviewStats | undefined> {
  const nodes = await fetchNodes<
    'pullRequestReviewContributions',
    {
      pullRequestReview: { state: string } | null;
      pullRequest: { id: string; author: { login: string } | null } | null;
    }
  >(client, REVIEWS_QUERY, 'pullRequestReviewContributions', year);
  return summarizeReviews(
    nodes.flatMap((node) =>
      node.pullRequestReview && node.pullRequest && node.pullRequest.author?.login !== viewerLogin
        ? [{ state: node.pullRequestReview.state, pullRequestId: node.pullRequest.id }]
        : [],
    ),
  );
}
