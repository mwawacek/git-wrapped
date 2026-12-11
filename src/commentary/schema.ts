import type { ArchetypeId, CardId, Commentary, CommentarySource } from '../shared/types.js';
import { ARCHETYPE_TITLES } from './rules.js';

const ARCHETYPES = Object.keys(ARCHETYPE_TITLES) as ArchetypeId[];
/** Cards that take a commentary line. The summary card shows the roast instead. */
const CARD_IDS: CardId[] = [
  'intro', 'calendar', 'repos', 'hour', 'rhythm', 'streak', 'file', 'languages', 'types',
  'words', 'friday', 'lines', 'prs', 'reviews', 'ai',
];

const MAX_ROAST = 400;
const MAX_CARD_LINE = 160;

/** Structured-output schema. Strict-mode friendly: every property required, no extra keys. */
export const COMMENTARY_JSON_SCHEMA = {
  type: 'object',
  properties: {
    archetype: { type: 'string', enum: ARCHETYPES },
    roast: { type: 'string', maxLength: MAX_ROAST },
    cardLines: {
      type: 'object',
      properties: Object.fromEntries(
        CARD_IDS.map((id) => [id, { type: 'string', maxLength: MAX_CARD_LINE }]),
      ),
      required: CARD_IDS,
      additionalProperties: false,
    },
  },
  required: ['archetype', 'roast', 'cardLines'],
  additionalProperties: false,
};

function stripFence(raw: string): string {
  const text = raw.trim();
  const match = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```$/.exec(text);
  return match ? match[1]!.trim() : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validates model output. The title always comes from ARCHETYPE_TITLES, never from the model. */
export function parseCommentary(raw: string, source: CommentarySource): Commentary | null {
  let data: unknown;
  try {
    data = JSON.parse(stripFence(raw));
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;

  const { archetype, roast, cardLines } = data;
  if (typeof archetype !== 'string' || !ARCHETYPES.includes(archetype as ArchetypeId)) return null;
  if (typeof roast !== 'string' || roast.trim() === '' || roast.length > MAX_ROAST) return null;

  const lines: Partial<Record<CardId, string>> = {};
  if (cardLines !== undefined) {
    if (!isRecord(cardLines)) return null;
    for (const id of CARD_IDS) {
      const value = cardLines[id];
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.length > MAX_CARD_LINE) return null;
      if (value.trim() === '') continue;
      lines[id] = value;
    }
  }

  const id = archetype as ArchetypeId;
  return { archetype: id, title: ARCHETYPE_TITLES[id], roast, cardLines: lines, source };
}
