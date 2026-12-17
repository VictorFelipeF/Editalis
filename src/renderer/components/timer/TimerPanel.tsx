import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  Check,
  Clock,
  Maximize2,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  StickyNote,
  Trash2
} from 'lucide-react';
import type {
  ActiveCycleSummary,
  PomodoroPhase,
  StudySessionWithMeta,
  SubjectWithStats,
  TimerMode,
  TimerTargetType,
  TopicWithStats
} from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Modal,
  cn,
  formatClock,
  formatDurationShort,
  inputClassName,
  labelClassName
} from '@renderer/components/ui';
import { formatDatePtBr } from '@renderer/utils/format';
import { observeVerticalOverflow, shouldShowExpandToggle } from '@renderer/utils/overflow';
import {
  canShowFullscreenTrigger,
  resolveFullscreenOpen,
  shouldRestoreExpandTriggerFocus,
  type FullscreenCloseReason
} from '@renderer/utils/timer-fullscreen';
import {
  MockExamModal,
  type MockExamModalMode,
  type MockExamModalTimerPrefill
} from './MockExamModal';
import {
  SessionModal,
  type SessionModalMode,
  type SessionModalTimerPrefill
} from './SessionModal';
import { TimerFullscreenOverlay } from './TimerFullscreenOverlay';

export interface TimerPanelProps {
  planId: number;
  subjects: SubjectWithStats[];
  activeCycle: ActiveCycleSummary | null;
  onNavigateToSyllabus?: () => void;
  preferredMode?: TimerMode;
  onPreferredModeChange?: (mode: TimerMode) => void;
}

type SessionModalState =
  | { open: false }
  | {
      open: true;
      mode: Extract<SessionModalMode, 'fromTimer' | 'manual'>;
      planId: number;
      prefill: SessionModalTimerPrefill | null;
    }
  | {
      open: true;
      mode: 'edit';
      planId: number;
      session: StudySessionWithMeta;
    };

type MockExamModalState =
  | { open: false }
  | {
      open: true;
      mode: Extract<MockExamModalMode, 'fromTimer' | 'manual'>;
      planId: number;
      prefill: MockExamModalTimerPrefill | null;
    };

const PHASE_LABELS: Record<PomodoroPhase, string> = {
  focus: 'Foco',
  short_break: 'Pausa curta',
  long_break: 'Pausa longa'
};

const PHASE_BADGE_VARIANT: Record<PomodoroPhase, 'highlight' | 'success' | 'neutral'> = {
  focus: 'highlight',
  short_break: 'success',
  long_break: 'success'
};

/**
 * Integrated study timer panel supporting free stopwatch and visual-only Pomodoro modes
 * for both subject study sessions and mock exams.
 */
export function TimerPanel({
  planId,
  subjects,
  activeCycle,
  onNavigateToSyllabus,
  preferredMode,
  onPreferredModeChange
}: TimerPanelProps) {
  const settings = useAppStore((state) => state.settings);
  const revision = useAppStore((state) => state.revision);

  const timer = useTimerStore((state) => state.timer);
  const displaySeconds = useTimerStore((state) => state.displaySeconds);
  const phaseRemainingSeconds = useTimerStore((state) => state.phaseRemainingSeconds);
  const pomodoroAlert = useTimerStore((state) => state.pomodoroAlert);
  const recoveryBannerVisible = useTimerStore((state) => state.recoveryBannerVisible);
  const pendingPrefill = useTimerStore((state) => state.pendingPrefill);
  const timerLoading = useTimerStore((state) => state.loading);
  const timerError = useTimerStore((state) => state.error);

  const start = useTimerStore((state) => state.start);
  const pause = useTimerStore((state) => state.pause);
  const resume = useTimerStore((state) => state.resume);
  const updateTarget = useTimerStore((state) => state.updateTarget);
  const advancePhase = useTimerStore((state) => state.advancePhase);
  const discard = useTimerStore((state) => state.discard);
  const dismissRecoveryBanner = useTimerStore((state) => state.dismissRecoveryBanner);
  const dismissPomodoroAlert = useTimerStore((state) => state.dismissPomodoroAlert);
  const clearPendingPrefill = useTimerStore((state) => state.clearPendingPrefill);

  const subjectSelectId = useId();
  const topicSelectId = useId();

  // Draft selectors used while timer is idle (`timer === null`)
  const [draftTargetType, setDraftTargetType] = useState<TimerTargetType>('session');
  const [internalDraftMode, setInternalDraftMode] = useState<TimerMode>('stopwatch');
  const [draftSubjectId, setDraftSubjectId] = useState<number | null>(null);
  const [draftTopicId, setDraftTopicId] = useState<number | null>(null);

  const [topicsState, setTopicsState] = useState<{
    subjectId: number;
    items: TopicWithStats[];
  } | null>(null);
  const [topicsLoading, setTopicsLoading] = useState(false);

  const [latestNoteState, setLatestNoteState] = useState<{
    planId: number;
    subjectId: number;
    topicId: number | null;
    session: StudySessionWithMeta | null;
  } | null>(null);
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [noteOverflows, setNoteOverflows] = useState(false);
  const noteParagraphRef = useRef<HTMLParagraphElement | null>(null);

  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [sessionModalState, setSessionModalState] = useState<SessionModalState>({ open: false });
  const [mockExamModalState, setMockExamModalState] = useState<MockExamModalState>({ open: false });
  const expandButtonRef = useRef<HTMLButtonElement | null>(null);

  const draftMode = preferredMode ?? internalDraftMode;
  const activeSubjects = useMemo(() => subjects.filter((item) => !item.isArchived), [subjects]);
  const prevPlanIdRef = useRef(planId);

  // Reset idle subject/topic draft only when switching to a different active plan.
  useEffect(() => {
    if (prevPlanIdRef.current !== planId) {
      prevPlanIdRef.current = planId;
      setDraftSubjectId(null);
      setDraftTopicId(null);
      setTopicsState(null);
      setLatestNoteState(null);
    }
  }, [planId]);

  // Sync external prefill into local selectors when no active timer exists.
  useEffect(() => {
    if (timer === null && pendingPrefill !== null) {
      setDraftTargetType(pendingPrefill.targetType);
      setDraftSubjectId(pendingPrefill.subjectId);
      setDraftTopicId(pendingPrefill.topicId);
      clearPendingPrefill();
    }
  }, [timer, pendingPrefill, clearPendingPrefill]);

  // Keep draft subject valid if active subjects change (e.g. archived).
  useEffect(() => {
    if (
      timer === null &&
      draftSubjectId !== null &&
      activeSubjects.length > 0 &&
      !activeSubjects.some((item) => item.id === draftSubjectId)
    ) {
      setDraftSubjectId(null);
      setDraftTopicId(null);
    }
  }, [timer, draftSubjectId, activeSubjects]);

  const isTimerActive = timer !== null;
  const isTimerFromOtherPlan = timer !== null && timer.planId !== planId;
  const isFullscreenOpen = resolveFullscreenOpen(fullscreenOpen, isTimerActive);
  const hasBlockingModalOpen =
    confirmDiscardOpen || sessionModalState.open || mockExamModalState.open;

  const closeFullscreen = useCallback(
    (reason: FullscreenCloseReason) => {
      setFullscreenOpen(false);
      if (shouldRestoreExpandTriggerFocus(reason, isTimerActive)) {
        requestAnimationFrame(() => {
          expandButtonRef.current?.focus();
        });
      }
    },
    [isTimerActive]
  );

  const handleExitFullscreen = useCallback(() => {
    closeFullscreen('exit');
  }, [closeFullscreen]);

  // Reset full-window focus mode automatically whenever the active timer is cleared.
  useEffect(() => {
    if (!isTimerActive) {
      setFullscreenOpen(false);
    }
  }, [isTimerActive]);
  const effectiveTargetType: TimerTargetType = timer ? timer.targetType : draftTargetType;
  const effectiveMode: TimerMode = timer ? timer.mode : draftMode;
  const effectiveSubjectId = timer ? timer.subjectId : draftSubjectId;
  const effectiveTopicId = timer ? timer.topicId : draftTopicId;
  const isLockedToReview = timer !== null && timer.reviewId !== null;

  // Load topics for the currently selected subject when target is session.
  useEffect(() => {
    if (effectiveTargetType !== 'session' || effectiveSubjectId === null || isTimerFromOtherPlan) {
      setTopicsLoading(false);
      return;
    }

    const targetSubjectId = effectiveSubjectId;
    let cancelled = false;
    setTopicsLoading(true);

    api.syllabus
      .listTopics(targetSubjectId)
      .then((list) => {
        if (!cancelled) {
          setTopicsState({ subjectId: targetSubjectId, items: list });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTopicsState({ subjectId: targetSubjectId, items: [] });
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
  }, [effectiveTargetType, effectiveSubjectId, isTimerFromOtherPlan]);

  // Fetch the latest annotated session for the selected subject/topic (no cross-topic fallback).
  useEffect(() => {
    if (effectiveTargetType !== 'session' || effectiveSubjectId === null || isTimerFromOtherPlan) {
      return;
    }

    const targetPlanId = planId;
    const targetSubjectId = effectiveSubjectId;
    const targetTopicId = effectiveTopicId;
    let cancelled = false;

    api.sessions
      .list(targetPlanId, {
        subjectId: targetSubjectId,
        ...(targetTopicId !== null ? { topicId: targetTopicId } : {}),
        onlyWithNotes: true,
        limit: 1
      })
      .then((list) => {
        if (!cancelled) {
          setLatestNoteState({
            planId: targetPlanId,
            subjectId: targetSubjectId,
            topicId: targetTopicId,
            session: list[0] ?? null
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLatestNoteState({
            planId: targetPlanId,
            subjectId: targetSubjectId,
            topicId: targetTopicId,
            session: null
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    planId,
    effectiveTargetType,
    effectiveSubjectId,
    effectiveTopicId,
    isTimerFromOtherPlan,
    revision
  ]);

  const latestNoteSession =
    effectiveTargetType === 'session' &&
    effectiveSubjectId !== null &&
    !isTimerFromOtherPlan &&
    latestNoteState !== null &&
    latestNoteState.planId === planId &&
    latestNoteState.subjectId === effectiveSubjectId &&
    latestNoteState.topicId === effectiveTopicId
      ? latestNoteState.session
      : null;

  useEffect(() => {
    setNoteExpanded(false);
  }, [latestNoteSession?.id, latestNoteSession?.notes]);

  useLayoutEffect(() => {
    if (!latestNoteSession?.notes) {
      setNoteOverflows(false);
      return;
    }
    if (noteExpanded) {
      return;
    }

    const createObserver =
      typeof ResizeObserver !== 'undefined'
        ? (cb: () => void) => new ResizeObserver(cb)
        : undefined;

    return observeVerticalOverflow(noteParagraphRef.current, setNoteOverflows, createObserver);
  }, [latestNoteSession?.id, latestNoteSession?.notes, noteExpanded]);

  const topics =
    topicsState && topicsState.subjectId === effectiveSubjectId ? topicsState.items : [];

  const mainClockText = useMemo(() => {
    if (effectiveMode === 'pomodoro') {
      if (!timer) {
        const focusSeconds = (settings?.pomodoroFocusMinutes ?? 25) * 60;
        return formatClock(focusSeconds);
      }
      return formatClock(phaseRemainingSeconds ?? 0);
    }
    return formatClock(timer ? displaySeconds : 0);
  }, [effectiveMode, timer, settings?.pomodoroFocusMinutes, phaseRemainingSeconds, displaySeconds]);

  function handleTargetTypeChange(nextTarget: TimerTargetType) {
    if (nextTarget === effectiveTargetType || isLockedToReview || isTimerFromOtherPlan) {
      return;
    }

    if (!timer) {
      setDraftTargetType(nextTarget);
      return;
    }

    void updateTarget({ targetType: nextTarget }).catch(() => {});
  }

  function handleModeChange(nextMode: TimerMode) {
    if (nextMode === effectiveMode || isTimerFromOtherPlan) {
      return;
    }

    onPreferredModeChange?.(nextMode);
    if (!timer) {
      setInternalDraftMode(nextMode);
      return;
    }

    void updateTarget({ mode: nextMode }).catch(() => {});
  }

  function handleSubjectChange(nextSubjectId: number | null) {
    if (isLockedToReview || isTimerFromOtherPlan) {
      return;
    }

    if (!timer) {
      setDraftSubjectId(nextSubjectId);
      setDraftTopicId(null);
      return;
    }

    void updateTarget({ subjectId: nextSubjectId, topicId: null }).catch(() => {});
  }

  function handleTopicChange(nextTopicId: number | null) {
    if (isLockedToReview || isTimerFromOtherPlan) {
      return;
    }

    if (!timer) {
      setDraftTopicId(nextTopicId);
      return;
    }

    void updateTarget({ topicId: nextTopicId }).catch(() => {});
  }

  async function handleStart() {
    if (timer !== null || timerLoading) {
      return;
    }

    try {
      await start({
        planId,
        targetType: draftTargetType,
        subjectId: draftTargetType === 'session' ? draftSubjectId : null,
        topicId: draftTargetType === 'session' ? draftTopicId : null,
        mode: draftMode
      });
    } catch {
      // Store captures and surfaces error
    }
  }

  async function handleFinishClick() {
    if (!timer || finishing || timerLoading) {
      return;
    }

    setFinishing(true);
    try {
      const snapshot = timer.status === 'running' ? await pause() : timer;
      const durationSeconds = Math.max(snapshot.currentAccumulatedSeconds, displaySeconds);
      closeFullscreen('finish');

      if (snapshot.targetType === 'mock_exam') {
        setMockExamModalState({
          open: true,
          mode: 'fromTimer',
          planId: snapshot.planId,
          prefill: {
            durationSeconds,
            mode: snapshot.mode
          }
        });
      } else {
        setSessionModalState({
          open: true,
          mode: 'fromTimer',
          planId: snapshot.planId,
          prefill: {
            subjectId: snapshot.subjectId,
            topicId: snapshot.topicId,
            reviewId: snapshot.reviewId,
            durationSeconds,
            mode: snapshot.mode
          }
        });
      }
    } catch {
      closeFullscreen('finish');
      // Store surfaces any IPC error
    } finally {
      setFinishing(false);
    }
  }

  function handleOpenManualModal() {
    if (draftTargetType === 'mock_exam') {
      setMockExamModalState({
        open: true,
        mode: 'manual',
        planId,
        prefill: null
      });
    } else {
      setSessionModalState({
        open: true,
        mode: 'manual',
        planId,
        prefill: null
      });
    }
  }

  async function handleDiscardClick() {
    if (!timer || timerLoading) {
      return;
    }
    if (displaySeconds >= 60) {
      setConfirmDiscardOpen(true);
      return;
    }
    try {
      await discard();
    } catch {
      // Store captures error
    }
  }

  async function handleConfirmDiscard() {
    try {
      await discard();
      setConfirmDiscardOpen(false);
    } catch {
      // Store captures error
    }
  }

  const busy = timerLoading || finishing;
  const pomodoroCompletedBlocks = timer?.pomodoroCompletedBlocks ?? 0;
  const pomodoroPhase = timer?.pomodoroPhase ?? 'focus';
  const isBreakPhase =
    effectiveMode === 'pomodoro' &&
    timer !== null &&
    (pomodoroPhase === 'short_break' || pomodoroPhase === 'long_break');

  const segmentedBtnBase =
    'cursor-pointer rounded-sm px-3 py-1 text-xs font-medium transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <>
      <Card padding="none">
        <div className="space-y-4 p-5">
          {/* Top bar: Target & Mode switches + status */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {/* Target switch: Matéria | Simulado */}
              <div
                role="group"
                aria-label="Tipo de atividade"
                className="inline-flex rounded-md border border-border-subtle bg-surface-0 p-0.5"
              >
                <button
                  type="button"
                  disabled={busy || isLockedToReview || isTimerFromOtherPlan}
                  aria-pressed={effectiveTargetType === 'session'}
                  onClick={() => handleTargetTypeChange('session')}
                  className={cn(
                    segmentedBtnBase,
                    effectiveTargetType === 'session'
                      ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                      : 'border border-transparent text-text-muted hover:text-text-primary'
                  )}
                >
                  Matéria
                </button>
                <button
                  type="button"
                  disabled={busy || isLockedToReview || isTimerFromOtherPlan}
                  aria-pressed={effectiveTargetType === 'mock_exam'}
                  onClick={() => handleTargetTypeChange('mock_exam')}
                  className={cn(
                    segmentedBtnBase,
                    effectiveTargetType === 'mock_exam'
                      ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                      : 'border border-transparent text-text-muted hover:text-text-primary'
                  )}
                >
                  Simulado
                </button>
              </div>

              {/* Mode switch: Livre | Pomodoro */}
              <div
                role="group"
                aria-label="Modo do cronômetro"
                className="inline-flex rounded-md border border-border-subtle bg-surface-0 p-0.5"
              >
                <button
                  type="button"
                  disabled={busy || isTimerFromOtherPlan}
                  aria-pressed={effectiveMode === 'stopwatch'}
                  onClick={() => handleModeChange('stopwatch')}
                  className={cn(
                    segmentedBtnBase,
                    effectiveMode === 'stopwatch'
                      ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                      : 'border border-transparent text-text-muted hover:text-text-primary'
                  )}
                >
                  Livre
                </button>
                <button
                  type="button"
                  disabled={busy || isTimerFromOtherPlan}
                  aria-pressed={effectiveMode === 'pomodoro'}
                  onClick={() => handleModeChange('pomodoro')}
                  className={cn(
                    segmentedBtnBase,
                    effectiveMode === 'pomodoro'
                      ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                      : 'border border-transparent text-text-muted hover:text-text-primary'
                  )}
                >
                  Pomodoro
                </button>
              </div>

              {isLockedToReview && <Badge variant="accent">Revisão agendada</Badge>}
            </div>

            <div className="flex items-center gap-2">
              {effectiveMode === 'pomodoro' && (
                <>
                  <Badge variant={PHASE_BADGE_VARIANT[pomodoroPhase]}>
                    {PHASE_LABELS[pomodoroPhase]}
                  </Badge>
                  <span className="text-xs text-text-muted tabular-nums">
                    {pomodoroCompletedBlocks}{' '}
                    {pomodoroCompletedBlocks === 1 ? 'bloco' : 'blocos'}
                  </span>
                </>
              )}

              {!isTimerActive && (
                <Button variant="secondary" size="sm" onClick={handleOpenManualModal}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Manual</span>
                </Button>
              )}

              {canShowFullscreenTrigger(isTimerActive) && (
                <Button
                  ref={expandButtonRef}
                  variant="ghost"
                  size="sm"
                  disabled={finishing}
                  onClick={() => setFullscreenOpen(true)}
                  aria-label="Expandir cronômetro"
                  title="Tela cheia"
                >
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>

          {/* Alerts inside TimerPanel (strictly in-window visual only) */}
          {timerError !== null && <AlertBanner variant="danger">{timerError}</AlertBanner>}

          {isTimerFromOtherPlan && (
            <AlertBanner variant="warning" role="status">
              Há um cronômetro em andamento em outro plano de estudos. Finalize ou descarte-o para
              iniciar neste plano.
            </AlertBanner>
          )}

          {recoveryBannerVisible && (
            <AlertBanner
              variant="warning"
              role="status"
              icon={<RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />}
              dismissLabel="Dispensar aviso de sessão retomada"
              onDismiss={dismissRecoveryBanner}
            >
              Sessão retomada — você pode ajustar a duração líquida ao finalizar.
            </AlertBanner>
          )}

          {pomodoroAlert !== null && (
            <AlertBanner
              variant="accent"
              role="status"
              icon={<BellRing className="h-4 w-4 shrink-0" aria-hidden="true" />}
              dismissLabel="Dispensar alerta do Pomodoro"
              onDismiss={dismissPomodoroAlert}
              action={
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => void advancePhase().catch(() => {})}
                  >
                    {pomodoroAlert.phase === 'focus' ? 'Iniciar pausa' : 'Próximo foco'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void handleFinishClick()}
                  >
                    Concluir
                  </Button>
                </>
              }
            >
              <span className="font-medium">
                {pomodoroAlert.phase === 'focus'
                  ? 'Bloco de foco concluído — inicie a pausa ou finalize a sessão.'
                  : 'Pausa concluída — inicie o próximo foco ou finalize a sessão.'}
              </span>
            </AlertBanner>
          )}

          {/* Full-width selectors or target context */}
          <div className="space-y-3">
            {effectiveTargetType === 'mock_exam' ? (
              <div className="rounded-md border border-border-subtle bg-surface-0 px-3.5 py-3">
                <p className="text-xs font-medium text-text-primary">Cronômetro de Simulado</p>
                <p className="mt-1 max-w-prose text-xs leading-relaxed text-text-muted">
                  A duração líquida será preenchida automaticamente ao finalizar para que você
                  lance título e notas por matéria.
                </p>
              </div>
            ) : isTimerFromOtherPlan ? (
              <div className="rounded-md border border-border-subtle bg-surface-0 px-3.5 py-3 text-xs text-text-muted">
                Cronômetro ativo em outro plano de estudos.
              </div>
            ) : activeSubjects.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed border-[var(--border-strong)] bg-surface-0 px-3.5 py-3">
                <span className="max-w-prose text-xs leading-relaxed text-text-muted">
                  Nenhuma matéria cadastrada ainda — você pode iniciar o cronômetro livre ou
                  cadastrar no Edital.
                </span>
                {onNavigateToSyllabus && (
                  <Button variant="ghost" size="sm" onClick={onNavigateToSyllabus}>
                    Ir para Edital
                  </Button>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor={subjectSelectId} className={labelClassName}>
                      Matéria
                    </label>
                    <select
                      id={subjectSelectId}
                      aria-label="Matéria"
                      value={effectiveSubjectId ?? ''}
                      disabled={busy || isLockedToReview}
                      onChange={(event) => {
                        const next = event.target.value ? Number(event.target.value) : null;
                        handleSubjectChange(next);
                      }}
                      className={inputClassName}
                    >
                      <option value="">Selecionar matéria (ou escolher ao finalizar)</option>
                      {activeSubjects.map((subject) => (
                        <option key={subject.id} value={subject.id}>
                          {subject.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor={topicSelectId} className={labelClassName}>
                      Tópico <span className="font-normal text-text-muted">(opcional)</span>
                    </label>
                    <select
                      id={topicSelectId}
                      aria-label="Tópico (opcional)"
                      value={effectiveTopicId ?? ''}
                      disabled={
                        busy ||
                        isLockedToReview ||
                        effectiveSubjectId === null ||
                        topicsLoading
                      }
                      onChange={(event) => {
                        const next = event.target.value ? Number(event.target.value) : null;
                        handleTopicChange(next);
                      }}
                      className={inputClassName}
                    >
                      <option value="">
                        {effectiveSubjectId === null
                          ? 'Escolha uma matéria primeiro'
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

                {latestNoteSession !== null &&
                  latestNoteSession.notes !== null && (() => {
                    const noteText = latestNoteSession.notes;
                    const showExpandToggle = shouldShowExpandToggle(noteOverflows, noteExpanded);
                    return (
                      <div className="rounded-md border border-border-subtle bg-surface-0 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2 text-xs text-text-muted">
                            <StickyNote
                              className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                              aria-hidden="true"
                            />
                            <span className="truncate tabular-nums">
                              <span className="font-medium text-text-primary">
                                Última anotação
                              </span>
                              {' · '}
                              {formatDatePtBr(latestNoteSession.studyDate)}
                              {effectiveTopicId === null && latestNoteSession.topicTitle
                                ? ` · ${latestNoteSession.topicTitle}`
                                : ''}
                            </span>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setSessionModalState({
                                open: true,
                                mode: 'edit',
                                planId: latestNoteSession.planId,
                                session: latestNoteSession
                              })
                            }
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            <span>Editar</span>
                          </Button>
                        </div>

                        <p
                          ref={noteParagraphRef}
                          className={cn(
                            'mt-1 max-w-prose text-xs leading-relaxed whitespace-pre-line break-words text-text-primary',
                            !noteExpanded && 'line-clamp-3'
                          )}
                        >
                          {noteText}
                        </p>

                        {showExpandToggle && (
                          <button
                            type="button"
                            aria-expanded={noteExpanded}
                            onClick={() => setNoteExpanded((prev) => !prev)}
                            className="mt-1 cursor-pointer rounded-sm text-xs font-medium text-text-muted transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:text-text-primary active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                          >
                            {noteExpanded ? 'Mostrar menos' : 'Ver mais'}
                          </button>
                        )}
                      </div>
                    );
                  })()}
              </>
            )}
          </div>
        </div>

        {/* Lower band: Centered timer stage */}
        <div className="flex flex-col items-center gap-4 border-t border-border-subtle px-5 py-6 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-surface-elevated px-3 py-1">
            <span
              aria-hidden="true"
              className={cn(
                'h-2 w-2 rounded-full',
                !timer
                  ? 'bg-[var(--border-strong)]'
                  : timer.status === 'running'
                    ? isBreakPhase
                      ? 'bg-accent'
                      : 'bg-[var(--highlight-vivid)]'
                    : 'bg-warning'
              )}
            />
            <span className="text-xs font-medium text-text-muted">
              {!timer
                ? 'Pronto para iniciar'
                : timer.status === 'running'
                  ? isBreakPhase
                    ? 'Em pausa (não soma)'
                    : 'Cronometrando'
                  : 'Pausado'}
            </span>
          </div>

          <div className="flex flex-col items-center gap-2">
            <div
              className="font-mono text-4xl font-semibold leading-none tracking-[var(--tracking-display)] text-text-primary tabular-nums"
              aria-live="off"
            >
              {mainClockText}
            </div>

            {effectiveMode === 'pomodoro' && (
              <div className="flex items-center justify-center gap-2 text-xs text-text-muted tabular-nums">
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Líquido acumulado: {formatClock(timer ? displaySeconds : 0)}</span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2">
            {!timer ? (
              <Button
                variant="highlight"
                size="lg"
                loading={timerLoading}
                onClick={() => void handleStart()}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Iniciar</span>
              </Button>
            ) : (
              <>
                {timer.status === 'running' ? (
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={busy}
                    onClick={() => void pause().catch(() => {})}
                  >
                    <Pause className="h-4 w-4" aria-hidden="true" />
                    <span>Pausar</span>
                  </Button>
                ) : (
                  <Button
                    variant="highlight"
                    size="md"
                    disabled={busy}
                    onClick={() => void resume().catch(() => {})}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    <span>Retomar</span>
                  </Button>
                )}

                <Button
                  variant={timer.status === 'running' ? 'primary' : 'secondary'}
                  size="md"
                  loading={finishing}
                  disabled={timerLoading}
                  onClick={() => void handleFinishClick()}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>Concluir</span>
                </Button>

                <Button
                  variant="ghost"
                  size="md"
                  disabled={busy}
                  onClick={() => void handleDiscardClick()}
                  aria-label="Descartar cronômetro"
                  title="Descartar"
                  className="hover:bg-[var(--danger-surface)] hover:text-[var(--danger-text)]"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            )}
          </div>
        </div>
      </Card>

      {timer !== null && (
        <TimerFullscreenOverlay
          open={isFullscreenOpen}
          clockText={mainClockText}
          status={timer.status}
          mode={effectiveMode}
          busy={busy}
          finishing={finishing}
          hasBlockingModalOpen={hasBlockingModalOpen}
          error={timerError}
          pomodoroAlert={pomodoroAlert}
          onPause={() => void pause().catch(() => {})}
          onResume={() => void resume().catch(() => {})}
          onFinish={() => void handleFinishClick()}
          onAdvancePhase={() => void advancePhase().catch(() => {})}
          onDismissPomodoroAlert={dismissPomodoroAlert}
          onExit={handleExitFullscreen}
        />
      )}

      {/* Discard confirmation dialog when >= 60s accumulated */}
      <Modal
        open={confirmDiscardOpen}
        onClose={() => setConfirmDiscardOpen(false)}
        title="Descartar cronômetro?"
        subtitle="Esta ação não pode ser desfeita."
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmDiscardOpen(false)}
              disabled={timerLoading}
            >
              Manter cronômetro
            </Button>
            <Button
              variant="danger"
              loading={timerLoading}
              onClick={() => void handleConfirmDiscard()}
            >
              Sim, descartar
            </Button>
          </>
        }
      >
        <p className="max-w-prose text-sm leading-relaxed text-text-muted">
          Você acumulou{' '}
          <strong className="font-semibold text-text-primary tabular-nums">
            {formatDurationShort(displaySeconds)}
          </strong>{' '}
          nesta contagem. Deseja realmente descartar sem salvar?
        </p>
      </Modal>

      {sessionModalState.open && (
        <SessionModal
          open={sessionModalState.open}
          onClose={() => setSessionModalState({ open: false })}
          mode={sessionModalState.mode}
          planId={sessionModalState.planId}
          timerPrefill={sessionModalState.mode === 'edit' ? null : sessionModalState.prefill}
          initialSession={sessionModalState.mode === 'edit' ? sessionModalState.session : null}
          subjects={sessionModalState.planId === planId ? subjects : undefined}
          activeCycle={sessionModalState.planId === planId ? activeCycle : undefined}
        />
      )}

      {mockExamModalState.open && (
        <MockExamModal
          open={mockExamModalState.open}
          onClose={() => setMockExamModalState({ open: false })}
          mode={mockExamModalState.mode}
          planId={mockExamModalState.planId}
          timerPrefill={mockExamModalState.prefill}
          subjects={mockExamModalState.planId === planId ? subjects : undefined}
        />
      )}
    </>
  );
}
