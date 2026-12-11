import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGhExec, fakeGhFixture } from '../../test/helpers/fake-gh.js';
import { createFixtureRepo, makeTempDir, type FixtureCommit } from '../../test/helpers/fixture-repo.js';
import { buildCloudPayload } from '../commentary/payload.js';
import type { Exec } from '../commentary/providers.js';
import type { WrappedPayload } from '../shared/types.js';
import type { RunningServer } from '../server/server.js';
import { MIN_COMMITS, run, type RunDeps } from './run.js';

const exec: Exec = {
  run: async () => ({ code: 1, stdout: '' }),
  which: async () => false,
  fetch: (() => Promise.reject(new Error('offline'))) as typeof fetch,
};

const NOW = new Date(2026, 11, 9);

const ollamaAnswer = { archetype: 'streaker', roast: 'All in on repo.', cardLines: { intro: 'repo again' } };
const ollamaExec: Exec = {
  ...exec,
  fetch: (async (url: string) => {
    const body = String(url).endsWith('/api/tags')
      ? { models: [{ name: 'llama3' }] }
      : { message: { content: JSON.stringify(ollamaAnswer) } };
    return { ok: true, json: async () => body } as Response;
  }) as unknown as typeof fetch,
};

function commits(n: number, email = 'me@example.com'): FixtureCommit[] {
  return Array.from({ length: n }, (_, i) => ({
    message: i % 3 === 0 ? `fix: thing ${i}` : `feat: thing ${i}`,
    date: `2026-03-${String((i % 28) + 1).padStart(2, '0')}T10:00:00+00:00`,
    email,
    files: { [`f${i % 4}.txt`]: `v${i}` },
  }));
}

let logs: string[];
let errors: string[];
let servers: RunningServer[];
let deps: RunDeps;

beforeEach(async () => {
  logs = [];
  errors = [];
  servers = [];
  const emptyConfig = join(await makeTempDir(), 'gitconfig');
  await writeFile(emptyConfig, '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', emptyConfig);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  const webDir = await makeTempDir();
  await writeFile(join(webDir, 'index.html'), '<html></html>');
  deps = {
    exec,
    prompter: { isInteractive: false, confirm: async () => false },
    log: (line) => logs.push(line),
    logError: (line) => errors.push(line),
    webDir,
    now: NOW,
    cwd: await makeTempDir(),
    timeZone: 'Europe/Berlin',
    sleep: async () => undefined,
  };
  return async () => {
    await Promise.all(servers.map((s) => s.close()));
    vi.unstubAllEnvs();
  };
});

async function runCli(argv: string[]) {
  const result = await run(argv, deps);
  if (result.server) servers.push(result.server);
  return result;
}

describe('run', () => {
  it('fails for a path that does not exist', async () => {
    const result = await runCli(['/nonexistent-git-wrapped-path']);
    expect(result.exitCode).toBe(1);
    expect(logs).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('/nonexistent-git-wrapped-path');
    expect(errors[0]).not.toContain('at ');
  });

  it('fails with one line when git is not on the PATH', async () => {
    vi.stubEnv('PATH', await makeTempDir());
    const result = await runCli([deps.cwd]);
    expect(result.exitCode).toBe(1);
    expect(errors).toEqual(['git-wrapped needs Git, but no git command was found on your PATH.']);
    expect(logs).toEqual([]);
  });

  it('fails for a file', async () => {
    const file = join(deps.cwd, 'a.txt');
    await writeFile(file, 'x');
    expect((await runCli([file])).exitCode).toBe(1);
    expect(errors.join('\n')).toContain('not a directory');
  });

  it('fails when the web files are missing', async () => {
    deps.webDir = await makeTempDir();
    const result = await runCli([deps.cwd]);
    expect(result.exitCode).toBe(1);
    expect(errors.join('\n')).toContain('package is incomplete');
  });

  it('fails when no repository is found', async () => {
    const result = await runCli([deps.cwd]);
    expect(result.exitCode).toBe(1);
    expect(errors.join('\n')).toContain('no Git repositories were found');
    expect(logs).toEqual([]);
  });

  it('asks for --email when no identity can be resolved', async () => {
    await createFixtureRepo(join(deps.cwd, 'repo'), commits(1));
    const result = await runCli([deps.cwd]);
    expect(result.exitCode).toBe(1);
    expect(errors.join('\n')).toContain('--email');
  });

  it('stops with a message below the commit minimum', async () => {
    await createFixtureRepo(join(deps.cwd, 'repo'), commits(MIN_COMMITS - 1));
    const result = await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--no-open']);
    expect(result.exitCode).toBe(0);
    expect(result.server).toBeUndefined();
    const text = logs.join('\n');
    expect(text).toContain('2026');
    expect(text).toContain(`${MIN_COMMITS - 1} commits`);
    expect(text).toContain('me@example.com');
  });

  it('serves the wrapped payload and logs identities first', async () => {
    await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
    const result = await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--ai', 'none', '--no-open']);
    expect(result.exitCode).toBe(0);
    expect(result.server).toBeDefined();

    const identityLine = logs.findIndex((l) => l.includes('me@example.com'));
    const readingLine = logs.findIndex((l) => l.startsWith('Reading commits'));
    expect(identityLine).toBeGreaterThanOrEqual(0);
    expect(identityLine).toBeLessThan(readingLine);
    expect(logs.some((l) => /^Your Wrapped is ready: http:\/\/127\.0\.0\.1:\d+$/.test(l))).toBe(true);
    expect(logs).toContain('Press Ctrl+C to stop.');

    const body = (await (await fetch(`${result.server!.url}/api/wrapped`)).json()) as WrappedPayload;
    expect(body.year).toBe(2026);
    expect(body.identities).toEqual(['me@example.com']);
    expect(body.stats.totalCommits).toBe(25);
    expect(body.commentary.source).toBe('rules');
  });

  it('does not probe for providers with --ai none', async () => {
    await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
    const fetchSpy = vi.fn(exec.fetch);
    const whichSpy = vi.fn(exec.which);
    deps.exec = { ...exec, fetch: fetchSpy as typeof fetch, which: whichSpy };
    const result = await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--ai', 'none', '--no-open']);
    expect(result.exitCode).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(whichSpy).not.toHaveBeenCalled();
  });

  it('warns about an explicit provider that is not available and continues', async () => {
    await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
    const result = await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--ai', 'claude', '--no-open']);
    expect(result.exitCode).toBe(0);
    expect(logs.some((l) => l.includes('claude is not available'))).toBe(true);
  });

  it('warns about a skipped repo without failing', async () => {
    await createFixtureRepo(join(deps.cwd, 'good'), commits(25));
    await mkdir(join(deps.cwd, 'broken', '.git'), { recursive: true });
    const result = await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--ai', 'none', '--no-open']);
    expect(result.exitCode).toBe(0);
    expect(logs.some((l) => l.startsWith('Warning: skipped') && l.includes('broken'))).toBe(true);
  });

  describe('masked commentary', () => {
    async function servedPayload(argv: string[]): Promise<WrappedPayload> {
      await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
      const result = await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--no-open', ...argv]);
      return (await (await fetch(`${result.server!.url}/api/wrapped`)).json()) as WrappedPayload;
    }

    it('is set to the rule-based commentary when Ollama wrote the commentary', async () => {
      deps.exec = ollamaExec;
      const body = await servedPayload(['--ai', 'ollama']);
      expect(body.commentary.source).toBe('ollama');
      expect(body.maskedCommentary?.source).toBe('rules');
      expect(body.maskedCommentary?.roast).not.toContain('repo');
    });

    it('is absent for rule-based commentary', async () => {
      const body = await servedPayload(['--ai', 'none']);
      expect(body.commentary.source).toBe('rules');
      expect('maskedCommentary' in body).toBe(false);
    });

    it('is absent for commentary from a cloud CLI', async () => {
      deps.exec = {
        ...exec,
        which: async () => true,
        run: async () => ({ code: 0, stdout: JSON.stringify({ is_error: false, structured_output: ollamaAnswer }) }),
      };
      const body = await servedPayload(['--ai', 'claude']);
      expect(body.commentary.source).toBe('claude');
      expect('maskedCommentary' in body).toBe(false);
    });
  });

  describe('commentary progress', () => {
    const argv = (ai: string) => [deps.cwd, '--year', '2026', '--email', 'me@example.com', '--ai', ai, '--no-open'];

    it('says which provider it asks before the call', async () => {
      await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
      deps.exec = ollamaExec;
      await runCli(argv('ollama'));
      const asking = logs.indexOf('Asking Ollama for commentary (up to 60 seconds)...');
      expect(asking).toBeGreaterThanOrEqual(0);
      expect(asking).toBeLessThan(logs.findIndex((l) => l.startsWith('Your Wrapped is ready')));
      expect(logs.some((l) => l.includes('did not return usable commentary'))).toBe(false);
    });

    it('says when the provider gave no usable answer', async () => {
      await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
      deps.exec = { ...exec, which: async () => true, run: async () => ({ code: 1, stdout: '' }) };
      await runCli(argv('claude'));
      expect(logs).toContain('Asking Claude Code for commentary (up to 60 seconds)...');
      expect(logs).toContain('Claude Code did not return usable commentary. Using built-in commentary instead.');
    });

    it('says nothing about a provider with --ai none', async () => {
      await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
      await runCli(argv('none'));
      expect(logs.some((l) => l.startsWith('Asking'))).toBe(false);
    });
  });

  it('asks before using a cloud CLI, shows only the cloud payload, and sends nothing on decline', async () => {
    const fixture = commits(25);
    await createFixtureRepo(join(deps.cwd, 'secret-repo-name'), fixture);
    const run = vi.fn(async () => ({ code: 0, stdout: '' }));
    deps.exec = { ...exec, which: async (cmd) => cmd === 'claude', run };
    const questions: string[] = [];
    deps.prompter = {
      isInteractive: true,
      confirm: async (question) => {
        questions.push(question);
        return false;
      },
    };

    const result = await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--no-open']);
    const body = (await (await fetch(`${result.server!.url}/api/wrapped`)).json()) as WrappedPayload;

    expect(questions).toHaveLength(1);
    expect(questions[0]).toContain(JSON.stringify(buildCloudPayload(body.stats, 2026), null, 2));
    expect(questions[0]).not.toContain('secret-repo-name');
    for (const { message } of fixture) expect(questions[0]).not.toContain(message);
    expect(run).not.toHaveBeenCalled();
    expect(body.commentary.source).toBe('rules');
  });

  it('warns once per unreadable directory, at most five times', async () => {
    await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
    const locked = Array.from({ length: 7 }, (_, i) => join(deps.cwd, `locked-${i}`));
    for (const dir of locked) {
      await mkdir(dir);
      await chmod(dir, 0o000);
    }
    try {
      await runCli([deps.cwd, '--year', '2026', '--email', 'me@example.com', '--ai', 'none', '--no-open']);
    } finally {
      for (const dir of locked) await chmod(dir, 0o755);
    }
    const warnings = logs.filter((l) => l.startsWith('Warning: could not read'));
    expect(warnings).toEqual(locked.slice(0, 5).map((dir) => `Warning: could not read ${dir}`));
    expect(logs).toContain('...and 2 more');
  });

  it('merges the repositories of several paths', async () => {
    const first = join(deps.cwd, 'first');
    const second = join(deps.cwd, 'second');
    await createFixtureRepo(join(first, 'a'), commits(12));
    // Different messages, so the two repos share no commit hash.
    await createFixtureRepo(join(second, 'b'), commits(13).map((c) => ({ ...c, message: `${c.message} in b` })));
    const result = await runCli([first, second, '--year', '2026', '--email', 'me@example.com', '--ai', 'none', '--no-open']);
    expect(logs).toContain(`Found 2 Git repositories under ${first}, ${second}`);
    const body = (await (await fetch(`${result.server!.url}/api/wrapped`)).json()) as WrappedPayload;
    expect(body.source).toBe('local');
    expect(body.stats.totalCommits).toBe(25);
  });

  it('warns that --timezone does not apply to local repositories', async () => {
    await createFixtureRepo(join(deps.cwd, 'repo'), commits(25));
    const argv = [deps.cwd, '--year', '2026', '--email', 'me@example.com', '--ai', 'none', '--no-open'];
    const result = await runCli([...argv, '--timezone', 'Europe/Berlin']);
    expect(result.exitCode).toBe(0);
    expect(logs).toContain('Warning: --timezone only applies to GitHub; local commits keep their own time zone.');
  });

  describe('without a path', () => {
    it('fails without a server when gh is not installed', async () => {
      const result = await runCli(['--no-open']);
      expect(result.exitCode).toBe(1);
      expect(result.server).toBeUndefined();
      expect(errors.join('\n')).toContain('https://cli.github.com');
    });

    it('serves the GitHub activity', async () => {
      deps.exec = fakeGhExec(fakeGhFixture());
      const result = await runCli(['--year', '2026', '--ai', 'none', '--no-open']);
      expect(result.exitCode).toBe(0);
      const body = (await (await fetch(`${result.server!.url}/api/wrapped`)).json()) as WrappedPayload;
      expect(body.source).toBe('github');
      expect(body.identities).toEqual(['@octo']);
      expect(body.stats.totalCommits).toBe(25);
      expect(body.stats.pullRequests?.opened).toBe(3);
      expect(body.stats.reviews?.total).toBe(2);
      expect(body.stats.topFile).toBeNull();
      expect(logs.some((l) => l.startsWith('Counting commits by'))).toBe(false);
    });

    it('stops with a GitHub hint below the commit minimum', async () => {
      deps.exec = fakeGhExec(fakeGhFixture({ repos: [{ nameWithOwner: 'octo/app', commits: 5 }] }));
      const result = await runCli(['--year', '2026', '--ai', 'none', '--no-open']);
      expect(result.exitCode).toBe(0);
      expect(result.server).toBeUndefined();
      expect(logs).toContain(
        `Only 5 commits found in 2026 for @octo on GitHub; at least ${MIN_COMMITS} are needed. ` +
          'Only commits on default branches that are linked to your account count. ' +
          'Try another --year, or pass a folder to analyse local repositories.',
      );
    });
  });

  it('answers a usage error with exit code 2 and the usage text', async () => {
    const result = await runCli(['--bogus']);
    expect(result.exitCode).toBe(2);
    expect(errors.join('\n')).toContain('--bogus');
    expect(errors.join('\n')).toContain('Usage: git-wrapped');
    expect(logs).toEqual([]);
  });

  it('prints usage for --help and the version for --version', async () => {
    expect((await runCli(['--help'])).exitCode).toBe(0);
    expect(logs.join('\n')).toContain('--no-open');
    expect(errors).toEqual([]);
    logs.length = 0;
    deps.version = '1.2.3';
    expect((await runCli(['--version'])).exitCode).toBe(0);
    expect(logs).toEqual(['1.2.3']);
  });
});
