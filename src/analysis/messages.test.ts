import { describe, expect, it } from 'vitest';
import { classifyMessage, commitType, detectMood, isAiAssisted, topWords } from './messages.js';

describe('commitType', () => {
  it.each([
    ['feat: add login', 'feat'],
    ['fix(api): handle 404', 'fix'],
    ['hotfix: patch', 'fix'],
    ['refactor!: split module', 'refactor'],
    ['perf: cache lookups', 'perf'],
    ['docs: update README', 'docs'],
    ['test: cover parser', 'test'],
    ['build: bump deps', 'chore'],
    ['ci: cache npm', 'chore'],
    ['chore: tidy', 'chore'],
    ['wip: stuff', 'other'],
    ['Fix the flaky test', 'fix'],
    ['Add dark mode', 'feat'],
    ['Update dependencies', 'other'],
  ] as const)('%s -> %s', (subject, type) => {
    expect(commitType(subject)).toBe(type);
  });
});

describe('classifyMessage', () => {
  it.each([
    'fix: x',
    'fix(auth): x',
    'hotfix: x',
    'Fixed login bug',
    'bugfix for #12',
  ])('classifies %s as fix', (s) => {
    expect(classifyMessage(s)).toBe('fix');
  });

  it.each(['feat: x', 'feat(ui)!: x', 'Add dark mode', 'Implement export', 'Added tests'])(
    'classifies %s as feat',
    (s) => {
      expect(classifyMessage(s)).toBe('feat');
    },
  );

  it('does not treat fixtures as a fix keyword', () => {
    expect(classifyMessage('Add test fixtures')).toBe('feat');
    expect(classifyMessage('Update fixtures')).toBe('other');
    expect(classifyMessage('Update fixture')).toBe('other');
  });

  it('lets a conventional prefix beat keywords', () => {
    expect(classifyMessage('chore: add x')).toBe('other');
    expect(classifyMessage('fix: add x')).toBe('fix');
  });

  it.each(['chore: bump', 'docs: readme', 'wip', 'chore: fix typo', 'Address review'])(
    'classifies %s as other',
    (s) => {
      expect(classifyMessage(s)).toBe('other');
    },
  );
});

describe('isAiAssisted', () => {
  it('detects Claude trailer', () => {
    expect(isAiAssisted('Body\n\nCo-Authored-By: Claude <noreply@anthropic.com>')).toBe(true);
  });

  it.each(['Copilot', 'Cursor', 'Codex', 'Gemini', 'Aider', 'Devin'])(
    'detects %s trailer case-insensitively',
    (tool) => {
      expect(isAiAssisted(`co-authored-by: ${tool.toUpperCase()} <x@y.z>`)).toBe(true);
    },
  );

  it('detects Generated with line', () => {
    expect(isAiAssisted('x\nGenerated with [Tool](https://example.com)')).toBe(true);
  });

  it.each([
    'Claude <noreply@anthropic.com>',
    'Claude Opus 4 <noreply@anthropic.com>',
    'GitHub Copilot <198982749+Copilot@users.noreply.github.com>',
    'Cursor Agent <cursoragent@cursor.com>',
    'Devin AI <devin-ai-integration[bot]@users.noreply.github.com>',
    'aider (gpt-4o) <noreply@aider.chat>',
    'Codex <noreply@openai.com>',
    'Gemini CLI <x@example.com>',
  ])('detects trailer %s', (author) => {
    expect(isAiAssisted(`Co-authored-by: ${author}`)).toBe(true);
  });

  it.each([
    'Devin Smith <devin@x.com>',
    'Cursor Jones <cj@example.com>',
    'Claude Monet <claude@monet.fr>',
  ])('ignores human co-author %s', (author) => {
    expect(isAiAssisted(`Co-authored-by: ${author}`)).toBe(false);
  });

  it('requires a link or tool name after Generated with', () => {
    expect(isAiAssisted('Generated with protoc')).toBe(false);
    expect(isAiAssisted('Generated with Claude Code')).toBe(true);
    expect(isAiAssisted('Generated with [Claude Code](https://claude.com/claude-code)')).toBe(true);
  });

  it('ignores human co-authors and empty bodies', () => {
    expect(isAiAssisted('Co-Authored-By: Jane Doe <jane@example.com>')).toBe(false);
    expect(isAiAssisted('')).toBe(false);
  });
});

describe('topWords', () => {
  it('counts and sorts by count then alphabetically', () => {
    expect(topWords(['fix: login bug', 'fix: logout bug', 'Add login page'], 2)).toEqual([
      { word: 'bug', count: 2 },
      { word: 'login', count: 2 },
    ]);
  });

  it('drops short words, stop words, numbers and scopes', () => {
    expect(topWords(['feat(ui): the and for with from this that into 42 go ok parser'], 10)).toEqual(
      [{ word: 'parser', count: 1 }],
    );
  });

  it('trims quoting apostrophes and keeps typographic ones inside words', () => {
    expect(topWords(["fix 'foo' bug", 'don’t'], 5)).toEqual([
      { word: 'bug', count: 1 },
      { word: "don't", count: 1 },
      { word: 'fix', count: 1 },
      { word: 'foo', count: 1 },
    ]);
  });

  it('breaks ties by code-unit order, not locale', () => {
    expect(topWords(['Zebra apple'], 2)).toEqual([
      { word: 'apple', count: 1 },
      { word: 'zebra', count: 1 },
    ]);
    expect(topWords(['zzz éee'], 2)).toEqual([
      { word: 'zzz', count: 1 },
      { word: 'éee', count: 1 },
    ]);
  });

  it('keeps apostrophes inside words', () => {
    expect(topWords(["don't break"], 5)).toEqual([
      { word: 'break', count: 1 },
      { word: "don't", count: 1 },
    ]);
  });
});

describe('detectMood', () => {
  it('returns calm for empty input', () => {
    expect(detectMood([])).toBe('calm');
  });

  it('detects frustrated at the threshold', () => {
    expect(detectMood(['ugh again', 'a', 'b', 'c', 'd', 'e'])).toBe('frustrated');
  });

  it('detects cheerful', () => {
    expect(detectMood(['nice work', 'x', 'y'])).toBe('cheerful');
    expect(detectMood(['release 🎉', 'x', 'y', 'z'])).toBe('cheerful');
  });

  it('frustrated wins over cheerful', () => {
    expect(detectMood(['wtf', 'nice'])).toBe('frustrated');
  });

  it('matches whole words only', () => {
    expect(detectMood(['against cleanup'])).toBe('calm');
  });

  it('uses an inclusive 0.15 threshold', () => {
    const filler = (n: number) => Array(n).fill('plain');
    expect(detectMood(['ugh', 'ugh', 'ugh', ...filler(17)])).toBe('frustrated');
    expect(detectMood(['ugh', 'ugh', ...filler(18)])).toBe('calm');
    expect(detectMood(['nice', 'nice', 'nice', ...filler(17)])).toBe('cheerful');
    expect(detectMood(['nice', 'nice', ...filler(18)])).toBe('calm');
  });

  it('is calm below the threshold', () => {
    expect(detectMood(['oops', ...Array(7).fill('plain')])).toBe('calm');
  });
});
