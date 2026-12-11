import { describe, expect, it } from 'vitest';
import type { Commit } from '../shared/types.js';
import { makeStats } from './test-stats.js';
import { buildCloudPayload, buildLocalPayload } from './payload.js';

function makeCommit(i: number): Commit {
  return {
    hash: String(i), repo: '/r', authorEmail: 'a@b.c', authorDate: '2026-01-01T00:00:00+00:00',
    subject: `subject ${i}`, body: '', files: [],
  };
}

describe('buildCloudPayload', () => {
  it('contains no repo names, file paths or message words', () => {
    const json = JSON.stringify(buildCloudPayload(makeStats(), 2026));
    for (const secret of ['secret-client-shop', 'secret.ts', 'billing', 'acme', 'other']) {
      expect(json).not.toContain(secret);
    }
  });

  it('only has mood and the language category as strings and carries the numeric fields', () => {
    const payload = buildCloudPayload(makeStats(), 2026);
    const strings = Object.entries(payload).filter(([, v]) => typeof v === 'string');
    expect(Object.fromEntries(strings)).toEqual({ mood: 'frustrated', topLanguage: 'TypeScript' });
    expect(payload).toMatchObject({
      activeWeeks: 40, yearWeeks: 53, typicalDayStartMinute: 580, typicalDayEndMinute: 1100,
      commitTypeFeat: 20, commitTypeFix: 30, commitTypeRefactor: 12, commitTypePerf: 2,
      commitTypeDocs: 5, commitTypeTest: 4, commitTypeChore: 9, commitTypeOther: 38,
      medianCommitLines: 42, smallCommits: 30, largeCommits: 6, largestCommitLines: 1800,
      topLanguageShare: 0.7,
    });
    expect(payload).not.toHaveProperty('weekHourHistogram');
    expect(payload).not.toHaveProperty('languages');
    expect(payload).toMatchObject({
      year: 2026, totalCommits: 120, peakHour: 23, fixRatio: 0.6, aiShare: 0.08,
      longestStreakDays: 8, topFileChanges: 321, repoCount: 3, topRepoCommits: [70, 30],
      longestBreakDays: 12, busiestDayCommits: 9, monthHistogram: [10, 20, 30, 5, 5, 5, 5, 5, 5, 10, 10, 10],
    });
    expect(payload).not.toHaveProperty('dailyCommits');
  });

  it('leaves out the typical day, commit size and language when they are missing', () => {
    const payload = buildCloudPayload({ ...makeStats(), typicalDay: null, commitSize: null, languages: [], languageLines: 0 }, 2026);
    for (const key of ['typicalDayStartMinute', 'typicalDayEndMinute', 'medianCommitLines', 'topLanguage', 'topLanguageShare']) {
      expect(payload).not.toHaveProperty(key);
    }
  });

  it('falls back to 0 without a streak or top file', () => {
    const stats = { ...makeStats(), longestStreak: null, longestBreak: null, busiestDay: null, topFile: null };
    expect(buildCloudPayload(stats, 2026)).toMatchObject({
      longestStreakDays: 0, longestBreakDays: 0, busiestDayCommits: 0, topFileChanges: 0,
    });
  });
});

describe('buildCloudPayload pull request and review stats', () => {
  const pullRequests = { opened: 40, merged: 30, mergedShare: 0.75, medianHoursToMerge: 5.5 };
  const reviews = { total: 12, approvals: 7, changesRequested: 2, reviewedPullRequests: 9 };
  const keys = [
    'pullRequestsOpened', 'pullRequestsMerged', 'pullRequestsMergedShare', 'medianHoursToMerge',
    'reviews', 'reviewApprovals', 'reviewChangeRequests', 'reviewedPullRequests',
  ];

  it('adds exactly the extra keys when the blocks exist', () => {
    const base = Object.keys(buildCloudPayload(makeStats(), 2026));
    const payload = buildCloudPayload({ ...makeStats(), pullRequests, reviews }, 2026);
    expect(Object.keys(payload).filter((k) => !base.includes(k)).sort()).toEqual([...keys].sort());
    expect(payload).toMatchObject({
      pullRequestsOpened: 40, pullRequestsMerged: 30, pullRequestsMergedShare: 0.75, medianHoursToMerge: 5.5,
      reviews: 12, reviewApprovals: 7, reviewChangeRequests: 2, reviewedPullRequests: 9,
    });
  });

  it('has none of them without the blocks', () => {
    const payload = buildCloudPayload(makeStats(), 2026);
    for (const key of keys) expect(payload).not.toHaveProperty(key);
  });

  it('omits medianHoursToMerge when it is null', () => {
    const payload = buildCloudPayload(
      { ...makeStats(), pullRequests: { ...pullRequests, medianHoursToMerge: null } }, 2026,
    );
    expect(payload).not.toHaveProperty('medianHoursToMerge');
    expect(payload).toHaveProperty('pullRequestsOpened', 40);
  });
});

describe('buildLocalPayload', () => {
  it('contains the full stats', () => {
    const stats = makeStats();
    const payload = buildLocalPayload(stats, 2026, [makeCommit(0)]);
    expect(payload.stats).toEqual(stats);
    expect(payload.year).toBe(2026);
    expect(payload.sampleSubjects).toEqual(['subject 0']);
  });

  it('samples at most 50 subjects, evenly spread', () => {
    const commits = Array.from({ length: 500 }, (_, i) => makeCommit(i));
    const { sampleSubjects } = buildLocalPayload(makeStats(), 2026, commits);
    expect(sampleSubjects).toHaveLength(50);
    expect(sampleSubjects[0]).toBe('subject 0');
    expect(sampleSubjects[1]).toBe('subject 10');
    expect(sampleSubjects[49]).toBe('subject 490');
  });

  it('returns every subject for short lists', () => {
    const commits = Array.from({ length: 7 }, (_, i) => makeCommit(i));
    expect(buildLocalPayload(makeStats(), 2026, commits).sampleSubjects).toHaveLength(7);
  });
});
