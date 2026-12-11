import { describe, expect, it } from 'vitest';
import { maskFile, maskRepo, maskWord } from './mask';

describe('maskRepo', () => {
  it('numbers repos from 1', () => {
    expect(maskRepo(0)).toBe('Repo #1');
    expect(maskRepo(2)).toBe('Repo #3');
  });
});

describe('maskFile', () => {
  it('keeps only the extension', () => {
    expect(maskFile('src/billing/secret.ts')).toBe('a .ts file');
  });

  it('falls back to "a file" without an extension', () => {
    expect(maskFile('Makefile')).toBe('a file');
    expect(maskFile('bin/run')).toBe('a file');
  });

  it('ignores dots in folder names and leading dots', () => {
    expect(maskFile('config.d/run')).toBe('a file');
    expect(maskFile('.gitignore')).toBe('a file');
  });

  it('lowercases the extension', () => {
    expect(maskFile('docs/README.MD')).toBe('a .md file');
  });
});

describe('maskWord', () => {
  it('uses one dot per letter', () => {
    expect(maskWord('acme')).toBe('••••');
  });

  it('caps the length at 8', () => {
    expect(maskWord('refactoring')).toBe('••••••••');
  });
});
