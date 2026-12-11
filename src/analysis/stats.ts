import type { Commit, WrappedStats } from '../shared/types.js';
import { isCountedFile } from './file-filter.js';
import { classifyMessage, detectMood, isAiAssisted, topWords } from './messages.js';

const DAY_MS = 86_400_000;

/** Index of the largest value; ties resolve to the lowest index. */
function argMax(values: number[]): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i]! > values[best]!) best = i;
  }
  return best;
}

function repoName(repo: string): string {
  const segments = repo.replaceAll('\\', '/').split('/').filter(Boolean);
  return segments.at(-1) ?? repo;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function dateFromDayNumber(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function longestStreak(dates: Set<string>): WrappedStats['longestStreak'] {
  const days = [...dates].map(dayNumber).sort((a, b) => a - b);
  if (days.length === 0) return null;
  let best = { length: 0, start: 0, end: 0 };
  let start = days[0]!;
  for (let i = 0; i < days.length; i++) {
    const isLast = i === days.length - 1;
    if (isLast || days[i + 1]! !== days[i]! + 1) {
      const length = days[i]! - start + 1;
      if (length > best.length) best = { length, start, end: days[i]! };
      if (!isLast) start = days[i + 1]!;
    }
  }
  return { days: best.length, start: dateFromDayNumber(best.start), end: dateFromDayNumber(best.end) };
}

/** Longest run of days without a commit that lies between two active days. */
function longestBreak(dates: Set<string>): WrappedStats['longestBreak'] {
  const days = [...dates].map(dayNumber).sort((a, b) => a - b);
  let best: { length: number; start: number } | null = null;
  for (let i = 1; i < days.length; i++) {
    const length = days[i]! - days[i - 1]! - 1;
    if (length > 0 && (best === null || length > best.length)) best = { length, start: days[i - 1]! + 1 };
  }
  if (best === null) return null;
  return {
    days: best.length,
    start: dateFromDayNumber(best.start),
    end: dateFromDayNumber(best.start + best.length - 1),
  };
}

function daysInYear(year: number): number {
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS;
}

/**
 * Aggregates commits into wrapped statistics. Times are the wall-clock times in `authorDate`.
 * `year` sizes the per-day counts; commits dated outside it count everywhere else.
 */
export function computeStats(commits: Commit[], year: number): WrappedStats {
  const hourHistogram = new Array<number>(24).fill(0);
  const weekdayHistogram = new Array<number>(7).fill(0);
  const dates = new Set<string>();
  const dailyCommits = new Array<number>(daysInYear(year)).fill(0);
  const monthHistogram = new Array<number>(12).fill(0);
  const firstDay = Date.UTC(year, 0, 1) / DAY_MS;
  const repoCommits = new Map<string, number>();
  const fileChanges = new Map<string, { path: string; changes: number }>();
  let lateNightCommits = 0;
  let fridayEveningCommits = 0;
  let weekendCommits = 0;
  let fixCount = 0;
  let featCount = 0;
  let linesAdded = 0;
  let linesDeleted = 0;
  let aiCommits = 0;

  for (const commit of commits) {
    const local = commit.authorDate.slice(0, 19);
    const date = local.slice(0, 10);
    const hour = Number(local.slice(11, 13));
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();

    dates.add(date);
    const dayOfYear = dayNumber(date) - firstDay;
    if (dayOfYear >= 0 && dayOfYear < dailyCommits.length) {
      dailyCommits[dayOfYear]!++;
      monthHistogram[Number(date.slice(5, 7)) - 1]!++;
    }
    hourHistogram[hour]!++;
    weekdayHistogram[weekday]!++;
    if (hour < 5) lateNightCommits++;
    if (weekday === 5 && hour >= 17) fridayEveningCommits++;
    if (weekday === 0 || weekday === 6) weekendCommits++;

    repoCommits.set(commit.repo, (repoCommits.get(commit.repo) ?? 0) + 1);

    const kind = classifyMessage(commit.subject);
    if (kind === 'fix') fixCount++;
    else if (kind === 'feat') featCount++;
    if (isAiAssisted(commit.body)) aiCommits++;

    linesAdded += commit.lineTotals?.added ?? 0;
    linesDeleted += commit.lineTotals?.deleted ?? 0;
    const touched = new Set<string>();
    for (const file of commit.files) {
      if (!isCountedFile(file.path)) continue;
      linesAdded += file.added;
      linesDeleted += file.deleted;
      touched.add(file.path);
    }
    for (const path of touched) {
      const key = `${commit.repo}\0${path}`;
      const entry = fileChanges.get(key) ?? { path, changes: 0 };
      entry.changes++;
      fileChanges.set(key, entry);
    }
  }

  const topRepos = [...repoCommits]
    .map(([repo, count]) => ({ name: repoName(repo), commits: count }))
    .sort((a, b) => b.commits - a.commits || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, 3);

  let topFile: WrappedStats['topFile'] = null;
  for (const entry of fileChanges.values()) {
    if (
      topFile === null ||
      entry.changes > topFile.changes ||
      (entry.changes === topFile.changes && entry.path < topFile.path)
    ) {
      topFile = { path: entry.path, changes: entry.changes };
    }
  }

  let busiestDay: WrappedStats['busiestDay'] = null;
  const busiestIndex = argMax(dailyCommits);
  if (dailyCommits[busiestIndex]! > 0) {
    busiestDay = { date: dateFromDayNumber(firstDay + busiestIndex), commits: dailyCommits[busiestIndex]! };
  }

  const subjects = commits.map((c) => c.subject);
  const total = commits.length;

  return {
    totalCommits: total,
    activeDays: dates.size,
    repoCount: repoCommits.size,
    topRepos,
    hourHistogram,
    peakHour: argMax(hourHistogram),
    weekdayHistogram,
    peakWeekday: argMax(weekdayHistogram),
    lateNightCommits,
    fridayEveningCommits,
    weekendCommits,
    longestStreak: longestStreak(dates),
    longestBreak: longestBreak(dates),
    dailyCommits,
    monthHistogram,
    busiestDay,
    topFile,
    fixCount,
    featCount,
    fixRatio: fixCount + featCount === 0 ? 0 : fixCount / (fixCount + featCount),
    topWords: topWords(subjects, 5),
    mood: detectMood(subjects),
    linesAdded,
    linesDeleted,
    aiCommits,
    aiShare: total === 0 ? 0 : aiCommits / total,
  };
}
