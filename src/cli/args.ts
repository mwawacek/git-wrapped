import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ProviderId } from '../commentary/providers.js';
import { isValidTimeZone } from '../github/timezone.js';

export interface CliArgs {
  mode: 'github' | 'local'; // 'local' when at least one path was given
  paths: string[]; // resolved against cwd, duplicates removed; [] in github mode
  timeZone?: string;
  year: number;
  emails: string[];
  ai: ProviderId | 'none' | 'auto';
  open: boolean;
  port?: number;
}

export class UsageError extends Error {}

export const USAGE = `Usage: git-wrapped [path...] [options]

Builds a "Wrapped" for your Git commits of one year. Without a path it reads your
GitHub activity through the GitHub CLI (gh). With one or more paths it reads the
local repositories below them.

Arguments:
  [path...]              Folders to search for local Git repositories

Options:
  --year <yyyy>          Year to analyse (default: last year until the end of January, then this year)
  --timezone <zone>      GitHub only: time zone for commit times, e.g. Europe/Berlin (default: this machine's)
  --email <address>      Local only: extra author email that counts as you (repeatable)
  --ai <auto|ollama|claude|codex|none>
                         Commentary provider (default: auto)
  --no-open              Do not open the browser
  --port <n>             Port for the local server (default: random free port)
  --help, -h             Show this help
  --version              Show the version`;

const FIRST_GIT_YEAR = 2005;
const AI_CHOICES = ['auto', 'ollama', 'claude', 'codex', 'none'] as const;

/** Until the end of January the default is the year that just ended. */
export function defaultYear(now: Date): number {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

export function parseCliArgs(argv: string[], now: Date, cwd: string): CliArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        year: { type: 'string' },
        timezone: { type: 'string' },
        email: { type: 'string', multiple: true },
        ai: { type: 'string' },
        'no-open': { type: 'boolean' },
        port: { type: 'string' },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;

  const maxYear = now.getFullYear();
  let year = defaultYear(now);
  if (values.year !== undefined) {
    year = /^\d{4}$/.test(values.year) ? Number(values.year) : Number.NaN;
    if (!(year >= FIRST_GIT_YEAR && year <= maxYear)) {
      throw new UsageError(`--year must be a year between ${FIRST_GIT_YEAR} and ${maxYear}, got "${values.year}"`);
    }
  }

  const ai = values.ai ?? 'auto';
  if (!(AI_CHOICES as readonly string[]).includes(ai)) {
    throw new UsageError(`--ai must be one of ${AI_CHOICES.join(', ')}, got "${ai}"`);
  }

  if (values.timezone !== undefined && !isValidTimeZone(values.timezone)) {
    throw new UsageError(`--timezone must be an IANA time zone such as Europe/Berlin, got "${values.timezone}"`);
  }

  let port: number | undefined;
  if (values.port !== undefined) {
    port = /^\d+$/.test(values.port) ? Number(values.port) : Number.NaN;
    if (!(port >= 1 && port <= 65535)) {
      throw new UsageError(`--port must be an integer between 1 and 65535, got "${values.port}"`);
    }
  }

  return {
    mode: positionals.length > 0 ? 'local' : 'github',
    paths: [...new Set(positionals.map((p) => resolve(cwd, p)))],
    timeZone: values.timezone,
    year,
    emails: values.email ?? [],
    ai: ai as CliArgs['ai'],
    open: !values['no-open'],
    port,
  };
}
