import { AnimatePresence } from 'motion/react';
import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { WrappedPayload } from '../../src/shared/types.js';
import { buildCards, hasHiddenText } from './cards/build-cards';
import type { CardModel } from './cards/build-cards';
import { CardView, cardPalette, paletteStyle, type EnterFrom } from './cards/CardView';
import { exportCardPng } from './export/export-png';

/**
 * Mouse and touch clicks leave focus on the button, so a later Space would press it
 * again instead of advancing. Drop that focus; keyboard clicks (detail 0) keep it.
 */
function releasePointerFocus(event: MouseEvent<HTMLButtonElement>): void {
  if (event.detail > 0) event.currentTarget.blur();
}

const EXPORT_ERROR = 'Could not create the image. Try a screenshot instead.';

/**
 * Renders a static copy of the card off-screen, exports it and removes it again,
 * also when the export fails.
 */
async function exportCard(card: CardModel, revealed: boolean, year: number, index: number, total: number): Promise<void> {
  const host = document.createElement('div');
  host.className = 'export-host';
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <div className="export-stage" style={paletteStyle(card.id)}>
          <CardView card={card} revealed={revealed} year={year} index={index} total={total} exporting />
        </div>,
      ),
    );
    const stage = host.firstElementChild;
    if (!(stage instanceof HTMLElement)) throw new Error('Export stage was not rendered');
    await exportCardPng(stage, card.id, year);
  } finally {
    root.unmount();
    host.remove();
  }
}

export function Story({ payload }: { payload: WrappedPayload }) {
  const cards = useMemo(() => buildCards(payload), [payload]);
  const [index, setIndex] = useState(0);
  const [enterFrom, setEnterFrom] = useState<EnterFrom>('right');
  const [revealed, setRevealed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState(false);

  const current = cards[index];
  const isFirst = index === 0;
  const isLast = index === cards.length - 1;

  const go = useCallback(
    (step: 1 | -1) => {
      const target = index + step;
      if (target < 0 || target >= cards.length) return;
      setEnterFrom(step === 1 ? 'right' : 'left');
      setRevealed(false);
      setExportFailed(false);
      setIndex(target);
    },
    [index, cards.length],
  );

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        go(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        go(-1);
      } else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        // A focused button handles Space itself.
        event.preventDefault();
        go(1);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go]);

  // Tint the page around the stage with the current card's colour (visible on desktop).
  useEffect(() => {
    if (current) document.body.style.setProperty('--page-tint', cardPalette(current.id).bg);
  }, [current]);

  const saveImage = useCallback(async () => {
    if (!current) return;
    setExporting(true);
    setExportFailed(false);
    try {
      await exportCard(current, revealed, payload.year, index, cards.length);
    } catch (error) {
      console.error('git-wrapped: could not export the card', error);
      setExportFailed(true);
    } finally {
      setExporting(false);
    }
  }, [current, revealed, payload.year, index, cards.length]);

  if (!current) return null;
  const hasNames = hasHiddenText(current);

  return (
    <main className="story" data-testid="story">
      <div className="stage" style={paletteStyle(current.id)}>
        <AnimatePresence custom={enterFrom}>
          <CardView
            key={current.id}
            card={current}
            revealed={revealed}
            year={payload.year}
            index={index}
            total={cards.length}
            enterFrom={enterFrom}
          />
        </AnimatePresence>

        <ol className="progress" aria-label={`Card ${index + 1} of ${cards.length}`}>
          {cards.map((card, i) => (
            <li key={card.id} className={i < index ? 'segment done' : i === index ? 'segment current' : 'segment'} />
          ))}
        </ol>

        <button
          type="button"
          className="tap tap-prev"
          aria-label="Previous card"
          disabled={isFirst}
          onClick={(e) => {
            releasePointerFocus(e);
            go(-1);
          }}
        />
        <button
          type="button"
          className="tap tap-next"
          aria-label="Next card"
          disabled={isLast}
          onClick={(e) => {
            releasePointerFocus(e);
            go(1);
          }}
        />

        {hasNames && (
          <button
            type="button"
            className={current.id === 'summary' ? 'names-toggle names-toggle-top' : 'names-toggle'}
            aria-pressed={revealed}
            onClick={(e) => {
              releasePointerFocus(e);
              setRevealed((r) => !r);
            }}
          >
            {revealed ? 'Hide names' : 'Show names'}
          </button>
        )}

        <button
          type="button"
          className={current.id === 'summary' ? 'export-button export-button-primary' : 'export-button'}
          disabled={exporting}
          onClick={(e) => {
            releasePointerFocus(e);
            void saveImage();
          }}
        >
          {current.id === 'summary' ? 'Share your Wrapped' : 'Save image'}
        </button>
        {exportFailed && (
          <p className="export-error" role="alert">
            {EXPORT_ERROR}
          </p>
        )}

        <p className="visually-hidden" aria-live="polite">
          {`Card ${index + 1} of ${cards.length}`}
        </p>
      </div>
    </main>
  );
}
