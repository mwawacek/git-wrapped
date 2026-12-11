import { spawn } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';
import type { Exec } from './providers.js';

function run(
  cmd: string,
  args: string[],
  opts: { cwd: string; timeoutMs: number; input?: string },
): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, shell: false, stdio: ['pipe', 'pipe', 'ignore'] });
    let stdout = '';
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(() => reject(new Error(`${cmd} timed out after ${opts.timeoutMs} ms`)));
    }, opts.timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.on('error', (error) => finish(() => reject(error)));
    child.on('close', (code) => finish(() => resolve({ code: code ?? 1, stdout })));
    child.stdin.on('error', () => { /* child exited before reading stdin */ });
    child.stdin.end(opts.input ?? '');
  });
}

export async function which(
  cmd: string,
  system: { platform: NodeJS.Platform; env: NodeJS.ProcessEnv } = { platform: process.platform, env: process.env },
): Promise<boolean> {
  const dirs = (system.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  // Windows finds `gh` as `gh.exe`: try each extension from PATHEXT as well.
  const names =
    system.platform === 'win32'
      ? [cmd, ...(system.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map((ext) => cmd + ext)]
      : [cmd];
  for (const dir of dirs) {
    for (const name of names) {
      try {
        await access(path.join(dir, name), constants.X_OK);
        return true;
      } catch {
        // try the next candidate
      }
    }
  }
  return false;
}

export const realExec: Exec = { run, which: (cmd) => which(cmd), fetch: globalThis.fetch };
