import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  Flame,
  Gauge,
  Play,
  Quote,
  RefreshCw,
  RotateCcw,
  Target,
  Trophy
} from 'lucide-react';
import { toLocalDateString } from '@shared/date';
import type {
  ActiveCycleSummary,
  ReviewItem,
  ReviewsBuckets,
  SubjectWithStats,
  TimerMode,
  TodaySummary
} from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingPanel,
  ProgressBar,
  cn,
  formatMinutesShort
} from '@renderer/components/ui';
import {
  formatDatePtBr,
  formatShortDatePtBr,
  formatStudiedDuration
} from '@renderer/utils/format';
import {
  formatExamCountdown,
  formatExamPacePercent,
  resolveExamPaceBadge
} from '@renderer/utils/exam-pace';
import { getDailyMotivationalQuote } from '@renderer/utils/motivational-quotes';
import { StudyHeatmap } from '@renderer/components/charts/StudyHeatmap';
import { PlanHeaderActions } from '@renderer/components/layout/PlanHeaderActions';
import { TimerPanel } from '@renderer/components/timer/TimerPanel';

const CONFLICT_MESSAGE =
  'Já existe um cronômetro em andamento. Finalize ou descarte a sessão atual antes de iniciar outra.';

function formatTodayHeading(): string {
  const formatted = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long'
  }).format(new Date());
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatGoalPercent(percent: number): string {
  const rounded = Math.round(percent);
  return `${rounded}%`;
}

/**
 * Primary daily cockpit ("Hoje") showing Daily/Weekly goals, integrated TimerPanel,
 * compact Active Cycle summary, Pending Reviews queue, and Consistency Streak + Heatmap.
 */
export function TodayPage() {
  const activePlan = useAppStore((state) => state.activePlan);
  const revision = useAppStore((state) => state.revision);
  const setRoute = useAppStore((state) => state.setRoute);
  const bumpRevision = useAppStore((state) => state.bumpRevision);

  const timer = useTimerStore((state) => state.timer);
  const prefillAndStartSubject = useTimerStore((state) => state.prefillAndStartSubject);
  const prefillAndStartReview = useTimerStore((state) => state.prefillAndStartReview);
  const clearPendingPrefill = useTimerStore((state) => state.clearPendingPrefill);

  const [summary, setSummary] = useState<TodaySummary | null>(null);
  const [activeCycle, setActiveCycle] = useState<ActiveCycleSummary | null>(null);
  const [reviews, setReviews] = useState<ReviewsBuckets | null>(null);
  const [subjects, setSubjects] = useState<SubjectWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [preferredTimerMode, setPreferredTimerMode] = useState<TimerMode>('stopwatch');
  const [conflictAlertVisible, setConflictAlertVisible] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [startingSubjectId, setStartingSubjectId] = useState<number | null>(null);
  const [busyReviewId, setBusyReviewId] = useState<number | null>(null);

  const lastLoadedPlanIdRef = useRef<number | null>(null);
  const hasDataRef = useRef(false);
  const todayDate = toLocalDateString();
  const todayHeading = useMemo(() => formatTodayHeading(), [todayDate]);
  const dailyQuote = useMemo(() => getDailyMotivationalQuote(todayDate), [todayDate]);

  const loadCockpitData = useCallback(async (planId: number, showInitialSpinner: boolean) => {
    if (showInitialSpinner) {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const [todaySummary, cycleSummary, reviewBuckets, subjectList] = await Promise.all([
        api.analytics.getTodaySummary(planId),
        api.cycles.getActive(planId),
        api.reviews.list(planId),
        api.syllabus.listSubjects(planId, { includeArchived: false })
      ]);
      return { todaySummary, cycleSummary, reviewBuckets, subjectList };
    } catch (err) {
      throw err instanceof Error ? err : new Error('Não foi possível carregar o painel diário.');
    }
  }, []);

  useEffect(() => {
    if (!activePlan) {
      return;
    }

    const planId = activePlan.id;
    const isPlanChange = lastLoadedPlanIdRef.current !== planId;
    lastLoadedPlanIdRef.current = planId;
    let cancelled = false;

    if (isPlanChange) {
      hasDataRef.current = false;
      setSummary(null);
      setActiveCycle(null);
      setReviews(null);
      setSubjects([]);
      setConflictAlertVisible(false);
      setActionError(null);
      setStartingSubjectId(null);
      setBusyReviewId(null);
    }

    loadCockpitData(planId, !hasDataRef.current)
      .then((data) => {
        if (cancelled) {
          return;
        }
        hasDataRef.current = true;
        setSummary(data.todaySummary);
        setActiveCycle(data.cycleSummary);
        setReviews(data.reviewBuckets);
        setSubjects(data.subjectList);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Não foi possível carregar o painel diário.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activePlan?.id, revision, loadCockpitData]);

  // Clear timer conflict banner automatically once the active timer finishes or is discarded.
  useEffect(() => {
    if (timer === null) {
      setConflictAlertVisible(false);
    }
  }, [timer]);

  async function handleStudyFromCycle(subjectId: number) {
    if (!activePlan || startingSubjectId !== null) {
      return;
    }
    setActionError(null);
    setConflictAlertVisible(false);
    setStartingSubjectId(subjectId);

    try {
      const result = await prefillAndStartSubject(activePlan.id, subjectId, preferredTimerMode);
      if (result.conflict) {
        clearPendingPrefill();
        setConflictAlertVisible(true);
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível iniciar o cronômetro.'
      );
    } finally {
      setStartingSubjectId(null);
    }
  }

  async function handleStartReview(item: ReviewItem) {
    if (!activePlan || busyReviewId !== null) {
      return;
    }
    setActionError(null);
    setConflictAlertVisible(false);
    setBusyReviewId(item.id);

    try {
      const result = await prefillAndStartReview(
        activePlan.id,
        item.subjectId,
        item.topicId,
        item.id,
        preferredTimerMode
      );
      if (result.conflict) {
        clearPendingPrefill();
        setConflictAlertVisible(true);
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível iniciar a revisão.'
      );
    } finally {
      setBusyReviewId(null);
    }
  }

  async function handleCompleteReview(item: ReviewItem) {
    if (busyReviewId !== null) {
      return;
    }
    setActionError(null);
    setBusyReviewId(item.id);

    try {
      await api.reviews.complete(item.id);
      if (timer?.reviewId === item.id) {
        const wasRecoveryVisible = useTimerStore.getState().recoveryBannerVisible;
        await useTimerStore.getState().syncFromDb();
        if (!wasRecoveryVisible) {
          useTimerStore.getState().dismissRecoveryBanner();
        }
      }
      bumpRevision();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Não foi possível concluir a revisão.'
      );
    } finally {
      setBusyReviewId(null);
    }
  }

  if (!activePlan) {
    return null;
  }

  const pendingReviews: ReviewItem[] = reviews ? [...reviews.overdue, ...reviews.today] : [];
  const overdueCount = reviews?.overdue.length ?? 0;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
              Hoje
            </h1>
            <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">{todayHeading}</p>
          </div>
          <PlanHeaderActions planName={activePlan.name} />
        </div>

        <blockquote
          aria-label="Frase motivacional do dia"
          className="flex items-start gap-3 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-surface)] px-4 py-3 shadow-[var(--shadow-sm)]"
        >
          <span aria-hidden="true" className="w-1 shrink-0 self-stretch rounded-full bg-accent" />
          <Quote className="mt-1 h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
          <p className="max-w-prose text-sm font-medium leading-relaxed text-text-primary">
            {dailyQuote.text}
          </p>
        </blockquote>
      </header>

      {/* Active timer conflict alert */}
      {conflictAlertVisible && (
        <AlertBanner
          variant="warning"
          dismissLabel="Dispensar alerta"
          onDismiss={() => setConflictAlertVisible(false)}
        >
          <span className="font-medium">{CONFLICT_MESSAGE}</span>
        </AlertBanner>
      )}

      {/* Action / Load error */}
      {(loadError !== null || actionError !== null) && (
        <AlertBanner
          variant="danger"
          action={
            loadError !== null ? (
              <Button
                variant="secondary"
                size="sm"
                className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                onClick={() => bumpRevision()}
              >
                Tentar novamente
              </Button>
            ) : undefined
          }
        >
          {actionError ?? loadError}
        </AlertBanner>
      )}

      {loading && summary === null ? (
        <LoadingPanel label="Carregando painel diário..." />
      ) : summary === null ? null : (
        <>
          {/* Compact Exam Countdown & 14-day Pace Card (shown only when examDate is set) */}
          {summary.examPace !== null && (() => {
            const examPace = summary.examPace;
            const countdown = formatExamCountdown(examPace);
            const statusBadge = resolveExamPaceBadge(examPace);

            return (
              <Card padding="md">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-text-muted tabular-nums">
                    <Calendar className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>Prova em {formatDatePtBr(examPace.examDate)}</span>
                  </div>
                  <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-4 border-t border-border-subtle pt-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <span className="block text-xs font-medium text-text-muted">
                      Contagem regressiva
                    </span>
                    <div className="text-lg font-semibold leading-tight tracking-[var(--tracking-display)] text-text-primary tabular-nums">
                      {countdown.headline}
                    </div>
                    <p className="text-xs text-text-muted tabular-nums">{countdown.detail}</p>
                  </div>

                  <div className="space-y-1 sm:border-l sm:border-border-subtle sm:pl-4">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-text-muted">
                      <Gauge className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Ritmo atual · {examPace.windowDays}d</span>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-2 tabular-nums">
                      <span className="text-lg font-semibold leading-tight tracking-[var(--tracking-display)] text-text-primary">
                        {formatStudiedDuration(examPace.avgWeeklySeconds14d)}/sem
                      </span>
                      <span className="text-xs text-text-muted">
                        de {formatMinutesShort(examPace.weeklyGoalMinutes)}/sem
                        {examPace.studiedSeconds14d > 0
                          ? ` · ${formatExamPacePercent(examPace.pacePercent)}`
                          : ''}
                      </span>
                    </div>
                    <p className="text-xs text-text-muted">
                      Média dos últimos {examPace.windowDays} dias (sessões e simulados)
                    </p>
                  </div>
                </div>
              </Card>
            );
          })()}

          {/* Daily & Weekly Goal Cards */}
          {summary && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Daily Goal */}
              <Card padding="md">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-xs font-medium text-text-muted">Meta de hoje</span>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tracking-[var(--tracking-display)] text-text-primary tabular-nums">
                          {formatStudiedDuration(summary.daily.studiedSeconds)}
                        </span>
                        <span className="text-xs text-text-muted tabular-nums">
                          de {formatMinutesShort(summary.daily.goalMinutes)}
                        </span>
                      </div>
                    </div>

                    {summary.daily.percent >= 100 ? (
                      <Badge variant="success" className="tabular-nums">
                        Meta atingida · {formatGoalPercent(summary.daily.percent)}
                      </Badge>
                    ) : (
                      <Badge variant="neutral" className="tabular-nums">
                        {formatGoalPercent(summary.daily.percent)}
                      </Badge>
                    )}
                  </div>

                  <ProgressBar
                    value={summary.daily.studiedSeconds}
                    max={summary.daily.goalMinutes * 60}
                    size="md"
                    label="Progresso da meta diária"
                  />

                  {summary.daily.mockExamSeconds > 0 && (
                    <p className="text-xs text-text-muted tabular-nums">
                      Sessões: {formatStudiedDuration(summary.daily.sessionSeconds)} · Simulados:{' '}
                      {formatStudiedDuration(summary.daily.mockExamSeconds)}
                    </p>
                  )}
                </div>
              </Card>

              {/* Weekly Goal */}
              <Card padding="md">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="text-xs font-medium text-text-muted">
                        Meta da semana ({formatShortDatePtBr(summary.weekly.startDate)} –{' '}
                        {formatShortDatePtBr(summary.weekly.endDate)})
                      </span>
                      <div className="mt-1 flex items-baseline gap-2">
                        <span className="text-2xl font-semibold tracking-[var(--tracking-display)] text-text-primary tabular-nums">
                          {formatStudiedDuration(summary.weekly.studiedSeconds)}
                        </span>
                        <span className="text-xs text-text-muted tabular-nums">
                          de {formatMinutesShort(summary.weekly.goalMinutes)}
                        </span>
                      </div>
                    </div>

                    {summary.weekly.percent >= 100 ? (
                      <Badge variant="success" className="tabular-nums">
                        Meta atingida · {formatGoalPercent(summary.weekly.percent)}
                      </Badge>
                    ) : (
                      <Badge variant="neutral" className="tabular-nums">
                        {formatGoalPercent(summary.weekly.percent)}
                      </Badge>
                    )}
                  </div>

                  <ProgressBar
                    value={summary.weekly.studiedSeconds}
                    max={summary.weekly.goalMinutes * 60}
                    size="md"
                    label="Progresso da meta semanal"
                  />

                  {summary.weekly.mockExamSeconds > 0 && (
                    <p className="text-xs text-text-muted tabular-nums">
                      Sessões: {formatStudiedDuration(summary.weekly.sessionSeconds)} · Simulados:{' '}
                      {formatStudiedDuration(summary.weekly.mockExamSeconds)}
                    </p>
                  )}
                </div>
              </Card>
            </div>
          )}

          {/* Integrated Timer Panel */}
          <TimerPanel
            planId={activePlan.id}
            subjects={subjects}
            activeCycle={activeCycle}
            onNavigateToSyllabus={() => setRoute('syllabus')}
            preferredMode={preferredTimerMode}
            onPreferredModeChange={setPreferredTimerMode}
          />

          {/* Compact Active Cycle + Pending Reviews */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Active Cycle Card */}
            <Card
              title="Ciclo atual"
              subtitle={
                activeCycle
                  ? `Ciclo #${activeCycle.cycleNumber} · ${formatStudiedDuration(activeCycle.totalStudiedSeconds)} de ${formatMinutesShort(activeCycle.totalTargetMinutes)} (${Math.round(activeCycle.overallPercent)}%)`
                  : 'Distribuição flexível por carga horária'
              }
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                  onClick={() => setRoute('cycle')}
                >
                  <span>Ver ciclo</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              }
            >
              {!activeCycle ? (
                <EmptyState
                  icon={<RefreshCw className="h-5 w-5" aria-hidden="true" />}
                  title="Nenhum ciclo configurado"
                  description="Defina a carga horária desejada por matéria para saber o que estudar em seguida."
                  action={
                    <Button size="sm" onClick={() => setRoute('cycle')}>
                      Configurar ciclo
                    </Button>
                  }
                />
              ) : (
                <div className="space-y-3.5">
                  {activeCycle.isComplete && (
                    <AlertBanner
                      variant="success"
                      role="status"
                      icon={<Target className="h-4 w-4 shrink-0" aria-hidden="true" />}
                      action={
                        <Button variant="secondary" size="sm" onClick={() => setRoute('cycle')}>
                          Virar ciclo
                        </Button>
                      }
                    >
                      <span className="font-medium">
                        Todas as metas do Ciclo #{activeCycle.cycleNumber} atingidas!
                      </span>
                    </AlertBanner>
                  )}

                  <ul className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
                    {activeCycle.items.map((item) => {
                      const isStarting = startingSubjectId === item.subjectId;
                      return (
                        <li
                          key={item.subjectId}
                          className="rounded-md border border-border-subtle bg-surface-0 p-3"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: item.subjectColor }}
                                  aria-hidden="true"
                                />
                                <span className="truncate text-xs font-medium text-text-primary">
                                  {item.subjectName}
                                </span>
                                {item.surplusSeconds > 0 ? (
                                  <Badge variant="success" size="sm" className="tabular-nums">
                                    +{formatStudiedDuration(item.surplusSeconds)}
                                  </Badge>
                                ) : item.isMet ? (
                                  <Badge variant="success" size="sm">
                                    100%
                                  </Badge>
                                ) : null}
                              </div>

                              <div className="flex items-center justify-between text-xs text-text-muted tabular-nums">
                                <span>
                                  {formatStudiedDuration(item.studiedSeconds)} /{' '}
                                  {formatMinutesShort(item.targetMinutes)}
                                </span>
                                <span>{Math.round(item.progressPercent)}%</span>
                              </div>
                            </div>

                            <Button
                              variant="secondary"
                              size="sm"
                              loading={isStarting}
                              disabled={startingSubjectId !== null && !isStarting}
                              onClick={() => void handleStudyFromCycle(item.subjectId)}
                            >
                              <Play className="h-3 w-3" aria-hidden="true" />
                              <span>Estudar</span>
                            </Button>
                          </div>

                          <ProgressBar
                            value={item.progressPercent}
                            max={100}
                            color={item.subjectColor}
                            className="mt-2.5"
                            label={`${item.subjectName}: ${Math.round(item.progressPercent)}%`}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </Card>

            {/* Pending Reviews Card */}
            <Card
              title="Revisões pendentes"
              subtitle={
                pendingReviews.length === 0
                  ? 'Nenhuma revisão atrasada ou agendada para hoje'
                  : overdueCount > 0
                    ? `${pendingReviews.length} pendente(s) · ${overdueCount} atrasada(s)`
                    : `${pendingReviews.length} agendada(s) para hoje`
              }
              action={
                <Button variant="ghost" size="sm" onClick={() => setRoute('reviews')}>
                  <span>Ver fila</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              }
            >
              {pendingReviews.length === 0 ? (
                <EmptyState
                  icon={<RotateCcw className="h-5 w-5" aria-hidden="true" />}
                  title="Nenhuma revisão para hoje"
                  description="Ao estudar um tópico e marcar o agendamento, as revisões aparecerão aqui nas datas previstas."
                />
              ) : (
                <ul className="max-h-80 divide-y divide-border-subtle overflow-y-auto pr-1">
                  {pendingReviews.map((item) => {
                    const isBusy = busyReviewId === item.id;
                    const isOverdue = item.daysOverdue > 0;

                    return (
                      <li
                        key={item.id}
                        className="flex flex-col gap-2.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: item.subjectColor }}
                                aria-hidden="true"
                              />
                              <span className="truncate text-xs font-medium text-text-primary">
                                {item.topicTitle}
                              </span>
                            </div>
                            {isOverdue ? (
                              <Badge variant="danger" size="sm" className="tabular-nums">
                                Atrasada {item.daysOverdue}d
                              </Badge>
                            ) : (
                              <Badge variant="highlight" size="sm">
                                Hoje
                              </Badge>
                            )}
                          </div>

                          <p className="text-xs text-text-muted tabular-nums">
                            {item.subjectName} · Intervalo de {item.intervalDays}d
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busyReviewId !== null}
                            onClick={() => void handleStartReview(item)}
                          >
                            <Play className="h-3 w-3" aria-hidden="true" />
                            <span>Iniciar</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            loading={isBusy}
                            disabled={busyReviewId !== null && !isBusy}
                            onClick={() => void handleCompleteReview(item)}
                          >
                            <Check
                              className="h-3.5 w-3.5 text-[var(--success-text)]"
                              aria-hidden="true"
                            />
                            <span>Concluir</span>
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>

          {/* Consistency: Global Streak + 20-week Heatmap */}
          {summary && (
            <Card
              title="Constância"
              subtitle="Dias consecutivos com ao menos 1 sessão ou simulado registrado em qualquer plano."
              action={
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs',
                      summary.streak.currentDays > 0
                        ? 'border-[var(--highlight-border)] bg-[var(--highlight-surface)]'
                        : 'border-border-subtle bg-surface-0'
                    )}
                  >
                    <Flame
                      className={cn(
                        'h-3.5 w-3.5',
                        summary.streak.currentDays > 0
                          ? 'text-[var(--highlight-vivid)]'
                          : 'text-text-muted'
                      )}
                      aria-hidden="true"
                    />
                    <span
                      className={
                        summary.streak.currentDays > 0
                          ? 'text-[var(--highlight-text)]'
                          : 'text-text-muted'
                      }
                    >
                      Atual:
                    </span>
                    <strong
                      className={cn(
                        'font-semibold tabular-nums',
                        summary.streak.currentDays > 0
                          ? 'text-[var(--highlight-text)]'
                          : 'text-text-primary'
                      )}
                    >
                      {summary.streak.currentDays}{' '}
                      {summary.streak.currentDays === 1 ? 'dia' : 'dias'}
                    </strong>
                  </div>

                  <div className="inline-flex items-center gap-1.5 rounded-md border border-border-subtle bg-surface-0 px-2.5 py-1 text-xs">
                    <Trophy
                      className="h-3.5 w-3.5 text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                    <span className="text-text-muted">Melhor:</span>
                    <strong className="font-semibold text-text-primary tabular-nums">
                      {summary.streak.bestDays}{' '}
                      {summary.streak.bestDays === 1 ? 'dia' : 'dias'}
                    </strong>
                  </div>
                </div>
              }
            >
              <StudyHeatmap cells={summary.heatmap} todayDate={todayDate} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
