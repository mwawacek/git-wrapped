import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createFixtureRepo, makeTempDir } from './fixture-repo.js';

const exec = promisify(execFile);
const git = async (dir: string, ...args: string[]) =>
  (await exec('git', ['-C', dir, ...args])).stdout.trim().split('\n');

describe('createFixtureRepo', () => {
  it('creates commits with the given subjects and dates', async () => {
    const dir = await makeTempDir();
    await createFixtureRepo(dir, [
      { message: 'feat: first', date: '2026-03-06T23:14:00+01:00', files: { 'a.txt': 'a' } },
      { message: 'fix: second\n\nbody text', date: '2026-03-07T09:00:00-05:00', files: { 'dir/b.txt': 'b' } },
    ]);

    expect(await git(dir, 'log', '--format=%s')).toEqual(['fix: second', 'feat: first']);
    expect(await git(dir, 'log', '--format=%aI')).toEqual([
      '2026-03-07T09:00:00-05:00',
      '2026-03-06T23:14:00+01:00',
    ]);
  });
});
