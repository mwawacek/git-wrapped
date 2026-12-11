import { describe, expect, it } from 'vitest';
import { defaultYear, parseCliArgs, UsageError } from './args.js';

const now = new Date(2026, 11, 9);
const parse = (argv: string[]) => parseCliArgs(argv, now, '/work');

describe('defaultYear', () => {
  it('uses the current year from February on', () => {
    expect(defaultYear(new Date(2026, 11, 9))).toBe(2026);
    expect(defaultYear(new Date(2027, 1, 1))).toBe(2027);
  });
  it('uses the previous year during January', () => {
    expect(defaultYear(new Date(2027, 0, 15))).toBe(2026);
  });
});

describe('parseCliArgs', () => {
  it('applies defaults', () => {
    expect(parse([])).toEqual({ mode: 'github', paths: [], timeZone: undefined, year: 2026, emails: [], ai: 'auto', open: true, port: undefined });
  });

  it('parses all options', () => {
    const args = parse(['/home/me/dev', '--year', '2025', '--email', 'a@x.io', '--email', 'b@x.io', '--ai', 'none', '--no-open', '--port', '4000']);
    expect(args).toEqual({ mode: 'local', paths: ['/home/me/dev'], timeZone: undefined, year: 2025, emails: ['a@x.io', 'b@x.io'], ai: 'none', open: false, port: 4000 });
  });

  it('resolves relative paths against cwd and removes duplicates', () => {
    expect(parse(['projects']).paths).toEqual(['/work/projects']);
    expect(parse(['a', 'b', 'a'])).toMatchObject({ mode: 'local', paths: ['/work/a', '/work/b'] });
  });

  it('uses github mode without a path', () => {
    expect(parse([])).toMatchObject({ mode: 'github', paths: [] });
  });

  it('accepts a valid time zone', () => {
    expect(parse(['--timezone', 'Asia/Kolkata']).timeZone).toBe('Asia/Kolkata');
  });

  it('rejects an unknown time zone with a helpful message', () => {
    expect(() => parse(['--timezone', 'Mars/Olympus'])).toThrow(
      '--timezone must be an IANA time zone such as Europe/Berlin, got "Mars/Olympus"',
    );
  });

  it.each([
    [['--year', 'abc']],
    [['--year', '1999']],
    [['--year', '2027']],
    [['--ai', 'gpt']],
    [['--port', '0']],
    [['--port', '70000']],
    [['--port', '80.5']],
    [['--bogus']],
  ])('rejects %j', (argv) => {
    expect(() => parse(argv)).toThrow(UsageError);
  });
});
