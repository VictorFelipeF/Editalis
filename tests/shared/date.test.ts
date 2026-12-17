import { describe, expect, it } from 'vitest';
import {
  addDays,
  diffDays,
  enumerateDateRange,
  getWeekBounds,
  isValidLocalDateString,
  toLocalDateString
} from '@shared/date';

describe('date utilities (local civil YYYY-MM-DD)', () => {
  it('formats local late-night Date without shifting to next UTC day', () => {
    const lateNight = new Date(2026, 10, 29, 23, 30, 0);
    expect(toLocalDateString(lateNight)).toBe('2026-11-29');
  });

  it('adds days across month, non-leap year, leap year, and negative offsets', () => {
    expect(addDays('2026-11-29', 1)).toBe('2026-11-30');
    expect(addDays('2026-11-29', 30)).toBe('2026-12-29');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('computes Monday-to-Sunday week bounds in local calendar time', () => {
    expect(getWeekBounds('2026-11-29')).toEqual({
      start: '2026-11-23',
      end: '2026-11-29'
    });
    expect(getWeekBounds('2026-11-23')).toEqual({
      start: '2026-11-23',
      end: '2026-11-29'
    });
    expect(getWeekBounds('2026-11-25')).toEqual({
      start: '2026-11-23',
      end: '2026-11-29'
    });
  });

  it('computes day differences accurately', () => {
    expect(diffDays('2026-11-25', '2026-11-29')).toBe(4);
    expect(diffDays('2026-11-29', '2026-11-29')).toBe(0);
    expect(diffDays('2026-11-29', '2026-11-25')).toBe(-4);
  });

  it('enumerates inclusive date ranges across month boundaries', () => {
    expect(enumerateDateRange('2026-11-29', '2026-12-01')).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01'
    ]);
    expect(enumerateDateRange('2026-11-29', '2026-11-29')).toEqual(['2026-11-29']);
    expect(enumerateDateRange('2026-12-02', '2026-11-29')).toEqual([]);
  });

  it('validates real calendar YYYY-MM-DD strings and rejects non-existent dates', () => {
    expect(isValidLocalDateString('2026-11-29')).toBe(true);
    expect(isValidLocalDateString('2024-02-29')).toBe(true);
    expect(isValidLocalDateString('2026-02-29')).toBe(false);
    expect(isValidLocalDateString('2026-02-30')).toBe(false);
    expect(isValidLocalDateString('2026-13-01')).toBe(false);
    expect(isValidLocalDateString('2026-00-10')).toBe(false);
    expect(isValidLocalDateString('2026-11-31')).toBe(false);
    expect(isValidLocalDateString('29/11/2026')).toBe(false);
  });
});
