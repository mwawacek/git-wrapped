import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { onTestFinished } from 'vitest';

const exec = promisify(execFile);

export interface FixtureCommit {
  message: string;                       // full message, subject + optional body
  date: string;                          // ISO with offset, used for author and committer date
  email?: string;                        // default 'me@example.com'
  files: Record<string, string>;         // path -> content written before the commit
}

const DEFAULT_EMAIL = 'me@example.com';

async function git(dir: string, env: NodeJS.ProcessEnv, ...args: string[]): Promise<void> {
  await exec('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], {
    env: {
      ...process.env,
      // Ignore the developer's global and system git config.
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      ...env,
    },
  });
}

export async function createFixtureRepo(dir: string, commits: FixtureCommit[]): Promise<string> {
  await mkdir(dir, { recursive: true });
  await git(dir, {}, 'init', '-b', 'main');

  for (const commit of commits) {
    for (const [path, content] of Object.entries(commit.files)) {
      const target = join(dir, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    const email = commit.email ?? DEFAULT_EMAIL;
    const env = {
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_EMAIL: email,
      GIT_AUTHOR_DATE: commit.date,
      GIT_COMMITTER_DATE: commit.date,
    };
    await git(dir, env, 'add', '-A');
    await git(dir, env, 'commit', '--allow-empty', '-m', commit.message);
  }
  return dir;
}

export async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'git-wrapped-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
