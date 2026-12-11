import type { ProviderId } from '../commentary/providers.js';
import type { CliArgs } from './args.js';

export interface Prompter {
  isInteractive: boolean;
  confirm(question: string): Promise<boolean>;
}

const CLOUD_PROVIDERS: ProviderId[] = ['claude', 'codex'];

/**
 * Decides which provider writes the commentary. An explicit `--ai <provider>` is the
 * consent. Under `auto` only local Ollama is used silently; a cloud CLI needs a yes
 * from the user after seeing exactly what would be sent.
 */
export async function chooseProvider(
  ai: CliArgs['ai'],
  available: ProviderId[],
  cloudPreview: string,
  prompter: Prompter,
): Promise<ProviderId | null> {
  if (ai === 'none') return null;
  if (ai !== 'auto') return available.includes(ai) ? ai : null;

  if (available.includes('ollama')) return 'ollama';
  const cloud = CLOUD_PROVIDERS.find((id) => available.includes(id));
  if (!cloud || !prompter.isInteractive) return null;

  const confirmed = await prompter.confirm(
    `Let ${cloud} write the commentary? This data would be sent to its cloud service:\n${cloudPreview}\nSend it?`,
  );
  return confirmed ? cloud : null;
}
