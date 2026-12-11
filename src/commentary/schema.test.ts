import { describe, expect, it } from 'vitest';
import { ARCHETYPE_TITLES } from './rules.js';
import { COMMENTARY_JSON_SCHEMA, parseCommentary } from './schema.js';

const valid = { archetype: 'night-owl', roast: 'You never sleep.', cardLines: { intro: 'Hello', hour: 'Late.' } };

describe('parseCommentary', () => {
  it('parses valid JSON and takes the title from ARCHETYPE_TITLES', () => {
    const result = parseCommentary(JSON.stringify({ ...valid, title: 'Made Up' }), 'claude');
    expect(result).toEqual({
      archetype: 'night-owl',
      title: ARCHETYPE_TITLES['night-owl'],
      roast: 'You never sleep.',
      cardLines: { intro: 'Hello', hour: 'Late.' },
      source: 'claude',
    });
  });

  it('parses JSON wrapped in a code fence', () => {
    const result = parseCommentary('```json\n' + JSON.stringify(valid) + '\n```', 'codex');
    expect(result?.archetype).toBe('night-owl');
    expect(result?.source).toBe('codex');
  });

  it('rejects invalid output', () => {
    const cases = [
      JSON.stringify({ ...valid, archetype: 'sloth' }),
      JSON.stringify({ archetype: 'night-owl', cardLines: {} }),
      JSON.stringify({ ...valid, roast: 'x'.repeat(401) }),
      JSON.stringify({ ...valid, cardLines: { intro: 'x'.repeat(161) } }),
      'not json at all',
      '',
      '[]',
    ];
    for (const raw of cases) expect(parseCommentary(raw, 'ollama')).toBeNull();
  });

  it('drops unknown cardLines keys', () => {
    const result = parseCommentary(JSON.stringify({ ...valid, cardLines: { intro: 'Hi', bogus: 'x' } }), 'ollama');
    expect(result?.cardLines).toEqual({ intro: 'Hi' });
  });

  it('keeps the prs and reviews lines and drops empty ones', () => {
    const result = parseCommentary(
      JSON.stringify({ ...valid, cardLines: { prs: 'Merged a lot.', reviews: 'Reviewed more.', ai: '' } }), 'claude',
    );
    expect(result?.cardLines).toEqual({ prs: 'Merged a lot.', reviews: 'Reviewed more.' });
  });

  it('requires prs, reviews and calendar in the schema', () => {
    expect(COMMENTARY_JSON_SCHEMA.properties.cardLines.required).toEqual(
      expect.arrayContaining(['prs', 'reviews', 'calendar']),
    );
  });

  it('asks for the rhythm, languages and types lines instead of fixes', () => {
    const required = COMMENTARY_JSON_SCHEMA.properties.cardLines.required;
    expect(required).toEqual(expect.arrayContaining(['rhythm', 'languages', 'types']));
    expect(required).not.toContain('fixes');
  });

  it('keeps the calendar line', () => {
    const result = parseCommentary(JSON.stringify({ ...valid, cardLines: { calendar: 'March was busy.' } }), 'codex');
    expect(result?.cardLines).toEqual({ calendar: 'March was busy.' });
  });

  it('exposes a schema listing every archetype', () => {
    expect(COMMENTARY_JSON_SCHEMA.properties.archetype.enum).toEqual(Object.keys(ARCHETYPE_TITLES));
  });
});
