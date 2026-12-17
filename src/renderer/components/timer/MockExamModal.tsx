import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { BookOpen, Clock } from 'lucide-react';
import { toLocalDateString } from '@shared/date';
import type {
  MockExamScoreInput,
  MockExamWithScores,
  SubjectWithStats,
  TimerMode
} from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import {
  AlertBanner,
  Badge,
  Button,
  EmptyState,
  HoursMinutesInput,
  Modal,
  cn,
  formatClock,
  inputClassName,
  labelClassName,
  parseHmToMinutes,
  splitMinutesToHm
} from '@renderer/components/ui';
import { formatPercentPtBr } from '@renderer/utils/format';

export type MockExamModalMode = 'fromTimer' | 'manual' | 'edit';

export interface MockExamModalTimerPrefill {
  durationSeconds: number;
  mode: TimerMode;
}

export interface MockExamModalProps {
  open: boolean;
  onClose: () => void;
  mode: MockExamModalMode;
  planId: number;
  timerPrefill?: MockExamModalTimerPrefill | null;
  initialMockExam?: MockExamWithScores | null;
  subjects?: SubjectWithStats[];
  onSaved?: (mockExam: MockExamWithScores, mode: MockExamModalMode) => void | Promise<void>;
}

interface ScoreRowDraft {
  correct: string;
  wrong: string;
}

interface EditableSubjectRow {
  id: number;
  name: string;
  color: string;
  isArchived: boolean;
}

const MAX_MOCK_EXAM_MINUTES = 1440;

function parseScoreInt(
  raw: string,
  fieldLabel: string
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, value: 0 };
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return { ok: false, error: `${fieldLabel} deve ser um inteiro maior ou igual a zero.` };
  }
  return { ok: true, value: parsed };
}

/**
 * Reusable modal dialog for saving timed mock exams, logging manual mock exams,
 * and editing existing mock exams.
 */
export function MockExamModal({
  open,
  onClose,
  mode,
  planId,
  timerPrefill = null,
  initialMockExam = null,
  subjects: subjectsProp,
  onSaved
}: MockExamModalProps) {
  const bumpRevision = useAppStore((state) => state.bumpRevision);
  const clearAfterSave = useTimerStore((state) => state.clearAfterSave);

  const formId = useId();
  const titleFieldId = useId();
  const dateFieldId = useId();

  const today = toLocalDateString();

  const [loadedSubjects, setLoadedSubjects] = useState<SubjectWithStats[]>([]);
  const [subjectsLoading, setSubjectsLoading] = useState(false);

  const [title, setTitle] = useState('');
  const [examDate, setExamDate] = useState(today);
  const [initialDurationSeconds, setInitialDurationSeconds] = useState(0);
  const [initialHm, setInitialHm] = useState<{ hours: string; minutes: string }>({
    hours: '0',
    minutes: '0'
  });
  const [durationHours, setDurationHours] = useState('0');
  const [durationMinutes, setDurationMinutes] = useState('0');
  const [scoreDrafts, setScoreDrafts] = useState<Record<number, ScoreRowDraft>>({});

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolvedSubjects = subjectsProp ?? loadedSubjects;

  const subjectRows: EditableSubjectRow[] = useMemo(() => {
    const activeRows: EditableSubjectRow[] = resolvedSubjects
      .filter((item) => !item.isArchived)
      .map((item) => ({
        id: item.id,
        name: item.name,
        color: item.color,
        isArchived: false
      }));

    if (mode === 'edit' && initialMockExam) {
      const seen = new Set(activeRows.map((item) => item.id));
      for (const score of initialMockExam.scores) {
        if (!seen.has(score.subjectId)) {
          seen.add(score.subjectId);
          activeRows.push({
            id: score.subjectId,
            name: score.subjectName,
            color: score.subjectColor,
            isArchived: true
          });
        }
      }
    }

    return activeRows;
  }, [resolvedSubjects, mode, initialMockExam]);

  useEffect(() => {
    if (!open || subjectsProp !== undefined) {
      return;
    }

    let cancelled = false;
    setSubjectsLoading(true);

    api.syllabus
      .listSubjects(planId, { includeArchived: false })
      .then((list) => {
        if (!cancelled) {
          setLoadedSubjects(list);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Não foi possível carregar as matérias.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSubjectsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, planId, subjectsProp]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const currentToday = toLocalDateString();
    setError(null);
    setSubmitting(false);

    if (mode === 'edit' && initialMockExam) {
      const hm = splitMinutesToHm(Math.floor(initialMockExam.durationSeconds / 60));
      setTitle(initialMockExam.title);
      setExamDate(initialMockExam.examDate);
      setInitialDurationSeconds(initialMockExam.durationSeconds);
      setInitialHm(hm);
      setDurationHours(hm.hours);
      setDurationMinutes(hm.minutes);

      const drafts: Record<number, ScoreRowDraft> = {};
      for (const score of initialMockExam.scores) {
        drafts[score.subjectId] = {
          correct: String(score.correctCount),
          wrong: String(score.wrongCount)
        };
      }
      setScoreDrafts(drafts);
      return;
    }

    if (mode === 'fromTimer' && timerPrefill) {
      const hm = splitMinutesToHm(Math.floor(timerPrefill.durationSeconds / 60));
      setTitle('');
      setExamDate(currentToday);
      setInitialDurationSeconds(timerPrefill.durationSeconds);
      setInitialHm(hm);
      setDurationHours(hm.hours);
      setDurationMinutes(hm.minutes);
      setScoreDrafts({});
      return;
    }

    // manual mode
    setTitle('');
    setExamDate(currentToday);
    setInitialDurationSeconds(0);
    setInitialHm({ hours: '0', minutes: '0' });
    setDurationHours('0');
    setDurationMinutes('0');
    setScoreDrafts({});
  }, [open, mode, timerPrefill, initialMockExam]);

  const isDurationUntouched =
    durationHours === initialHm.hours && durationMinutes === initialHm.minutes;

  const totals = useMemo(() => {
    let totalCorrect = 0;
    let totalWrong = 0;

    for (const subject of subjectRows) {
      const draft = scoreDrafts[subject.id];
      if (!draft) {
        continue;
      }
      const c = parseScoreInt(draft.correct, 'Acertos');
      const w = parseScoreInt(draft.wrong, 'Erros');
      if (!c.ok || !w.ok) {
        continue;
      }
      totalCorrect += c.value;
      totalWrong += w.value;
    }

    const totalQuestions = totalCorrect + totalWrong;
    const overallPercent =
      totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 1000) / 10 : null;

    return { totalCorrect, totalWrong, totalQuestions, overallPercent };
  }, [subjectRows, scoreDrafts]);

  const durationHint = useMemo(() => {
    if (initialDurationSeconds > 0 && (mode === 'fromTimer' || initialDurationSeconds % 60 !== 0)) {
      return `Cronometrado: ${formatClock(initialDurationSeconds)} — ajuste horas e minutos se precisar.`;
    }
    return undefined;
  }, [initialDurationSeconds, mode]);

  function updateScoreField(subjectId: number, field: 'correct' | 'wrong', value: string) {
    setScoreDrafts((prev) => {
      const current = prev[subjectId] ?? { correct: '', wrong: '' };
      return {
        ...prev,
        [subjectId]: {
          ...current,
          [field]: value
        }
      };
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setError(null);

    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setError('Informe o título do simulado.');
      return;
    }

    const trimmedDate = examDate.trim();
    if (!trimmedDate) {
      setError('Informe a data do simulado.');
      return;
    }
    if (trimmedDate > today) {
      setError('A data do simulado não pode ser futura.');
      return;
    }

    let durationSeconds: number;
    if (isDurationUntouched && initialDurationSeconds > 0) {
      durationSeconds = initialDurationSeconds;
    } else {
      const parsedDuration = parseHmToMinutes(
        durationHours,
        durationMinutes,
        MAX_MOCK_EXAM_MINUTES,
        'Duração líquida'
      );
      if (!parsedDuration.ok) {
        setError(parsedDuration.error);
        return;
      }
      durationSeconds = parsedDuration.minutes * 60;
    }

    const scores: MockExamScoreInput[] = [];
    for (const subject of subjectRows) {
      const draft = scoreDrafts[subject.id];
      if (!draft) {
        continue;
      }

      const parsedCorrect = parseScoreInt(draft.correct, `Acertos de ${subject.name}`);
      if (!parsedCorrect.ok) {
        setError(parsedCorrect.error);
        return;
      }
      const parsedWrong = parseScoreInt(draft.wrong, `Erros de ${subject.name}`);
      if (!parsedWrong.ok) {
        setError(parsedWrong.error);
        return;
      }

      if (parsedCorrect.value + parsedWrong.value > 0) {
        scores.push({
          subjectId: subject.id,
          correctCount: parsedCorrect.value,
          wrongCount: parsedWrong.value
        });
      }
    }

    if (scores.length === 0) {
      setError('Informe acertos ou erros de ao menos uma matéria (acertos + erros > 0).');
      return;
    }

    setSubmitting(true);
    try {
      let saved: MockExamWithScores;

      if (mode === 'edit' && initialMockExam) {
        saved = await api.mockExams.update(initialMockExam.id, {
          title: trimmedTitle,
          examDate: trimmedDate,
          durationSeconds,
          scores
        });
      } else {
        const examMode = mode === 'fromTimer' ? (timerPrefill?.mode ?? 'stopwatch') : 'manual';
        saved = await api.mockExams.create({
          planId,
          title: trimmedTitle,
          examDate: trimmedDate,
          durationSeconds,
          mode: examMode,
          scores,
          fromTimer: mode === 'fromTimer'
        });

        if (mode === 'fromTimer') {
          clearAfterSave();
        }
      }

      bumpRevision();
      await onSaved?.(saved, mode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o simulado.');
    } finally {
      setSubmitting(false);
    }
  }

  const modalTitle =
    mode === 'edit'
      ? 'Editar simulado'
      : mode === 'fromTimer'
        ? 'Finalizar simulado'
        : 'Registrar simulado manual';

  const modalSubtitle =
    mode === 'edit'
      ? 'Atualize título, data, duração líquida e acertos/erros por matéria.'
      : mode === 'fromTimer'
        ? 'A duração líquida foi capturada pelo cronômetro. Informe o título e o desempenho por matéria.'
        : 'Lance um simulado realizado com a duração líquida e notas por matéria.';

  const hasSubjects = subjectRows.length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      size="lg"
      closeOnBackdrop={!submitting}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            type="submit"
            form={formId}
            loading={submitting}
            disabled={!hasSubjects || subjectsLoading}
          >
            {mode === 'edit' ? 'Salvar alterações' : 'Salvar simulado'}
          </Button>
        </>
      }
    >
      {!subjectsLoading && !hasSubjects ? (
        <EmptyState
          icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
          title="Nenhuma matéria ativa neste plano"
          description="Cadastre ao menos uma matéria na aba Edital antes de registrar um simulado."
        />
      ) : (
        <form id={formId} onSubmit={handleSubmit} className="space-y-4">
          {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}

          <div className="space-y-1.5">
            <label htmlFor={titleFieldId} className={labelClassName}>
              Título do simulado
            </label>
            <input
              id={titleFieldId}
              type="text"
              autoFocus
              maxLength={150}
              aria-label="Título do simulado"
              value={title}
              disabled={submitting}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Ex: Simulado Geral #01 / Prova CESPE 2024"
              className={cn(
                inputClassName,
                'hover:border-[var(--border-strong)] active:border-accent focus-visible:ring-2 disabled:opacity-50'
              )}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={dateFieldId} className={labelClassName}>
                Data
              </label>
              <input
                id={dateFieldId}
                type="date"
                aria-label="Data do simulado"
                value={examDate}
                max={today}
                disabled={submitting}
                onChange={(event) => setExamDate(event.target.value)}
                className={cn(inputClassName, 'tabular-nums')}
              />
            </div>

            <HoursMinutesInput
              label="Duração líquida"
              hours={durationHours}
              minutes={durationMinutes}
              onHoursChange={setDurationHours}
              onMinutesChange={setDurationMinutes}
              maxHours={24}
              hint={durationHint}
              disabled={submitting}
            />
          </div>

          {mode === 'fromTimer' && initialDurationSeconds > 0 && initialDurationSeconds < 60 && (
            <div className="flex items-center gap-2 rounded-md border border-border-subtle bg-surface-0 px-3 py-2 text-xs text-text-muted">
              <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
              <span>
                Duração exata de{' '}
                <strong className="font-semibold text-text-primary tabular-nums">
                  {formatClock(initialDurationSeconds)}
                </strong>{' '}
                será preservada caso você não altere horas/minutos.
              </span>
            </div>
          )}

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className={labelClassName}>Desempenho por matéria</span>
                <p className="mt-0.5 text-xs text-text-muted">
                  Preencha apenas as matérias avaliadas neste simulado.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-text-muted tabular-nums">
                  Total: {totals.totalCorrect}/{totals.totalQuestions}
                </span>
                <Badge
                  variant={
                    totals.overallPercent === null
                      ? 'neutral'
                      : totals.overallPercent >= 75
                        ? 'success'
                        : totals.overallPercent >= 50
                          ? 'accent'
                          : 'warning'
                  }
                  className="tabular-nums"
                >
                  {totals.overallPercent !== null
                    ? formatPercentPtBr(totals.overallPercent, { alwaysDecimal: true })
                    : '—'}
                </Badge>
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto rounded-md border border-border-subtle bg-surface-0">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-border-subtle bg-surface-1 text-text-muted">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Matéria
                    </th>
                    <th scope="col" className="w-24 px-2 py-2 text-right font-medium">
                      Acertos
                    </th>
                    <th scope="col" className="w-24 px-2 py-2 text-right font-medium">
                      Erros
                    </th>
                    <th scope="col" className="w-20 px-3 py-2 text-right font-medium">
                      Aproveit.
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {subjectRows.map((subject) => {
                    const draft = scoreDrafts[subject.id] ?? { correct: '', wrong: '' };
                    const parsedC = parseScoreInt(draft.correct, 'Acertos');
                    const parsedW = parseScoreInt(draft.wrong, 'Erros');
                    const rowTotal = parsedC.ok && parsedW.ok ? parsedC.value + parsedW.value : 0;
                    const rowPercent =
                      parsedC.ok && parsedW.ok && rowTotal > 0
                        ? Math.round((parsedC.value / rowTotal) * 1000) / 10
                        : null;

                    return (
                      <tr key={subject.id}>
                        <td className="px-3 py-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: subject.color }}
                              aria-hidden="true"
                            />
                            <span className="truncate font-medium text-text-primary">
                              {subject.name}
                            </span>
                            {subject.isArchived && (
                              <Badge variant="neutral" size="sm">
                                Arquivada
                              </Badge>
                            )}
                          </div>
                        </td>

                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            step={1}
                            placeholder="0"
                            aria-label={`Acertos em ${subject.name}`}
                            value={draft.correct}
                            disabled={submitting}
                            onChange={(event) =>
                              updateScoreField(subject.id, 'correct', event.target.value)
                            }
                            className={cn(inputClassName, 'h-8 px-2 text-right tabular-nums')}
                          />
                        </td>

                        <td className="px-2 py-2">
                          <input
                            type="number"
                            min={0}
                            step={1}
                            placeholder="0"
                            aria-label={`Erros em ${subject.name}`}
                            value={draft.wrong}
                            disabled={submitting}
                            onChange={(event) =>
                              updateScoreField(subject.id, 'wrong', event.target.value)
                            }
                            className={cn(inputClassName, 'h-8 px-2 text-right tabular-nums')}
                          />
                        </td>

                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          <span
                            className={cn(
                              rowPercent === null
                                ? 'text-text-muted'
                                : rowPercent >= 75
                                  ? 'text-[var(--success-text)]'
                                  : rowPercent >= 50
                                    ? 'text-[var(--accent-text)]'
                                    : 'text-[var(--warning-text)]'
                            )}
                          >
                            {rowPercent !== null
                              ? formatPercentPtBr(rowPercent, { alwaysDecimal: true })
                              : '—'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
