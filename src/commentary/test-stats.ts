import type { WrappedStats } from '../shared/types.js';

/** Shared fixture for commentary tests. */
export function makeStats(): WrappedStats {
  return {
    totalCommits: 120,
    activeDays: 40,
    repoCount: 3,
    topRepos: [{ name: 'secret-client-shop', commits: 70 }, { name: 'other', commits: 30 }],
    hourHistogram: Array.from({ length: 24 }, (_, i) => i),
    peakHour: 23,
    weekdayHistogram: [1, 2, 3, 4, 5, 6, 7],
    peakWeekday: 5,
    lateNightCommits: 12,
    fridayEveningCommits: 4,
    weekendCommits: 9,
    longestStreak: { days: 8, start: '2026-02-01', end: '2026-02-08' },
    longestBreak: { days: 12, start: '2026-08-03', end: '2026-08-14' },
    dailyCommits: Array.from({ length: 365 }, (_, i) => i % 3),
    monthHistogram: [10, 20, 30, 5, 5, 5, 5, 5, 5, 10, 10, 10],
    busiestDay: { date: '2026-03-12', commits: 9 },
    topFile: { path: 'src/billing/secret.ts', changes: 321 },
    fixCount: 30,
    featCount: 20,
    fixRatio: 0.6,
    topWords: [{ word: 'acme', count: 9 }],
    mood: 'frustrated',
    linesAdded: 5000,
    linesDeleted: 2000,
    aiCommits: 10,
    aiShare: 0.08,
  };
}
