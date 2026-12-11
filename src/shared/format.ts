import type { CommitType, WrappedStats } from './types.js';

/** Minute of the day (0-1439) as "9:40 AM". */
export function formatMinute(minute: number): string {
  const m = ((Math.trunc(minute) % 1440) + 1440) % 1440;
  const hour = Math.floor(m / 60);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(m % 60).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** Plural nouns for commit types, as in "402 fixes". */
export const COMMIT_TYPE_NOUNS: Record<CommitType, { one: string; many: string }> = {
  feat: { one: 'feature', many: 'features' },
  fix: { one: 'fix', many: 'fixes' },
  refactor: { one: 'refactor', many: 'refactors' },
  perf: { one: 'performance change', many: 'performance changes' },
  docs: { one: 'docs change', many: 'docs changes' },
  test: { one: 'test commit', many: 'test commits' },
  chore: { one: 'chore', many: 'chores' },
  other: { one: 'untyped commit', many: 'untyped commits' },
};

/** Short labels for commit types, for legends. */
export const COMMIT_TYPE_LABELS: Record<CommitType, string> = {
  feat: 'Features',
  fix: 'Fixes',
  refactor: 'Refactors',
  perf: 'Performance',
  docs: 'Docs',
  test: 'Tests',
  chore: 'Chores',
  other: 'Untyped',
};

const TYPE_ORDER: CommitType[] = ['feat', 'fix', 'refactor', 'perf', 'docs', 'test', 'chore'];

/** Commit types with a type (not 'other'), most frequent first, ties in a fixed order; empty types left out. */
export function rankedCommitTypes(stats: WrappedStats): { type: CommitType; count: number }[] {
  return TYPE_ORDER.map((type) => ({ type, count: stats.commitTypes[type] }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
}
