const MAX_WORD_MASK = 8;

/** Placeholder for the repo at `index` in the top-repos list. */
export function maskRepo(index: number): string {
  return `Repo #${index + 1}`;
}

/** Describes a file by its extension only: "src/a/secret.ts" -> "a .ts file". */
export function maskFile(path: string): string {
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return 'a file';
  return `a .${base.slice(dot + 1).toLowerCase()} file`;
}

/** One dot per letter, capped so long words do not give away their length. */
export function maskWord(word: string): string {
  return '•'.repeat(Math.min(word.length, MAX_WORD_MASK));
}
