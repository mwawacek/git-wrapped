/**
 * Runs `fn` for every item with at most `limit` calls in flight at once.
 * After the first rejection no further item is started.
 */
export async function mapWithLimit<T>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let index = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && index < items.length) {
      const current = index++;
      try {
        await fn(items[current] as T, current);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
