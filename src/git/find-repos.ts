import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { mapWithLimit } from './map-with-limit.js';

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'vendor', 'target']);
const READ_CONCURRENCY = 16;

export interface FoundRepos {
  repos: string[];
  /** Directories that could not be read (e.g. no permission), sorted. */
  unreadable: string[];
}

/**
 * Finds Git repositories below `root` (breadth-first). A directory is a repo when it
 * contains a `.git` entry, which may be a file (worktree). Found repos are not descended
 * into; hidden directories, common build/dependency directories and symlinks are skipped,
 * and so are directories that cannot be read.
 */
export async function findRepos(root: string): Promise<FoundRepos> {
  const repos: string[] = [];
  const unreadable: string[] = [];
  let level = [resolve(root)];

  while (level.length > 0) {
    const next: string[] = [];
    await mapWithLimit(level, READ_CONCURRENCY, async (dir) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error) {
        // A directory that vanished meanwhile is no news; anything else is worth a warning.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unreadable.push(dir);
        return;
      }
      if (entries.some((entry) => entry.name === '.git')) {
        repos.push(dir);
        return;
      }
      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) {
          next.push(join(dir, entry.name));
        }
      }
    });
    level = next;
  }

  return { repos: repos.sort(), unreadable: unreadable.sort() };
}
