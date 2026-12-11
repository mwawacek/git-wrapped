import { describe, expect, it } from 'vitest';
import type { CardId, WrappedStats } from '../shared/types.js';
import { ARCHETYPE_TITLES, archetypeReason, matchingArchetypes, pickArchetype, rulesCommentary } from './rules.js';

const CARD_IDS: CardId[] = [
  'intro', 'calendar', 'repos', 'hour', 'rhythm', 'streak', 'file', 'languages', 'types',
  'words', 'friday', 'lines', 'ai',
];

function makeStats(overrides: Partial<WrappedStats> = {}): WrappedStats {
  return {
    totalCommits: 1000,
    activeDays: 120,
    repoCount: 4,
    topRepos: [{ name: 'secret-repo', commits: 500 }],
    hourHistogram: new Array(24).fill(0),
    peakHour: 14,
    weekdayHistogram: new Array(7).fill(0),
    peakWeekday: 2,
    lateNightCommits: 0,
    fridayEveningCommits: 0,
    weekendCommits: 0,
    longestStreak: { days: 3, start: '2026-01-01', end: '2026-01-03' },
    longestBreak: { days: 12, start: '2026-08-03', end: '2026-08-14' },
    dailyCommits: Array.from({ length: 365 }, (_, i) => i % 3),
    monthHistogram: [10, 20, 30, 5, 5, 5, 5, 5, 5, 10, 10, 10],
    busiestDay: { date: '2026-03-12', commits: 9 },
    weekHourHistogram: Array.from({ length: 168 }, (_, i) => i % 24),
    typicalDay: { start: 580, end: 1100 },
    activeWeeks: 40,
    yearWeeks: 53,
    commitTypes: { feat: 20, fix: 30, refactor: 12, perf: 2, docs: 5, test: 4, chore: 9, other: 38 },
    commitSize: { median: 42, small: 30, large: 6, measured: 110, largest: 1800 },
    languages: [{ name: 'TypeScript', lines: 4200 }, { name: 'CSS', lines: 900 }, { name: 'Markdown', lines: 400 }],
    languageLines: 6000,
    topFile: { path: 'src/secret/file.ts', changes: 42 },
    fixCount: 5,
    featCount: 50,
    fixRatio: 5 / 55,
    topWords: [{ word: 'zebrafish', count: 9 }],
    mood: 'calm',
    linesAdded: 12345,
    linesDeleted: 6789,
    aiCommits: 0,
    aiShare: 0,
    ...overrides,
  };
}

describe('pickArchetype', () => {
  it.each([
    ['ai-whisperer', { aiCommits: 300, aiShare: 0.3 }],
    ['firefighter', { fixCount: 60, featCount: 40, fixRatio: 0.6 }],
    ['night-owl', { lateNightCommits: 150 }],
    ['night-owl', { peakHour: 23 }],
    ['night-owl', { peakHour: 3 }],
    ['weekend-warrior', { weekendCommits: 300 }],
    ['streaker', { longestStreak: { days: 14, start: 'a', end: 'b' } }],
    ['friday-deployer', { fridayEveningCommits: 10 }],
    ['steady-builder', {}],
  ] as const)('%s', (id, overrides) => {
    expect(pickArchetype(makeStats(overrides))).toBe(id);
  });

  it('prefers the earlier row when several match', () => {
    const stats = makeStats({
      fixCount: 60, featCount: 40, fixRatio: 0.6, lateNightCommits: 500,
    });
    expect(pickArchetype(stats)).toBe('firefighter');
  });

  it('requires at least 10 fixes for firefighter', () => {
    expect(pickArchetype(makeStats({ fixCount: 5, featCount: 0, fixRatio: 1 }))).toBe('steady-builder');
  });

  it('handles zero commits without dividing by zero', () => {
    const stats = makeStats({
      totalCommits: 0, activeDays: 0, repoCount: 0, longestStreak: null, topFile: null,
      topWords: [], fixCount: 0, featCount: 0, fixRatio: 0, aiShare: 0,
    });
    expect(pickArchetype(stats)).toBe('steady-builder');
  });
});

describe('matchingArchetypes', () => {
  it('lists every matching archetype, strongest first', () => {
    expect(matchingArchetypes(makeStats({ lateNightCommits: 500, weekendCommits: 400, fridayEveningCommits: 12 })))
      .toEqual(['night-owl', 'weekend-warrior', 'friday-deployer']);
  });

  it('falls back to the steady builder alone', () => {
    expect(matchingArchetypes(makeStats())).toEqual(['steady-builder']);
  });
});

describe('archetypeReason', () => {
  it.each([
    ['ai-whisperer', { aiCommits: 300, aiShare: 0.3 }, '30% of your commits credit an AI assistant.'],
    ['firefighter', { fixCount: 60, featCount: 40 }, '60 fixes against 40 features.'],
    ['night-owl', { peakHour: 23 }, 'Your busiest hour was 11 PM.'],
    ['night-owl', { lateNightCommits: 150 }, '15% of your commits landed between midnight and 5 AM.'],
    ['weekend-warrior', { weekendCommits: 4 }, 'under 1% of your commits landed on a weekend.'],
    ['streaker', { longestStreak: { days: 14, start: 'a', end: 'b' } }, '14 days in a row with at least one commit.'],
    ['streaker', { longestStreak: null }, '0 days in a row with at least one commit.'],
    ['friday-deployer', { fridayEveningCommits: 1 }, '1 commit on a Friday after 5 PM.'],
    ['steady-builder', {}, '120 active days, about 8.3 commits on each.'],
    ['steady-builder', { totalCommits: 0, activeDays: 0 }, '0 active days, about 0 commits on each.'],
  ] as const)('backs up %s with numbers', (id, overrides, text) => {
    expect(archetypeReason(id, makeStats(overrides))).toBe(text);
  });
});

describe('rulesCommentary', () => {
  it('returns title, roast, rules source and a line for every card', () => {
    const c = rulesCommentary(makeStats({ fridayEveningCommits: 12 }));
    expect(c.archetype).toBe('friday-deployer');
    expect(c.title).toBe(ARCHETYPE_TITLES['friday-deployer']);
    expect(c.roast.length).toBeGreaterThan(0);
    expect(c.source).toBe('rules');
    for (const id of CARD_IDS) expect(c.cardLines[id]?.length).toBeGreaterThan(0);
  });

  const variants: [string, Partial<WrappedStats>][] = [
    ['typical', {}],
    ['singulars', {
      totalCommits: 1, activeDays: 1, repoCount: 1, fixCount: 1, featCount: 1,
      fixRatio: 0.5, linesAdded: 1, linesDeleted: 1, aiCommits: 1, aiShare: 1,
      fridayEveningCommits: 1, longestStreak: { days: 1, start: 'a', end: 'a' },
    }],
    ['empty', {
      totalCommits: 0, activeDays: 0, repoCount: 0, longestStreak: null, topFile: null,
      topWords: [], fixCount: 0, featCount: 0, fixRatio: 0, linesAdded: 0,
      linesDeleted: 0, aiCommits: 0, aiShare: 0, peakHour: 0,
    }],
  ];

  it.each(variants)('has clean text for %s stats', (_n, overrides) => {
    const c = rulesCommentary(makeStats(overrides));
    const all = [c.title, c.roast, ...Object.values(c.cardLines)].join('\n');
    expect(all).not.toMatch(/undefined|NaN|Infinity/);
    expect(all).not.toMatch(/\b0-day\b/);
    expect(all).not.toMatch(/\b1 (commits|days|repos|lines)\b/);
  });

  it('never leaks repo names, file paths or words', () => {
    const c = rulesCommentary(makeStats());
    const all = Object.values(c.cardLines).join('\n');
    expect(all).not.toContain('secret');
    expect(all).not.toContain('file.ts');
    expect(all).not.toContain('zebrafish');
  });

  it('formats numbers and hours in English style', () => {
    const c = rulesCommentary(makeStats({ totalCommits: 12345, peakHour: 23 }));
    expect(c.cardLines.intro).toContain('12,345');
    expect(c.cardLines.hour).toContain('11 PM');
    expect(rulesCommentary(makeStats({ peakHour: 0 })).cardLines.hour).toContain('12 AM');
    expect(rulesCommentary(makeStats({ peakHour: 12 })).cardLines.hour).toContain('12 PM');
  });

  it('uses US spelling', () => {
    const lines = [makeStats(), makeStats({ totalCommits: 0, topWords: [] })]
      .flatMap((stats) => Object.values(rulesCommentary(stats).cardLines));
    expect(lines.join('\n')).not.toMatch(/favour/i);
  });

  it('writes the pull request and review lines only when the blocks exist', () => {
    const c = rulesCommentary(makeStats({
      pullRequests: { opened: 40, merged: 30, mergedShare: 0.75, medianHoursToMerge: 5.5 },
      reviews: { total: 12, approvals: 7, changesRequested: 2, reviewedPullRequests: 9 },
    }));
    expect(c.cardLines.prs).toBe('40 pull requests opened, 30 of them merged.');
    expect(c.cardLines.reviews).toBe("12 reviews on other people's pull requests.");
    const one = rulesCommentary(makeStats({
      reviews: { total: 1, approvals: 1, changesRequested: 0, reviewedPullRequests: 1 },
    }));
    expect(one.cardLines.reviews).toBe("1 review on other people's pull requests.");
    const plain = rulesCommentary(makeStats());
    expect(plain.cardLines.prs).toBeUndefined();
    expect(plain.cardLines.reviews).toBeUndefined();
  });

  it('names the share of active days and the peak month on the calendar card', () => {
    expect(rulesCommentary(makeStats()).cardLines.calendar).toBe('You committed on 120 days out of 365. March was the peak.');
    expect(rulesCommentary(makeStats({ busiestDay: null })).cardLines.calendar).toBe('A quiet calendar this year.');
  });

  it('describes the typical day, the leading commit type and the main language', () => {
    const c = rulesCommentary(makeStats());
    expect(c.cardLines.rhythm).toBe('A typical day ran from 9:40 AM to 6:20 PM, in 40 of 53 weeks.');
    expect(c.cardLines.types).toBe('30 fixes made up the biggest share of your typed commits.');
    expect(c.cardLines.languages).toBe('TypeScript took 70% of the lines you changed.');
  });

  it('has fallbacks for no typical day and no typed commits, and no language line without languages', () => {
    const c = rulesCommentary(makeStats({
      typicalDay: null,
      languages: [],
      commitTypes: { feat: 0, fix: 0, refactor: 0, perf: 0, docs: 0, test: 0, chore: 0, other: 9 },
    }));
    expect(c.cardLines.rhythm).toBe('Too few days to call any of them typical.');
    expect(c.cardLines.types).toBe('Your commit messages skipped the type prefixes. Bold.');
    expect(c.cardLines.languages).toBeUndefined();
  });

  it('phrases the AI card as a lower bound', () => {
    const c = rulesCommentary(makeStats({ aiCommits: 7, aiShare: 0.007 }));
    expect(c.cardLines.ai).toMatch(/at least/i);
  });
});
