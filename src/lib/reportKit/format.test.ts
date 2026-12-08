import { describe, expect, it } from 'vitest';
import { formatReportDate, formatReportDateTime, formatReportMonth } from './format';

describe('report date formatting', () => {
  it('formats Gregorian dates and month titles using Latin numerals', () => {
    expect(formatReportDate('2026-10-01')).toBe('01/10/2026');
    expect(formatReportMonth('2026-10')).toBe('أكتوبر 2026');
  });

  it('formats the last import date and time using Latin numerals', () => {
    expect(formatReportDateTime('2026-10-31T12:05:00.000Z')).toMatch(/31\/10\/2026 \d{2}:\d{2}/);
  });
});
