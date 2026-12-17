import { toLocalDateString } from '@shared/date';

const LOCAL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Formats a `YYYY-MM-DD` calendar date or ISO timestamp as `DD/MM/YYYY` in `pt-BR`.
 */
export function formatDatePtBr(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const trimmed = value.trim();
  const match = LOCAL_DATE_REGEX.exec(trimmed);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return trimmed;
  }
  const localDate = toLocalDateString(parsed);
  const [, year, month, day] = LOCAL_DATE_REGEX.exec(localDate) ?? [];
  return year && month && day ? `${day}/${month}/${year}` : localDate;
}

/**
 * Formats a `YYYY-MM-DD` calendar date as compact `DD/MM` for chart axes and tight badges.
 */
export function formatShortDatePtBr(dateStr: string): string {
  const match = LOCAL_DATE_REGEX.exec(dateStr.trim());
  if (!match) {
    return dateStr;
  }
  return `${match[3]}/${match[2]}`;
}

/**
 * Formats a duration in minutes into compact Brazilian Portuguese text (`2h 15m`, `45m`, `0m`).
 */
export function formatMinutesShort(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return '0m';
  }
  const roundedMinutes = Math.round(minutes);
  const hours = Math.floor(roundedMinutes / 60);
  const remainingMinutes = roundedMinutes % 60;

  if (hours === 0) {
    return `${remainingMinutes}m`;
  }
  if (remainingMinutes === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${remainingMinutes}m`;
}

/**
 * Formats a duration in seconds into compact Brazilian Portuguese text (`2h 15m`, `45m`, `0m`).
 */
export function formatDurationShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0m';
  }
  return formatMinutesShort(Math.floor(seconds / 60));
}

/**
 * Formats a percentage in Brazilian Portuguese (`75%`, `83,3%`), returning `—` when nullish.
 */
export function formatPercentPtBr(
  value: number | null | undefined,
  options?: { alwaysDecimal?: boolean }
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const rounded = Math.round(value * 10) / 10;
  if (options?.alwaysDecimal) {
    return `${rounded.toFixed(1).replace('.', ',')}%`;
  }
  return Number.isInteger(rounded)
    ? `${rounded}%`
    : `${rounded.toFixed(1).replace('.', ',')}%`;
}

/**
 * Formats studied seconds into compact text (`0m`, `< 1m`, `25m`, `1h 30m`).
 */
export function formatStudiedDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0m';
  }
  if (seconds < 60) {
    return '< 1m';
  }
  return formatDurationShort(seconds);
}

/**
 * Maps an accuracy percentage to its semantic badge variant (`>= 75` success, `>= 50` accent, else warning).
 */
export function getAccuracyBadgeVariant(percent: number): 'success' | 'accent' | 'warning';
export function getAccuracyBadgeVariant(
  percent: number | null
): 'neutral' | 'success' | 'accent' | 'warning';
export function getAccuracyBadgeVariant(
  percent: number | null
): 'neutral' | 'success' | 'accent' | 'warning' {
  if (percent === null) {
    return 'neutral';
  }
  if (percent >= 75) {
    return 'success';
  }
  if (percent >= 50) {
    return 'accent';
  }
  return 'warning';
}

/**
 * Extracts a safe user-facing error message in Portuguese.
 */
export function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}
