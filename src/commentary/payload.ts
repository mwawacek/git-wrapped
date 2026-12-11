import type { Commit, WrappedStats } from '../shared/types.js';

export type CloudPayload = Record<string, number | string | number[]>;

export interface LocalPayload {
  stats: WrappedStats;
  year: number;
  sampleSubjects: string[];
}

const MAX_SAMPLE_SUBJECTS = 50;

/**
 * Payload for cloud tools: numbers and derived categories only.
 * Built by picking fields explicitly; never spread stats into it.
 */
export function buildCloudPayload(stats: WrappedStats, year: number): CloudPayload {
  return {
    year,
    totalCommits: stats.totalCommits,
    activeDays: stats.activeDays,
    repoCount: stats.repoCount,
    topRepoCommits: stats.topRepos.map((repo) => repo.commits),
    hourHistogram: [...stats.hourHistogram],
    peakHour: stats.peakHour,
    weekdayHistogram: [...stats.weekdayHistogram],
    peakWeekday: stats.peakWeekday,
    lateNightCommits: stats.lateNightCommits,
    fridayEveningCommits: stats.fridayEveningCommits,
    weekendCommits: stats.weekendCommits,
    longestStreakDays: stats.longestStreak?.days ?? 0,
    longestBreakDays: stats.longestBreak?.days ?? 0,
    monthHistogram: [...stats.monthHistogram],
    busiestDayCommits: stats.busiestDay?.commits ?? 0,
    activeWeeks: stats.activeWeeks,
    yearWeeks: stats.yearWeeks,
    ...(stats.typicalDay && {
      typicalDayStartMinute: stats.typicalDay.start,
      typicalDayEndMinute: stats.typicalDay.end,
    }),
    commitTypeFeat: stats.commitTypes.feat,
    commitTypeFix: stats.commitTypes.fix,
    commitTypeRefactor: stats.commitTypes.refactor,
    commitTypePerf: stats.commitTypes.perf,
    commitTypeDocs: stats.commitTypes.docs,
    commitTypeTest: stats.commitTypes.test,
    commitTypeChore: stats.commitTypes.chore,
    commitTypeOther: stats.commitTypes.other,
    ...(stats.commitSize && {
      medianCommitLines: stats.commitSize.median,
      smallCommits: stats.commitSize.small,
      largeCommits: stats.commitSize.large,
      largestCommitLines: stats.commitSize.largest,
    }),
    // A name from a fixed list of languages, never a file name or extension.
    ...(stats.languages[0] && {
      topLanguage: stats.languages[0].name,
      topLanguageShare: stats.languageLines > 0 ? stats.languages[0].lines / stats.languageLines : 0,
    }),
    topFileChanges: stats.topFile?.changes ?? 0,
    fixCount: stats.fixCount,
    featCount: stats.featCount,
    fixRatio: stats.fixRatio,
    linesAdded: stats.linesAdded,
    linesDeleted: stats.linesDeleted,
    aiCommits: stats.aiCommits,
    aiShare: stats.aiShare,
    mood: stats.mood,
    ...(stats.pullRequests && {
      pullRequestsOpened: stats.pullRequests.opened,
      pullRequestsMerged: stats.pullRequests.merged,
      pullRequestsMergedShare: stats.pullRequests.mergedShare,
      ...(stats.pullRequests.medianHoursToMerge !== null && {
        medianHoursToMerge: stats.pullRequests.medianHoursToMerge,
      }),
    }),
    ...(stats.reviews && {
      reviews: stats.reviews.total,
      reviewApprovals: stats.reviews.approvals,
      reviewChangeRequests: stats.reviews.changesRequested,
      reviewedPullRequests: stats.reviews.reviewedPullRequests,
    }),
  };
}

/** Payload for the local Ollama model: full stats plus up to 50 evenly spread commit subjects. */
export function buildLocalPayload(stats: WrappedStats, year: number, commits: Commit[]): LocalPayload {
  const count = Math.min(MAX_SAMPLE_SUBJECTS, commits.length);
  const sampleSubjects: string[] = [];
  for (let i = 0; i < count; i++) {
    sampleSubjects.push(commits[Math.floor((i * commits.length) / count)]!.subject);
  }
  return { stats, year, sampleSubjects };
}
