import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGhExec, fakeGhFixture, type FakeGhFixture } from '../../test/helpers/fake-gh.js';
import { parseCliArgs } from './args.js';
import { loadGithub } from './github-source.js';
import type { RunDeps } from './run.js';

const NOW = new Date(2026, 11, 9);

let logs: string[];
let errors: string[];

beforeEach(() => {
  logs = [];
  errors = [];
});

function depsFor(exec: RunDeps['exec']): RunDeps {
  return {
    exec,
    prompter: { isInteractive: false, confirm: async () => false },
    log: (line) => logs.push(line),
    logError: (line) => errors.push(line),
    webDir: '/unused',
    now: NOW,
    cwd: '/unused',
    timeZone: 'Europe/Berlin',
    sleep: async () => undefined,
  };
}

function load(fixture: FakeGhFixture, argv: string[] = [], opts: { installed?: boolean } = {}) {
  const exec = fakeGhExec(fixture, opts);
  const result = loadGithub(parseCliArgs(['--year', '2026', ...argv], NOW, '/'), depsFor(exec));
  return { exec, result };
}

describe('loadGithub', () => {
  it('fails without calling gh api when gh is not installed', async () => {
    const { exec, result } = load(fakeGhFixture(), [], { installed: false });
    expect(await result).toEqual({ ok: false, exitCode: 1 });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('https://cli.github.com');
    expect(errors[0]).toContain('git-wrapped <path>');
    expect(exec.ghCalls.filter((args) => args[0] === 'api')).toEqual([]);
  });

  it('fails when gh is not logged in', async () => {
    const { result } = load(fakeGhFixture({ loggedOut: true }));
    expect(await result).toEqual({ ok: false, exitCode: 1 });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('gh auth login');
  });

  it('reads commits, pull requests and reviews of the viewer', async () => {
    const { result } = load(fakeGhFixture());
    const loaded = await result;
    expect(errors).toEqual([]);
    if (!loaded.ok) throw new Error('expected ok');
    expect(loaded.data.identities).toEqual(['@octo']);
    expect(loaded.data.commits).toHaveLength(25);
    // The fake answers every `nodes(ids:)` batch with 10 added and 2 deleted lines per commit.
    expect(loaded.data.commits.every((c) => c.lineTotals?.added === 10 && c.lineTotals?.deleted === 2)).toBe(true);
    expect(loaded.data.pullRequests).toMatchObject({ opened: 3, merged: 2 });
    // The fixture's review on octo's own pull request does not count.
    expect(loaded.data.reviews).toEqual({ total: 2, approvals: 1, changesRequested: 1, reviewedPullRequests: 2 });
    expect(logs[0]).toBe('Reading GitHub activity of @octo in 2026 (times in Europe/Berlin)');
    expect(logs).toContain('Reading commits: 1/1 repositories');
  });

  it('uses --timezone over the machine zone', async () => {
    const { result } = load(fakeGhFixture(), ['--timezone', 'Asia/Tokyo']);
    expect((await result).ok).toBe(true);
    expect(logs[0]).toBe('Reading GitHub activity of @octo in 2026 (times in Asia/Tokyo)');
  });

  it('warns that --email does not apply and still succeeds', async () => {
    const { result } = load(fakeGhFixture(), ['--email', 'a@b.c']);
    expect((await result).ok).toBe(true);
    expect(logs).toContain(
      "Warning: --email only applies to local repositories; on GitHub your account's commits count.",
    );
  });

  it('warns once per SSO owner and not per repository', async () => {
    const { result } = load(
      fakeGhFixture({
        repos: [
          { nameWithOwner: 'octo/app', commits: 25 },
          { nameWithOwner: 'acme/one', commits: 3, access: 'sso' },
          { nameWithOwner: 'acme/two', commits: 3, access: 'sso' },
        ],
      }),
    );
    expect((await result).ok).toBe(true);
    const warnings = logs.filter((l) => l.startsWith('Warning:'));
    expect(warnings).toEqual([
      'Warning: skipped the repositories of acme: the organization requires SSO authorization. Run "gh auth refresh" and authorize it.',
      'Warning: 2 of 3 repositories could not be read; your story is based on the rest.',
    ]);
  });

  it('names other organizations when owners were named and the list was partial too', async () => {
    const { result } = load(
      fakeGhFixture({
        ssoPartial: true,
        repos: [
          { nameWithOwner: 'octo/app', commits: 25 },
          { nameWithOwner: 'acme/one', commits: 3, access: 'sso' },
        ],
      }),
    );
    expect((await result).ok).toBe(true);
    expect(logs).toContain(
      'Warning: other organizations require SSO authorization and were left out. Run "gh auth refresh" and authorize them.',
    );
  });

  it('keeps the generic SSO warning when no owner was named', async () => {
    const { result } = load(fakeGhFixture({ ssoPartial: true }));
    expect((await result).ok).toBe(true);
    expect(logs.filter((l) => l.startsWith('Warning:'))).toEqual([
      'Warning: some organizations require SSO authorization and were left out. Run "gh auth refresh" and authorize them.',
    ]);
  });

  it('sums up skipped repositories after the per-repository warnings', async () => {
    const { result } = load(
      fakeGhFixture({
        repos: [
          { nameWithOwner: 'octo/app', commits: 25 },
          { nameWithOwner: 'octo/gone', commits: 0, access: 'not-found' },
        ],
      }),
    );
    expect((await result).ok).toBe(true);
    expect(logs.filter((l) => l.startsWith('Warning:'))).toEqual([
      "Warning: skipped octo/gone: Could not resolve to a Repository with the name 'octo/gone'.",
      'Warning: 1 of 2 repositories could not be read; your story is based on the rest.',
    ]);
  });

  it('warns when a month of the repository list was cut off', async () => {
    const repos = Array.from({ length: 100 }, (_, i) => ({ nameWithOwner: `octo/r${i}`, commits: 0 }));
    const { result } = load(fakeGhFixture({ repos, repoListTotal: 150 }));
    expect((await result).ok).toBe(true);
    expect(logs).toContain(
      'Warning: you committed to more than 100 repositories in one month; some may be missing.',
    );
  });

  it('leaves out pull requests when their query fails', async () => {
    const { result } = load(fakeGhFixture({ pullRequests: 'error' }));
    const loaded = await result;
    if (!loaded.ok) throw new Error('expected ok');
    expect(logs).toContain('Warning: could not read your pull requests: Something went wrong');
    expect(loaded.data.pullRequests).toBeUndefined();
    expect(loaded.data.reviews).toBeDefined();
  });

  it('leaves out reviews when their response has an unexpected shape', async () => {
    const { result } = load(fakeGhFixture({ reviews: 'malformed' }));
    const loaded = await result;
    if (!loaded.ok) throw new Error('expected ok');
    expect(logs.some((l) => l.startsWith('Warning: could not read your reviews: '))).toBe(true);
    expect(loaded.data.reviews).toBeUndefined();
    expect(loaded.data.pullRequests).toBeDefined();
  });

  it('ends the open progress line before the rate-limit message on a terminal', async () => {
    const writes: string[] = [];
    const isTTY = process.stdout.isTTY;
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
      writes.push(String(text));
      return true;
    });
    process.stdout.isTTY = true;
    try {
      const repos = [
        ...['a', 'b', 'c', 'd'].map((name) => ({ nameWithOwner: `octo/${name}`, commits: 1 })),
        { nameWithOwner: 'octo/limited', commits: 1, access: 'rate-limited' as const },
      ];
      const { result } = load(fakeGhFixture({ repos }));
      expect((await result).ok).toBe(false);
    } finally {
      write.mockRestore();
      process.stdout.isTTY = isTTY;
    }
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.join('').endsWith('\n')).toBe(true);
  });

  it('ends with the reset time when the rate limit is used up', async () => {
    const { result } = load(fakeGhFixture({ repos: [{ nameWithOwner: 'octo/app', commits: 25, access: 'rate-limited' }] }));
    expect(await result).toEqual({ ok: false, exitCode: 1 });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/rate limit is used up\. Try again after \d{2}:\d{2}\./);
  });
});
