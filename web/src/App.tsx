import { MotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import type { WrappedPayload } from '../../src/shared/types.js';
import { Story } from './Story';

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; payload: WrappedPayload };

export function App() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/wrapped', { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<WrappedPayload>;
      })
      .then((payload) => setState({ status: 'ready', payload }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error' });
      });
    return () => controller.abort();
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      {state.status === 'ready' ? (
        <Story payload={state.payload} />
      ) : (
        <main className="notice" aria-live="polite">
          {state.status === 'loading' ? (
            <p className="notice-text">Unwrapping your year…</p>
          ) : (
            <>
              <h1 className="notice-title">Could not load your Wrapped.</h1>
              <p className="notice-text">
                The local git-wrapped server is not answering. Run the git-wrapped command again in your terminal.
              </p>
            </>
          )}
        </main>
      )}
    </MotionConfig>
  );
}
