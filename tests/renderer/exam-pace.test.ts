import { describe, expect, it } from 'vitest';
import type { ExamPaceSummary } from '@shared/types';
import {
  formatExamCountdown,
  formatExamPacePercent,
  parseOptionalExamDateInput,
  resolveExamPaceBadge
} from '../../src/renderer/utils/exam-pace';

function makePace(overrides: Partial<ExamPaceSummary> = {}): ExamPaceSummary {
  return {
    examDate: '2027-05-25',
    daysRemaining: 10,
    examStatus: 'upcoming',
    windowDays: 14,
    studiedSeconds14d: 36000,
    avgWeeklySeconds14d: 18000,
    weeklyGoalMinutes: 600,
    pacePercent: 50,
    paceStatus: 'behind',
    ...overrides
  };
}

describe('exam countdown and pace presentation helpers', () => {
  it('formats singular/plural upcoming, today, and past countdown labels cleanly in pt-BR', () => {
    expect(formatExamCountdown(makePace({ daysRemaining: 1, examStatus: 'upcoming' }))).toEqual({
      headline: 'Falta 1 dia',
      detail: 'Amanhã'
    });
    expect(formatExamCountdown(makePace({ daysRemaining: 5, examStatus: 'upcoming' }))).toEqual({
      headline: 'Faltam 5 dias',
      detail: 'Nesta semana'
    });
    expect(formatExamCountdown(makePace({ daysRemaining: 7, examStatus: 'upcoming' }))).toEqual({
      headline: 'Faltam 7 dias',
      detail: '1 semana'
    });
    expect(formatExamCountdown(makePace({ daysRemaining: 14, examStatus: 'upcoming' }))).toEqual({
      headline: 'Faltam 14 dias',
      detail: '2 semanas'
    });
    expect(formatExamCountdown(makePace({ daysRemaining: 174, examStatus: 'upcoming' }))).toEqual({
      headline: 'Faltam 174 dias',
      detail: '~24,9 semanas'
    });
    expect(formatExamCountdown(makePace({ daysRemaining: 0, examStatus: 'today' }))).toEqual({
      headline: 'Prova hoje',
      detail: 'Boa prova!'
    });
    expect(formatExamCountdown(makePace({ daysRemaining: -1, examStatus: 'past' }))).toEqual({
      headline: 'Prova realizada há 1 dia',
      detail: 'Data encerrada'
    });
    expect(formatExamCountdown(makePace({ daysRemaining: -12, examStatus: 'past' }))).toEqual({
      headline: 'Prova realizada há 12 dias',
      detail: 'Data encerrada'
    });
  });

  it('maps paceStatus badges and suppresses behind/warning alerts after the exam date has passed', () => {
    expect(resolveExamPaceBadge(makePace({ paceStatus: 'on_target' }))).toEqual({
      label: 'Na meta',
      variant: 'success'
    });
    expect(resolveExamPaceBadge(makePace({ paceStatus: 'on_track' }))).toEqual({
      label: 'No ritmo',
      variant: 'accent'
    });
    expect(resolveExamPaceBadge(makePace({ paceStatus: 'behind' }))).toEqual({
      label: 'Abaixo da meta',
      variant: 'warning'
    });
    expect(resolveExamPaceBadge(makePace({ paceStatus: 'no_data' }))).toEqual({
      label: 'Sem ritmo recente',
      variant: 'neutral'
    });
    expect(
      resolveExamPaceBadge(makePace({ examStatus: 'past', daysRemaining: -3, paceStatus: 'behind' }))
    ).toEqual({
      label: 'Prova realizada',
      variant: 'neutral'
    });
  });

  it('formats pace percentage with 1 decimal when fractional so threshold boundaries never contradict badges', () => {
    expect(formatExamPacePercent(84.9)).toBe('84,9%');
    expect(formatExamPacePercent(85)).toBe('85%');
    expect(formatExamPacePercent(99.9)).toBe('99,9%');
    expect(formatExamPacePercent(100)).toBe('100%');
  });

  it('rejects malformed or partial browser date input (validity.badInput) instead of silently clearing examDate', () => {
    expect(parseOptionalExamDateInput('', true)).toEqual({
      ok: false,
      error: 'Informe uma data da prova válida.'
    });
    expect(parseOptionalExamDateInput('2027-05-25', true)).toEqual({
      ok: false,
      error: 'Informe uma data da prova válida.'
    });
    expect(parseOptionalExamDateInput('2026-02-30', false)).toEqual({
      ok: false,
      error: 'Informe uma data da prova válida.'
    });
    expect(parseOptionalExamDateInput('', false)).toEqual({ ok: true, value: null });
    expect(parseOptionalExamDateInput('   ', false)).toEqual({ ok: true, value: null });
    expect(parseOptionalExamDateInput('2027-05-25', false)).toEqual({
      ok: true,
      value: '2027-05-25'
    });
  });
});
