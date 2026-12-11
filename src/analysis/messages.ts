import type { CommitType, Mood } from '../shared/types.js';

const CONVENTIONAL_PREFIX = /^([a-z]+)(?:\([^)]*\))?!?:\s*/i;
const FIX_WORD = /(?<![\p{L}\p{N}])(?!fixtures?(?![\p{L}\p{N}]))(?:fix|bug|hotfix)/iu;
const FEAT_START = /^\s*(?:add(?:s|ed|ing)?|implement(?:s|ed|ing)?|introduc(?:e|es|ed|ing)|creat(?:e|es|ed|ing))(?![\p{L}\p{N}])/iu;
const AI_TRAILER = /^\s*co-authored-by:\s*(.*?)\s*<([^>]*)>/gim;
const AI_TOOLS = 'claude|copilot|cursor|codex|gemini|aider|devin';
const AI_NAME = new RegExp(
  `^(?:github\\s+)?(?:${AI_TOOLS})(?:\\s+(?:ai|agent|cli|code|bot|opus|sonnet|haiku|pro|flash|[\\d.]+))*(?:\\s*\\(.*\\))?$`,
  'i',
);
const AI_EMAIL =
  /^(?:noreply@anthropic\.com|cursoragent@cursor\.com|noreply@aider\.chat|noreply@openai\.com|devin-ai-integration\[bot\]@.*)$/i;
const AI_GENERATED = new RegExp(
  `\\bgenerated with\\s+(?:\\[|https?://|(?:${AI_TOOLS}|chatgpt)\\b)`,
  'i',
);

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'into', 'are', 'was', 'were',
  'has', 'have', 'had', 'not', 'but', 'all', 'any', 'can', 'its', 'our', 'out',
  'use', 'uses', 'used', 'via', 'too', 'also', 'when', 'then', 'than', 'them',
]);

const FRUSTRATED_MARKERS = [
  'wtf', 'ugh', 'damn', 'finally', 'again', 'hack', 'revert', 'oops', 'really',
  'stupid', 'broken',
];
const CHEERFUL_MARKERS = [
  'yay', 'nice', 'awesome', 'great', 'clean', 'polish', 'improve', '🎉', '✨',
];
const MOOD_THRESHOLD = 0.15;

/** Buckets a commit subject as a fix, a feature, or anything else. */
export function classifyMessage(subject: string): 'fix' | 'feat' | 'other' {
  const prefix = CONVENTIONAL_PREFIX.exec(subject);
  if (prefix) {
    const type = prefix[1]!.toLowerCase();
    if (type === 'fix' || type === 'hotfix') return 'fix';
    return type === 'feat' ? 'feat' : 'other';
  }
  if (FIX_WORD.test(subject)) return 'fix';
  if (FEAT_START.test(subject)) return 'feat';
  return 'other';
}

const PREFIX_TYPES: Record<string, CommitType> = {
  feat: 'feat',
  fix: 'fix',
  hotfix: 'fix',
  refactor: 'refactor',
  perf: 'perf',
  docs: 'docs',
  doc: 'docs',
  test: 'test',
  tests: 'test',
  chore: 'chore',
  build: 'chore',
  ci: 'chore',
  style: 'chore',
  deps: 'chore',
  release: 'chore',
};

/**
 * Conventional Commits type of a subject. Fixes and features are also recognised from plain
 * wording, like classifyMessage; every other type needs its prefix.
 */
export function commitType(subject: string): CommitType {
  const prefix = CONVENTIONAL_PREFIX.exec(subject);
  if (prefix) return PREFIX_TYPES[prefix[1]!.toLowerCase()] ?? 'other';
  const kind = classifyMessage(subject);
  return kind === 'other' ? 'other' : kind;
}

/** Detects AI co-author trailers and "Generated with ..." lines in a commit body. */
export function isAiAssisted(body: string): boolean {
  for (const [, name, email] of body.matchAll(AI_TRAILER)) {
    if (AI_NAME.test(name!) || AI_EMAIL.test(email!)) return true;
  }
  return AI_GENERATED.test(body);
}

/** Most frequent meaningful words across subjects, by count then alphabetically. */
export function topWords(subjects: string[], limit: number): { word: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const subject of subjects) {
    const text = subject.replace(CONVENTIONAL_PREFIX, '').toLowerCase().replaceAll('’', "'");
    for (const token of text.split(/[^\p{L}\p{N}']+/u)) {
      const word = token.replace(/^'+|'+$/g, '');
      if (word.length < 3 || STOP_WORDS.has(word) || /^\p{N}+$/u.test(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
    .slice(0, limit);
}

function markerMatcher(markers: string[]): RegExp {
  const alternatives = markers.map((marker) =>
    /^[a-z]+$/.test(marker) ? `(?<![\\p{L}\\p{N}])${marker}(?![\\p{L}\\p{N}])` : marker,
  );
  return new RegExp(alternatives.join('|'), 'iu');
}

const FRUSTRATED = markerMatcher(FRUSTRATED_MARKERS);
const CHEERFUL = markerMatcher(CHEERFUL_MARKERS);

/** Overall mood of a set of commit subjects. */
export function detectMood(subjects: string[]): Mood {
  if (subjects.length === 0) return 'calm';
  const share = (matcher: RegExp) =>
    subjects.filter((subject) => matcher.test(subject)).length / subjects.length;
  if (share(FRUSTRATED) >= MOOD_THRESHOLD) return 'frustrated';
  if (share(CHEERFUL) >= MOOD_THRESHOLD) return 'cheerful';
  return 'calm';
}
