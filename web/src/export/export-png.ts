import { toPng } from 'html-to-image';
import type { CardId } from '../../../src/shared/types.js';

/** 4:5 portrait, suits LinkedIn and X. */
export const EXPORT_SIZE = { width: 1080, height: 1350 } as const;

export function exportFileName(id: CardId, year: number): string {
  return `git-wrapped-${year}-${id}.png`;
}

/**
 * Renders `node` (a non-animated, EXPORT_SIZE sized copy of a card) to a PNG and
 * triggers a download. Rejects if rendering fails; the caller owns `node`.
 */
export async function exportCardPng(node: HTMLElement, id: CardId, year: number): Promise<void> {
  const dataUrl = await toPng(node, {
    width: EXPORT_SIZE.width,
    height: EXPORT_SIZE.height,
    canvasWidth: EXPORT_SIZE.width,
    canvasHeight: EXPORT_SIZE.height,
    pixelRatio: 1,
    skipFonts: true, // system font stacks only; never fetch or inline web fonts
    skipAutoScale: true,
  });
  const link = document.createElement('a');
  link.download = exportFileName(id, year);
  link.href = dataUrl;
  document.body.append(link);
  link.click();
  link.remove();
}
