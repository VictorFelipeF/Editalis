const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function tryParseDateParts(dateStr: string): { year: number; month: number; day: number } | null {
  const match = DATE_PATTERN.exec(dateStr);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const candidate = new Date(year, month - 1, day);

  if (
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== month - 1 ||
    candidate.getDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const parts = tryParseDateParts(dateStr);
  if (!parts) {
    throw new Error(`Invalid local calendar date YYYY-MM-DD: "${dateStr}"`);
  }
  return parts;
}

export function isValidLocalDateString(value: string): boolean {
  return tryParseDateParts(value) !== null;
}

export function toLocalDateString(date: Date = new Date()): string {
  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid Date passed to toLocalDateString');
  }
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}-${month}-${day}`;
}

export function addDays(dateStr: string, days: number): string {
  const { year, month, day } = parseDateParts(dateStr);
  const shifted = new Date(year, month - 1, day + days);
  return toLocalDateString(shifted);
}

export function diffDays(fromDateStr: string, toDateStr: string): number {
  const from = parseDateParts(fromDateStr);
  const to = parseDateParts(toDateStr);
  const fromUtc = Date.UTC(from.year, from.month - 1, from.day);
  const toUtc = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toUtc - fromUtc) / MS_PER_DAY);
}

export function getWeekBounds(dateStr: string): { start: string; end: string } {
  const { year, month, day } = parseDateParts(dateStr);
  const localDate = new Date(year, month - 1, day);
  // Convert JS Sunday=0..Saturday=6 into Monday=0..Sunday=6 offset
  const offsetFromMonday = (localDate.getDay() + 6) % 7;
  const start = addDays(dateStr, -offsetFromMonday);
  const end = addDays(start, 6);
  return { start, end };
}

export function enumerateDateRange(start: string, end: string): string[] {
  const totalDays = diffDays(start, end);
  if (totalDays < 0) {
    return [];
  }

  const dates: string[] = [];
  for (let offset = 0; offset <= totalDays; offset++) {
    dates.push(addDays(start, offset));
  }
  return dates;
}
