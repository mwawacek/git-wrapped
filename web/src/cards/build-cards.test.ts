import { describe, expect, it } from 'vitest';
import type { WrappedPayload, WrappedStats } from '../../../src/shared/types.js';
import { buildCards, hasHiddenText, segmentText, type CardModel } from './build-cards';

function makeStats(overrides: Partial<WrappedStats> = {}): WrappedStats {
  return {
    totalCommits: 1234,
    activeDays: 140,
    repoCount: 5,
    topRepos: [
      { name: 'secret-client-shop', commits: 700 },
      { name: 'side-project', commits: 300 },
      { name: 'dotfiles', commits: 120 },
    ],
    hourHistogram: Array.from({ length: 24 }, (_, i) => (i === 23 ? 90 : i)),
    peakHour: 23,
    weekdayHistogram: [1, 2, 3, 4, 5, 6, 7],
    peakWeekday: 5,
    lateNightCommits: 12,
    fridayEveningCommits: 4,
    weekendCommits: 9,
    longestStreak: { days: 8, start: '2026-02-01', end: '2026-02-08' },
    longestBreak: { days: 12, start: '2026-08-03', end: '2026-08-14' },
    dailyCommits: Array.from({ length: 365 }, (_, i) => i % 3),
    monthHistogram: [10, 20, 30, 5, 5, 5, 5, 5, 5, 10, 10, 10],
    busiestDay: { date: '2026-03-12', commits: 9 },
    topFile: { path: 'src/billing/secret.ts', changes: 321 },
    fixCount: 30,
    featCount: 20,
    fixRatio: 0.6,
    topWords: [{ word: 'acme', count: 9 }, { word: 'refactoring', count: 4 }],
    mood: 'frustrated',
    linesAdded: 50000,
    linesDeleted: 2000,
    aiCommits: 10,
    aiShare: 0.08,
    ...overrides,
  };
}

function makePayload(overrides: Partial<WrappedStats> = {}, cardLines: WrappedPayload['commentary']['cardLines'] = {}): WrappedPayload {
  return {
    source: 'local',
    year: 2026,
    identities: ['me@example.com'],
    stats: makeStats(overrides),
    commentary: {
      archetype: 'night-owl',
      title: 'The Night Owl',
      roast: 'You ship when the city sleeps.',
      cardLines,
      source: 'rules',
    },
  };
}

function card(cards: CardModel[], id: CardModel['id']): CardModel {
  const found = cards.find((c) => c.id === id);
  if (!found) throw new Error(`card ${id} missing`);
  return found;
}

const ids = (cards: CardModel[]) => cards.map((c) => c.id);

describe('buildCards', () => {
  it('returns all cards in story order when every stat is present', () => {
    expect(ids(buildCards(makePayload()))).toEqual([
      'intro', 'calendar', 'repos', 'hour', 'streak', 'file', 'fixes', 'words', 'friday', 'lines', 'ai', 'summary',
    ]);
  });

  it('places prs and reviews between lines and ai', () => {
    const cards = buildCards(makePayload({
      pullRequests: { opened: 2, merged: 1, mergedShare: 0.5, medianHoursToMerge: 2 },
      reviews: { total: 3, approvals: 2, changesRequested: 1, reviewedPullRequests: 3 },
    }));
    expect(ids(cards)).toEqual([
      'intro', 'calendar', 'repos', 'hour', 'streak', 'file', 'fixes', 'words', 'friday', 'lines', 'prs', 'reviews', 'ai', 'summary',
    ]);
  });

  it('always keeps intro and summary, and drops cards without data', () => {
    const cards = buildCards(makePayload({
      topFile: null,
      longestStreak: null,
      fixCount: 0,
      featCount: 0,
      topWords: [],
      fridayEveningCommits: 0,
      aiCommits: 0,
      busiestDay: null,
    }));
    expect(ids(cards)).toEqual(['intro', 'repos', 'hour', 'lines', 'summary']);
  });

  it('drops the streak card for a one-day streak', () => {
    const cards = buildCards(makePayload({ longestStreak: { days: 1, start: '2026-02-01', end: '2026-02-01' } }));
    expect(ids(cards)).not.toContain('streak');
  });

  it('shows total commits and the year on the intro card', () => {
    const intro = card(buildCards(makePayload()), 'intro');
    expect(intro.headline).toBe('1,234');
    expect(intro.caption).toContain('2026');
    expect(intro.caption).toContain('commits');
  });

  it('formats the peak hour in 12-hour English format', () => {
    const hourOf = (peakHour: number) => card(buildCards(makePayload({ peakHour })), 'hour').headline;
    expect(hourOf(23)).toBe('11 PM');
    expect(hourOf(0)).toBe('12 AM');
    expect(hourOf(12)).toBe('12 PM');
    expect(hourOf(9)).toBe('9 AM');
  });

  it('names the busiest weekday and the commits after midnight on the hour card', () => {
    const hour = card(buildCards(makePayload({ peakWeekday: 5, lateNightCommits: 12 })), 'hour');
    expect(hour.caption).toContain('Friday');
    expect(hour.caption).toContain('12 commits after midnight');
    expect(card(buildCards(makePayload({ peakWeekday: 0 })), 'hour').caption).toContain('Sunday');
    expect(card(buildCards(makePayload({ lateNightCommits: 1 })), 'hour').caption).toContain('1 commit after midnight');
  });

  it('leaves out the commits after midnight when there are none', () => {
    const hour = card(buildCards(makePayload({ lateNightCommits: 0 })), 'hour');
    expect(hour.caption).not.toContain('midnight');
  });

  it('states the mood on the words card', () => {
    const mood = (m: WrappedStats['mood']) => card(buildCards(makePayload({ mood: m })), 'words').caption;
    expect(mood('cheerful')).toContain('cheerful');
    expect(mood('calm')).toContain('calm');
    expect(mood('frustrated')).toContain('frustrated');
  });

  it('masks repo names and lists the top repos in the caption', () => {
    const repos = card(buildCards(makePayload()), 'repos');
    expect(repos.headline).toBe('5 repos');
    expect(repos.caption).toContain('Repo #1');
    expect(repos.caption).not.toContain('secret-client-shop');
    expect(repos.sensitive).toEqual([
      { masked: 'Repo #1', revealed: 'secret-client-shop' },
      { masked: 'Repo #2', revealed: 'side-project' },
      { masked: 'Repo #3', revealed: 'dotfiles' },
    ]);
  });

  it('uses the singular for a single repo', () => {
    const repos = card(buildCards(makePayload({ repoCount: 1, topRepos: [{ name: 'solo', commits: 3 }] })), 'repos');
    expect(repos.headline).toBe('1 repo');
  });

  it('masks the top file and reveals only its basename', () => {
    const file = card(buildCards(makePayload()), 'file');
    expect(file.headline).toBe('a .ts file');
    expect(file.sensitive).toEqual([{ masked: 'a .ts file', revealed: 'secret.ts', title: 'src/billing/secret.ts' }]);
    expect(`${file.headline} ${file.caption}`).not.toContain('secret');
  });

  it('marks every top word as sensitive', () => {
    const words = card(buildCards(makePayload()), 'words');
    expect(words.sensitive).toEqual([
      { masked: '••••', revealed: 'acme' },
      { masked: '••••••••', revealed: 'refactoring' },
    ]);
    const text = `${words.headline} ${words.caption}`;
    expect(text).not.toContain('acme');
    expect(text).not.toContain('refactoring');
  });

  it('shows fixes against features, without a share of all work', () => {
    const fixes = card(buildCards(makePayload()), 'fixes');
    expect(fixes.headline).toBe('30 fixes');
    expect(fixes.caption).toContain('20 features');
    expect(fixes.caption).not.toContain('%');
    expect(fixes.caption).not.toContain('work');
  });

  it('uses the singular for one fix and one feature', () => {
    const fixes = card(buildCards(makePayload({ fixCount: 1, featCount: 1, fixRatio: 0.5 })), 'fixes');
    expect(fixes.headline).toBe('1 fix');
    expect(fixes.caption).toContain('1 feature.');
  });

  it('shows Friday-evening commits', () => {
    const friday = card(buildCards(makePayload()), 'friday');
    expect(friday.headline).toBe('4');
    expect(friday.caption).toContain('Friday');
  });

  it('shows lines added and deleted with thousands separators', () => {
    const lines = card(buildCards(makePayload()), 'lines');
    expect(`${lines.headline} ${lines.caption}`).toContain('50,000');
    expect(`${lines.headline} ${lines.caption}`).toContain('2,000');
  });

  it('presents AI commits as a lower bound', () => {
    const ai = card(buildCards(makePayload()), 'ai');
    expect(ai.headline).toBe('At least 10');
  });

  it('shows the streak length', () => {
    expect(card(buildCards(makePayload()), 'streak').headline).toBe('8 days');
  });

  it('uses the commentary title and roast for the summary', () => {
    const summary = card(buildCards(makePayload()), 'summary');
    expect(summary.headline).toBe('The Night Owl');
    expect(summary.caption).toBe('You ship when the city sleeps.');
  });

  it('puts the year in numbers on the summary card', () => {
    const summary = card(buildCards(makePayload()), 'summary').summary;
    expect(summary?.tiles).toEqual([
      { value: '1,234', label: 'commits' },
      { value: '140', label: 'active days' },
      { value: '8', label: 'day streak' },
      { value: '11 PM', label: 'peak hour' },
      { value: '5', label: 'repos' },
      { value: '+50,000', label: 'lines added' },
    ]);
    expect(summary?.days).toEqual(makeStats().dailyCommits);
    expect(summary?.year).toBe(2026);
  });

  it('shows merged pull requests instead of lines on GitHub, and shortens big numbers', () => {
    const tiles = card(buildCards(makePayload({
      totalCommits: 184_220,
      pullRequests: { opened: 2, merged: 1, mergedShare: 0.5, medianHoursToMerge: 2 },
    })), 'summary').summary?.tiles;
    expect(tiles?.[0]).toEqual({ value: '184.2K', label: 'commits' });
    expect(tiles?.[5]).toEqual({ value: '1', label: 'PR merged' });
  });

  it('backs up the archetype with numbers and lists the other matching ones', () => {
    const summary = card(buildCards(makePayload({ weekendCommits: 600, fridayEveningCommits: 20 })), 'summary').summary;
    expect(summary?.reason).toBe('Your busiest hour was 11 PM.');
    expect(summary?.traits).toEqual(['The Firefighter', 'The Weekend Warrior']);
    expect(summary?.revealed).toBeUndefined();
  });

  it('gives the summary card no extra line', () => {
    const summary = card(buildCards(makePayload({}, { summary: 'Bye.', intro: 'Hi.' })), 'summary');
    expect(summary.line).toBeUndefined();
  });

  it('takes card lines from the commentary and leaves them out when missing', () => {
    const cards = buildCards(makePayload({}, { intro: 'Busy year.', hour: 'Late again.' }));
    expect(card(cards, 'intro').line).toBe('Busy year.');
    expect(card(cards, 'hour').line).toBe('Late again.');
    expect(card(cards, 'repos').line).toBeUndefined();
    expect('line' in card(cards, 'repos')).toBe(false);
  });

  it('gives the hour card the 24-hour histogram as bars', () => {
    const cards = buildCards(makePayload());
    const visual = card(cards, 'hour').visual;
    expect(visual?.kind === 'hours' && visual.values).toHaveLength(24);
    expect(card(cards, 'intro').visual).toBeUndefined();
  });

  it('builds the calendar card from the busiest month and day', () => {
    const c = card(buildCards(makePayload()), 'calendar');
    expect(c.headline).toBe('March');
    expect(c.caption).toBe('Your busiest month, with 30 commits. Busiest day: Mar 12, with 9.');
    expect(c.visual).toEqual({ kind: 'calendar', year: 2026, days: makeStats().dailyCommits });
    expect(c.sensitive).toBeUndefined();
  });

  it('adds the longest break to the streak card', () => {
    expect(card(buildCards(makePayload()), 'streak').caption)
      .toBe('In a row with at least one commit, Feb 1 to Feb 8. Longest break: 12 days, Aug 3 to Aug 14.');
    const short = card(buildCards(makePayload({ longestBreak: { days: 1, start: '2026-03-04', end: '2026-03-04' } })), 'streak');
    expect(short.caption).not.toContain('break');
    expect(card(buildCards(makePayload({ longestBreak: null })), 'streak').caption).not.toContain('break');
  });

  it('splits the repos bar into the top repos and the rest, labelled by rank only', () => {
    const c = card(buildCards(makePayload()), 'repos');
    expect(c.visual).toEqual({
      kind: 'split',
      parts: [
        { label: '#1', value: 700 },
        { label: '#2', value: 300 },
        { label: '#3', value: 120 },
        { label: 'Other', value: 114 },
      ],
    });
    const solo = card(buildCards(makePayload({ repoCount: 1, topRepos: [{ name: 'solo', commits: 1234 }] })), 'repos');
    expect(solo.visual).toBeUndefined();
  });

  it('splits fixes, lines, AI, pull requests and reviews and drops empty parts', () => {
    const cards = buildCards(makePayload({
      pullRequests: { opened: 10, merged: 10, mergedShare: 1, medianHoursToMerge: 2 },
      reviews: { total: 12, approvals: 7, changesRequested: 2, reviewedPullRequests: 9 },
    }));
    const parts = (id: CardModel['id']) => {
      const visual = card(cards, id).visual;
      return visual?.kind === 'split' ? visual.parts : null;
    };
    expect(parts('fixes')).toEqual([{ label: 'Fixes', value: 30 }, { label: 'Features', value: 20 }]);
    expect(parts('lines')).toEqual([{ label: 'Added', value: 50000 }, { label: 'Deleted', value: 2000 }]);
    expect(parts('ai')).toEqual([{ label: 'With AI', value: 10 }, { label: 'Without', value: 1224 }]);
    expect(parts('prs')).toEqual([{ label: 'Merged', value: 10 }]);
    expect(parts('reviews')).toEqual([
      { label: 'Approved', value: 7 },
      { label: 'Changes requested', value: 2 },
      { label: 'Commented', value: 3 },
    ]);
  });

  it('carries no sensitive parts on cards without names', () => {
    const cards = buildCards(makePayload());
    expect(card(cards, 'intro').sensitive).toBeUndefined();
    expect(card(cards, 'lines').sensitive).toBeUndefined();
  });
});

describe('buildCards with commentary written by Ollama', () => {
  const SECRET = 'SECRET-REPO';
  const ALL_IDS = ['intro', 'calendar', 'repos', 'hour', 'streak', 'file', 'fixes', 'words', 'friday', 'lines', 'ai', 'summary'] as const;

  function ollamaPayload(): WrappedPayload {
    const base = makePayload();
    return {
      ...base,
      commentary: {
        archetype: 'firefighter',
        title: 'The Firefighter',
        roast: `You spent the year inside ${SECRET}.`,
        cardLines: Object.fromEntries(ALL_IDS.map((id) => [id, `${id}: more ${SECRET} work`])),
        source: 'ollama',
      },
      maskedCommentary: {
        archetype: 'night-owl',
        title: 'The Night Owl',
        roast: 'You ship when the city sleeps.',
        cardLines: Object.fromEntries(ALL_IDS.map((id) => [id, `${id}: numbers only`])),
        source: 'rules',
      },
    };
  }

  /** Every text a card shows while names are hidden. */
  function maskedText(c: CardModel): string {
    return [c.headline, c.caption, c.line ?? '', ...(c.sensitive ?? []).map((p) => p.masked)].join(' ');
  }

  it('keeps Ollama text out of every masked variant', () => {
    const cards = buildCards(ollamaPayload());
    expect(ids(cards)).toEqual([...ALL_IDS]);
    for (const c of cards) expect(maskedText(c)).not.toContain(SECRET);
  });

  it('uses the rule-based commentary while masked and the Ollama text once revealed', () => {
    const cards = buildCards(ollamaPayload());
    for (const c of cards.filter((x) => x.id !== 'summary')) {
      expect(c.line).toBe(`${c.id}: numbers only`);
      expect(c.revealedText?.line).toBe(`${c.id}: more ${SECRET} work`);
      expect(hasHiddenText(c)).toBe(true);
    }
    expect(hasHiddenText(card(cards, 'summary'))).toBe(true);
  });

  it('shows the rules archetype on the masked summary and the Ollama one when revealed', () => {
    const summary = card(buildCards(ollamaPayload()), 'summary');
    expect(summary.headline).toBe('The Night Owl');
    expect(summary.caption).toBe('You ship when the city sleeps.');
    expect(summary.revealedText?.headline).toBe('The Firefighter');
    expect(summary.revealedText?.caption).toBe(`You spent the year inside ${SECRET}.`);
  });

  it('follows the shown archetype with reason and traits', () => {
    const summary = card(buildCards(ollamaPayload()), 'summary').summary;
    expect(summary?.reason).toBe('Your busiest hour was 11 PM.');
    expect(summary?.traits).toEqual(['The Firefighter']);
    expect(summary?.revealed).toEqual({ reason: '30 fixes against 20 features.', traits: ['The Night Owl'] });
    expect(JSON.stringify(summary)).not.toContain(SECRET);
  });

  it('has no revealed variants without masked commentary', () => {
    const cards = buildCards(makePayload({}, { intro: 'Busy year.' }));
    for (const c of cards) expect(c.revealedText).toBeUndefined();
    expect(hasHiddenText(card(cards, 'summary'))).toBe(false);
    expect(hasHiddenText(card(cards, 'repos'))).toBe(true);
  });
});

describe('segmentText', () => {
  const parts = [
    { masked: '•••', revealed: 'foo' },
    { masked: '•••', revealed: 'bar' },
    { masked: '••', revealed: 'qu' },
  ];

  it('matches parts in order, even when two masks look the same', () => {
    const { segments, next } = segmentText('Also: ••• and •••.', parts, 0);
    expect(segments).toEqual([
      { text: 'Also: ' },
      { text: '•••', part: parts[0] },
      { text: ' and ' },
      { text: '•••', part: parts[1] },
      { text: '.' },
    ]);
    expect(next).toBe(2);
  });

  it('continues where the previous text stopped', () => {
    const { segments, next } = segmentText('then ••', parts, 2);
    expect(segments).toEqual([{ text: 'then ' }, { text: '••', part: parts[2] }]);
    expect(next).toBe(3);
  });

  it('returns plain text when there are no parts', () => {
    expect(segmentText('1,234', undefined, 0)).toEqual({ segments: [{ text: '1,234' }], next: 0 });
  });
});

describe('buildCards for GitHub', () => {
  const pr = (overrides: Partial<NonNullable<WrappedStats['pullRequests']>> = {}) =>
    buildCards(makePayload({
      topFile: null,
      pullRequests: { opened: 1245, merged: 1170, mergedShare: 0.94, medianHoursToMerge: 3.2, ...overrides },
    }));

  it('words the intro for GitHub and keeps the local copy', () => {
    const github = { ...makePayload({ activeDays: 196 }), source: 'github' as const };
    expect(card(buildCards(github), 'intro').caption).toBe('Your 2026 on GitHub, across 196 active days.');
    expect(card(buildCards(makePayload({ activeDays: 196 })), 'intro').caption).toBe('Your 2026 in commits, across 196 active days.');
  });

  it('has no file card without a top file', () => {
    expect(ids(pr())).not.toContain('file');
  });

  it('builds the prs card', () => {
    const c = card(pr(), 'prs');
    expect(c.headline).toBe('1,245 pull requests');
    expect(c.caption).toBe('Opened this year. 94% merged, typically within 3 hours.');
    expect(c.sensitive).toBeUndefined();
  });

  it.each([
    [0.4, '24 minutes'],
    [0.001, '1 minute'],
    [71.6, '3 days'],
    [1, '1 hour'],
  ])('formats a median of %s hours as %s', (hours, text) => {
    expect(card(pr({ medianHoursToMerge: hours }), 'prs').caption).toContain(`typically within ${text}.`);
  });

  it('leaves out the duration when nothing was merged', () => {
    const c = card(pr({ merged: 0, mergedShare: 0, medianHoursToMerge: null }), 'prs');
    expect(c.caption).toBe('Opened this year. 0% merged.');
    expect(JSON.stringify(c)).not.toContain('NaN');
  });

  it('builds the reviews card', () => {
    const cards = buildCards(makePayload({
      reviews: { total: 289, approvals: 120, changesRequested: 1, reviewedPullRequests: 240 },
    }));
    const c = card(cards, 'reviews');
    expect(c.headline).toBe('289 reviews');
    expect(c.caption).toBe("On other people's pull requests: 120 approvals and 1 change request.");
  });

  it('uses the singular in the reviews caption', () => {
    const c = card(buildCards(makePayload({
      reviews: { total: 1, approvals: 1, changesRequested: 0, reviewedPullRequests: 1 },
    })), 'reviews');
    expect(c.caption).toBe("On other people's pull requests: 1 approval and 0 change requests.");
  });

  it('omits the cards without data', () => {
    expect(ids(buildCards(makePayload()))).not.toContain('prs');
    expect(ids(buildCards(makePayload()))).not.toContain('reviews');
    const empty = buildCards(makePayload({
      pullRequests: { opened: 0, merged: 0, mergedShare: 0, medianHoursToMerge: null },
      reviews: { total: 0, approvals: 0, changesRequested: 0, reviewedPullRequests: 0 },
    }));
    expect(ids(empty)).not.toContain('prs');
    expect(ids(empty)).not.toContain('reviews');
  });
});
