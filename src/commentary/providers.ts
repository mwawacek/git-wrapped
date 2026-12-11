import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Commentary, CommentarySource, Commit, WrappedStats } from '../shared/types.js';
import { buildCloudPayload, buildLocalPayload } from './payload.js';
import { rulesCommentary } from './rules.js';
import { COMMENTARY_JSON_SCHEMA, parseCommentary } from './schema.js';

export type ProviderId = 'ollama' | 'claude' | 'codex';

export interface Exec {
  run(
    cmd: string,
    args: string[],
    opts: { cwd: string; timeoutMs: number; input?: string },
  ): Promise<{ code: number; stdout: string }>;
  which(cmd: string): Promise<boolean>;
  fetch: typeof fetch;
}

const OLLAMA_URL = 'http://127.0.0.1:11434';
const DETECT_TIMEOUT_MS = 1_000;
const OLLAMA_TIMEOUT_MS = 60_000;
const CLI_TIMEOUT_MS = 60_000;

const INSTRUCTIONS = [
  'You write the commentary for a "Git Wrapped" year-in-review of a developer, based on the statistics below.',
  'Pick the archetype that fits best. Write a teasing, funny but never insulting roast of 1-3 sentences (max 400 characters),',
  'and one short line (max 160 characters) per card: intro, calendar, repos, hour, rhythm, streak, file, languages, types, words, friday, lines, prs, reviews, ai.',
  'Write an empty string for a card whose data is missing.',
  'Write in English. Use only the data given. Answer with JSON only, matching the provided schema.',
].join(' ');

function buildPrompt(payload: unknown): string {
  return `${INSTRUCTIONS}\n\nData:\n${JSON.stringify(payload)}`;
}

function hasRemoteField(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return 'remote_host' in value || 'remote_model' in value;
}

/** Ollama can list cloud models next to local ones; those would send the data off the machine. */
function isRemoteModel(entry: Record<string, unknown>): boolean {
  const names = [entry.name, entry.model].filter((v): v is string => typeof v === 'string');
  return (
    names.some((n) => n.toLowerCase().includes('cloud')) ||
    hasRemoteField(entry) ||
    hasRemoteField(entry.details)
  );
}

/** Names of the locally stored models, in Ollama's order. */
async function ollamaModels(exec: Exec, timeoutMs: number): Promise<string[]> {
  try {
    const response = await exec.fetch(`${OLLAMA_URL}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return [];
    const body = (await response.json()) as { models?: unknown };
    if (!Array.isArray(body.models)) return [];
    return body.models.flatMap((m: unknown) => {
      if (typeof m !== 'object' || m === null) return [];
      const entry = m as Record<string, unknown>;
      return typeof entry.name === 'string' && !isRemoteModel(entry) ? [entry.name] : [];
    });
  } catch {
    return [];
  }
}

async function safeWhich(exec: Exec, cmd: string): Promise<boolean> {
  try {
    return await exec.which(cmd);
  } catch {
    return false;
  }
}

export async function detectProviders(
  exec: Exec,
  platform: NodeJS.Platform = process.platform,
): Promise<ProviderId[]> {
  // On Windows npm installs .cmd shims that cannot be spawned without a shell, so the CLIs are not offered there.
  const cliSupported = platform !== 'win32';
  const [models, claude, codex] = await Promise.all([
    ollamaModels(exec, DETECT_TIMEOUT_MS),
    cliSupported ? safeWhich(exec, 'claude') : false,
    cliSupported ? safeWhich(exec, 'codex') : false,
  ]);
  const found: ProviderId[] = [];
  if (models.length > 0) found.push('ollama');
  if (claude) found.push('claude');
  if (codex) found.push('codex');
  return found;
}

async function withEmptyDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'git-wrapped-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {
      // a failed cleanup must not discard an answer we already have
    });
  }
}

async function viaOllama(
  stats: WrappedStats, year: number, commits: Commit[], exec: Exec,
): Promise<Commentary | null> {
  const [model] = await ollamaModels(exec, OLLAMA_TIMEOUT_MS);
  if (!model) return null;
  const response = await exec.fetch(`${OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      format: COMMENTARY_JSON_SCHEMA,
      messages: [{ role: 'user', content: buildPrompt(buildLocalPayload(stats, year, commits)) }],
    }),
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { message?: { content?: unknown } };
  const content = body.message?.content;
  return typeof content === 'string' ? parseCommentary(content, 'ollama') : null;
}

/** `claude -p --output-format json` returns an envelope; the answer is in `structured_output` (object) or `result` (string). */
function unwrapClaudeEnvelope(stdout: string): string | null {
  try {
    const envelope = JSON.parse(stdout) as { is_error?: unknown; structured_output?: unknown; result?: unknown };
    if (envelope.is_error === true) return null;
    if (envelope.structured_output !== undefined && envelope.structured_output !== null) {
      return JSON.stringify(envelope.structured_output);
    }
    return typeof envelope.result === 'string' ? envelope.result : null;
  } catch {
    return null;
  }
}

async function viaClaude(stats: WrappedStats, year: number, exec: Exec): Promise<Commentary | null> {
  return withEmptyDir(async (dir) => {
    const { code, stdout } = await exec.run(
      'claude',
      [
        '-p', buildPrompt(buildCloudPayload(stats, year)),
        '--output-format', 'json',
        '--json-schema', JSON.stringify(COMMENTARY_JSON_SCHEMA),
        '--tools', '',
        '--no-session-persistence',
        '--setting-sources', '',
      ],
      { cwd: dir, timeoutMs: CLI_TIMEOUT_MS },
    );
    if (code !== 0) return null;
    const raw = unwrapClaudeEnvelope(stdout);
    return raw === null ? null : parseCommentary(raw, 'claude');
  });
}

async function viaCodex(stats: WrappedStats, year: number, exec: Exec): Promise<Commentary | null> {
  return withEmptyDir(async (dir) => {
    const schemaFile = path.join(dir, 'schema.json');
    const outputFile = path.join(dir, 'answer.json');
    await writeFile(schemaFile, JSON.stringify(COMMENTARY_JSON_SCHEMA));
    const { code } = await exec.run(
      'codex',
      [
        'exec',
        '--skip-git-repo-check',
        '--ephemeral',
        '--sandbox', 'read-only',
        '--output-schema', schemaFile,
        '--output-last-message', outputFile,
        buildPrompt(buildCloudPayload(stats, year)),
      ],
      { cwd: dir, timeoutMs: CLI_TIMEOUT_MS },
    );
    if (code !== 0) return null;
    return parseCommentary(await readFile(outputFile, 'utf8'), 'codex');
  });
}

/** Never throws or rejects: any failure falls back to the rule-based commentary. */
export async function generateCommentary(
  provider: ProviderId,
  stats: WrappedStats,
  year: number,
  commits: Commit[],
  exec: Exec,
): Promise<Commentary> {
  try {
    const source: CommentarySource = provider;
    const result =
      source === 'ollama' ? await viaOllama(stats, year, commits, exec)
      : source === 'claude' ? await viaClaude(stats, year, exec)
      : await viaCodex(stats, year, exec);
    return result ?? rulesCommentary(stats);
  } catch {
    return rulesCommentary(stats);
  }
}
