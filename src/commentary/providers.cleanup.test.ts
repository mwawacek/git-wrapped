import { describe, expect, it, vi } from 'vitest';

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rm: vi.fn(async (...args: Parameters<typeof actual.rm>) => {
      await actual.rm(...args);
      throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    }),
  };
});

const { generateCommentary } = await import('./providers.js');
const { makeStats } = await import('./test-stats.js');

describe('generateCommentary cleanup', () => {
  it('returns a valid answer even when removing the temp dir fails', async () => {
    const answer = { archetype: 'streaker', roast: 'Relentless.', cardLines: {} };
    const exec = {
      run: async () => ({ code: 0, stdout: JSON.stringify({ structured_output: answer }) }),
      which: async () => true,
      fetch: (async () => { throw new Error('unused'); }) as unknown as typeof fetch,
    };
    const result = await generateCommentary('claude', makeStats(), 2026, [], exec);
    expect(result.source).toBe('claude');
    expect(result.archetype).toBe('streaker');
  });
});
