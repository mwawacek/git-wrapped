import { execFile, spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createFixtureRepo, makeTempDir } from '../../test/helpers/fixture-repo.js';
import { collectCommits, readCommits } from './read-commits.js';

const exec = promisify(execFile);

const ME = 'me@example.com';
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };

async function git(dir: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  const { stdout } = await exec('git', ['-C', dir, '-c', 'commit.gpgsign=false', ...args], {
    env: { ...GIT_ENV, ...env },
  });
  return stdout;
}

function identity(email: string, authorDate: string, committerDate = authorDate): NodeJS.ProcessEnv {
  return {
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: email,
    GIT_AUTHOR_DATE: authorDate,
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: email,
    GIT_COMMITTER_DATE: committerDate,
  };
}

beforeAll(() => {
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  return () => vi.unstubAllEnvs();
});

describe('readCommits', () => {
  it('returns only commits whose author email is in the identity list, lowercased', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'mine', date: '2026-03-01T10:00:00+00:00', email: 'Me@Example.com', files: { a: '1' } },
      { message: 'theirs', date: '2026-03-02T10:00:00+00:00', email: 'other@example.com', files: { b: '1' } },
    ]);
    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commits.map((c) => c.subject)).toEqual(['mine']);
    expect(commits[0]).toMatchObject({ authorEmail: ME, repo: dir });
  });

  it('keeps only author dates inside the year, judged in the commit own offset', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'before', date: '2025-12-31T23:59:59+00:00', files: { a: '1' } },
      { message: 'first', date: '2026-01-01T00:00:00+00:00', files: { a: '2' } },
      { message: 'last', date: '2026-12-31T23:59:59+00:00', files: { a: '3' } },
      { message: 'next', date: '2027-01-01T00:00:00+00:00', files: { a: '4' } },
    ]);
    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commits.map((c) => c.subject).sort()).toEqual(['first', 'last']);
  });

  it('judges the year by the local date, not UTC, for non-UTC offsets', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      // 2025-12-31T15:30Z in UTC, but already 2026 in Tokyo
      { message: 'tokyo new year', date: '2026-01-01T00:30:00+09:00', files: { a: '1' } },
      // 2026-01-01T04:30Z in UTC, but still 2025 in New York
      { message: 'new york eve', date: '2025-12-31T23:30:00-05:00', files: { a: '2' } },
    ]);
    const in2026 = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(in2026.map((c) => c.subject)).toEqual(['tokyo new year']);
    const in2025 = await readCommits(dir, { emails: [ME], year: 2025 });
    expect(in2025.map((c) => c.subject)).toEqual(['new york eve']);
  });

  it('excludes merge commits', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'base', date: '2026-03-01T10:00:00+00:00', files: { a: '1' } },
    ]);
    await git(dir, ['checkout', '-q', '-b', 'topic']);
    await writeFile(join(dir, 'b'), '1');
    await git(dir, ['add', '-A']);
    await git(dir, ['commit', '-q', '-m', 'on topic'], identity(ME, '2026-03-02T10:00:00+00:00'));
    await git(dir, ['checkout', '-q', 'main']);
    await writeFile(join(dir, 'c'), '1');
    await git(dir, ['add', '-A']);
    await git(dir, ['commit', '-q', '-m', 'on main'], identity(ME, '2026-03-03T10:00:00+00:00'));
    await git(dir, ['merge', '-q', '--no-ff', '-m', 'merge topic', 'topic'], identity(ME, '2026-03-04T10:00:00+00:00'));

    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commits.map((c) => c.subject).sort()).toEqual(['base', 'on main', 'on topic']);
  });

  it('keeps the commit offset in authorDate', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'tokyo', date: '2026-03-06T23:14:00+09:00', files: { a: '1' } },
    ]);
    const [commit] = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commit?.authorDate).toBe('2026-03-06T23:14:00+09:00');
  });

  it('reports added and deleted lines, zero for binary files', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'one', date: '2026-03-01T10:00:00+00:00', files: { 'a.txt': 'x\ny\nz\n', 'bin.dat': 'ab\u0000\u0001cd' } },
      { message: 'two', date: '2026-03-02T10:00:00+00:00', files: { 'a.txt': 'x\nq\n', 'bin.dat': 'zz\u0000\u0002' } },
    ]);
    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    const bySubject = Object.fromEntries(commits.map((c) => [c.subject, c.files]));
    expect(bySubject.one).toEqual(
      expect.arrayContaining([
        { path: 'a.txt', added: 3, deleted: 0 },
        { path: 'bin.dat', added: 0, deleted: 0 },
      ]),
    );
    expect(bySubject.two).toEqual(
      expect.arrayContaining([
        { path: 'a.txt', added: 1, deleted: 2 },
        { path: 'bin.dat', added: 0, deleted: 0 },
      ]),
    );
  });

  it('reports a rename under the new path', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'add', date: '2026-03-01T10:00:00+00:00', files: { 'old.txt': 'a\nb\nc\nd\ne\n' } },
    ]);
    await git(dir, ['mv', 'old.txt', 'new.txt']);
    await git(dir, ['commit', '-q', '-m', 'rename'], identity(ME, '2026-03-02T10:00:00+00:00'));
    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commits.find((c) => c.subject === 'rename')?.files).toEqual([{ path: 'new.txt', added: 0, deleted: 0 }]);
  });

  it('parses tabs, quotes, blank lines in the body and non-ascii file names exactly', async () => {
    const message = 'fix: "quoted"\tand tabbed\n\nfirst paragraph\n\nsecond paragraph\n\nSigned-off-by: Someone <s@example.com>';
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message, date: '2026-03-01T10:00:00+00:00', files: { 'my file ü.ts': 'a\nb\n' } },
    ]);
    const [commit] = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commit?.subject).toBe('fix: "quoted"\tand tabbed');
    expect(commit?.body).toBe('first paragraph\n\nsecond paragraph\n\nSigned-off-by: Someone <s@example.com>');
    expect(commit?.files).toEqual([{ path: 'my file ü.ts', added: 2, deleted: 0 }]);
  });

  it('gives an empty body for a subject-only commit', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'only subject', date: '2026-03-01T10:00:00+00:00', files: { a: '1' } },
    ]);
    const [commit] = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commit?.body).toBe('');
  });

  it('matches identities exactly, not as a substring of another address', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'mine', date: '2026-03-01T10:00:00+00:00', files: { a: '1' } },
      { message: 'longer address', date: '2026-03-02T10:00:00+00:00', email: `not${ME}`, files: { a: '2' } },
      { message: 'second identity', date: '2026-03-03T10:00:00+00:00', email: 'Work@Corp.example', files: { a: '3' } },
    ]);
    const commits = await readCommits(dir, { emails: [ME, 'work@corp.example'], year: 2026 });
    expect(commits.map((c) => c.subject).sort()).toEqual(['mine', 'second identity']);
  });

  it('applies .mailmap to the author email', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'old identity', date: '2026-03-01T10:00:00+00:00', email: 'old@corp.example', files: { a: '1' } },
    ]);
    await writeFile(join(dir, '.mailmap'), `Fixture <${ME}> <old@corp.example>\n`);
    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commits.map((c) => c.subject)).toEqual(['old identity']);
    expect(commits[0]?.authorEmail).toBe(ME);
  });

  it('includes a commit authored in the year but rebased into the following year', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'base', date: '2026-03-01T10:00:00+00:00', files: { a: '1' } },
    ]);
    await writeFile(join(dir, 'b'), '1');
    await git(dir, ['add', '-A']);
    await git(dir, ['commit', '-q', '-m', 'rebased'], identity(ME, '2026-06-01T10:00:00+00:00', '2027-02-01T10:00:00+00:00'));
    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commits.map((c) => c.subject).sort()).toEqual(['base', 'rebased']);
  });

  it('ignores the commits git stash creates', async () => {
    const dir = await createFixtureRepo(await makeTempDir(), [
      { message: 'real work', date: '2026-03-01T10:00:00+00:00', files: { 'a.txt': '1' } },
    ]);
    await writeFile(join(dir, 'a.txt'), 'changed');
    await writeFile(join(dir, 'untracked.txt'), 'new');
    await git(dir, ['add', 'a.txt']);
    await git(dir, ['stash', 'push', '-u', '-q', '-m', 'stashword'], identity(ME, '2026-03-02T10:00:00+00:00'));
    expect((await git(dir, ['stash', 'list'])).trim()).not.toBe('');

    const commits = await readCommits(dir, { emails: [ME], year: 2026 });
    expect(commits.map((c) => c.subject)).toEqual(['real work']);
  });

  it('returns an empty list for a repo without commits', async () => {
    const dir = await makeTempDir();
    await git(dir, ['init', '-q', '-b', 'main']);
    expect(await readCommits(dir, { emails: [ME], year: 2026 })).toEqual([]);
  });

  it('rejects with the first line of git stderr when git fails', async () => {
    const dir = await makeTempDir();
    await mkdir(join(dir, '.git'));
    await writeFile(join(dir, '.git', 'HEAD'), 'garbage');
    await expect(readCommits(dir, { emails: [ME], year: 2026 })).rejects.toThrow(/\S/);
  });
});

/** Builds a linear history of `count` commits in 2026 using git fast-import. */
async function createBulkRepo(dir: string, count: number): Promise<void> {
  await mkdir(dir, { recursive: true });
  await git(dir, ['init', '-q', '-b', 'main']);
  const start = Date.UTC(2026, 0, 1) / 1000;
  const lines: string[] = [];
  for (let i = 1; i <= count; i++) {
    const stamp = `${start + i * 60} +0000`;
    const message = `commit ${i}`;
    lines.push(
      'commit refs/heads/main',
      `mark :${i}`,
      `author Fixture <${ME}> ${stamp}`,
      `committer Fixture <${ME}> ${stamp}`,
      `data ${Buffer.byteLength(message)}`,
      message,
    );
    if (i > 1) lines.push(`from :${i - 1}`);
    lines.push('M 644 inline f.txt', `data ${Buffer.byteLength(`${i}\n`)}`, `${i}`, '');
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn('git', ['-C', dir, 'fast-import', '--quiet'], { env: GIT_ENV, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr))));
    child.stdin.end(`${lines.join('\n')}\n`);
  });
}

describe('collectCommits', () => {
  it('returns a commit present in two clones once', async () => {
    const root = await makeTempDir();
    const original = await createFixtureRepo(join(root, 'original'), [
      { message: 'shared', date: '2026-03-01T10:00:00+00:00', files: { a: '1' } },
    ]);
    const clone = join(root, 'clone');
    await exec('git', ['clone', '-q', original, clone], { env: GIT_ENV });

    const result = await collectCommits([original, clone], { emails: [ME], year: 2026 });
    expect(result.commits).toHaveLength(1);
    expect(result.commits[0]?.repo).toBe(original);
    expect(result.skipped).toEqual([]);
  });

  it('does not skip a repo without commits', async () => {
    const dir = await makeTempDir();
    await git(dir, ['init', '-q', '-b', 'main']);
    const result = await collectCommits([dir], { emails: [ME], year: 2026 });
    expect(result).toEqual({ commits: [], skipped: [] });
  });

  it('skips a repo with a corrupt .git and still reads the others', async () => {
    const root = await makeTempDir();
    const good = await createFixtureRepo(join(root, 'good'), [
      { message: 'fine', date: '2026-03-01T10:00:00+00:00', files: { a: '1' } },
    ]);
    const bad = join(root, 'bad');
    await mkdir(join(bad, '.git'), { recursive: true });
    await writeFile(join(bad, '.git', 'HEAD'), 'garbage');

    const result = await collectCommits([bad, good], { emails: [ME], year: 2026 });
    expect(result.commits.map((c) => c.subject)).toEqual(['fine']);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.repo).toBe(bad);
    expect(result.skipped[0]?.reason).toMatch(/\S/);
  });

  it('reports skip reasons in English whatever the user locale', async () => {
    vi.stubEnv('LANG', 'de_DE.UTF-8');
    vi.stubEnv('LC_ALL', 'de_DE.UTF-8');
    vi.stubEnv('LC_MESSAGES', 'de_DE.UTF-8');
    const bad = join(await makeTempDir(), 'bad');
    await mkdir(join(bad, '.git'), { recursive: true });
    await writeFile(join(bad, '.git', 'HEAD'), 'garbage');

    const result = await collectCommits([bad], { emails: [ME], year: 2026 });
    expect(result.skipped[0]?.reason).toMatch(/^fatal: not a git repository/);
  });

  it('reports progress once per repo with a constant total', async () => {
    const root = await makeTempDir();
    const repos = await Promise.all(
      ['a', 'b', 'c'].map((name) =>
        createFixtureRepo(join(root, name), [{ message: name, date: '2026-03-01T10:00:00+00:00', files: { f: name } }]),
      ),
    );
    const calls: [number, number][] = [];
    await collectCommits(repos, { emails: [ME], year: 2026 }, (done, total) => calls.push([done, total]));
    expect(calls).toEqual([[1, 3], [2, 3], [3, 3]]);
  });

  it('reads a repo with 3,000 commits completely', async () => {
    const dir = await makeTempDir();
    await createBulkRepo(dir, 3000);
    const started = Date.now();
    const result = await collectCommits([dir], { emails: [ME], year: 2026 });
    expect(result.commits).toHaveLength(3000);
    expect(result.commits.every((c) => c.files.length === 1)).toBe(true);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 20_000);
});
