import { describe, expect, it } from 'vitest';
import { mapWithLimit } from './map-with-limit.js';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));

describe('mapWithLimit', () => {
  it('hands every item to fn with its index', async () => {
    const seen: [string, number][] = [];
    await mapWithLimit(['a', 'b', 'c'], 2, async (item, index) => {
      await tick();
      seen.push([item, index]);
    });
    expect(seen.sort()).toEqual([['a', 0], ['b', 1], ['c', 2]]);
  });

  it('keeps at most `limit` calls in flight', async () => {
    let inFlight = 0;
    let peak = 0;
    await mapWithLimit(Array.from({ length: 10 }, (_, i) => i), 3, async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await tick();
      inFlight -= 1;
    });
    expect(peak).toBe(3);
  });

  it('rejects with the first error and starts no further item', async () => {
    const started: number[] = [];
    const run = mapWithLimit([0, 1, 2, 3, 4, 5], 2, async (item) => {
      started.push(item);
      await tick();
      if (item === 1) throw new Error('boom');
    });
    await expect(run).rejects.toThrow('boom');
    await tick();
    await tick();
    // 0 and 1 start together; 0 ends first and takes 2 before 1 fails.
    expect(started.length).toBeLessThanOrEqual(3);
  });
});
