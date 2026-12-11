import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFixtureRepo, makeTempDir } from '../../test/helpers/fixture-repo.js';
import { findRepos } from './find-repos.js';

const commit = [{ message: 'init', date: '2025-01-01T10:00:00+00:00', files: { 'a.txt': 'a' } }];

describe('findRepos', () => {
  it('returns the root when it is itself a repo', async () => {
    const root = await makeTempDir();
    await createFixtureRepo(root, commit);
    expect((await findRepos(root)).repos).toEqual([root]);
  });

  it('finds nested repos, sorted', async () => {
    const root = await makeTempDir();
    await createFixtureRepo(join(root, 'nested', 'b'), commit);
    await createFixtureRepo(join(root, 'a'), commit);
    expect((await findRepos(root)).repos).toEqual([join(root, 'a'), join(root, 'nested', 'b')]);
  });

  it('skips node_modules and hidden directories', async () => {
    const root = await makeTempDir();
    await createFixtureRepo(join(root, 'x', 'node_modules', 'pkg'), commit);
    await createFixtureRepo(join(root, '.cache', 'y'), commit);
    await createFixtureRepo(join(root, 'ok'), commit);
    expect((await findRepos(root)).repos).toEqual([join(root, 'ok')]);
  });

  it.each(['dist', 'build', 'vendor', 'target'])('skips %s directories', async (name) => {
    const root = await makeTempDir();
    await createFixtureRepo(join(root, name, 'r'), commit);
    expect((await findRepos(root)).repos).toEqual([]);
  });

  it('returns directories whose .git is a file (worktree)', async () => {
    const root = await makeTempDir();
    await mkdir(join(root, 'wt'));
    await writeFile(join(root, 'wt', '.git'), 'gitdir: /somewhere/else\n');
    expect((await findRepos(root)).repos).toEqual([join(root, 'wt')]);
  });

  it('does not descend into a found repo', async () => {
    const root = await makeTempDir();
    await createFixtureRepo(join(root, 'outer'), commit);
    await createFixtureRepo(join(root, 'outer', 'inner'), commit);
    expect((await findRepos(root)).repos).toEqual([join(root, 'outer')]);
  });

  it('does not follow symlinked directories', async () => {
    const root = await makeTempDir();
    const elsewhere = await makeTempDir();
    await createFixtureRepo(join(elsewhere, 'r'), commit);
    await mkdir(join(root, 'plain'));
    await symlink(join(elsewhere, 'r'), join(root, 'link'), 'dir');
    expect((await findRepos(root)).repos).toEqual([]);
  });

  it('skips a directory it cannot read and reports it', async () => {
    const root = await makeTempDir();
    await createFixtureRepo(join(root, 'ok'), commit);
    const locked = join(root, 'locked');
    await createFixtureRepo(join(locked, 'hidden-repo'), commit);
    await chmod(locked, 0o000);
    try {
      expect(await findRepos(root)).toEqual({ repos: [join(root, 'ok')], unreadable: [locked] });
    } finally {
      await chmod(locked, 0o755);
    }
  });

  it('reports nothing unreadable in a normal tree', async () => {
    const root = await makeTempDir();
    await createFixtureRepo(join(root, 'ok'), commit);
    expect((await findRepos(root)).unreadable).toEqual([]);
  });
});
