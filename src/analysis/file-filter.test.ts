import { describe, expect, it } from 'vitest';
import { isCountedFile } from './file-filter.js';

describe('isCountedFile', () => {
  it.each([
    'package-lock.json',
    'yarn.lock',
    'pnpm-lock.yaml',
    'bun.lockb',
    'Cargo.lock',
    'composer.lock',
    'Gemfile.lock',
    'poetry.lock',
    'go.sum',
    'sub/dir/package-lock.json',
    'node_modules/x/index.js',
    'a/dist/b.js',
    'build/out.js',
    'vendor/lib.php',
    'out/main.js',
    'coverage/lcov.info',
    '.next/server.js',
    'src/__snapshots__/a.snap.txt',
    'public/app.min.js',
    'public/app.min.css',
    'public/app.js.map',
    'src/a.test.ts.snap',
    'uv.lock',
    'Pipfile.lock',
    'deno.lock',
    'flake.lock',
    'Podfile.lock',
    'ios/Podfile.lock',
    'npm-shrinkwrap.json',
    'packages.lock.json',
    'gradle/dependency-lock.json',
    'something-lock.yaml',
    'something-lock.yml',
    'target/release/app.d',
  ])('does not count %s', (path) => {
    expect(isCountedFile(path)).toBe(false);
  });

  it.each(['src/app.ts', 'README.md', 'build.gradle', 'src/vendor-list.ts', 'src/lock.ts', 'docs/deadlock.md', 'src/targets.ts'])(
    'counts %s',
    (path) => {
      expect(isCountedFile(path)).toBe(true);
    },
  );
});
