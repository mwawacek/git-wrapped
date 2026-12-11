import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { findRepos } from '../git/find-repos.js';
import { resolveIdentities } from '../git/identities.js';
import { collectCommits } from '../git/read-commits.js';
import type { CliArgs } from './args.js';
import { readingProgress } from './progress.js';
import type { RunDeps, SourceResult } from './run.js';

const MAX_UNREADABLE_WARNINGS = 5;

function hasGit(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('git', ['--version'], (error) => resolve(!error));
  });
}

export async function loadLocal(args: CliArgs, deps: RunDeps): Promise<SourceResult> {
  const { log, logError } = deps;
  const failed: SourceResult = { ok: false, exitCode: 1 };

  if (args.timeZone !== undefined) {
    log('Warning: --timezone only applies to GitHub; local commits keep their own time zone.');
  }

  if (!(await hasGit())) {
    logError('git-wrapped needs Git, but no git command was found on your PATH.');
    return failed;
  }

  for (const path of args.paths) {
    const info = await stat(path).catch(() => null);
    if (!info) {
      logError(`git-wrapped: path does not exist: ${path}`);
      return failed;
    }
    if (!info.isDirectory()) {
      logError(`git-wrapped: path is not a directory: ${path}`);
      return failed;
    }
  }

  const repoSet = new Set<string>();
  const unreadable: string[] = [];
  for (const path of args.paths) {
    const found = await findRepos(path);
    for (const repo of found.repos) repoSet.add(repo);
    unreadable.push(...found.unreadable);
  }
  const repos = [...repoSet];
  const where = args.paths.join(', ');

  for (const dir of unreadable.slice(0, MAX_UNREADABLE_WARNINGS)) log(`Warning: could not read ${dir}`);
  if (unreadable.length > MAX_UNREADABLE_WARNINGS) log(`...and ${unreadable.length - MAX_UNREADABLE_WARNINGS} more`);
  if (repos.length === 0) {
    logError(`git-wrapped: no Git repositories were found under ${where}`);
    return failed;
  }
  log(`Found ${repos.length} Git ${repos.length === 1 ? 'repository' : 'repositories'} under ${where}`);

  const identities = await resolveIdentities(repos, args.emails);
  if (identities.length === 0) {
    logError('git-wrapped: could not determine your Git identity. Pass your author email with --email <address>.');
    return failed;
  }
  log(`Counting commits by: ${identities.join(', ')}`);

  const progress = readingProgress(log);
  const { commits, skipped } = await collectCommits(
    repos,
    { emails: identities, year: args.year },
    progress.update,
  ).finally(progress.finish);
  for (const { repo, reason } of skipped) log(`Warning: skipped ${repo}: ${reason}`);

  return { ok: true, data: { commits, identities } };
}
