import { describe, expect, it } from 'vitest';
import { languageOf } from './languages.js';

describe('languageOf', () => {
  it.each([
    ['src/app.ts', 'TypeScript'],
    ['web/App.TSX', 'TypeScript'],
    ['lib/x.mjs', 'JavaScript'],
    ['main.go', 'Go'],
    ['style.scss', 'Sass'],
    ['Dockerfile', 'Dockerfile'],
    ['docker/Dockerfile.dev', 'Dockerfile'],
    ['Makefile', 'Makefile'],
    ['config/app.yml', 'YAML'],
  ])('%s is %s', (path, language) => {
    expect(languageOf(path)).toBe(language);
  });

  it('returns null for unknown extensions, dotfiles and files without one', () => {
    expect(languageOf('data/secret.weird')).toBeNull();
    expect(languageOf('.env')).toBeNull();
    expect(languageOf('LICENSE')).toBeNull();
  });
});
