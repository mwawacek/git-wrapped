export interface ReadingProgress {
  update(done: number, total: number): void;
  /**
   * Ends a progress line still open on a terminal, so the next message starts on a new line.
   * Later updates are ignored: readers still in flight when a run fails must not write below its message.
   */
  finish(): void;
}

/** Progress of reading commits: a live counter on a terminal, every tenth otherwise. */
export function readingProgress(
  log: (line: string) => void,
  out: { isTTY?: boolean; write(text: string): unknown } = process.stdout,
): ReadingProgress {
  const isTty = Boolean(out.isTTY);
  let lastTenth = 0;
  let lineOpen = false;
  let finished = false;
  return {
    update(done, total) {
      if (finished) return;
      if (isTty) {
        lineOpen = done !== total;
        out.write(`\rReading commits: ${done}/${total} repositories${lineOpen ? '' : '\n'}`);
        return;
      }
      const tenth = Math.floor((done * 10) / total);
      if (tenth > lastTenth) {
        lastTenth = tenth;
        log(`Reading commits: ${done}/${total} repositories`);
      }
    },
    finish() {
      finished = true;
      if (!lineOpen) return;
      lineOpen = false;
      out.write('\n');
    },
  };
}
