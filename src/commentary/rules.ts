import { COMMIT_TYPE_NOUNS, formatMinute, rankedCommitTypes } from '../shared/format.js';
import type { ArchetypeId, CardId, Commentary, WrappedStats } from '../shared/types.js';

export const ARCHETYPE_TITLES: Record<ArchetypeId, string> = {
  'ai-whisperer': 'The AI Whisperer',
  firefighter: 'The Firefighter',
  'night-owl': 'The Night Owl',
  'weekend-warrior': 'The Weekend Warrior',
  streaker: 'The Streaker',
  'friday-deployer': 'The Friday Deployer',
  'steady-builder': 'The Steady Builder',
};

const ROASTS: Record<ArchetypeId, string> = {
  'ai-whisperer':
    'A good share of your commits had a robot looking over your shoulder. You still pressed the button, so the credit is yours. Mostly.',
  firefighter:
    'Your year was less "ship features" and more "put out the fire". Somebody has to be the hero, and the pager clearly knows your name.',
  'night-owl':
    'Your best ideas arrive when the rest of the world is asleep. The commit log suggests your bed is more of a decoration.',
  'weekend-warrior':
    'Saturday and Sunday are just two more sprint days for you. The side projects thank you, your calendar is slightly worried.',
  streaker:
    'You showed up day after day without missing a beat. Consistency like that is rare, and a little bit unsettling.',
  'friday-deployer':
    'You push on Friday evening and trust fate for the rest. Brave, confident, and a gift to whoever is on call this weekend.',
  'steady-builder':
    'No drama, no extremes, just solid commits at a sensible pace. Your future self will thank you, even if nobody makes a meme about it.',
};

const numberFormat = new Intl.NumberFormat('en-US');

function fmt(n: number): string {
  return numberFormat.format(Number.isFinite(n) ? n : 0);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${fmt(n)} ${n === 1 ? one : many}`;
}

function formatHour(hour: number): string {
  const h = ((Math.trunc(hour) % 24) + 24) % 24;
  const suffix = h < 12 ? 'AM' : 'PM';
  return `${h % 12 === 0 ? 12 : h % 12} ${suffix}`;
}

/** Index of the largest value; ties resolve to the lowest index. */
function argMax(values: number[]): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) {
    if (values[i]! > values[best]!) best = i;
  }
  return best;
}

function ratio(part: number, total: number): number {
  return total > 0 ? part / total : 0;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function percent(part: number, total: number): string {
  const share = ratio(part, total);
  if (share > 0 && share < 0.01) return 'under 1%';
  return `${Math.round(share * 100)}%`;
}

/** Every archetype whose rule matches, strongest first; 'steady-builder' only when nothing else does. */
export function matchingArchetypes(stats: WrappedStats): ArchetypeId[] {
  const { totalCommits } = stats;
  const lateNight = ratio(stats.lateNightCommits, totalCommits) >= 0.15;
  const nightPeak = stats.peakHour >= 22 || stats.peakHour <= 4;
  const matches: ArchetypeId[] = [];

  if (stats.aiShare >= 0.3) matches.push('ai-whisperer');
  if (stats.fixRatio >= 0.5 && stats.fixCount >= 10) matches.push('firefighter');
  if (totalCommits > 0 && (lateNight || nightPeak)) matches.push('night-owl');
  if (ratio(stats.weekendCommits, totalCommits) >= 0.3) matches.push('weekend-warrior');
  if ((stats.longestStreak?.days ?? 0) >= 14) matches.push('streaker');
  if (stats.fridayEveningCommits >= 10) matches.push('friday-deployer');
  return matches.length > 0 ? matches : ['steady-builder'];
}

export function pickArchetype(stats: WrappedStats): ArchetypeId {
  return matchingArchetypes(stats)[0]!;
}

/** One sentence of numbers that backs up an archetype. Never names anything. */
export function archetypeReason(archetype: ArchetypeId, stats: WrappedStats): string {
  const total = stats.totalCommits;
  switch (archetype) {
    case 'ai-whisperer':
      return `${percent(stats.aiCommits, total)} of your commits credit an AI assistant.`;
    case 'firefighter':
      return `${plural(stats.fixCount, 'fix', 'fixes')} against ${plural(stats.featCount, 'feature')}.`;
    case 'night-owl':
      return stats.peakHour >= 22 || stats.peakHour <= 4
        ? `Your busiest hour was ${formatHour(stats.peakHour)}.`
        : `${percent(stats.lateNightCommits, total)} of your commits landed between midnight and 5 AM.`;
    case 'weekend-warrior':
      return `${percent(stats.weekendCommits, total)} of your commits landed on a weekend.`;
    case 'streaker':
      return `${plural(stats.longestStreak?.days ?? 0, 'day')} in a row with at least one commit.`;
    case 'friday-deployer':
      return `${plural(stats.fridayEveningCommits, 'commit')} on a Friday after 5 PM.`;
    case 'steady-builder': {
      const perDay = stats.activeDays > 0 ? Math.round((total / stats.activeDays) * 10) / 10 : 0;
      return `${plural(stats.activeDays, 'active day')}, about ${fmt(perDay)} ${perDay === 1 ? 'commit' : 'commits'} on each.`;
    }
  }
}

function cardLines(stats: WrappedStats): Partial<Record<CardId, string>> {
  const streakDays = stats.longestStreak?.days ?? 0;
  const net = stats.linesAdded - stats.linesDeleted;
  const hasCommits = stats.totalCommits > 0;
  const topType = rankedCommitTypes(stats)[0];
  const topLanguage = stats.languages[0];

  return {
    intro: hasCommits
      ? `${plural(stats.totalCommits, 'commit')} across ${plural(stats.activeDays, 'active day')}. Not bad at all.`
      : 'No commits found this year. The year is young, or the repos are hiding.',
    calendar: stats.busiestDay
      ? `You committed on ${plural(stats.activeDays, 'day')} out of ${fmt(stats.dailyCommits.length)}. ${MONTH_NAMES[argMax(stats.monthHistogram)]} was the peak.`
      : 'A quiet calendar this year.',
    repos: stats.repoCount > 0
      ? `You spread your effort over ${plural(stats.repoCount, 'repo')}.`
      : 'No repos to show off this time.',
    hour: hasCommits
      ? `Your favorite commit hour was ${formatHour(stats.peakHour)}.`
      : 'No favorite hour yet, since there is nothing to count.',
    rhythm: stats.typicalDay
      ? `A typical day ran from ${formatMinute(stats.typicalDay.start)} to ${formatMinute(stats.typicalDay.end)}, in ${fmt(stats.activeWeeks)} of ${fmt(stats.yearWeeks)} weeks.`
      : 'Too few days to call any of them typical.',
    streak: streakDays >= 2
      ? `Your longest streak ran ${plural(streakDays, 'day')} in a row.`
      : streakDays === 1
        ? 'Your longest streak was a single day. Every streak starts somewhere.'
        : 'No streak this year. Rest days are allowed.',
    file: stats.topFile
      ? 'One file got far more love than the rest. You know the one.'
      : 'No single file stood out this year.',
    types: topType
      ? `${plural(topType.count, COMMIT_TYPE_NOUNS[topType.type].one, COMMIT_TYPE_NOUNS[topType.type].many)} made up the biggest share of your typed commits.`
      : 'Your commit messages skipped the type prefixes. Bold.',
    ...(topLanguage
      ? { languages: `${topLanguage.name} took ${percent(topLanguage.lines, stats.languageLines)} of the lines you changed.` }
      : {}),
    words: stats.topWords.length > 0
      ? 'Your commit messages kept repeating a few favorite words.'
      : 'Your commit messages had no repeating favorites.',
    friday: stats.fridayEveningCommits > 0
      ? `${plural(stats.fridayEveningCommits, 'commit')} on Friday evening. Living dangerously.`
      : 'Not a single Friday evening commit. Wise.',
    lines: stats.linesAdded + stats.linesDeleted > 0
      ? `${plural(stats.linesAdded, 'line')} added and ${plural(stats.linesDeleted, 'line')} deleted, a net change of ${net >= 0 ? '+' : '-'}${fmt(Math.abs(net))}.`
      : 'No lines added or deleted to report.',
    ...(stats.pullRequests
      ? { prs: `${plural(stats.pullRequests.opened, 'pull request')} opened, ${fmt(stats.pullRequests.merged)} of them merged.` }
      : {}),
    ...(stats.reviews
      ? { reviews: `${plural(stats.reviews.total, 'review')} on other people's pull requests.` }
      : {}),
    ai: stats.aiCommits > 0
      ? `At least ${plural(stats.aiCommits, 'commit')} had AI help, and the real number may be higher.`
      : 'No AI-assisted commits detected, though some may not leave a trace.',
  };
}

export function rulesCommentary(stats: WrappedStats): Commentary {
  const archetype = pickArchetype(stats);
  return {
    archetype,
    title: ARCHETYPE_TITLES[archetype],
    roast: ROASTS[archetype],
    cardLines: cardLines(stats),
    source: 'rules',
  };
}
