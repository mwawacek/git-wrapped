import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Commit } from '../shared/types.js';
import { makeStats } from './test-stats.js';
import { detectProviders, generateCommentary, type Exec } from './providers.js';
import { rulesCommentary } from './rules.js';
import { COMMENTARY_JSON_SCHEMA } from './schema.js';

const answer = { archetype: 'streaker', roast: 'Relentless.', cardLines: { intro: 'Hi' } };
const commits: Commit[] = [{
  hash: '1', repo: '/r', authorEmail: 'a@b.c', authorDate: '2026-01-01T00:00:00+00:00',
  subject: 'SECRET-SUBJECT-xyz', body: '', files: [],
}];
type RunOpts = { cwd: string; timeoutMs: number; input?: string };

function json(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as Response;
}

function fakeExec(over: Partial<Exec> = {}): Exec {
  return {
    run: vi.fn(async () => ({ code: 0, stdout: '' })),
    which: vi.fn(async () => true),
    fetch: vi.fn(async () => json({ models: [{ name: 'llama3' }] })) as unknown as typeof fetch,
    ...over,
  };
}

describe('detectProviders', () => {
  it('lists ollama, claude, codex in order', async () => {
    expect(await detectProviders(fakeExec())).toEqual(['ollama', 'claude', 'codex']);
  });

  it('skips ollama on a refused connection or without models', async () => {
    const refused = fakeExec({ fetch: (async () => { throw new TypeError('ECONNREFUSED'); }) as typeof fetch });
    expect(await detectProviders(refused)).toEqual(['claude', 'codex']);
    const empty = fakeExec({ fetch: (async () => json({ models: [] })) as unknown as typeof fetch });
    expect(await detectProviders(empty)).toEqual(['claude', 'codex']);
  });

  it('uses a 1 s abort signal for the ollama probe', async () => {
    const exec = fakeExec();
    await detectProviders(exec);
    const [url, init] = vi.mocked(exec.fetch).mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:11434/api/tags');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('never offers claude or codex on win32, but still detects ollama', async () => {
    const exec = fakeExec();
    expect(await detectProviders(exec, 'win32')).toEqual(['ollama']);
    expect(exec.which).not.toHaveBeenCalled();
  });

  it('offers the CLIs on darwin and linux', async () => {
    expect(await detectProviders(fakeExec(), 'darwin')).toEqual(['ollama', 'claude', 'codex']);
    expect(await detectProviders(fakeExec(), 'linux')).toEqual(['ollama', 'claude', 'codex']);
  });

  it('reflects which() for the CLIs', async () => {
    const exec = fakeExec({ which: async (cmd) => cmd === 'codex' });
    expect(await detectProviders(exec)).toEqual(['ollama', 'codex']);
  });
});

describe('Ollama: only locally stored models', () => {
  function tagsExec(models: unknown[]) {
    const fetchFn = vi.fn(async (url: string | URL | Request, _init?: RequestInit) =>
      String(url).endsWith('/api/tags')
        ? json({ models })
        : json({ message: { content: JSON.stringify(answer) } }));
    return { exec: fakeExec({ fetch: fetchFn as unknown as typeof fetch }), fetchFn };
  }

  function chatModel(fetchFn: ReturnType<typeof tagsExec>['fetchFn']): string | undefined {
    const call = fetchFn.mock.calls.find(([u]) => String(u).endsWith('/api/chat'));
    return call ? JSON.parse(call[1]!.body as string).model : undefined;
  }

  it('does not detect Ollama when it lists only cloud models', async () => {
    const { exec } = tagsExec([
      { name: 'gpt-oss:120b-cloud', model: 'gpt-oss:120b-cloud' },
      { name: 'qwen3-coder:480b', model: 'qwen3-coder:480b-Cloud' },
      { name: 'deepseek', model: 'deepseek', details: { remote_host: 'https://ollama.com' } },
    ]);
    expect(await detectProviders(exec)).toEqual(['claude', 'codex']);
  });

  it('chooses the first local model, skipping a cloud model listed before it', async () => {
    const { exec, fetchFn } = tagsExec([{ name: 'kimi:cloud', model: 'kimi:cloud' }, { name: 'llama3', model: 'llama3' }]);
    expect(await detectProviders(exec)).toEqual(['ollama', 'claude', 'codex']);
    expect(await generateCommentary('ollama', makeStats(), 2026, commits, exec)).toMatchObject({ source: 'ollama' });
    expect(chatModel(fetchFn)).toBe('llama3');
  });

  it('skips entries with a remote host or remote model, top level or in details', async () => {
    const { exec, fetchFn } = tagsExec([
      { name: 'a', model: 'a', remote_host: 'https://ollama.com:443' },
      { name: 'b', model: 'b', remote_model: 'b-big' },
      { name: 'c', model: 'c', details: { remote_model: 'c-big' } },
      { name: 'local', model: 'local' },
    ]);
    await generateCommentary('ollama', makeStats(), 2026, commits, exec);
    expect(chatModel(fetchFn)).toBe('local');
  });

  it('falls back to rules without calling the chat API when every model is remote', async () => {
    const { exec, fetchFn } = tagsExec([{ name: 'x-cloud' }]);
    expect(await generateCommentary('ollama', makeStats(), 2026, commits, exec)).toEqual(rulesCommentary(makeStats()));
    expect(chatModel(fetchFn)).toBeUndefined();
  });
});

describe('generateCommentary: claude', () => {
  it('runs claude with the documented flags in an empty temp dir, cloud payload only', async () => {
    let dir = '';
    const run = vi.fn(async (_c: string, _a: string[], opts: RunOpts) => {
      dir = opts.cwd;
      expect(existsSync(dir)).toBe(true);
      return { code: 0, stdout: JSON.stringify({ is_error: false, structured_output: answer, result: '{}' }) };
    });
    const result = await generateCommentary('claude', makeStats(), 2026, commits, fakeExec({ run }));
    expect(result).toMatchObject({ source: 'claude', archetype: 'streaker', title: 'The Streaker' });

    const [cmd, args, opts] = run.mock.calls[0]!;
    expect(cmd).toBe('claude');
    expect(args[0]).toBe('-p');
    expect(args.slice(2)).toEqual([
      '--output-format', 'json',
      '--json-schema', JSON.stringify(COMMENTARY_JSON_SCHEMA),
      '--tools', '',
      '--no-session-persistence',
      '--setting-sources', '',
    ]);
    expect(args[1]).toContain('"totalCommits":120');
    expect(args[1]).not.toContain('SECRET-SUBJECT');
    expect(args[1]).not.toContain('secret-client-shop');
    expect(opts.timeoutMs).toBe(60000);
    expect(existsSync(dir)).toBe(false);
  });

  it('falls back to the string result field', async () => {
    const run = async () => ({ code: 0, stdout: JSON.stringify({ result: JSON.stringify(answer) }) });
    const result = await generateCommentary('claude', makeStats(), 2026, commits, fakeExec({ run }));
    expect(result.source).toBe('claude');
  });
});

describe('generateCommentary: codex', () => {
  it('runs codex exec with schema and output files, reads the answer file, cleans up', async () => {
    let dir = '';
    const run = vi.fn(async (_c: string, args: string[], opts: RunOpts) => {
      dir = opts.cwd;
      const out = args[args.indexOf('--output-last-message') + 1]!;
      const schema = args[args.indexOf('--output-schema') + 1]!;
      expect(JSON.parse(readFileSync(schema, 'utf8'))).toEqual(COMMENTARY_JSON_SCHEMA);
      writeFileSync(out, JSON.stringify(answer));
      return { code: 0, stdout: '' };
    });
    const result = await generateCommentary('codex', makeStats(), 2026, commits, fakeExec({ run }));
    expect(result).toMatchObject({ source: 'codex', archetype: 'streaker' });

    const [cmd, args, opts] = run.mock.calls[0]!;
    expect(cmd).toBe('codex');
    expect(args.slice(0, 5)).toEqual(['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only']);
    expect(args.at(-1)).toContain('"totalCommits":120');
    expect(args.at(-1)).not.toContain('SECRET-SUBJECT');
    expect(opts.timeoutMs).toBe(60000);
    expect(existsSync(dir)).toBe(false);
  });

  it('falls back when the output file is missing', async () => {
    const result = await generateCommentary('codex', makeStats(), 2026, commits, fakeExec());
    expect(result).toEqual(rulesCommentary(makeStats()));
  });
});

describe('generateCommentary: ollama', () => {
  it('posts to /api/chat with the first model, schema format and local payload', async () => {
    const fetchFn = vi.fn(async (url: string | URL | Request, _init?: RequestInit) =>
      String(url).endsWith('/api/tags')
        ? json({ models: [{ name: 'llama3' }, { name: 'second' }] })
        : json({ message: { content: JSON.stringify(answer) } }));
    const exec = fakeExec({ fetch: fetchFn as unknown as typeof fetch });
    const result = await generateCommentary('ollama', makeStats(), 2026, commits, exec);
    expect(result).toMatchObject({ source: 'ollama', archetype: 'streaker' });

    const [url, init] = fetchFn.mock.calls.find(([u]) => String(u).endsWith('/api/chat')) as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: 'llama3', stream: false, format: COMMENTARY_JSON_SCHEMA });
    expect(body.messages[0].content).toContain('SECRET-SUBJECT-xyz');
    expect(body.messages[0].content).toContain('secret-client-shop');
  });

  it('uses the 60 s chat timeout, not the 1 s probe timeout, for the model lookup', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    const fetchFn = async (url: string | URL | Request) =>
      String(url).endsWith('/api/tags')
        ? json({ models: [{ name: 'llama3' }] })
        : json({ message: { content: JSON.stringify(answer) } });
    await generateCommentary('ollama', makeStats(), 2026, commits, fakeExec({ fetch: fetchFn as unknown as typeof fetch }));
    expect(spy.mock.calls.map(([ms]) => ms)).toEqual([60000, 60000]);
    spy.mockRestore();
  });
});

describe('generateCommentary: failures fall back to rules', () => {
  const expected = rulesCommentary(makeStats());
  const cases: [string, Partial<Exec>][] = [
    ['non-zero exit', { run: async () => ({ code: 1, stdout: JSON.stringify({ structured_output: answer }) }) }],
    ['timeout rejection', { run: async () => { throw new Error('timeout'); } }],
    ['invalid JSON', { run: async () => ({ code: 0, stdout: 'garbage' }) }],
    ['schema-invalid JSON', { run: async () => ({ code: 0, stdout: JSON.stringify({ structured_output: { archetype: 'x' } }) }) }],
    ['error envelope', { run: async () => ({ code: 0, stdout: JSON.stringify({ is_error: true, result: JSON.stringify(answer) }) }) }],
  ];
  for (const [name, over] of cases) {
    it(`claude: ${name}`, async () => {
      expect(await generateCommentary('claude', makeStats(), 2026, commits, fakeExec(over))).toEqual(expected);
    });
  }

  it('codex: spawn error', async () => {
    const exec = fakeExec({ run: async () => { throw new Error('ENOENT'); } });
    expect(await generateCommentary('codex', makeStats(), 2026, commits, exec)).toEqual(expected);
  });

  it('ollama: network error and bad body', async () => {
    const down = fakeExec({ fetch: (async () => { throw new Error('down'); }) as typeof fetch });
    expect(await generateCommentary('ollama', makeStats(), 2026, commits, down)).toEqual(expected);
    const bad = fakeExec({ fetch: (async () => json({ message: { content: 'nope' }, models: [{ name: 'm' }] })) as unknown as typeof fetch });
    expect(await generateCommentary('ollama', makeStats(), 2026, commits, bad)).toEqual(expected);
  });

  it('removes the temp dir on failure', async () => {
    let dir = '';
    const run = async (_c: string, _a: string[], opts: RunOpts) => { dir = opts.cwd; throw new Error('boom'); };
    await generateCommentary('claude', makeStats(), 2026, commits, fakeExec({ run }));
    expect(dir).not.toBe('');
    expect(existsSync(dir)).toBe(false);
  });
});
