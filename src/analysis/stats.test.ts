import { afterEach, describe, expect, it } from 'vitest';
import type { Commit } from '../shared/types.js';
import { computeStats } from './stats.js';

const compute = (commits: Commit[]) => computeStats(commits, 2026);

let n = 0;
function commit(authorDate: string, extra: Partial<Commit> = {}): Commit {
  n += 1;
  return {
    hash: `h${n}`,
    repo: '/work/alpha',
    authorEmail: 'a@b.c',
    authorDate,
    subject: 'chore: x',
    body: '',
    files: [],
    ...extra,
  };
}
const day = (d: string, time = '12:00:00') => commit(`2026-${d}T${time}+01:00`);

const originalTz = process.env.TZ;
afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe('computeStats', () => {
  it('counts lineTotals of commits without a file list', () => {
    const stats = compute([
      commit('2026-03-02T12:00:00+01:00', { files: [], lineTotals: { added: 10, deleted: 4 } }),
      commit('2026-03-02T13:00:00+01:00', { files: [{ path: 'a.ts', added: 3, deleted: 1 }] }),
    ]);
    expect(stats.linesAdded).toBe(13);
    expect(stats.linesDeleted).toBe(5);
    expect(stats.topFile).toEqual({ path: 'a.ts', changes: 1 });
  });

  it('names an owner/name repo by its name', () => {
    const stats = compute([commit('2026-03-02T12:00:00+01:00', { repo: 'acme/shop' })]);
    expect(stats.topRepos).toEqual([{ name: 'shop', commits: 1 }]);
  });

  it('counts commits, repos and active days', () => {
    const s = compute([
      day('03-02'),
      day('03-02', '15:00:00'),
      day('03-03', '10:00:00', ),
      commit('2026-03-04T10:00:00+01:00', { repo: '/work/beta' }),
    ]);
    expect(s.totalCommits).toBe(4);
    expect(s.repoCount).toBe(2);
    expect(s.activeDays).toBe(3);
  });

  it('ranks top repos by commits, ties alphabetical, max 3', () => {
    const mk = (repo: string, count: number) =>
      Array.from({ length: count }, () => commit('2026-03-02T10:00:00+01:00', { repo }));
    const s = compute([
      ...mk('/x/zeta', 2),
      ...mk('/x/beta', 2),
      ...mk('/x/alpha', 5),
      ...mk('/x/omega', 1),
    ]);
    expect(s.topRepos).toEqual([
      { name: 'alpha', commits: 5 },
      { name: 'beta', commits: 2 },
      { name: 'zeta', commits: 2 },
    ]);
  });

  it('uses the commit local hour regardless of TZ', () => {
    process.env.TZ = 'America/Los_Angeles';
    const s = compute([commit('2026-03-06T23:14:00+01:00')]);
    expect(s.hourHistogram).toHaveLength(24);
    expect(s.hourHistogram[23]).toBe(1);
    expect(s.peakHour).toBe(23);
  });

  it('breaks peak ties towards the lower hour and weekday', () => {
    const s = compute([
      commit('2026-03-02T10:00:00+01:00'), // Monday
      commit('2026-03-03T08:00:00+01:00'), // Tuesday
    ]);
    expect(s.peakHour).toBe(8);
    expect(s.peakWeekday).toBe(1);
  });

  it('computes weekday histogram, peak weekday and weekend commits', () => {
    const s = compute([
      commit('2026-03-07T10:00:00+01:00'), // Saturday
      commit('2026-03-08T10:00:00+01:00'), // Sunday
      commit('2026-03-08T11:00:00+01:00'), // Sunday
      commit('2026-03-09T10:00:00+01:00'), // Monday
    ]);
    expect(s.weekdayHistogram).toEqual([2, 1, 0, 0, 0, 0, 1]);
    expect(s.peakWeekday).toBe(0);
    expect(s.weekendCommits).toBe(3);
  });

  it('counts late-night commits from 00:00 to 04:59', () => {
    const s = compute([
      commit('2026-03-02T00:00:00+01:00'),
      commit('2026-03-02T04:59:00+01:00'),
      commit('2026-03-02T05:00:00+01:00'),
    ]);
    expect(s.lateNightCommits).toBe(2);
  });

  it('counts Friday evening commits from 17:00', () => {
    const s = compute([
      commit('2026-03-06T17:00:00+01:00'), // Friday
      commit('2026-03-06T16:59:00+01:00'),
      commit('2026-03-07T18:00:00+01:00'), // Saturday
    ]);
    expect(s.fridayEveningCommits).toBe(1);
  });

  it('finds the longest streak', () => {
    const s = compute([day('03-01'), day('03-02'), day('03-02', '18:00:00'), day('03-03'), day('03-05')]);
    expect(s.longestStreak).toEqual({ days: 3, start: '2026-03-01', end: '2026-03-03' });
  });

  it('handles a streak across a month boundary and a single commit', () => {
    expect(compute([day('02-28'), day('03-01')]).longestStreak).toEqual({
      days: 2,
      start: '2026-02-28',
      end: '2026-03-01',
    });
    expect(compute([day('03-01')]).longestStreak).toEqual({
      days: 1,
      start: '2026-03-01',
      end: '2026-03-01',
    });
  });

  it('finds the top file by commits and ignores uncounted files', () => {
    const f = (path: string) => ({ path, added: 1, deleted: 0 });
    const s = compute([
      day('03-01'),
      ...[1, 2, 3].map((i) => day(`03-0${i}`)).map((c) => ({
        ...c,
        files: [f('package-lock.json'), f('src/a.ts')],
      })),
      { ...day('03-04'), files: [f('src/a.ts'), f('src/b.ts')] },
      { ...day('03-05'), files: [f('src/b.ts')] },
      { ...day('03-06'), repo: '/work/beta', files: [f('src/b.ts')] },
    ]);
    expect(s.topFile).toEqual({ path: 'src/a.ts', changes: 4 });
  });

  it('keys top file by repo and path', () => {
    const f = { path: 'src/a.ts', added: 1, deleted: 0 };
    const s = compute([
      { ...day('03-01'), repo: '/work/a', files: [f] },
      { ...day('03-02'), repo: '/work/b', files: [f] },
    ]);
    expect(s.topFile).toEqual({ path: 'src/a.ts', changes: 1 });
  });

  it('returns null topFile when only uncounted files were touched', () => {
    const s = compute([
      { ...day('03-01'), files: [{ path: 'yarn.lock', added: 5, deleted: 5 }] },
    ]);
    expect(s.topFile).toBeNull();
  });

  it('excludes uncounted files from line totals', () => {
    const s = compute([
      {
        ...day('03-01'),
        files: [
          { path: 'src/a.ts', added: 10, deleted: 2 },
          { path: 'package-lock.json', added: 1000, deleted: 500 },
        ],
      },
    ]);
    expect(s.linesAdded).toBe(10);
    expect(s.linesDeleted).toBe(2);
  });

  it('counts fixes, features and the fix ratio', () => {
    const s = compute([
      { ...day('03-01'), subject: 'fix: a' },
      { ...day('03-02'), subject: 'fix: b' },
      { ...day('03-03'), subject: 'fix: c' },
      { ...day('03-04'), subject: 'feat: d' },
      { ...day('03-05'), subject: 'chore: e' },
    ]);
    expect(s.fixCount).toBe(3);
    expect(s.featCount).toBe(1);
    expect(s.fixRatio).toBe(0.75);
  });

  it('gives a zero fix ratio when there are no fixes or features', () => {
    expect(compute([day('03-01')]).fixRatio).toBe(0);
  });

  it('counts AI-assisted commits and their share', () => {
    const s = compute([
      { ...day('03-01'), body: 'Co-Authored-By: Claude <noreply@anthropic.com>' },
      day('03-02'),
      day('03-03'),
      day('03-04'),
    ]);
    expect(s.aiCommits).toBe(1);
    expect(s.aiShare).toBe(0.25);
  });

  it('reports top words (max 5)', () => {
    const s = compute([
      { ...day('03-01'), subject: 'update database schema' },
      { ...day('03-02'), subject: 'update database queries' },
    ]);
    expect(s.topWords.length).toBeGreaterThan(0);
    expect(s.topWords.length).toBeLessThanOrEqual(5);
  });

  it('counts commits per day of the year and per month', () => {
    const s = compute([day('01-01'), day('01-01', '18:00:00'), day('03-02'), day('12-31', '23:59:00')]);
    expect(s.dailyCommits).toHaveLength(365);
    expect(s.dailyCommits[0]).toBe(2);
    expect(s.dailyCommits[31 + 28 + 1]).toBe(1);
    expect(s.dailyCommits[364]).toBe(1);
    expect(s.monthHistogram).toEqual([2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });

  it('sizes the days for a leap year and leaves commits of other years out of them', () => {
    const s = computeStats([commit('2028-02-29T10:00:00+01:00'), commit('2027-12-31T23:30:00-05:00')], 2028);
    expect(s.dailyCommits).toHaveLength(366);
    expect(s.dailyCommits[59]).toBe(1);
    expect(s.dailyCommits.reduce((a, b) => a + b, 0)).toBe(1);
    expect(s.monthHistogram[1]).toBe(1);
    expect(s.totalCommits).toBe(2);
  });

  it('finds the busiest day, ties towards the earliest', () => {
    expect(compute([day('05-04'), day('05-04'), day('02-01'), day('02-01'), day('03-01')]).busiestDay)
      .toEqual({ date: '2026-02-01', commits: 2 });
  });

  it('finds the longest break between two active days', () => {
    const s = compute([day('03-01'), day('03-03'), day('03-10'), day('03-11')]);
    expect(s.longestBreak).toEqual({ days: 6, start: '2026-03-04', end: '2026-03-09' });
  });

  it('has no break without a gap', () => {
    expect(compute([day('03-01')]).longestBreak).toBeNull();
    expect(compute([day('03-01'), day('03-02')]).longestBreak).toBeNull();
  });

  it('returns zeros for empty input', () => {
    expect(compute([])).toEqual({
      totalCommits: 0,
      activeDays: 0,
      repoCount: 0,
      topRepos: [],
      hourHistogram: new Array(24).fill(0),
      peakHour: 0,
      weekdayHistogram: new Array(7).fill(0),
      peakWeekday: 0,
      lateNightCommits: 0,
      fridayEveningCommits: 0,
      weekendCommits: 0,
      longestStreak: null,
      longestBreak: null,
      dailyCommits: new Array(365).fill(0),
      monthHistogram: new Array(12).fill(0),
      busiestDay: null,
      topFile: null,
      fixCount: 0,
      featCount: 0,
      fixRatio: 0,
      topWords: [],
      mood: 'calm',
      linesAdded: 0,
      linesDeleted: 0,
      aiCommits: 0,
      aiShare: 0,
    });
  });
});
