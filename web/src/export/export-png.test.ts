import { describe, expect, it } from 'vitest';
import { EXPORT_SIZE, exportFileName } from './export-png';

describe('exportFileName', () => {
  it('names the file after year and card', () => {
    expect(exportFileName('summary', 2026)).toBe('git-wrapped-2026-summary.png');
    expect(exportFileName('repos', 2025)).toBe('git-wrapped-2025-repos.png');
  });
});

describe('EXPORT_SIZE', () => {
  it('is 4:5', () => {
    expect(EXPORT_SIZE.width / EXPORT_SIZE.height).toBe(0.8);
  });
});
