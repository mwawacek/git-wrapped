import { describe, expect, it } from 'vitest';
import { isValidTimeZone, toZonedIso, yearBounds } from './timezone.js';

describe('toZonedIso', () => {
  it.each([
    ['2026-12-10T10:57:02Z', 'Europe/Berlin', '2026-12-10T11:57:02+01:00'],
    ['2026-07-01T22:30:00Z', 'Europe/Berlin', '2026-07-02T00:30:00+02:00'],
    ['2026-12-31T23:30:00Z', 'Europe/Berlin', '2027-01-01T00:30:00+01:00'],
    ['2026-03-01T20:00:00Z', 'Asia/Kolkata', '2026-03-02T01:30:00+05:30'],
    ['2026-03-01T02:00:00Z', 'America/New_York', '2026-02-28T21:00:00-05:00'],
    ['2026-03-01T02:00:00Z', 'UTC', '2026-03-01T02:00:00+00:00'],
  ])('%s in %s', (utc, zone, expected) => {
    expect(toZonedIso(utc, zone)).toBe(expected);
  });
});

describe('isValidTimeZone', () => {
  it('accepts IANA names and rejects unknown ones', () => {
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
});

describe('yearBounds', () => {
  it('spans the calendar year in UTC', () => {
    expect(yearBounds(2026)).toEqual({ from: '2026-01-01T00:00:00Z', to: '2026-12-31T23:59:59Z' });
  });
});
