import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fakeGhFixture, writeFakeGh } from '../helpers/fake-gh.js';
import { createFixtureRepo, makeTempDir, type FixtureCommit } from '../helpers/fixture-repo.js';

const exec = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'dist', 'cli', 'index.js');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

interface Running {
  child: ChildProcess;
  exited: Promise<number | null>;
  url: Promise<string>;
}

const children: ChildProcess[] = [];

function startCli(args: string[], env: NodeJS.ProcessEnv): Running {
  const child = spawn('node', [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let out = '';
  const url = new Promise<string>((resolve, reject) => {
    child.stdout!.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(out);
      if (match) resolve(match[0]);
    });
    child.on('exit', () => reject(new Error(`CLI exited before printing a URL. Output:\n${out}`)));
  });
  url.catch(() => undefined);
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
  return { child, exited, url };
}

async function runCli(args: string[], env: NodeJS.ProcessEnv) {
  try {
    const { stdout, stderr } = await exec('node', [CLI, ...args], { env });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code: number; stdout: string; stderr: string };
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}

function day(index: number): string {
  const d = new Date(Date.UTC(2026, 0, 5 + index * 7));
  return `${d.toISOString().slice(0, 10)}T10:00:00+00:00`;
}

function commit(index: number, partial: Partial<FixtureCommit> = {}): FixtureCommit {
  return {
    message: `feat: change ${index}`,
    date: day(index),
    files: { 'src/app.ts': `export const v = ${index};\n`.repeat(index + 1) },
    ...partial,
  };
}

describe('built CLI', () => {
  let env: NodeJS.ProcessEnv;
  let configDir: string;

  beforeAll(async () => {
    await exec(NPM, ['run', 'build'], { cwd: ROOT, shell: process.platform === 'win32' });
    configDir = await mkdtemp(join(tmpdir(), 'git-wrapped-e2e-'));
    const emptyConfig = join(configDir, 'gitconfig');
    await writeFile(emptyConfig, '');
    env = { ...process.env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' };
    delete env.DEBUG;
  }, 120_000);

  afterAll(async () => {
    for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
    await rm(configDir, { recursive: true, force: true });
  });

  it('serves a complete Wrapped for a fixture root', async () => {
    const root = await makeTempDir();
    // alpha: package-lock.json changes in every commit (most changed file if lockfiles were
    // counted); src/app.ts only in a few. beta: lib/util.ts is the most changed real file.
    const lockfile = (i: number): Record<string, string> => ({
      'package-lock.json': `{"lock":${i}}\n`.repeat(500),
    });
    const mine: FixtureCommit[] = Array.from({ length: 15 }, (_, i) =>
      commit(i, { files: i < 6 && i !== 3 ? { ...lockfile(i), 'src/app.ts': `export const v = ${i};\n` } : lockfile(i) }),
    );
    mine[3] = commit(3, { message: 'chore: update deps', files: lockfile(3) });
    mine[5] = { ...mine[5]!, date: '2026-03-10T02:30:00+00:00' };
    mine[9] = { ...mine[9]!, date: '2026-04-14T03:10:00+00:00' };
    mine[7] = { ...mine[7]!, message: 'feat: add parser\n\nCo-Authored-By: Claude <noreply@anthropic.com>' };
    const other: FixtureCommit[] = Array.from({ length: 15 }, (_, i) =>
      commit(i + 15, {
        files: i < 10 ? { 'lib/util.ts': `export const u = ${i};\n`.repeat(i + 1) } : { 'lib/other.ts': `${i}\n` },
      }),
    );
    const foreign: FixtureCommit[] = Array.from({ length: 5 }, (_, i) =>
      commit(i, { email: 'someone@else.dev', files: { 'foreign.txt': `${i}\n` } }),
    );
    await createFixtureRepo(join(root, 'alpha'), [...mine, ...foreign]);
    await createFixtureRepo(join(root, 'beta'), other);

    const cli = startCli([root, '--year', '2026', '--email', 'me@example.com', '--ai', 'none', '--no-open'], env);
    try {
      const url = await cli.url;

      const wrapped = (await (await fetch(`${url}/api/wrapped`)).json()) as {
        stats: { totalCommits: number; aiCommits: number; lateNightCommits: number; topFile: { path: string } };
        commentary: { source: string };
      };
      expect(wrapped.stats.totalCommits).toBe(30);
      expect(wrapped.stats.aiCommits).toBe(1);
      expect(wrapped.stats.lateNightCommits).toBe(2);
      expect(wrapped.stats.topFile.path).toBe('lib/util.ts');
      expect(wrapped.commentary.source).toBe('rules');

      const page = await fetch(`${url}/`);
      expect(page.headers.get('content-type')).toContain('text/html');
      expect(await page.text()).toContain('id="root"');

      const started = Date.now();
      cli.child.kill('SIGINT');
      expect(await cli.exited).toBe(0);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      cli.child.kill('SIGKILL');
    }
  }, 30_000);

  // The fake gh is a script with a shebang, which Windows cannot start.
  it.skipIf(process.platform === 'win32')('reads GitHub through gh when no path is given', async () => {
    const binDir = await makeTempDir();
    const fixture = fakeGhFixture();
    await writeFakeGh(binDir, fixture);
    const cli = startCli(['--year', '2026', '--ai', 'none', '--no-open'], {
      ...env,
      PATH: `${binDir}${delimiter}${env.PATH ?? ''}`,
    });
    try {
      const url = await cli.url;
      const wrapped = (await (await fetch(`${url}/api/wrapped`)).json()) as {
        source: string;
        stats: { totalCommits: number };
      };
      expect(wrapped.source).toBe('github');
      expect(wrapped.stats.totalCommits).toBe(fixture.repos[0]!.commits);
    } finally {
      cli.child.kill('SIGKILL');
    }
  }, 30_000);

  it('builds a production React bundle even under the test runner', async () => {
    expect(process.env.NODE_ENV).toBe('test');
    const assets = join(ROOT, 'dist', 'web', 'assets');
    const scripts = (await readdir(assets)).filter((name) => name.endsWith('.js'));
    expect(scripts.length).toBeGreaterThan(0);
    for (const name of scripts) {
      expect(await readFile(join(assets, name), 'utf8')).not.toContain('Download the React DevTools');
    }
  });

  it('prints usage for --help', async () => {
    const result = await runCli(['--help'], env);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('Usage: git-wrapped');
    expect(result.stdout).toContain('--no-open');
  });

  it('fails with one line and no stack trace when no repositories are found', async () => {
    const empty = await makeTempDir();
    const result = await runCli([empty, '--no-open'], env);
    expect(result.code).toBe(1);
    const lines = result.stderr.trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('no Git repositories were found');
    expect(result.stdout).toBe('');
    expect(result.stderr).not.toMatch(/\n\s+at /);
  });

  it('packs only the built output', async () => {
    // The build ran in beforeAll; prepack would print its output into the JSON on stdout.
    const { stdout } = await exec(NPM, ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: ROOT, shell: process.platform === 'win32' });
    const [pack] = JSON.parse(stdout) as { files: { path: string }[] }[];
    const paths = pack!.files.map((file) => file.path);
    expect(paths).toContain('dist/cli/index.js');
    expect(paths).toContain('dist/web/index.html');
    const forbidden = ['src/', 'web/', 'test/'];
    for (const required of ['package.json', 'README.md', 'LICENSE']) expect(paths).toContain(required);
    expect(paths.filter((path) => !['package.json', 'README.md', 'LICENSE'].includes(path) && !path.startsWith('dist/'))).toEqual([]);
    expect(paths.filter((path) => forbidden.some((prefix) => path.startsWith(prefix)))).toEqual([]);

    const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
  }, 30_000);
});
