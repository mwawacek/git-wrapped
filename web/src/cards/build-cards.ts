import { ARCHETYPE_TITLES, archetypeReason, matchingArchetypes } from '../../../src/commentary/rules.js';
import { COMMIT_TYPE_LABELS, COMMIT_TYPE_NOUNS, formatMinute, rankedCommitTypes } from '../../../src/shared/format.js';
import type {
  ArchetypeId, CardId, Commentary, Mood, PullRequestStats, ReviewStats, WrappedPayload, WrappedStats,
} from '../../../src/shared/types.js';
import { maskFile, maskRepo, maskWord } from './mask';

export interface SensitivePart {
  masked: string;
  revealed: string;
  /** Extra detail shown as a tooltip once revealed, e.g. a file's full path. */
  title?: string;
}

export interface SplitPart {
  label: string;   // never a name: "#1", "Fixes", "Added"
  value: number;
}

/** The small chart under a card's headline. */
export type CardVisual =
  | { kind: 'hours'; values: number[] }                    // commits per hour of the day, length 24
  | { kind: 'calendar'; year: number; days: number[] }     // commits per day of the year
  | { kind: 'week'; values: number[] }                     // commits per weekday and hour, index = weekday * 24 + hour
  | { kind: 'split'; parts: SplitPart[] };                 // one bar, split by share

export interface SummaryTile {
  value: string;
  label: string;
}

/** What the summary card shows next to the archetype: numbers only, nothing to mask. */
export interface SummaryModel {
  year: number;
  tiles: SummaryTile[];
  days: number[];
  reason: string;     // why the shown archetype fits
  traits: string[];   // other archetypes that also match, as titles
  /** Reason and traits for the archetype that shows once names are revealed. */
  revealed?: { reason: string; traits: string[] };
}

export interface CardModel {
  id: CardId;
  headline: string;            // the big number or phrase
  caption: string;             // what the number means
  line?: string;               // commentary.cardLines[id]
  sensitive?: SensitivePart[]; // text parts that are hidden by default, in reading order
  visual?: CardVisual;
  summary?: SummaryModel;      // summary card only
  /**
   * Replaces headline, caption and line once names are revealed. Present only for commentary
   * written by a model that saw names; `line` then comes from that commentary.
   */
  revealedText?: { headline?: string; caption?: string; line?: string };
}

/** Whether the card has anything that stays hidden until "Show names". */
export function hasHiddenText(card: CardModel): boolean {
  return (card.sensitive?.length ?? 0) > 0 || card.revealedText !== undefined;
}

export interface TextSegment {
  text: string;
  part?: SensitivePart;
}

/**
 * Splits `text` into plain and sensitive segments, matching `parts` in order
 * from index `from`. Returns the index of the first part not found in `text`,
 * so the caller can continue with the next text (headline, then caption).
 */
export function segmentText(text: string, parts: SensitivePart[] | undefined, from: number): { segments: TextSegment[]; next: number } {
  const segments: TextSegment[] = [];
  let cursor = 0;
  let next = from;
  for (const part of (parts ?? []).slice(from)) {
    const at = text.indexOf(part.masked, cursor);
    if (at < 0) break;
    if (at > cursor) segments.push({ text: text.slice(cursor, at) });
    segments.push({ text: part.masked, part });
    cursor = at + part.masked.length;
    next++;
  }
  if (cursor < text.length || segments.length === 0) segments.push({ text: text.slice(cursor) });
  return { segments, next };
}

type CardContent = Omit<CardModel, 'id' | 'line' | 'revealedText' | 'summary'>;

const numberFormat = new Intl.NumberFormat('en-US');
const fmt = (n: number): string => numberFormat.format(n);

function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${fmt(n)} ${n === 1 ? word : pluralWord}`;
}

export function formatHour(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${hour < 12 ? 'AM' : 'PM'}`;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-02-01" -> "Feb 1", without going through time zones. */
function formatDay(isoDate: string): string {
  const [, month, day] = isoDate.split('-').map(Number);
  return `${MONTHS[(month ?? 1) - 1]} ${day}`;
}

function formatPercent(share: number): string {
  if (share > 0 && share < 0.01) return 'under 1%';
  return `${Math.round(share * 100)}%`;
}

/** "a", "a and b", "a, b and c" */
function listOf(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

function signed(n: number): string {
  return n < 0 ? `−${fmt(-n)}` : `+${fmt(n)}`;
}

/** A split bar without empty parts. */
function split(parts: SplitPart[]): CardVisual {
  return { kind: 'split', parts: parts.filter((part) => part.value > 0) };
}

function intro(s: WrappedStats, year: number, source: WrappedPayload['source']): CardContent {
  const where = source === 'github' ? 'on GitHub' : 'in commits';
  return {
    headline: fmt(s.totalCommits),
    caption: `Your ${year} ${where}, across ${plural(s.activeDays, 'active day')}.`,
  };
}

function repos(s: WrappedStats): CardContent {
  const sensitive = s.topRepos.map((repo, i) => ({ masked: maskRepo(i), revealed: repo.name }));
  const [first, ...rest] = s.topRepos;
  let caption: string;
  if (!first) caption = 'No repo stood out this year.';
  else if (s.repoCount === 1) caption = `All of it went into ${maskRepo(0)}.`;
  else {
    caption = `${maskRepo(0)} led with ${plural(first.commits, 'commit')}`;
    caption += rest.length > 0 ? `, followed by ${listOf(rest.map((_, i) => maskRepo(i + 1)))}.` : '.';
  }
  const parts: SplitPart[] = s.topRepos.map((repo, i) => ({ label: `#${i + 1}`, value: repo.commits }));
  const others = s.totalCommits - s.topRepos.reduce((sum, repo) => sum + repo.commits, 0);
  if (others > 0) parts.push({ label: 'Other', value: others });
  return {
    headline: plural(s.repoCount, 'repo'),
    caption,
    ...(sensitive.length > 0 ? { sensitive } : {}),
    ...(s.repoCount > 1 ? { visual: split(parts) } : {}),
  };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function hour(s: WrappedStats): CardContent {
  const commits = s.hourHistogram[s.peakHour] ?? 0;
  let caption = 'No commits yet, so no busiest hour either.';
  if (s.totalCommits > 0) {
    caption = `Your busiest hour, with ${plural(commits, 'commit')}. Busiest day: ${WEEKDAYS[s.peakWeekday]}.`;
    if (s.lateNightCommits > 0) caption += ` ${plural(s.lateNightCommits, 'commit')} after midnight.`;
  }
  return { headline: formatHour(s.peakHour), caption, visual: { kind: 'hours', values: [...s.hourHistogram] } };
}

function calendar(s: WrappedStats, year: number, busiest: NonNullable<WrappedStats['busiestDay']>): CardContent {
  const month = argMax(s.monthHistogram);
  return {
    headline: MONTH_NAMES[month]!,
    caption:
      `Your busiest month, with ${plural(s.monthHistogram[month] ?? 0, 'commit')}. ` +
      `Busiest day: ${formatDay(busiest.date)}, with ${fmt(busiest.commits)}.`,
    visual: { kind: 'calendar', year, days: [...s.dailyCommits] },
  };
}

function streak(streakDays: NonNullable<WrappedStats['longestStreak']>, pause: WrappedStats['longestBreak']): CardContent {
  let caption = `In a row with at least one commit, ${formatDay(streakDays.start)} to ${formatDay(streakDays.end)}.`;
  if (pause && pause.days >= 2) {
    caption += ` Longest break: ${plural(pause.days, 'day')}, ${formatDay(pause.start)} to ${formatDay(pause.end)}.`;
  }
  return { headline: plural(streakDays.days, 'day'), caption };
}

function file(top: NonNullable<WrappedStats['topFile']>): CardContent {
  const masked = maskFile(top.path);
  const basename = top.path.split('/').pop() || top.path;
  return {
    headline: masked,
    caption: `Your most-changed file, touched in ${plural(top.changes, 'commit')}.`,
    sensitive: [{ masked, revealed: basename, title: top.path }],
  };
}

const MAX_SPLIT_PARTS = 4;

function types(s: WrappedStats, ranked: ReturnType<typeof rankedCommitTypes>): CardContent {
  const [top, ...rest] = ranked;
  const noun = (type: (typeof ranked)[number]['type'], n: number) =>
    plural(n, COMMIT_TYPE_NOUNS[type].one, COMMIT_TYPE_NOUNS[type].many);
  let caption = 'Your most common kind of commit';
  const runnersUp = rest.slice(0, 2).map((entry) => noun(entry.type, entry.count));
  caption += runnersUp.length > 0 ? `, ahead of ${listOf(runnersUp)}.` : '.';
  if (s.commitTypes.other > 0) caption += ` ${formatPercent(s.commitTypes.other / s.totalCommits)} of your commits named no type.`;
  const shown = ranked.slice(0, MAX_SPLIT_PARTS - 1);
  const others = ranked.slice(MAX_SPLIT_PARTS - 1).reduce((sum, entry) => sum + entry.count, 0);
  return {
    headline: noun(top!.type, top!.count),
    caption,
    visual: split([
      ...shown.map((entry) => ({ label: COMMIT_TYPE_LABELS[entry.type], value: entry.count })),
      { label: 'Other types', value: others },
    ]),
  };
}

function rhythm(s: WrappedStats, day: NonNullable<WrappedStats['typicalDay']>): CardContent {
  return {
    headline: `${formatMinute(day.start)} to ${formatMinute(day.end)}`,
    caption:
      `Your typical day, from the first commit to the last. ` +
      `You committed in ${fmt(s.activeWeeks)} of the ${fmt(s.yearWeeks)} weeks of the year.`,
    visual: { kind: 'week', values: [...s.weekHourHistogram] },
  };
}

function languages(s: WrappedStats): CardContent {
  const [top, ...rest] = s.languages;
  let caption = `Your main language, with ${formatPercent(top!.lines / s.languageLines)} of the lines you changed.`;
  if (rest.length > 0) {
    caption += ` Then ${listOf(rest.slice(0, 2).map((l) => `${l.name} (${formatPercent(l.lines / s.languageLines)})`))}.`;
  }
  const shown = s.languages.slice(0, MAX_SPLIT_PARTS - 1);
  const others = s.languageLines - shown.reduce((sum, l) => sum + l.lines, 0);
  return {
    headline: top!.name,
    caption,
    visual: split([...shown.map((l) => ({ label: l.name, value: l.lines })), { label: 'Other', value: others }]),
  };
}

const MOOD_COPY: Record<Mood, string> = {
  cheerful: 'The mood: cheerful.',
  calm: 'The mood: calm.',
  frustrated: 'The mood: frustrated.',
};

function words(topWords: WrappedStats['topWords'], mood: Mood): CardContent {
  const sensitive = topWords.map(({ word }) => ({ masked: maskWord(word), revealed: word }));
  const [first, ...rest] = topWords;
  let caption = `Your most-used word in commit messages, ${plural(first?.count ?? 0, 'time')}.`;
  if (rest.length > 0) caption += ` Also on repeat: ${listOf(rest.map(({ word }) => maskWord(word)))}.`;
  caption += ` ${MOOD_COPY[mood]}`;
  return { headline: maskWord(first?.word ?? ''), caption, sensitive };
}

function friday(s: WrappedStats): CardContent {
  return {
    headline: fmt(s.fridayEveningCommits),
    caption: `${s.fridayEveningCommits === 1 ? 'Commit' : 'Commits'} made on a Friday after 5 PM.`,
  };
}

function lines(s: WrappedStats): CardContent {
  return {
    headline: `+${fmt(s.linesAdded)}`,
    caption:
      `Lines added, and ${fmt(s.linesDeleted)} deleted. Net ${signed(s.linesAdded - s.linesDeleted)}.` +
      (s.commitSize ? ` A typical commit changed ${plural(s.commitSize.median, 'line')}, the largest ${fmt(s.commitSize.largest)}.` : ''),
    ...(s.linesAdded + s.linesDeleted > 0
      ? { visual: split([{ label: 'Added', value: s.linesAdded }, { label: 'Deleted', value: s.linesDeleted }]) }
      : {}),
  };
}

function ai(s: WrappedStats): CardContent {
  return {
    headline: `At least ${fmt(s.aiCommits)}`,
    caption: `${s.aiCommits === 1 ? 'Commit credits' : 'Commits credit'} an AI assistant. That is ${formatPercent(s.aiShare)} of your year.`,
    visual: split([{ label: 'With AI', value: s.aiCommits }, { label: 'Without', value: s.totalCommits - s.aiCommits }]),
  };
}

function formatDuration(hours: number): string {
  if (hours < 1) return plural(Math.max(1, Math.round(hours * 60)), 'minute');
  if (hours < 48) return plural(Math.round(hours), 'hour');
  return plural(Math.round(hours / 24), 'day');
}

function pullRequests(pr: PullRequestStats): CardContent {
  const merged = `${formatPercent(pr.mergedShare)} merged`;
  const within = pr.medianHoursToMerge === null ? '' : `, typically within ${formatDuration(pr.medianHoursToMerge)}`;
  return {
    headline: plural(pr.opened, 'pull request'),
    caption: `Opened this year. ${merged}${within}.`,
    visual: split([{ label: 'Merged', value: pr.merged }, { label: 'Not merged', value: pr.opened - pr.merged }]),
  };
}

function reviews(r: ReviewStats): CardContent {
  return {
    headline: plural(r.total, 'review'),
    caption: `On other people's pull requests: ${plural(r.approvals, 'approval')} and ${plural(r.changesRequested, 'change request')}.`,
    visual: split([
      { label: 'Approved', value: r.approvals },
      { label: 'Changes requested', value: r.changesRequested },
      { label: 'Commented', value: r.total - r.approvals - r.changesRequested },
    ]),
  };
}

/** Index of the largest value; ties resolve to the lowest index. */
function argMax(values: number[]): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i]! > values[best]!) best = i;
  }
  return best;
}

const compactFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Full numbers up to 99,999, then "184.2K", so every tile fits its column. */
function short(n: number): string {
  return n < 100_000 ? fmt(n) : compactFormat.format(n);
}

function summaryTiles(s: WrappedStats): SummaryTile[] {
  const tiles: SummaryTile[] = [
    { value: short(s.totalCommits), label: s.totalCommits === 1 ? 'commit' : 'commits' },
    { value: short(s.activeDays), label: s.activeDays === 1 ? 'active day' : 'active days' },
    { value: short(s.longestStreak?.days ?? 0), label: 'day streak' },
    { value: `${s.activeWeeks}/${s.yearWeeks}`, label: 'weeks active' },
    s.typicalDay
      ? { value: formatMinute(s.typicalDay.start), label: 'usual start' }
      : { value: formatHour(s.peakHour), label: 'peak hour' },
  ];
  const pr = s.pullRequests;
  if (pr && pr.opened > 0) tiles.push({ value: short(pr.merged), label: pr.merged === 1 ? 'PR merged' : 'PRs merged' });
  else tiles.push({ value: `+${short(s.linesAdded)}`, label: 'lines added' });
  return tiles;
}

/** Other archetypes the numbers also support, as titles, at most two. */
function traits(s: WrappedStats, shown: ArchetypeId): string[] {
  return matchingArchetypes(s)
    .filter((id) => id !== shown && id !== 'steady-builder')
    .slice(0, 2)
    .map((id) => ARCHETYPE_TITLES[id]);
}

function summary(s: WrappedStats, year: number, shown: Commentary, hidden: Commentary | null): SummaryModel {
  return {
    year,
    tiles: summaryTiles(s),
    days: [...s.dailyCommits],
    reason: archetypeReason(shown.archetype, s),
    traits: traits(s, shown.archetype),
    ...(hidden ? { revealed: { reason: archetypeReason(hidden.archetype, s), traits: traits(s, hidden.archetype) } } : {}),
  };
}

export function buildCards(payload: WrappedPayload): CardModel[] {
  const { stats: s, year } = payload;
  // Commentary that may name things is shown only once names are revealed.
  const hidden = payload.maskedCommentary ? payload.commentary : null;
  const commentary = payload.maskedCommentary ?? payload.commentary;
  const ranked = rankedCommitTypes(s);
  const contents: [CardId, CardContent | null][] = [
    ['intro', intro(s, year, payload.source)],
    ['calendar', s.busiestDay ? calendar(s, year, s.busiestDay) : null],
    ['repos', repos(s)],
    ['hour', hour(s)],
    ['rhythm', s.typicalDay ? rhythm(s, s.typicalDay) : null],
    ['streak', s.longestStreak && s.longestStreak.days >= 2 ? streak(s.longestStreak, s.longestBreak) : null],
    ['file', s.topFile ? file(s.topFile) : null],
    ['languages', s.languages.length > 0 && s.languageLines > 0 ? languages(s) : null],
    ['types', ranked.length > 0 ? types(s, ranked) : null],
    ['words', s.topWords.length > 0 ? words(s.topWords, s.mood) : null],
    ['friday', s.fridayEveningCommits > 0 ? friday(s) : null],
    ['lines', lines(s)],
    ['prs', s.pullRequests && s.pullRequests.opened > 0 ? pullRequests(s.pullRequests) : null],
    ['reviews', s.reviews && s.reviews.total > 0 ? reviews(s.reviews) : null],
    ['ai', s.aiCommits > 0 ? ai(s) : null],
    ['summary', { headline: commentary.title, caption: commentary.roast }],
  ];

  return contents.flatMap(([id, content]) => {
    if (!content) return [];
    // The summary card carries the roast, the reason and the numbers; it has no extra line.
    const line = id === 'summary' ? undefined : commentary.cardLines[id];
    const card: CardModel = { id, ...content, ...(line ? { line } : {}) };
    if (id === 'summary') card.summary = summary(s, year, commentary, hidden);
    if (hidden) {
      const revealedLine = hidden.cardLines[id];
      if (id === 'summary') {
        card.revealedText = { headline: hidden.title, caption: hidden.roast };
      } else if (revealedLine) {
        card.revealedText = { line: revealedLine };
      }
    }
    return [card];
  });
}
