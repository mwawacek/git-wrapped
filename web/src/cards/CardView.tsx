import { animate, motion, useReducedMotion, type Variants } from 'motion/react';
import { forwardRef, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { CardId } from '../../../src/shared/types.js';
import { segmentText, type CardModel, type SplitPart, type SummaryModel, type TextSegment } from './build-cards';

export interface CardPalette { bg: string; fg: string }

/** One ink pair per card. Every pair passes WCAG AA (>= 4.5:1) for body text. */
const PALETTES: Record<CardId, CardPalette> = {
  intro: { bg: '#2F2BD8', fg: '#FFF0A6' },
  calendar: { bg: '#10241A', fg: '#7CF29C' },
  repos: { bg: '#FF5B35', fg: '#200A3D' },
  hour: { bg: '#0C2340', fg: '#8FE9FF' },
  rhythm: { bg: '#C9F0FF', fg: '#06304A' },
  streak: { bg: '#FFC233', fg: '#3B0A2E' },
  file: { bg: '#E4DEFF', fg: '#2A1A99' },
  languages: { bg: '#14213D', fg: '#FCA311' },
  types: { bg: '#D3163A', fg: '#FFEFE3' },
  words: { bg: '#A8EE88', fg: '#10351E' },
  friday: { bg: '#FF77B0', fg: '#2A0638' },
  lines: { bg: '#00A37A', fg: '#031F17' },
  prs: { bg: '#0B3D91', fg: '#FFE066' },
  reviews: { bg: '#FFD9C2', fg: '#4A0E2E' },
  ai: { bg: '#4A1D8F', fg: '#C9FFE3' },
  summary: { bg: '#FFF0A6', fg: '#2F2BD8' },
};

export function cardPalette(id: CardId): CardPalette {
  return PALETTES[id];
}

export function paletteStyle(id: CardId): CSSProperties {
  const { bg, fg } = PALETTES[id];
  return { '--card-bg': bg, '--card-fg': fg } as CSSProperties;
}

/**
 * First guess for the headline size (in container-width units), from the length of the longest word.
 * The real size comes from measuring: see useFitHeadline.
 */
function headlineSize(text: string, minChars = 2, scale = 1): number {
  const longestWord = Math.max(minChars, ...text.split(/\s+/).map((w) => w.length));
  return Math.min(60, 92 / (longestWord * 0.56)) * scale;
}

/** Each step shrinks the headline by this factor; it never goes below MIN_FIT of the first guess. */
const FIT_STEP = 0.92;
const MIN_FIT = 0.3;

/**
 * Sets the headline to the largest size at or below `size` (cqw) at which no word is wider than the
 * card and everything on the card fits above the footer. Fonts differ between systems, so only
 * measuring is reliable. Tile numbers on the summary shrink the same way. Runs again on resize.
 */
function useFitHeadline(headlineRef: RefObject<HTMLElement | null>, bodyRef: RefObject<HTMLElement | null>, size: number, text: string): void {
  useLayoutEffect(() => {
    const headline = headlineRef.current;
    const body = bodyRef.current;
    if (!headline || !body) return;
    const fit = () => {
      for (const value of body.querySelectorAll<HTMLElement>('.tile dd')) {
        value.style.fontSize = '';
        if (value.scrollWidth > value.clientWidth) {
          const current = parseFloat(getComputedStyle(value).fontSize);
          value.style.fontSize = `${(current * value.clientWidth * 0.97) / value.scrollWidth}px`;
        }
      }
      // Overflow at the top of a bottom-aligned column cannot be scrolled to, so compare positions.
      const first = body.firstElementChild;
      const tooTall = () => first instanceof HTMLElement && first.offsetTop < body.offsetTop - 1;
      const tooWide = () => headline.scrollWidth > headline.clientWidth + 1;
      headline.style.overflowWrap = 'normal';
      let scale = 1;
      headline.style.fontSize = `${size.toFixed(2)}cqw`;
      while ((tooWide() || tooTall()) && scale * FIT_STEP >= MIN_FIT) {
        scale *= FIT_STEP;
        headline.style.fontSize = `${(size * scale).toFixed(2)}cqw`;
      }
      // A single word too long for any size, such as a long file name, may break.
      if (tooWide()) headline.style.overflowWrap = 'anywhere';
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(body);
    return () => observer.disconnect();
  }, [headlineRef, bodyRef, size, text]);
}

/** The 4:5 export is much shorter than the 9:16 stage, so headlines are set smaller. */
const EXPORT_HEADLINE_SCALE = 0.62;

const NUMBER = /\d[\d,]*/g;
const numberFormat = new Intl.NumberFormat('en-US');

/** Renders `text` with every number counting up from zero as `progress` goes 0 -> 1. */
function countedText(text: string, progress: number): string {
  if (progress >= 1) return text;
  return text.replace(NUMBER, (match) => numberFormat.format(Math.round(Number(match.replaceAll(',', '')) * progress)));
}

/**
 * Text whose numbers count up. An invisible copy of the final text holds the layout, so the size
 * is measured on the final text and nothing reflows while counting.
 */
function Counted({ text, progress }: { text: string; progress: number }) {
  return (
    <span className="counted">
      <span className="visually-hidden">{text}</span>
      <span className="counted-final" aria-hidden="true">{text}</span>
      <span className="counted-live" aria-hidden="true">{countedText(text, progress)}</span>
    </span>
  );
}

function useCountUp(enabled: boolean): number {
  const [progress, setProgress] = useState(enabled ? 0 : 1);
  useEffect(() => {
    if (!enabled) {
      setProgress(1);
      return;
    }
    const controls = animate(0, 1, {
      duration: 1.1,
      delay: 0.35,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: setProgress,
    });
    return () => controls.stop();
  }, [enabled]);
  return progress;
}

function renderSegments(segments: TextSegment[], revealed: boolean): ReactNode[] {
  return segments.map((segment, i) => {
    if (!segment.part) return segment.text;
    if (!revealed) {
      return <span key={i} className="masked">{segment.part.masked}</span>;
    }
    return (
      <span key={i} className="revealed" title={segment.part.title}>
        {segment.part.revealed}
      </span>
    );
  });
}

/** Heat level 0-4 of a day, relative to the busiest day, so a quiet year still shows its shape. */
function heatLevel(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(4, Math.ceil((value / max) * 4));
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The year as a grid of days: one column per week, Sunday on top, like a contribution graph. */
function YearCalendar({ year, days }: { year: number; days: number[] }) {
  const offset = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const weeks = Math.ceil((offset + days.length) / 7);
  const max = Math.max(0, ...days);
  const peak = max > 0 ? days.indexOf(max) : -1;
  const style = { '--weeks': weeks } as CSSProperties;
  return (
    <div className="calendar" style={style} aria-hidden="true">
        {days.map((value, day) => {
          const slot = offset + day;
          const cellStyle = {
            gridRow: (slot % 7) + 1,
            gridColumn: Math.floor(slot / 7) + 1,
            '--week': Math.floor(slot / 7),
          } as CSSProperties;
          const level = heatLevel(value, max);
          return <span key={day} className={day === peak ? `day l${level} day-peak` : `day l${level}`} style={cellStyle} />;
        })}
    </div>
  );
}

/** The year as twelve small month calendars, four per row, so single days stay readable on a phone. */
function MonthCalendars({ year, days }: { year: number; days: number[] }) {
  const max = Math.max(0, ...days);
  const peak = max > 0 ? days.indexOf(max) : -1;
  return (
    <div className="months" aria-hidden="true">
      {MONTH_LABELS.map((label, month) => {
        const first = (Date.UTC(year, month, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
        const length = (Date.UTC(year, month + 1, 1) - Date.UTC(year, month, 1)) / 86_400_000;
        const offset = new Date(Date.UTC(year, month, 1)).getUTCDay();
        return (
          <div key={label} className="month" style={{ '--week': month } as CSSProperties}>
            <span className="month-label">{label}</span>
            <div className="month-grid">
              {Array.from({ length }, (_, date) => {
                const day = first + date;
                const level = heatLevel(days[day] ?? 0, max);
                return (
                  <span
                    key={date}
                    className={day === peak ? `day l${level} day-peak` : `day l${level}`}
                    style={date === 0 ? { gridColumnStart: offset + 1 } : undefined}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Weekdays from Monday, as indexes into the Sunday-first histogram. */
const WEEK_ROWS = [
  { day: 1, label: 'Mon' }, { day: 2, label: 'Tue' }, { day: 3, label: 'Wed' }, { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' }, { day: 6, label: 'Sat' }, { day: 0, label: 'Sun' },
];
const HOUR_TICKS = [
  { hour: 0, label: '12 AM' }, { hour: 6, label: '6 AM' }, { hour: 12, label: '12 PM' }, { hour: 18, label: '6 PM' },
];

/** A week as a grid of weekdays by hours, heat in the card's ink. */
function WeekHeatmap({ values }: { values: number[] }) {
  const max = Math.max(0, ...values);
  return (
    <div className="week" aria-hidden="true">
      {WEEK_ROWS.map(({ day, label }, row) => (
        <div key={label} className="week-row">
          <span className="week-label">{label}</span>
          {Array.from({ length: 24 }, (_, hour) => (
            <span
              key={hour}
              className={`day l${heatLevel(values[day * 24 + hour] ?? 0, max)}`}
              style={{ '--week': row * 3 + hour * 0.5 } as CSSProperties}
            />
          ))}
        </div>
      ))}
      <div className="week-row week-ticks">
        <span className="week-label" />
        {HOUR_TICKS.map(({ hour, label }) => (
          <span key={label} style={{ gridColumn: `${hour + 2} / span 6` }}>{label}</span>
        ))}
      </div>
    </div>
  );
}

function shareOf(value: number, total: number): string {
  if (total <= 0) return '0%';
  const share = value / total;
  if (share > 0 && share < 0.01) return '<1%';
  return `${Math.round(share * 100)}%`;
}

/** One bar split by share, with a legend of labels and percentages below. */
function SplitBar({ parts, animated }: { parts: SplitPart[]; animated: boolean }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return (
    <div className="split" aria-hidden="true">
      <motion.div
        className="split-bar"
        style={{ originX: 0 }}
        variants={
          animated
            ? {
                hidden: { scaleX: 0 },
                shown: { scaleX: 1, transition: { duration: 0.8, delay: 0.45, ease: [0.16, 1, 0.3, 1] } },
              }
            : undefined
        }
      >
        {parts.map((part, i) => (
          <span key={part.label} className={`split-part split-${Math.min(i, 3)}`} style={{ flexGrow: part.value }} />
        ))}
      </motion.div>
      <ul className="split-legend">
        {parts.map((part, i) => (
          <li key={part.label}>
            <span className={`split-swatch split-${Math.min(i, 3)}`} />
            {part.label} <strong>{shareOf(part.value, total)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Numbers, calendar and archetype evidence on the summary card. */
function SummaryDetails({ summary, revealed, progress, rise }: {
  summary: SummaryModel;
  revealed: boolean;
  progress: number;
  rise: Variants;
}) {
  const { reason, traits } = (revealed && summary.revealed) || summary;
  return (
    <>
      <motion.p className="summary-reason" variants={rise} custom={0.45}>
        {reason}
      </motion.p>
      {traits.length > 0 && (
        <motion.p className="summary-traits" variants={rise} custom={0.5}>
          {`Also a bit of: ${traits.join(' · ')}`}
        </motion.p>
      )}
      <motion.dl className="tiles" variants={rise} custom={0.55}>
        {summary.tiles.map((tile) => (
          <div key={tile.label} className="tile">
            <dt>{tile.label}</dt>
            <dd>
              {/^\+?[\d,]+$/.test(tile.value) ? <Counted text={tile.value} progress={progress} /> : tile.value}
            </dd>
          </div>
        ))}
      </motion.dl>
      <motion.div variants={rise} custom={0.65}>
        <YearCalendar year={summary.year} days={summary.days} />
      </motion.div>
    </>
  );
}

export type EnterFrom = 'left' | 'right';

interface CardViewProps {
  card: CardModel;
  revealed: boolean;
  year: number;
  index: number;
  total: number;
  /** Side the card wipes in from: 'right' when moving forward, 'left' when going back. */
  enterFrom?: EnterFrom;
  /** Static copy for PNG export: no entrance animation, no count-up, export footer. */
  exporting?: boolean;
}

export const CardView = forwardRef<HTMLElement, CardViewProps>(function CardView(
  { card, revealed, year, index, total, enterFrom = 'right', exporting = false },
  ref,
) {
  const reduceMotion = useReducedMotion() ?? false;
  // While names are hidden, only the masked texts may reach the DOM.
  const alt = revealed ? card.revealedText : undefined;
  const headlineText = alt?.headline ?? card.headline;
  const captionText = alt?.caption ?? card.caption;
  const lineText = alt ? alt.line : card.line;
  const headline = segmentText(headlineText, card.sensitive, 0);
  const caption = segmentText(captionText, card.sensitive, headline.next);
  const headlineHasNames = headline.segments.some((s) => s.part);
  const countsUp = card.summary !== undefined || (!headlineHasNames && card.id !== 'hour' && /\d/.test(headlineText));
  const progress = useCountUp(!exporting && !reduceMotion && countsUp);

  const displayedHeadline = headlineHasNames
    ? headline.segments.map((s) => (s.part ? (revealed ? s.part.revealed : s.part.masked) : s.text)).join('')
    : headlineText;

  const rise: Variants = reduceMotion
    ? { hidden: { opacity: 0 }, shown: (delay: number) => ({ opacity: 1, transition: { duration: 0.3, delay: delay * 0.3 } }) }
    : {
        hidden: { opacity: 0, y: 24 },
        shown: (delay: number) => ({ opacity: 1, y: 0, transition: { duration: 0.6, delay, ease: [0.16, 1, 0.3, 1] } }),
      };

  // The new card wipes in over the old one, which drifts away underneath.
  // `from` comes from AnimatePresence's `custom`, so exiting cards know the latest direction.
  const wipe: Variants = reduceMotion
    ? {
        hidden: { opacity: 0 },
        shown: { opacity: 1, transition: { duration: 0.3 } },
        gone: { opacity: 0, zIndex: 0, transition: { duration: 0.3 } },
      }
    : {
        hidden: (from: EnterFrom) => ({ clipPath: from === 'right' ? 'inset(0% 0% 0% 100%)' : 'inset(0% 100% 0% 0%)' }),
        shown: { clipPath: 'inset(0% 0% 0% 0%)', x: '0%', transition: { duration: 0.55, ease: [0.76, 0, 0.24, 1] } },
        gone: (from: EnterFrom) => ({
          x: from === 'right' ? '-18%' : '18%',
          zIndex: 0,
          transition: { duration: 0.55, ease: [0.76, 0, 0.24, 1] },
        }),
      };

  const visual = card.visual;
  const hours = visual?.kind === 'hours' ? visual.values : undefined;
  const maxBar = Math.max(1, ...(hours ?? []));
  const peakBar = hours ? hours.indexOf(maxBar) : -1;
  const isSummary = card.summary !== undefined;
  // The summary title shares the card with numbers and the calendar, so it is set smaller.
  const isCalendar = visual?.kind === 'calendar';
  const headlineScale = isSummary
    ? (exporting ? 0.78 : 0.85)
    : (exporting ? EXPORT_HEADLINE_SCALE : 1) * (isCalendar ? 0.62 : 1);
  const headlineRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const firstGuess = headlineSize(displayedHeadline, isSummary ? 9 : headlineHasNames ? 5 : 2, headlineScale);
  useFitHeadline(headlineRef, bodyRef, firstGuess, displayedHeadline);

  return (
    <motion.article
      ref={ref}
      className="card"
      data-card-id={card.id}
      style={paletteStyle(card.id)}
      aria-roledescription="card"
      aria-label={`Card ${index + 1} of ${total}`}
      variants={wipe}
      custom={enterFrom}
      initial={exporting ? false : 'hidden'}
      animate="shown"
      exit="gone"
    >
      <div ref={bodyRef} className={isSummary ? 'card-body summary-body' : isCalendar ? 'card-body calendar-body' : 'card-body'}>
        {card.summary && (
          <motion.p className="kicker" variants={rise} custom={0.2}>
            {`Your ${card.summary.year} in Git`}
          </motion.p>
        )}
        <h1 ref={headlineRef} className="headline">
          <motion.span
            className="headline-inner"
            variants={
              reduceMotion
                ? rise
                : {
                    hidden: { y: '105%' },
                    shown: { y: '0%', transition: { duration: 0.7, delay: 0.3, ease: [0.16, 1, 0.3, 1] } },
                  }
            }
            custom={0}
          >
            {headlineHasNames ? (
              renderSegments(headline.segments, revealed)
            ) : isSummary ? (
              headlineText
            ) : (
              <Counted text={headlineText} progress={progress} />
            )}
          </motion.span>
        </h1>

        {card.summary && <SummaryDetails summary={card.summary} revealed={revealed} progress={progress} rise={rise} />}

        {visual?.kind === 'calendar' && (
          <motion.div variants={rise} custom={0.4}>
            <MonthCalendars year={visual.year} days={visual.days} />
          </motion.div>
        )}

        {visual?.kind === 'week' && (
          <motion.div variants={rise} custom={0.4}>
            <WeekHeatmap values={visual.values} />
          </motion.div>
        )}

        {visual?.kind === 'split' && visual.parts.length > 1 && (
          <SplitBar parts={visual.parts} animated={!reduceMotion && !exporting} />
        )}

        {hours && (
          <div className="bars" aria-hidden="true">
            {hours.map((value, hour) => (
              <motion.span
                key={hour}
                className={hour === peakBar ? 'bar bar-peak' : 'bar'}
                style={{ height: `${Math.max(4, (value / maxBar) * 100)}%`, originY: 1 }}
                variants={
                  reduceMotion
                    ? undefined
                    : {
                        hidden: { scaleY: 0 },
                        shown: { scaleY: 1, transition: { duration: 0.5, delay: 0.45 + hour * 0.02, ease: [0.16, 1, 0.3, 1] } },
                      }
                }
              />
            ))}
          </div>
        )}

        <motion.p className={isSummary ? (captionText.length > 220 ? 'caption summary-roast summary-roast-long' : 'caption summary-roast') : 'caption'} variants={rise} custom={isSummary ? 0.75 : 0.55}>
          {renderSegments(caption.segments, revealed)}
        </motion.p>

        {lineText && (
          <motion.p className="line" variants={rise} custom={0.75}>
            {lineText}
          </motion.p>
        )}
      </div>

      <footer className="card-footer">
        {exporting ? (
          <>
            <span>git-wrapped</span>
            <span className="card-footer-command">npx @mwawa/git-wrapped</span>
          </>
        ) : (
          // The summary names the year in its kicker, and the share button needs the room.
          <span>{isSummary ? 'git-wrapped' : `git-wrapped ${year}`}</span>
        )}
      </footer>
    </motion.article>
  );
});
