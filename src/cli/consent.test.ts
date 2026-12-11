import { describe, expect, it, vi } from 'vitest';
import { chooseProvider, type Prompter } from './consent.js';

function prompter(answer: boolean, isInteractive = true) {
  const confirm = vi.fn(async (_question: string) => answer);
  return { prompter: { isInteractive, confirm } satisfies Prompter, confirm };
}

describe('chooseProvider', () => {
  it('returns null for none without asking', async () => {
    const { prompter: p, confirm } = prompter(true);
    expect(await chooseProvider('none', ['claude'], 'x', p)).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('treats an explicit provider flag as consent', async () => {
    const { prompter: p, confirm } = prompter(false);
    expect(await chooseProvider('claude', ['claude'], 'x', p)).toBe('claude');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('returns null when the explicit provider is unavailable', async () => {
    const { prompter: p } = prompter(true);
    expect(await chooseProvider('claude', ['ollama'], 'x', p)).toBeNull();
  });

  it('prefers ollama under auto without asking', async () => {
    const { prompter: p, confirm } = prompter(false);
    expect(await chooseProvider('auto', ['ollama', 'claude'], 'x', p)).toBe('ollama');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before using a cloud provider under auto and shows the preview', async () => {
    const { prompter: p, confirm } = prompter(true);
    expect(await chooseProvider('auto', ['claude'], '{"totalCommits": 25}', p)).toBe('claude');
    expect(confirm.mock.calls[0]![0]).toContain('{"totalCommits": 25}');
  });

  it('returns null when the user declines', async () => {
    const { prompter: p } = prompter(false);
    expect(await chooseProvider('auto', ['claude'], 'x', p)).toBeNull();
  });

  it('does not ask or use the cloud when not interactive', async () => {
    const { prompter: p, confirm } = prompter(true, false);
    expect(await chooseProvider('auto', ['claude'], 'x', p)).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });
});
