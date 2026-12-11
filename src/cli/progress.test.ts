import { describe, expect, it } from 'vitest';
import { readingProgress } from './progress.js';

function terminal(isTTY: boolean) {
  const writes: string[] = [];
  return { out: { isTTY, write: (text: string) => writes.push(text) }, writes };
}

describe('readingProgress', () => {
  it('rewrites one line on a terminal and ends it at the total', () => {
    const { out, writes } = terminal(true);
    const progress = readingProgress(() => undefined, out);
    progress.update(1, 2);
    progress.update(2, 2);
    progress.finish();
    expect(writes).toEqual(['\rReading commits: 1/2 repositories', '\rReading commits: 2/2 repositories\n']);
  });

  it('ends an open line on finish so the next message starts on its own line', () => {
    const { out, writes } = terminal(true);
    const progress = readingProgress(() => undefined, out);
    progress.update(1, 3);
    progress.finish();
    progress.finish();
    expect(writes).toEqual(['\rReading commits: 1/3 repositories', '\n']);
  });

  it('ignores updates after finish', () => {
    const { out, writes } = terminal(true);
    const progress = readingProgress(() => undefined, out);
    progress.update(1, 3);
    progress.finish();
    progress.update(2, 3);
    expect(writes).toEqual(['\rReading commits: 1/3 repositories', '\n']);
  });

  it('writes nothing on finish before any progress', () => {
    const { out, writes } = terminal(true);
    readingProgress(() => undefined, out).finish();
    expect(writes).toEqual([]);
  });

  it('logs every tenth without a terminal', () => {
    const { out, writes } = terminal(false);
    const lines: string[] = [];
    const progress = readingProgress((line) => lines.push(line), out);
    for (let done = 1; done <= 20; done += 1) progress.update(done, 20);
    progress.finish();
    expect(lines).toHaveLength(10);
    expect(lines.at(-1)).toBe('Reading commits: 20/20 repositories');
    expect(writes).toEqual([]);
  });
});
