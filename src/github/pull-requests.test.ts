import { describe, expect, it } from 'vitest';
import { GhRequestError, type GhClient, type GraphqlResult } from './gh-client.js';
import {
  fetchPullRequestStats,
  fetchReviewStats,
  summarizePullRequests,
  summarizeReviews,
  type PullRequestNode,
} from './pull-requests.js';

const HOUR = 3_600_000;
const created = '2025-03-01T00:00:00Z';

function merged(hours: number): PullRequestNode {
  return {
    state: 'MERGED',
    createdAt: created,
    mergedAt: new Date(Date.parse(created) + hours * HOUR).toISOString(),
  };
}

describe('summarizePullRequests', () => {
  it('returns undefined for an empty list', () => {
    expect(summarizePullRequests([])).toBeUndefined();
  });

  it('counts merged pull requests and takes the median of an odd count', () => {
    const open: PullRequestNode = { state: 'OPEN', createdAt: created, mergedAt: null };
    expect(summarizePullRequests([merged(2), merged(4), merged(30), open])).toEqual({
      opened: 4,
      merged: 3,
      mergedShare: 0.75,
      medianHoursToMerge: 4,
    });
  });

  it('averages the two middle values and rounds to one decimal', () => {
    expect(summarizePullRequests([merged(1), merged(2.5)])?.medianHoursToMerge).toBe(1.8);
  });

  it('reports null without merged pull requests', () => {
    expect(
      summarizePullRequests([
        { state: 'OPEN', createdAt: created, mergedAt: null },
        { state: 'CLOSED', createdAt: created, mergedAt: null },
      ]),
    ).toEqual({ opened: 2, merged: 0, mergedShare: 0, medianHoursToMerge: null });
  });
});

describe('summarizeReviews', () => {
  it('counts states and distinct pull requests, ignoring pending reviews', () => {
    expect(
      summarizeReviews([
        { state: 'APPROVED', pullRequestId: 'a' },
        { state: 'APPROVED', pullRequestId: 'b' },
        { state: 'CHANGES_REQUESTED', pullRequestId: 'c' },
        { state: 'COMMENTED', pullRequestId: 'd' },
        { state: 'COMMENTED', pullRequestId: 'a' },
        { state: 'PENDING', pullRequestId: 'e' },
      ]),
    ).toEqual({ total: 5, approvals: 2, changesRequested: 1, reviewedPullRequests: 4 });
  });

  it('returns undefined for an empty or pending-only list', () => {
    expect(summarizeReviews([])).toBeUndefined();
    expect(summarizeReviews([{ state: 'PENDING', pullRequestId: 'a' }])).toBeUndefined();
  });
});

function fakeClient(results: GraphqlResult<unknown>[]): { client: GhClient; calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = [];
  const client: GhClient = {
    async graphql<T>(_query: string, variables: Record<string, unknown> = {}) {
      calls.push(variables);
      const next = results.shift();
      if (!next) throw new Error('unexpected graphql call');
      return next as GraphqlResult<T>;
    },
    async rest() {
      throw new Error('unexpected rest call');
    },
  };
  return { client, calls };
}

function page(
  field: string,
  nodes: unknown[],
  next: string | null,
): GraphqlResult<unknown> {
  return {
    data: {
      viewer: {
        contributionsCollection: {
          [field]: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes },
        },
      },
    },
    errors: [],
    ssoPartial: false,
  };
}

const prNode = (hours: number) => ({ pullRequest: merged(hours) });

describe('fetchPullRequestStats', () => {
  it('follows pages, skips null nodes and uses the year bounds', async () => {
    const { client, calls } = fakeClient([
      page('pullRequestContributions', [prNode(2), null, { pullRequest: null }], 'c1'),
      page('pullRequestContributions', [prNode(4)], null),
    ]);
    expect(await fetchPullRequestStats(client, 2025)).toEqual({
      opened: 2,
      merged: 2,
      mergedShare: 1,
      medianHoursToMerge: 3,
    });
    expect(calls).toEqual([
      { from: '2025-01-01T00:00:00Z', to: '2025-12-31T23:59:59Z', cursor: null },
      { from: '2025-01-01T00:00:00Z', to: '2025-12-31T23:59:59Z', cursor: 'c1' },
    ]);
  });
});

describe('fetchReviewStats', () => {
  it('summarizes reviews and skips incomplete nodes', async () => {
    const { client } = fakeClient([
      page(
        'pullRequestReviewContributions',
        [
          { pullRequestReview: { state: 'APPROVED' }, pullRequest: { id: 'a', author: { login: 'other' } } },
          { pullRequestReview: null, pullRequest: { id: 'b', author: { login: 'other' } } },
          { pullRequestReview: { state: 'COMMENTED' }, pullRequest: null },
          null,
        ],
        null,
      ),
    ]);
    expect(await fetchReviewStats(client, 2025, 'me')).toEqual({
      total: 1,
      approvals: 1,
      changesRequested: 0,
      reviewedPullRequests: 1,
    });
  });

  it('skips reviews on pull requests of the viewer and keeps those without an author', async () => {
    const { client } = fakeClient([
      page(
        'pullRequestReviewContributions',
        [
          { pullRequestReview: { state: 'COMMENTED' }, pullRequest: { id: 'own', author: { login: 'me' } } },
          { pullRequestReview: { state: 'APPROVED' }, pullRequest: { id: 'theirs', author: { login: 'other' } } },
          { pullRequestReview: { state: 'CHANGES_REQUESTED' }, pullRequest: { id: 'ghost', author: null } },
        ],
        null,
      ),
    ]);
    expect(await fetchReviewStats(client, 2025, 'me')).toEqual({
      total: 2,
      approvals: 1,
      changesRequested: 1,
      reviewedPullRequests: 2,
    });
  });

  it('rejects with the first error message when data is null', async () => {
    const { client } = fakeClient([
      { data: null, errors: [{ message: 'Boom', saml: false }], ssoPartial: false },
    ]);
    const failure = fetchReviewStats(client, 2025, 'me');
    await expect(failure).rejects.toBeInstanceOf(GhRequestError);
    await expect(failure).rejects.toThrow('Boom');
  });
});
