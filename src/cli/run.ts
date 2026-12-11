import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { computeStats } from '../analysis/stats.js';
import { buildCloudPayload } from '../commentary/payload.js';
import { detectProviders, generateCommentary, type Exec, type ProviderId } from '../commentary/providers.js';
import { rulesCommentary } from '../commentary/rules.js';
import { openBrowser, startServer, type RunningServer } from '../server/server.js';
import type { Commit, PullRequestStats, ReviewStats, WrappedPayload } from '../shared/types.js';
import { parseCliArgs, UsageError, USAGE } from './args.js';
import { chooseProvider, type Prompter } from './consent.js';
import { loadGithub } from './github-source.js';
import { loadLocal } from './local-source.js';

export const MIN_COMMITS = 20;

const PROVIDER_NAMES: Record<ProviderId, string> = { ollama: 'Ollama', claude: 'Claude Code', codex: 'Codex' };

export interface RunDeps {
  exec: Exec;
  prompter: Prompter;
  log(line: string): void;
  /** Receives every message that ends the run with a non-zero exit code. */
  logError(line: string): void;
  webDir: string;
  now: Date;
  cwd: string;
  /** This machine's IANA time zone; GitHub commit times are shown in it unless --timezone is given. */
  timeZone: string;
  /** Waits between retries of GitHub requests; tests pass one that resolves at once. */
  sleep?: (ms: number) => Promise<void>;
  /** Printed for `--version`. */
  version?: string;
}

export interface SourceData {
  commits: Commit[];
  /** Author emails (local) or ["@login"] (GitHub). */
  identities: string[];
  pullRequests?: PullRequestStats;
  reviews?: ReviewStats;
}

export type SourceResult = { ok: true; data: SourceData } | { ok: false; exitCode: number };

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function run(argv: string[], deps: RunDeps): Promise<{ exitCode: number; server?: RunningServer }> {
  const { log, logError } = deps;

  if (argv.includes('--help') || argv.includes('-h')) {
    log(USAGE);
    return { exitCode: 0 };
  }
  if (argv.includes('--version')) {
    log(deps.version ?? 'unknown');
    return { exitCode: 0 };
  }

  let args;
  try {
    args = parseCliArgs(argv, deps.now, deps.cwd);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    logError(`git-wrapped: ${error.message}`);
    logError(USAGE);
    return { exitCode: 2 };
  }

  if (!(await exists(join(deps.webDir, 'index.html')))) {
    logError('git-wrapped: the package is incomplete (web files are missing). Reinstall git-wrapped.');
    return { exitCode: 1 };
  }

  const loaded = args.mode === 'github' ? await loadGithub(args, deps) : await loadLocal(args, deps);
  if (!loaded.ok) return { exitCode: loaded.exitCode };
  const { commits, identities, pullRequests, reviews } = loaded.data;

  if (commits.length < MIN_COMMITS) {
    log(
      args.mode === 'github'
        ? `Only ${commits.length} commits found in ${args.year} for ${identities.join(', ')} on GitHub; ` +
            `at least ${MIN_COMMITS} are needed. Only commits on default branches that are linked to your account count. ` +
            'Try another --year, or pass a folder to analyse local repositories.'
        : `Only ${commits.length} commits found in ${args.year} for ${identities.join(', ')}; ` +
            `at least ${MIN_COMMITS} are needed. Try another --year or add more addresses with --email.`,
    );
    return { exitCode: 0 };
  }

  const stats = computeStats(commits, args.year);
  if (pullRequests) stats.pullRequests = pullRequests;
  if (reviews) stats.reviews = reviews;
  const available = args.ai === 'none' ? [] : await detectProviders(deps.exec);
  const preview = JSON.stringify(buildCloudPayload(stats, args.year), null, 2);
  const provider = await chooseProvider(args.ai, available, preview, deps.prompter);
  if (args.ai !== 'auto' && args.ai !== 'none' && provider === null) {
    log(`${args.ai} is not available on this machine; using rule-based commentary.`);
  }
  const builtIn = rulesCommentary(stats);
  let commentary = builtIn;
  if (provider) {
    const name = PROVIDER_NAMES[provider];
    log(`Asking ${name} for commentary (up to 60 seconds)...`);
    commentary = await generateCommentary(provider, stats, args.year, commits, deps.exec);
    if (commentary.source === 'rules') log(`${name} did not return usable commentary. Using built-in commentary instead.`);
  }

  const payload: WrappedPayload = { source: args.mode, year: args.year, identities, stats, commentary };
  // Ollama saw names and commit subjects, so its text stays hidden until names are revealed.
  if (commentary.source === 'ollama') payload.maskedCommentary = builtIn;
  const server = await startServer(payload, { webDir: deps.webDir, port: args.port });
  log(`Your Wrapped is ready: ${server.url}`);
  log('Press Ctrl+C to stop.');
  if (args.open) await openBrowser(server.url);
  return { exitCode: 0, server };
}
