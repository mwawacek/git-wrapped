import type { WrappedPayload } from '../../src/shared/types.js';

const YEAR = 2026;
const DAY_MS = 86_400_000;

/**
 * A believable year of 1,482 commits: weekdays busier than weekends, a 26-day run in March,
 * a quiet stretch in August and a few release spikes. Deterministic, so screenshots stay stable.
 */
function sampleDays(): number[] {
  const days: number[] = [];
  let seed = 7;
  const random = () => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed / 2_147_483_647;
  };
  for (let day = 0; day < 365; day++) {
    const date = new Date(Date.UTC(YEAR, 0, 1) + day * DAY_MS);
    const weekday = date.getUTCDay();
    const month = date.getUTCMonth();
    const inStreak = month === 2 && date.getUTCDate() >= 2 && date.getUTCDate() <= 24;
    const onBreak = month === 7 && date.getUTCDate() >= 3 && date.getUTCDate() <= 21;
    const weekend = weekday === 0 || weekday === 6;
    let value = 0;
    if (onBreak) value = 0;
    else if (inStreak) value = 4 + Math.floor(random() * 9);
    else if (random() < (weekend ? 0.3 : 0.72)) value = 1 + Math.floor(random() * (weekend ? 5 : 11));
    days.push(value);
  }
  // Release days.
  days[73] = 31;
  days[160] = 22;
  days[300] = 19;
  // Make it add up to the total on the intro card: trim or pad the quietest working days.
  const total = 1482;
  let diff = total - days.reduce((sum, value) => sum + value, 0);
  for (let day = 364; diff !== 0; day = (day + 364) % 365) {
    if (days[day]! === 0 || days[day]! >= 15) continue;
    const step = diff > 0 ? 1 : -1;
    if (days[day]! + step < 1) continue;
    days[day]! += step;
    diff -= step;
  }
  return days;
}

const dailyCommits = sampleDays();
const monthHistogram = new Array<number>(12).fill(0);
dailyCommits.forEach((value, day) => {
  monthHistogram[new Date(Date.UTC(YEAR, 0, 1) + day * DAY_MS).getUTCMonth()]! += value;
});

const hourHistogram = [12, 6, 3, 1, 0, 0, 0, 2, 18, 64, 98, 120, 71, 88, 132, 141, 119, 97, 60, 48, 66, 92, 118, 125];
const weekdayHistogram = [103, 263, 240, 314, 269, 219, 74];
/** Spreads the commits over weekday and hour in proportion to both histograms. */
const weekHourHistogram = weekdayHistogram.flatMap((dayCount) =>
  hourHistogram.map((hourCount) => Math.round((dayCount * hourCount) / 1482)),
);
const yearOffset = new Date(Date.UTC(YEAR, 0, 1)).getUTCDay();
const activeWeeks = new Set(dailyCommits.flatMap((value, day) => (value > 0 ? [Math.floor((yearOffset + day) / 7)] : []))).size;

/** Served at /api/wrapped by the Vite dev server only (`npm run dev:web`). */
export const samplePayload: WrappedPayload = {
  source: 'github',
  year: YEAR,
  identities: ['dev@example.com'],
  stats: {
    totalCommits: 1482,
    activeDays: 207,
    repoCount: 9,
    topRepos: [
      { name: 'invoice-engine', commits: 611 },
      { name: 'dotfiles', commits: 240 },
      { name: 'garden-sensors', commits: 188 },
    ],
    hourHistogram,
    peakHour: 15,
    weekdayHistogram,
    peakWeekday: 3,
    lateNightCommits: 22,
    fridayEveningCommits: 37,
    weekendCommits: 177,
    longestStreak: { days: 26, start: '2026-03-02', end: '2026-03-27' },
    longestBreak: { days: 20, start: '2026-08-03', end: '2026-08-22' },
    dailyCommits,
    monthHistogram,
    busiestDay: { date: '2026-03-15', commits: 31 },
    weekHourHistogram,
    typicalDay: { start: 580, end: 1100 },
    activeWeeks,
    yearWeeks: Math.ceil((yearOffset + 365) / 7),
    commitTypes: { feat: 377, fix: 402, refactor: 121, perf: 18, docs: 64, test: 77, chore: 140, other: 283 },
    commitSize: { median: 38, small: 402, large: 61, measured: 1470, largest: 1980 },
    // GitHub has no file lists, so no languages.
    languages: [],
    languageLines: 0,
    topFile: { path: 'src/billing/tax-rules.ts', changes: 143 },
    fixCount: 402,
    featCount: 377,
    fixRatio: 402 / 779,
    topWords: [
      { word: 'invoice', count: 88 },
      { word: 'migration', count: 41 },
      { word: 'flaky', count: 29 },
    ],
    mood: 'calm',
    linesAdded: 184_220,
    linesDeleted: 96_113,
    aiCommits: 118,
    aiShare: 118 / 1482,
    pullRequests: { opened: 164, merged: 151, mergedShare: 151 / 164, medianHoursToMerge: 6.5 },
    reviews: { total: 212, approvals: 148, changesRequested: 21, reviewedPullRequests: 119 },
  },
  commentary: {
    archetype: 'firefighter',
    title: 'The Firefighter',
    roast: 'More fixes than features, and a 26-day run in March. The 37 Friday-evening commits suggest the pager rarely slept either.',
    cardLines: {
      intro: '1,482 commits across 207 active days. Not bad at all.',
      calendar: 'March was the month you basically lived in your editor.',
      repos: 'You spread your effort over 9 repos.',
      hour: 'Your favourite commit hour was 3 PM.',
      streak: 'A 26-day streak. Weekends were optional.',
      rhythm: 'Office hours, mostly. Mostly.',
      types: 'More fixing than building, but only just.',
      friday: 'Read-only Fridays are a suggestion, apparently.',
      lines: 'You deleted almost half of what you wrote.',
      prs: 'Most of your pull requests were merged before lunch.',
      reviews: 'You approve far more often than you push back.',
    },
    source: 'rules',
  },
};
