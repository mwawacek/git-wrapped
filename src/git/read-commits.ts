import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Commit, FileChange } from '../shared/types.js';
import { mapWithLimit } from './map-with-limit.js';

export interface ReadOptions { emails: string[]; year: number }
export interface CollectResult { commits: Commit[]; skipped: { repo: string; reason: string }[] }

const REPO_CONCURRENCY = 8;
const RECORD_START = '\x1e';
const FIELD_SEPARATOR = '\x1f';
// Record start, then hash, author email (mailmap applied), author date, subject, body.
const LOG_FORMAT = ['%x1e%H', '%aE', '%aI', '%s', '%b'].join('%x1f');
const NUMSTAT_LINE = /^(\d+|-)\t(\d+|-)\t(.*)$/s;

interface GitResult { code: number | null; stderr: string }

/** Spawns git and hands stdout to `onChunk` as decoded text while it arrives. */
function runGit(args: string[], onChunk: (text: string) => void): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    // Git's messages reach the user as skip reasons, which must be English like the rest.
    const env = { ...process.env, LC_ALL: 'C', LANG: 'C' };
    const child = spawn('git', args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const decoder = new StringDecoder('utf8');
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => onChunk(decoder.write(chunk)));
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      onChunk(decoder.end());
      resolve({ code, stderr });
    });
  });
}

function failure(result: GitResult): Error {
  const firstLine = result.stderr.split('\n').find((line) => line.trim() !== '');
  return new Error(firstLine?.trim() ?? `git exited with code ${result.code}`);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function hasAnyCommit(repo: string): Promise<boolean> {
  let output = '';
  const result = await runGit(['-C', repo, 'rev-list', '-n', '1', '--all'], (text) => { output += text; });
  if (result.code !== 0) throw failure(result);
  return output.trim() !== '';
}

/** Parses the `-z --numstat` part of a record: `added\tdeleted\tpath\0` or, for renames, `added\tdeleted\t\0old\0new\0`. */
function parseFiles(numstat: string): FileChange[] {
  const tokens = numstat.replace(/^\n/, '').split('\0');
  const files: FileChange[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const match = NUMSTAT_LINE.exec(tokens[i] as string);
    if (!match) continue;
    const [, added, deleted, inlinePath] = match as unknown as [string, string, string, string];
    let path = inlinePath;
    if (path === '') {
      path = tokens[i + 2] ?? ''; // rename or copy: the new path follows the old one
      i += 2;
    }
    files.push({ path, added: added === '-' ? 0 : Number(added), deleted: deleted === '-' ? 0 : Number(deleted) });
  }
  return files;
}

function parseRecord(record: string, repo: string): Commit | undefined {
  const fields = record.split(FIELD_SEPARATOR);
  if (fields.length < 5) return undefined;
  const [hash, email, authorDate, subject] = fields as [string, string, string, string];
  const rest = fields.slice(4).join(FIELD_SEPARATOR);
  const bodyEnd = rest.indexOf('\0');
  const body = bodyEnd === -1 ? rest : rest.slice(0, bodyEnd);
  return {
    hash,
    repo,
    authorEmail: email.toLowerCase(),
    authorDate,
    subject,
    body: body.trimEnd(),
    files: bodyEnd === -1 ? [] : parseFiles(rest.slice(bodyEnd + 1)),
  };
}

/**
 * Reads the commits of one repo (all refs, no merges) that were authored by one of
 * `opts.emails` (after .mailmap) in `opts.year`. A repo without commits yields `[]`;
 * any git failure rejects with git's first stderr line.
 */
export async function readCommits(repo: string, opts: ReadOptions): Promise<Commit[]> {
  if (!(await hasAnyCommit(repo))) return [];

  const emails = new Set(opts.emails.map((email) => email.toLowerCase()));
  const yearPrefix = `${opts.year}-`;
  const commits: Commit[] = [];
  let pending = '';

  const handleRecord = (record: string): void => {
    const commit = parseRecord(record, repo);
    if (commit && commit.authorDate.startsWith(yearPrefix) && emails.has(commit.authorEmail)) {
      commits.push(commit);
    }
  };
  const onChunk = (text: string): void => {
    pending += text;
    const records = pending.split(RECORD_START);
    pending = records.pop() ?? '';
    for (const record of records) if (record !== '') handleRecord(record);
  };

  // No --until: --since filters by committer date, and a rebased commit keeps its
  // author date but gets a later committer date. The exact year is checked above.
  // --exclude must come before --all; it keeps the commits `git stash` creates out.
  // --author (ORed, substring match) lets git skip the numstat of other people's commits;
  // the exact email check above still decides. Older git versions match --author against
  // the unmapped address, so a repo with a .mailmap is read without it.
  const authors = (await exists(join(repo, '.mailmap'))) ? [] : [...emails].map((email) => `--author=${email}`);
  const result = await runGit(
    [
      '-C', repo, 'log', '--exclude=refs/stash', '--all', '--no-merges', '--use-mailmap', '-M', '--numstat', '-z',
      '--fixed-strings', '-i', ...authors,
      `--since=${opts.year - 1}-12-30`, `--format=${LOG_FORMAT}`,
    ],
    onChunk,
  );
  if (result.code !== 0) throw failure(result);
  if (pending !== '') handleRecord(pending);
  return commits;
}

/**
 * Reads several repos (up to 8 at a time) and merges the commits, keeping the first
 * occurrence of each hash in `repos` order. Repos git cannot read are listed in `skipped`.
 */
export async function collectCommits(
  repos: string[],
  opts: ReadOptions,
  onProgress?: (done: number, total: number) => void,
): Promise<CollectResult> {
  const perRepo: Commit[][] = repos.map(() => []);
  const skipped: CollectResult['skipped'] = [];
  let done = 0;

  await mapWithLimit(repos, REPO_CONCURRENCY, async (repo, index) => {
    try {
      perRepo[index] = await readCommits(repo, opts);
    } catch (error) {
      skipped.push({ repo, reason: error instanceof Error ? error.message : String(error) });
    }
    onProgress?.(++done, repos.length);
  });

  const seen = new Set<string>();
  const commits: Commit[] = [];
  for (const list of perRepo) {
    for (const commit of list) {
      if (seen.has(commit.hash)) continue;
      seen.add(commit.hash);
      commits.push(commit);
    }
  }
  skipped.sort((a, b) => a.repo.localeCompare(b.repo));
  return { commits, skipped };
}
