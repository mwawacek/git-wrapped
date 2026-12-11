import { describe, expect, it } from 'vitest';
import { formatMinute, rankedCommitTypes } from './format.js';
import { makeStats } from '../commentary/test-stats.js';

describe('formatMinute', () => {
  it.each([
    [0, '12:00 AM'],
    [580, '9:40 AM'],
    [720, '12:00 PM'],
    [1100, '6:20 PM'],
    [1439, '11:59 PM'],
  ])('%i is %s', (minute, text) => {
    expect(formatMinute(minute)).toBe(text);
  });
});

describe('rankedCommitTypes', () => {
  it('ranks typed commits and leaves out untyped and empty types', () => {
    const stats = { ...makeStats(), commitTypes: { feat: 5, fix: 5, refactor: 0, perf: 0, docs: 2, test: 0, chore: 7, other: 99 } };
    expect(rankedCommitTypes(stats)).toEqual([
      { type: 'chore', count: 7 },
      { type: 'feat', count: 5 },
      { type: 'fix', count: 5 },
      { type: 'docs', count: 2 },
    ]);
  });
});
