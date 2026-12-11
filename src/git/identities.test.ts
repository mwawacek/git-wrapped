import { execFile } from 'node:child_process';
import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFixtureRepo, makeTempDir } from '../../test/helpers/fixture-repo.js';
import { resolveIdentities } from './identities.js';

const exec = promisify(execFile);
const commit = [{ message: 'init', date: '2025-01-01T10:00:00+00:00', files: { 'a.txt': 'a' } }];

let previousGlobal: string | undefined;

beforeEach(() => {
  previousGlobal = process.env['GIT_CONFIG_GLOBAL'];
  process.env['GIT_CONFIG_GLOBAL'] = '/dev/null';
});

afterEach(() => {
  if (previousGlobal === undefined) delete process.env['GIT_CONFIG_GLOBAL'];
  else process.env['GIT_CONFIG_GLOBAL'] = previousGlobal;
});

async function repoWithEmail(dir: string, email?: string): Promise<string> {
  await createFixtureRepo(dir, commit);
  if (email) await exec('git', ['-C', dir, 'config', '--local', 'user.email', email]);
  return dir;
}

async function setGlobalEmail(email: string): Promise<void> {
  const file = join(await makeTempDir(), 'gitconfig');
  await writeFile(file, `[user]\n\temail = ${email}\n`);
  process.env['GIT_CONFIG_GLOBAL'] = file;
}

describe('resolveIdentities', () => {
  it('merges local emails, the global email and extras', async () => {
    const root = await makeTempDir();
    const a = await repoWithEmail(join(root, 'a'), 'a@example.com');
    const b = await repoWithEmail(join(root, 'b'), 'b@example.com');
    await setGlobalEmail('global@example.com');
    expect(await resolveIdentities([a, b], ['extra@example.com'])).toEqual([
      'a@example.com',
      'b@example.com',
      'extra@example.com',
      'global@example.com',
    ]);
  });

  it('collapses emails that differ only in case', async () => {
    const root = await makeTempDir();
    const a = await repoWithEmail(join(root, 'a'), 'Me@Example.com');
    expect(await resolveIdentities([a], ['me@example.com'])).toEqual(['me@example.com']);
  });

  it('ignores a repo without a local email', async () => {
    const root = await makeTempDir();
    const a = await repoWithEmail(join(root, 'a'));
    const b = await repoWithEmail(join(root, 'b'), 'b@example.com');
    expect(await resolveIdentities([a, b], [])).toEqual(['b@example.com']);
  });

  it('honours includeIf in the global config for repos below a matching directory', async () => {
    const root = await realpath(await makeTempDir());
    const work = await repoWithEmail(join(root, 'work', 'app'));
    const home = await repoWithEmail(join(root, 'home', 'site'));
    const configDir = await makeTempDir();
    const workConfig = join(configDir, 'work.gitconfig');
    await writeFile(workConfig, '[user]\n\temail = me@work.example\n');
    const globalConfig = join(configDir, 'gitconfig');
    await writeFile(
      globalConfig,
      `[user]\n\temail = me@home.example\n[includeIf "gitdir:${root}/work/"]\n\tpath = ${workConfig}\n`,
    );
    process.env['GIT_CONFIG_GLOBAL'] = globalConfig;
    expect(await resolveIdentities([work, home], [])).toEqual(['me@home.example', 'me@work.example']);
  });

  it('returns an empty list when no email is found anywhere', async () => {
    const root = await makeTempDir();
    const a = await repoWithEmail(join(root, 'a'));
    expect(await resolveIdentities([a], [])).toEqual([]);
  });
});
