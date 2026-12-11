import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { which } from './real-exec.js';

describe('which', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'git-wrapped-which-'));
    await writeFile(path.join(dir, 'wrapped-gh.CMD'), '', { mode: 0o755 });
    await writeFile(path.join(dir, 'wrapped-tool'), '', { mode: 0o755 });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('finds a command with an extension from the default PATHEXT on win32', async () => {
    await expect(which('wrapped-gh', { platform: 'win32', env: { PATH: dir } })).resolves.toBe(true);
  });

  it('uses PATHEXT when it is set on win32', async () => {
    await expect(which('wrapped-gh', { platform: 'win32', env: { PATH: dir, PATHEXT: '.EXE' } })).resolves.toBe(false);
    await expect(which('wrapped-gh', { platform: 'win32', env: { PATH: dir, PATHEXT: '.EXE;.CMD' } })).resolves.toBe(true);
  });

  it('does not append extensions on other platforms', async () => {
    await expect(which('wrapped-gh', { platform: 'darwin', env: { PATH: dir } })).resolves.toBe(false);
    await expect(which('wrapped-tool', { platform: 'darwin', env: { PATH: dir } })).resolves.toBe(true);
    await expect(which('wrapped-missing', { platform: 'linux', env: { PATH: dir } })).resolves.toBe(false);
  });
});
