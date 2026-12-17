import { isValidLocalDateString } from '@shared/date';
import type { ExamPaceSummary } from '@shared/types';
import { formatPercentPtBr } from './format';

export interface ExamCountdownPresentation {
  headline: string;
  detail: string;
}

export interface ExamPaceBadgePresentation {
  label: string;
  variant: 'neutral' | 'accent' | 'success' | 'warning';
}

export type ExamDateParseResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

/**
 * Formats the 14-day pace percentage with 1 decimal when fractional (`84,9%`, `99,9%`, `85%`, `100%`)
 * so displayed numbers never contradict threshold-based status badges.
 */
export function formatExamPacePercent(pacePercent: number): string {
  return formatPercentPtBr(pacePercent);
}

/**
 * Validates an optional `<input type="date">` value, rejecting partial or malformed browser
 * segments (`validity.badInput === true`) instead of silently clearing an existing exam date.
 */
export function parseOptionalExamDateInput(
  rawValue: string,
  hasBadInput: boolean
): ExamDateParseResult {
  if (hasBadInput) {
    return { ok: false, error: 'Informe uma data da prova válida.' };
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (!isValidLocalDateString(trimmed)) {
    return { ok: false, error: 'Informe uma data da prova válida.' };
  }
  return { ok: true, value: trimmed };
}

/**
 * Formats the exam countdown headline and secondary detail in Portuguese,
 * handling singular/plural grammar across upcoming, today, and past exam dates.
 */
export function formatExamCountdown(examPace: ExamPaceSummary): ExamCountdownPresentation {
  if (examPace.examStatus === 'today') {
    return { headline: 'Prova hoje', detail: 'Boa prova!' };
  }
  if (examPace.examStatus === 'past') {
    const elapsedDays = Math.abs(examPace.daysRemaining);
    return {
      headline:
        elapsedDays === 1
          ? 'Prova realizada há 1 dia'
          : `Prova realizada há ${elapsedDays} dias`,
      detail: 'Data encerrada'
    };
  }

  const remaining = examPace.daysRemaining;
  const headline = remaining === 1 ? 'Falta 1 dia' : `Faltam ${remaining} dias`;
  if (remaining >= 7) {
    const weeks = remaining / 7;
    const detail =
      remaining === 7
        ? '1 semana'
        : remaining % 7 === 0
          ? `${weeks} semanas`
          : `~${weeks.toFixed(1).replace('.', ',')} semanas`;
    return { headline, detail };
  }

  return {
    headline,
    detail: remaining === 1 ? 'Amanhã' : 'Nesta semana'
  };
}

/**
 * Resolves the semantic status badge for the exam/pace card, returning a neutral
 * completed state when the exam date has already passed.
 */
export function resolveExamPaceBadge(examPace: ExamPaceSummary): ExamPaceBadgePresentation {
  if (examPace.examStatus === 'past') {
    return { label: 'Prova realizada', variant: 'neutral' };
  }
  switch (examPace.paceStatus) {
    case 'on_target':
      return { label: 'Na meta', variant: 'success' };
    case 'on_track':
      return { label: 'No ritmo', variant: 'accent' };
    case 'behind':
      return { label: 'Abaixo da meta', variant: 'warning' };
    case 'no_data':
      return { label: 'Sem ritmo recente', variant: 'neutral' };
  }
}
