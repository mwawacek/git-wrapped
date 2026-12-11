export interface FileChange { path: string; added: number; deleted: number }
export interface Commit {
  hash: string;
  repo: string;          // absolute path (local) or "owner/name" (GitHub) of the repo it was read from
  authorEmail: string;   // lowercased
  authorDate: string;    // ISO 8601 with the commit's own UTC offset, e.g. 2026-03-06T23:14:00+01:00
  subject: string;
  body: string;          // without subject, may be empty, includes trailers
  files: FileChange[];
  /** Line totals for commits without a file list (GitHub). Counted as given; `files` is then empty. */
  lineTotals?: { added: number; deleted: number };
}
export interface PullRequestStats {
  opened: number;
  merged: number;
  mergedShare: number;                 // merged / opened
  medianHoursToMerge: number | null;   // one decimal; null when nothing was merged
}
export interface ReviewStats {
  total: number;
  approvals: number;
  changesRequested: number;
  reviewedPullRequests: number;        // distinct pull requests
}
export type Mood = 'cheerful' | 'calm' | 'frustrated';
export interface WrappedStats {
  totalCommits: number;
  activeDays: number;
  repoCount: number;
  topRepos: { name: string; commits: number }[];        // max 3, name = repo folder name
  hourHistogram: number[];                               // length 24
  peakHour: number;                                      // 0-23
  weekdayHistogram: number[];                            // length 7, 0 = Sunday
  peakWeekday: number;
  lateNightCommits: number;                              // 00:00-04:59 local commit time
  fridayEveningCommits: number;                          // Friday >= 17:00
  weekendCommits: number;
  longestStreak: { days: number; start: string; end: string } | null; // YYYY-MM-DD
  /** Longest run of days without a commit between two active days; null with fewer than two active days. */
  longestBreak: { days: number; start: string; end: string } | null;  // YYYY-MM-DD, first and last quiet day
  dailyCommits: number[];                                // one entry per day of the year, index 0 = January 1
  monthHistogram: number[];                              // length 12, 0 = January
  busiestDay: { date: string; commits: number } | null;  // YYYY-MM-DD, ties resolve to the earliest day
  topFile: { path: string; changes: number } | null;
  fixCount: number;
  featCount: number;
  fixRatio: number;                                      // fixCount / (fixCount + featCount), 0 if both 0
  topWords: { word: string; count: number }[];           // max 5
  mood: Mood;
  linesAdded: number;
  linesDeleted: number;
  aiCommits: number;
  aiShare: number;                                       // aiCommits / totalCommits
  pullRequests?: PullRequestStats;                       // GitHub source only
  reviews?: ReviewStats;                                 // GitHub source only
}
export type ArchetypeId =
  | 'ai-whisperer' | 'firefighter' | 'night-owl' | 'weekend-warrior'
  | 'streaker' | 'friday-deployer' | 'steady-builder';
export type CardId =
  | 'intro' | 'calendar' | 'repos' | 'hour' | 'streak' | 'file' | 'fixes' | 'words'
  | 'friday' | 'lines' | 'prs' | 'reviews' | 'ai' | 'summary';
export type DataSource = 'github' | 'local';
export type CommentarySource = 'ollama' | 'claude' | 'codex' | 'rules';
export interface Commentary {
  archetype: ArchetypeId;
  title: string;                         // e.g. "The Night Owl"
  roast: string;                         // 1-3 sentences
  cardLines: Partial<Record<CardId, string>>;  // one short line per card
  source: CommentarySource;
}
export interface WrappedPayload {
  source: DataSource;
  year: number;
  identities: string[];
  stats: WrappedStats;
  commentary: Commentary;
  /**
   * Set when `commentary` was written by a local model (Ollama), which saw names and commit
   * subjects. The story shows this rule-based commentary until names are revealed.
   */
  maskedCommentary?: Commentary;
}
