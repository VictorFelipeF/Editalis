import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, BookOpen, Calendar, CheckCircle2, Clock } from 'lucide-react';
import { toLocalDateString } from '@shared/date';
import type {
  ActiveCycleSummary,
  StudySessionWithMeta,
  SubjectWithStats,
  TimerMode,
  TopicWithStats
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
  RatingPicker,
  checkboxClassName,
  cn,
  formatClock,
  inputClassName,
  labelClassName,
  parseHmToMinutes,
  splitMinutesToHm,
  textareaClassName
} from '@renderer/components/ui';

export type SessionModalMode = 'fromTimer' | 'manual' | 'edit';

export interface SessionModalTimerPrefill {
  subjectId: number | null;
  topicId: number | null;
  reviewId: number | null;
  durationSeconds: number;
  mode: TimerMode;
}

export interface SessionModalProps {
  open: boolean;
  onClose: () => void;
  mode: SessionModalMode;
  planId: number;
  timerPrefill?: SessionModalTimerPrefill | null;
  initialSession?: StudySessionWithMeta | null;
  subjects?: SubjectWithStats[];
  activeCycle?: ActiveCycleSummary | null;
  onSaved?: (session: StudySessionWithMeta, mode: SessionModalMode) => void | Promise<void>;
}

const MAX_SESSION_MINUTES = 1440;
const MAX_SESSION_NOTES_LENGTH = 2000;

function formatLocalDatePtBr(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function parseOptionalNonNegativeInt(
  raw: string,
  fieldLabel: string
): { ok: true; value: number | null } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { ok: true, value: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) {
    return { ok: false, error: `${fieldLabel} deve ser um número inteiro maior ou igual a zero.` };
  }
  return { ok: true, value: parsed };
}

/**
 * Reusable modal dialog for saving timed sessions, logging manual retroactive study sessions,
 * and editing existing sessions from History.
 */
export function SessionModal({
  open,
  onClose,
  mode,
  planId,
  timerPrefill = null,
  initialSession = null,
  subjects: subjectsProp,
  activeCycle: activeCycleProp,
  onSaved
}: SessionModalProps) {
  const bumpRevision = useAppStore((state) => state.bumpRevision);
  const clearAfterSave = useTimerStore((state) => state.clearAfterSave);

  const formId = useId();
  const subjectFieldId = useId();
  const topicFieldId = useId();
  const dateFieldId = useId();
  const correctFieldId = useId();
  const wrongFieldId = useId();
  const notesFieldId = useId();

  const today = toLocalDateString();
  const lockedReviewId = mode === 'fromTimer' ? (timerPrefill?.reviewId ?? null) : null;
  const isReviewLocked = lockedReviewId !== null;

  const [loadedSubjects, setLoadedSubjects] = useState<SubjectWithStats[]>([]);
  const [loadedCycle, setLoadedCycle] = useState<ActiveCycleSummary | null>(null);
  const [depsLoading, setDepsLoading] = useState(false);

  const [subjectId, setSubjectId] = useState<number | null>(null);
  const [topicId, setTopicId] = useState<number | null>(null);
  const [topicsState, setTopicsState] = useState<{
    subjectId: number;
    items: TopicWithStats[];
  } | null>(null);
  const [topicsLoading, setTopicsLoading] = useState(false);

  const [studyDate, setStudyDate] = useState(today);
  const [initialDurationSeconds, setInitialDurationSeconds] = useState(0);
  const [initialHm, setInitialHm] = useState<{ hours: string; minutes: string }>({
    hours: '0',
    minutes: '0'
  });
  const [durationHours, setDurationHours] = useState('0');
  const [durationMinutes, setDurationMinutes] = useState('0');

  const [questionsCorrectText, setQuestionsCorrectText] = useState('');
  const [questionsWrongText, setQuestionsWrongText] = useState('');
  const [focusRating, setFocusRating] = useState<number | null>(null);
  const [difficultyRating, setDifficultyRating] = useState<number | null>(null);
  const [notesText, setNotesText] = useState('');

  const [linkToActiveCycle, setLinkToActiveCycle] = useState(true);
  const cycleLinkDirtyRef = useRef(false);
  const [scheduleReviews, setScheduleReviews] = useState(false);
  const [pendingReviewsCount, setPendingReviewsCount] = useState(0);
  const [pendingCheckLoading, setPendingCheckLoading] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolvedSubjects = subjectsProp ?? loadedSubjects;
  const resolvedCycle = activeCycleProp !== undefined ? activeCycleProp : loadedCycle;
  const topics = useMemo(
    () => (topicsState && topicsState.subjectId === subjectId ? topicsState.items : []),
    [topicsState, subjectId]
  );

  const selectableSubjects = useMemo(() => {
    const activeOnly = resolvedSubjects.filter((item) => !item.isArchived);
    if (
      mode === 'edit' &&
      initialSession &&
      !activeOnly.some((item) => item.id === initialSession.subjectId)
    ) {
      return [
        ...activeOnly,
        {
          id: initialSession.subjectId,
          planId: initialSession.planId,
          name: `${initialSession.subjectName} (arquivada)`,
          color: initialSession.subjectColor,
          sortOrder: Number.MAX_SAFE_INTEGER,
          isArchived: true,
          createdAt: '',
          totalTopics: 0,
          completedTopics: 0,
          completionPercent: null,
          sessionCount: 0,
          mockExamScoreCount: 0,
          canDelete: false
        }
      ];
    }
    return activeOnly;
  }, [resolvedSubjects, mode, initialSession]);

  // Load subjects / active cycle if caller did not supply them.
  useEffect(() => {
    if (!open) {
      return;
    }

    const needSubjects = subjectsProp === undefined;
    const needCycle = activeCycleProp === undefined;
    if (!needSubjects && !needCycle) {
      return;
    }

    let cancelled = false;
    setDepsLoading(true);

    Promise.all([
      needSubjects
        ? api.syllabus.listSubjects(planId, { includeArchived: false })
        : Promise.resolve(null),
      needCycle ? api.cycles.getActive(planId) : Promise.resolve(undefined)
    ])
      .then(([fetchedSubjects, fetchedCycle]) => {
        if (cancelled) {
          return;
        }
        if (fetchedSubjects !== null) {
          setLoadedSubjects(fetchedSubjects);
        }
        if (fetchedCycle !== undefined) {
          setLoadedCycle(fetchedCycle);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Não foi possível carregar os dados.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setDepsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, planId, subjectsProp, activeCycleProp]);

  // Reset form state whenever modal opens or source record changes.
  useEffect(() => {
    if (!open) {
      return;
    }

    const currentToday = toLocalDateString();
    setError(null);
    setSubmitting(false);
    setPendingReviewsCount(0);
    cycleLinkDirtyRef.current = false;

    if (mode === 'edit' && initialSession) {
      const hm = splitMinutesToHm(Math.floor(initialSession.durationSeconds / 60));
      setSubjectId(initialSession.subjectId);
      setTopicId(initialSession.topicId);
      setStudyDate(initialSession.studyDate);
      setInitialDurationSeconds(initialSession.durationSeconds);
      setInitialHm(hm);
      setDurationHours(hm.hours);
      setDurationMinutes(hm.minutes);
      setQuestionsCorrectText(
        initialSession.questionsCorrect !== null ? String(initialSession.questionsCorrect) : ''
      );
      setQuestionsWrongText(
        initialSession.questionsWrong !== null ? String(initialSession.questionsWrong) : ''
      );
      setFocusRating(initialSession.focusRating);
      setDifficultyRating(initialSession.difficultyRating);
      setNotesText(initialSession.notes ?? '');
      setLinkToActiveCycle(
        resolvedCycle !== null ? initialSession.cycleId === resolvedCycle.id : false
      );
      setScheduleReviews(false);
      return;
    }

    if (mode === 'fromTimer' && timerPrefill) {
      const hm = splitMinutesToHm(Math.floor(timerPrefill.durationSeconds / 60));
      setSubjectId(timerPrefill.subjectId);
      setTopicId(timerPrefill.topicId);
      setStudyDate(currentToday);
      setInitialDurationSeconds(timerPrefill.durationSeconds);
      setInitialHm(hm);
      setDurationHours(hm.hours);
      setDurationMinutes(hm.minutes);
      setQuestionsCorrectText('');
      setQuestionsWrongText('');
      setFocusRating(null);
      setDifficultyRating(null);
      setNotesText('');
      setLinkToActiveCycle(true);
      setScheduleReviews(false);
      return;
    }

    // manual mode
    setSubjectId(null);
    setTopicId(null);
    setStudyDate(currentToday);
    setInitialDurationSeconds(0);
    setInitialHm({ hours: '0', minutes: '0' });
    setDurationHours('0');
    setDurationMinutes('0');
    setQuestionsCorrectText('');
    setQuestionsWrongText('');
    setFocusRating(null);
    setDifficultyRating(null);
    setNotesText('');
    setLinkToActiveCycle(true);
    setScheduleReviews(false);
  }, [open, mode, timerPrefill, initialSession]);

  // Sync cycle checkbox once async activeCycle resolves in edit mode (if user hasn't toggled it).
  useEffect(() => {
    if (!open || mode !== 'edit' || !initialSession || cycleLinkDirtyRef.current) {
      return;
    }
    setLinkToActiveCycle(
      resolvedCycle !== null ? initialSession.cycleId === resolvedCycle.id : false
    );
  }, [open, mode, initialSession, resolvedCycle]);

  // Load topics when selected subject changes.
  useEffect(() => {
    if (!open || subjectId === null) {
      setTopicsState(null);
      setTopicsLoading(false);
      return;
    }

    const currentSubjectId = subjectId;
    let cancelled = false;
    setTopicsLoading(true);

    api.syllabus
      .listTopics(currentSubjectId)
      .then((list) => {
        if (!cancelled) {
          setTopicsState({ subjectId: currentSubjectId, items: list });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTopicsState({ subjectId: currentSubjectId, items: [] });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTopicsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, subjectId]);

  // Determine default review scheduling & pending review count after topics for subject finish loading.
  useEffect(() => {
    if (!open || mode === 'edit' || isReviewLocked || subjectId === null || topicId === null) {
      setPendingReviewsCount(0);
      setPendingCheckLoading(false);
      if (topicId === null) {
        setScheduleReviews(false);
      }
      return;
    }

    if (!topicsState || topicsState.subjectId !== subjectId) {
      return;
    }

    let cancelled = false;
    setPendingCheckLoading(true);

    const matchedTopic = topicsState.items.find((item) => item.id === topicId);

    api.reviews
      .countPendingForTopic(topicId)
      .then((count) => {
        if (cancelled) {
          return;
        }
        setPendingReviewsCount(count);
        const isFirstStudy = (matchedTopic?.sessionCount ?? 0) === 0;
        setScheduleReviews(isFirstStudy && count === 0);
      })
      .catch(() => {
        if (!cancelled) {
          const fallbackPending = matchedTopic?.pendingReviewsCount ?? 0;
          setPendingReviewsCount(fallbackPending);
          setScheduleReviews((matchedTopic?.sessionCount ?? 0) === 0 && fallbackPending === 0);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPendingCheckLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, mode, isReviewLocked, subjectId, topicId, topicsState]);

  const isDurationUntouched =
    durationHours === initialHm.hours && durationMinutes === initialHm.minutes;

  const showCycleCheckbox = useMemo(() => {
    if (!resolvedCycle || mode === 'fromTimer') {
      return false;
    }
    if (studyDate < resolvedCycle.startedDate) {
      return false;
    }
    if (mode === 'edit' && initialSession) {
      // Preserve historical cycle assignment when session belongs to an older completed cycle.
      return initialSession.cycleId === null || initialSession.cycleId === resolvedCycle.id;
    }
    return true;
  }, [resolvedCycle, mode, studyDate, initialSession]);

  const showPrecedesCycleNotice =
    resolvedCycle !== null &&
    (mode === 'manual' || mode === 'edit') &&
    studyDate !== '' &&
    studyDate < resolvedCycle.startedDate;

  const questionPreview = useMemo(() => {
    const trimmedC = questionsCorrectText.trim();
    const trimmedW = questionsWrongText.trim();
    if (trimmedC === '' && trimmedW === '') {
      return null;
    }
    const c = trimmedC === '' ? 0 : Number(trimmedC);
    const w = trimmedW === '' ? 0 : Number(trimmedW);
    if (!Number.isInteger(c) || c < 0 || !Number.isInteger(w) || w < 0) {
      return null;
    }
    const total = c + w;
    if (total === 0) {
      return { total: 0, correct: 0, percent: null as number | null };
    }
    return {
      total,
      correct: c,
      percent: Math.round((c / total) * 1000) / 10
    };
  }, [questionsCorrectText, questionsWrongText]);

  const durationHint = useMemo(() => {
    if (initialDurationSeconds > 0 && (mode === 'fromTimer' || initialDurationSeconds % 60 !== 0)) {
      return `Cronometrado: ${formatClock(initialDurationSeconds)} — ajuste horas e minutos se precisar.`;
    }
    return undefined;
  }, [initialDurationSeconds, mode]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setError(null);

    if (subjectId === null) {
      setError('Selecione uma matéria para registrar a sessão.');
      return;
    }

    const effectiveDate = mode === 'fromTimer' ? today : studyDate.trim();
    if (!effectiveDate) {
      setError('Informe a data da sessão.');
      return;
    }
    if (effectiveDate > today) {
      setError('A data da sessão não pode ser futura.');
      return;
    }

    let durationSeconds: number;
    if (isDurationUntouched && initialDurationSeconds > 0) {
      durationSeconds = initialDurationSeconds;
    } else {
      const parsedDuration = parseHmToMinutes(
        durationHours,
        durationMinutes,
        MAX_SESSION_MINUTES,
        'Duração líquida'
      );
      if (!parsedDuration.ok) {
        setError(parsedDuration.error);
        return;
      }
      durationSeconds = parsedDuration.minutes * 60;
    }

    const parsedCorrect = parseOptionalNonNegativeInt(questionsCorrectText, 'Acertos');
    if (!parsedCorrect.ok) {
      setError(parsedCorrect.error);
      return;
    }
    const parsedWrong = parseOptionalNonNegativeInt(questionsWrongText, 'Erros');
    if (!parsedWrong.ok) {
      setError(parsedWrong.error);
      return;
    }

    const hasAnyQuestions = parsedCorrect.value !== null || parsedWrong.value !== null;
    const questionsCorrect = hasAnyQuestions ? (parsedCorrect.value ?? 0) : null;
    const questionsWrong = hasAnyQuestions ? (parsedWrong.value ?? 0) : null;
    const trimmedNotes = notesText.trim();
    const normalizedNotes = trimmedNotes.length > 0 ? trimmedNotes : null;

    setSubmitting(true);
    try {
      let saved: StudySessionWithMeta;

      if (mode === 'edit' && initialSession) {
        const editLinkToActiveCyclePatch: { linkToActiveCycle?: boolean } = showCycleCheckbox
          ? { linkToActiveCycle }
          : resolvedCycle !== null &&
              effectiveDate < resolvedCycle.startedDate &&
              initialSession.cycleId === resolvedCycle.id
            ? { linkToActiveCycle: false }
            : {};

        saved = await api.sessions.update(initialSession.id, {
          subjectId,
          topicId,
          studyDate: effectiveDate,
          durationSeconds,
          questionsCorrect,
          questionsWrong,
          focusRating,
          difficultyRating,
          notes: normalizedNotes,
          ...editLinkToActiveCyclePatch
        });
      } else {
        const sessionMode = mode === 'fromTimer' ? (timerPrefill?.mode ?? 'stopwatch') : 'manual';
        saved = await api.sessions.create({
          planId,
          subjectId,
          topicId,
          studyDate: effectiveDate,
          durationSeconds,
          mode: sessionMode,
          questionsCorrect,
          questionsWrong,
          focusRating,
          difficultyRating,
          notes: normalizedNotes,
          fromTimer: mode === 'fromTimer',
          reviewId: lockedReviewId,
          scheduleReviews: !isReviewLocked && topicId !== null ? scheduleReviews : false,
          linkToActiveCycle:
            mode === 'fromTimer' ? true : showCycleCheckbox ? linkToActiveCycle : false
        });

        if (mode === 'fromTimer') {
          clearAfterSave();
        }
      }

      bumpRevision();
      await onSaved?.(saved, mode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a sessão.');
    } finally {
      setSubmitting(false);
    }
  }

  const modalTitle =
    mode === 'edit'
      ? 'Editar sessão de estudo'
      : mode === 'fromTimer'
        ? 'Finalizar sessão de estudo'
        : 'Registrar sessão manual';

  const modalSubtitle =
    mode === 'edit'
      ? 'Atualize os dados da sessão registrada. O progresso do ciclo e as metas serão recalculados.'
      : mode === 'fromTimer'
        ? 'Revise o tempo líquido acumulado e registre opcionalmente questões, foco, dificuldade e anotações.'
        : 'Lance uma sessão de estudo realizada hoje ou em datas anteriores.';

  const hasSubjects = selectableSubjects.length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={modalTitle}
      subtitle={modalSubtitle}
      size="md"
      closeOnBackdrop={!submitting}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={submitting} disabled={!hasSubjects || depsLoading}>
            {mode === 'edit' ? 'Salvar alterações' : 'Salvar sessão'}
          </Button>
        </>
      }
    >
      {!depsLoading && !hasSubjects ? (
        <EmptyState
          icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
          title="Nenhuma matéria ativa neste plano"
          description="Cadastre ao menos uma matéria na aba Edital antes de registrar sessões de estudo."
        />
      ) : (
        <form id={formId} onSubmit={handleSubmit} className="space-y-4">
          {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}

          {isReviewLocked && (
            <AlertBanner
              variant="accent"
              role="status"
              icon={<CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />}
              action={<Badge variant="accent">Revisão</Badge>}
            >
              Concluirá a revisão agendada deste tópico
            </AlertBanner>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={subjectFieldId} className={labelClassName}>
                Matéria
              </label>
              <select
                id={subjectFieldId}
                aria-label="Matéria"
                value={subjectId ?? ''}
                disabled={submitting || isReviewLocked || depsLoading}
                onChange={(event) => {
                  const next = event.target.value ? Number(event.target.value) : null;
                  setSubjectId(next);
                  setTopicId(null);
                  setScheduleReviews(false);
                  setPendingReviewsCount(0);
                }}
                className={cn(
                  inputClassName,
                  'hover:border-[var(--border-strong)] active:border-accent focus-visible:ring-2 disabled:opacity-50'
                )}
              >
                <option value="">Selecione uma matéria</option>
                {selectableSubjects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={topicFieldId} className={labelClassName}>
                Tópico (opcional)
              </label>
              <select
                id={topicFieldId}
                aria-label="Tópico (opcional)"
                value={topicId ?? ''}
                disabled={submitting || isReviewLocked || subjectId === null || topicsLoading}
                onChange={(event) => {
                  const next = event.target.value ? Number(event.target.value) : null;
                  setTopicId(next);
                }}
                className={inputClassName}
              >
                <option value="">
                  {subjectId === null
                    ? 'Escolha a matéria primeiro'
                    : topicsLoading
                      ? 'Carregando tópicos...'
                      : 'Sem tópico específico'}
                </option>
                {topics.map((topic) => (
                  <option key={topic.id} value={topic.id}>
                    {topic.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {mode === 'fromTimer' ? (
              <div className="space-y-1.5">
                <span className={labelClassName}>Data</span>
                <div className="flex h-9 items-center gap-2 rounded-md border border-border-subtle bg-surface-0 px-3 text-sm text-text-primary tabular-nums">
                  <Calendar className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
                  <span>Hoje ({formatLocalDatePtBr(today)})</span>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label htmlFor={dateFieldId} className={labelClassName}>
                  Data
                </label>
                <input
                  id={dateFieldId}
                  type="date"
                  aria-label="Data da sessão"
                  value={studyDate}
                  max={today}
                  disabled={submitting}
                  onChange={(event) => setStudyDate(event.target.value)}
                  className={cn(inputClassName, 'tabular-nums')}
                />
              </div>
            )}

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

          {/* Questions */}
          <div className="space-y-2.5 rounded-md border border-border-subtle bg-surface-0 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className={labelClassName}>Questões resolvidas (opcional)</span>
              {questionPreview !== null && (
                <Badge
                  variant={
                    questionPreview.percent === null
                      ? 'neutral'
                      : questionPreview.percent >= 75
                        ? 'success'
                        : questionPreview.percent >= 50
                          ? 'accent'
                          : 'warning'
                  }
                  className="tabular-nums"
                >
                  {questionPreview.percent !== null
                    ? `${questionPreview.percent.toFixed(1).replace('.', ',')}% (${questionPreview.correct}/${questionPreview.total})`
                    : '0/0 questões'}
                </Badge>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor={correctFieldId} className="block text-xs font-medium text-text-muted">
                  Acertos
                </label>
                <input
                  id={correctFieldId}
                  type="number"
                  min={0}
                  step={1}
                  placeholder="0"
                  aria-label="Acertos"
                  value={questionsCorrectText}
                  disabled={submitting}
                  onChange={(event) => setQuestionsCorrectText(event.target.value)}
                  className={cn(inputClassName, 'tabular-nums')}
                />
              </div>

              <div className="space-y-1">
                <label htmlFor={wrongFieldId} className="block text-xs font-medium text-text-muted">
                  Erros
                </label>
                <input
                  id={wrongFieldId}
                  type="number"
                  min={0}
                  step={1}
                  placeholder="0"
                  aria-label="Erros"
                  value={questionsWrongText}
                  disabled={submitting}
                  onChange={(event) => setQuestionsWrongText(event.target.value)}
                  className={cn(inputClassName, 'tabular-nums')}
                />
              </div>
            </div>
          </div>

          {/* Focus & Difficulty */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <RatingPicker
              label="Foco (opcional)"
              lowLabel="Disperso"
              highLabel="Máximo"
              value={focusRating}
              onChange={setFocusRating}
              disabled={submitting}
            />
            <RatingPicker
              label="Dificuldade (opcional)"
              lowLabel="Fácil"
              highLabel="Difícil"
              value={difficultyRating}
              onChange={setDifficultyRating}
              disabled={submitting}
            />
          </div>

          {/* Free-form notes */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={notesFieldId} className={labelClassName}>
                Anotações (opcional)
              </label>
              {notesText.length >= 1600 && (
                <span className="text-xs text-text-muted tabular-nums">
                  {notesText.length}/{MAX_SESSION_NOTES_LENGTH}
                </span>
              )}
            </div>
            <textarea
              id={notesFieldId}
              rows={3}
              maxLength={MAX_SESSION_NOTES_LENGTH}
              aria-label="Anotações da sessão (opcional)"
              value={notesText}
              disabled={submitting}
              onChange={(event) => setNotesText(event.target.value)}
              placeholder="Ex: Parei na pág. 42 do PDF 03, revisar questões finais..."
              className={cn(textareaClassName, 'resize-y')}
            />
          </div>

          {/* Cycle checkbox on manual / edit when date >= cycle start */}
          {showCycleCheckbox && resolvedCycle && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border-subtle bg-surface-0 px-3 py-2.5 text-xs text-text-muted">
              <input
                type="checkbox"
                aria-label={`Contabilizar no Ciclo #${resolvedCycle.cycleNumber} ativo`}
                checked={linkToActiveCycle}
                disabled={submitting}
                onChange={(event) => {
                  cycleLinkDirtyRef.current = true;
                  setLinkToActiveCycle(event.target.checked);
                }}
                className={cn(checkboxClassName, 'mt-0.5')}
              />
              <span>
                <span className="font-medium text-text-primary">
                  Contabilizar no Ciclo #{resolvedCycle.cycleNumber} ativo
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-text-muted">
                  Ciclo iniciado em {formatLocalDatePtBr(resolvedCycle.startedDate)}. Desmarque para
                  registrar apenas nas metas e estatísticas gerais.
                </span>
              </span>
            </label>
          )}

          {showPrecedesCycleNotice && resolvedCycle && (
            <p className="max-w-prose text-xs leading-relaxed text-text-muted">
              Data anterior ao início do Ciclo #{resolvedCycle.cycleNumber} (
              {formatLocalDatePtBr(resolvedCycle.startedDate)}): entrará nas metas e estatísticas
              sem alterar o ciclo atual.
            </p>
          )}

          {/* Review scheduling checkbox when topic selected on creation without reviewId */}
          {mode !== 'edit' && !isReviewLocked && topicId !== null && (
            <div className="space-y-2.5 rounded-md border border-border-subtle bg-surface-0 p-3">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-text-muted">
                <input
                  type="checkbox"
                  aria-label="Agendar revisões deste tópico"
                  checked={scheduleReviews}
                  disabled={submitting || pendingCheckLoading}
                  onChange={(event) => setScheduleReviews(event.target.checked)}
                  className={cn(checkboxClassName, 'mt-0.5')}
                />
                <span>
                  <span className="font-medium text-text-primary">
                    Agendar revisões deste tópico
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-text-muted">
                    {pendingCheckLoading
                      ? 'Verificando revisões pendentes...'
                      : 'Gera as próximas revisões conforme os intervalos configurados no plano.'}
                  </span>
                </span>
              </label>

              {scheduleReviews && pendingReviewsCount > 0 && (
                <AlertBanner
                  variant="warning"
                  role="status"
                  icon={<AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  className="px-2.5 py-2"
                >
                  <span className="font-medium">
                    Substituirá {pendingReviewsCount}{' '}
                    {pendingReviewsCount === 1
                      ? 'revisão pendente deste tópico'
                      : 'revisões pendentes deste tópico'}
                  </span>
                </AlertBanner>
              )}
            </div>
          )}
        </form>
      )}
    </Modal>
  );
}
