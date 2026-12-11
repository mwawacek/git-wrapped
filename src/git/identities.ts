import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mapWithLimit } from './map-with-limit.js';

const exec = promisify(execFile);
const CONFIG_CONCURRENCY = 16;

/** Reads `user.email` for the given scope; a non-zero exit means "not set". */
async function readEmail(args: string[]): Promise<string | undefined> {
  try {
    const { stdout } = await exec('git', args);
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Collects the author emails that count as "me": every repo's effective `user.email`
 * (as git resolves it there, including `includeIf` sections), the global `user.email`
 * and `extraEmails`. Lowercased, unique, sorted.
 */
export async function resolveIdentities(repos: string[], extraEmails: string[]): Promise<string[]> {
  const global = await readEmail(['config', '--global', 'user.email']);
  const local: (string | undefined)[] = [];
  await mapWithLimit(repos, CONFIG_CONCURRENCY, async (repo) => {
    local.push(await readEmail(['-C', repo, 'config', 'user.email']));
  });
  const found = [global, ...local];
  const emails = [...found, ...extraEmails]
    .map((email) => email?.trim().toLowerCase())
    .filter((email): email is string => Boolean(email));
  return [...new Set(emails)].sort();
}
