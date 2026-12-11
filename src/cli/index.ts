#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { realExec } from '../commentary/real-exec.js';
import type { Prompter } from './consent.js';
import { run } from './run.js';

const isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY);

const prompter: Prompter = {
  isInteractive,
  async confirm(question) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = await rl.question(`${question} [y/N] `);
      return /^y(es)?$/i.test(answer.trim());
    } finally {
      rl.close();
    }
  },
};

function readVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  return pkg.version;
}

try {
  const { exitCode, server } = await run(process.argv.slice(2), {
    exec: realExec,
    prompter,
    log: (line) => console.log(line),
    logError: (line) => console.error(line),
    webDir: fileURLToPath(new URL('../web/', import.meta.url)),
    now: new Date(),
    cwd: process.cwd(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    version: readVersion(),
  });
  process.exitCode = exitCode;
  if (server) {
    const stop = (): void => {
      void server.close().finally(() => process.exit(0));
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }
} catch (error) {
  const debug = Boolean(process.env.DEBUG);
  const message = error instanceof Error ? (debug && error.stack ? error.stack : error.message) : String(error);
  console.error(`git-wrapped: ${message}`);
  process.exit(1);
}
