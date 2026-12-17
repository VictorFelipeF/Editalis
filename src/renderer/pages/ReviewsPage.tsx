import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Play,
  RotateCcw,
  Settings,
  SkipForward
} from 'lucide-react';
import { diffDays, isValidLocalDateString, toLocalDateString } from '@shared/date';
import type { ReviewItem, ReviewsBuckets } from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import { syncTimerPreservingBanner, useTimerStore } from '@renderer/stores/timer.store';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingPanel,
  cn,
  inputClassName
} from '@renderer/components/ui';
import { PageBanners } from '@renderer/components/layout/PageBanners';
import { PlanHeaderActions } from '@renderer/components/layout/PlanHeaderActions';
import { formatDatePtBr, getErrorMessage } from '@renderer/utils/format';

type ReviewTab = 'pending' | 'upcoming' | 'completed';

const CONFLICT_MESSAGE =
  'Já existe um cronômetro em andamento. Finalize ou descarte a sessão atual antes de iniciar outra.';

interface LoadedReviewsState {
  planId: number;
  buckets: ReviewsBuckets;
}

/**
 * Spaced review queue page ("Revisões") grouped into Pendentes (Atrasadas + Para hoje),
 * Próximas, and Concluídas, with 1-click timer start, completion, inline reschedule, and skip.
 */
export function ReviewsPage() {
  const activePlan = useAppStore((state) => state.activePlan);
  const revision = useAppStore((state) => state.revision);
  const setRoute = useAppStore((state) => state.setRoute);
  const bumpRevision = useAppStore((state) => state.bumpRevision);

  const timer = useTimerStore((state) => state.timer);
  const prefillAndStartReview = useTimerStore((state) => state.prefillAndStartReview);
  const clearPendingPrefill = useTimerStore((state) => state.clearPendingPrefill);

  const planId = activePlan?.id ?? null;

  const [reviewsState, setReviewsState] = useState<LoadedReviewsState | null>(null);
  const [activeTab, setActiveTab] = useState<ReviewTab>('pending');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [conflictAlertVisible, setConflictAlertVisible] = useState(false);

  const [busyReviewId, setBusyReviewId] = useState<number | null>(null);
  const [reschedulingId, setReschedulingId] = useState<number | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');

  const requestIdRef = useRef(0);
  const lastPlanIdRef = useRef<number | null>(null);

  const currentData = planId !== null && reviewsState?.planId === planId ? reviewsState : null;
  const buckets = currentData?.buckets ?? null;

  const fetchReviews = useCallback(async (targetPlanId: number, showSpinner: boolean) => {
    const requestId = ++requestIdRef.current;
    if (showSpinner) {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const result = await api.reviews.list(targetPlanId);
      if (requestIdRef.current !== requestId) {
        return;
      }
      setReviewsState({
        planId: targetPlanId,
        buckets: result
      });
    } catch (err) {
      if (requestIdRef.current === requestId) {
        setLoadError(getErrorMessage(err, 'Não foi possível carregar as revisões.'));
      }
    } finally {
      if (requestIdRef.current === requestId) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (planId === null) {
      return;
    }

    const isPlanSwitch = lastPlanIdRef.current !== planId;
    lastPlanIdRef.current = planId;

    if (isPlanSwitch) {
      setReviewsState(null);
      setActiveTab('pending');
      setLoadError(null);
      setActionError(null);
      setActionSuccess(null);
      setConflictAlertVisible(false);
      setBusyReviewId(null);
      setReschedulingId(null);
      setRescheduleDate('');
      void fetchReviews(planId, true);
      return;
    }

    const needsSpinner = reviewsState?.planId !== planId;
    void fetchReviews(planId, needsSpinner);
  }, [planId, revision, fetchReviews]);

  useEffect(() => {
    if (timer === null) {
      setConflictAlertVisible(false);
    }
  }, [timer]);

  async function handleStartReview(review: ReviewItem) {
    if (!activePlan || busyReviewId !== null) {
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setConflictAlertVisible(false);
    setBusyReviewId(review.id);

    try {
      const result = await prefillAndStartReview(
        activePlan.id,
        review.subjectId,
        review.topicId,
        review.id
      );
      if (result.conflict) {
        clearPendingPrefill();
        setConflictAlertVisible(true);
        return;
      }
      setRoute('today');
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível iniciar a revisão.'));
    } finally {
      setBusyReviewId(null);
    }
  }

  async function handleCompleteReview(review: ReviewItem) {
    if (!activePlan || busyReviewId !== null) {
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setBusyReviewId(review.id);

    try {
      await api.reviews.complete(review.id);
      if (timer?.reviewId === review.id) {
        await syncTimerPreservingBanner();
      }
      if (reschedulingId === review.id) {
        setReschedulingId(null);
      }
      setActionSuccess(`Revisão de "${review.topicTitle}" marcada como concluída.`);
      await fetchReviews(activePlan.id, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível concluir a revisão.'));
    } finally {
      setBusyReviewId(null);
    }
  }

  async function handleSkipReview(review: ReviewItem) {
    if (!activePlan || busyReviewId !== null) {
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setBusyReviewId(review.id);

    try {
      await api.reviews.skip(review.id);
      if (timer?.reviewId === review.id) {
        await syncTimerPreservingBanner();
      }
      if (reschedulingId === review.id) {
        setReschedulingId(null);
      }
      setActionSuccess(`Revisão de "${review.topicTitle}" pulada.`);
      await fetchReviews(activePlan.id, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível pular a revisão.'));
    } finally {
      setBusyReviewId(null);
    }
  }

  function handleOpenReschedule(review: ReviewItem) {
    const today = toLocalDateString();
    setReschedulingId(review.id);
    setRescheduleDate(review.scheduledFor < today ? today : review.scheduledFor);
    setActionError(null);
  }

  async function handleSaveReschedule(review: ReviewItem) {
    if (!activePlan || busyReviewId !== null) {
      return;
    }

    const trimmed = rescheduleDate.trim();
    if (!isValidLocalDateString(trimmed)) {
      setActionError('Selecione uma data válida para reagendar a revisão.');
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setBusyReviewId(review.id);

    try {
      await api.reviews.reschedule(review.id, trimmed);
      setReschedulingId(null);
      setActionSuccess(
        `Revisão de "${review.topicTitle}" reagendada para ${formatDatePtBr(trimmed)}.`
      );
      await fetchReviews(activePlan.id, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível reagendar a revisão.'));
    } finally {
      setBusyReviewId(null);
    }
  }

  function renderPendingRow(review: ReviewItem, statusBadge: ReactNode) {
    const isBusy = busyReviewId === review.id;
    const isRescheduling = reschedulingId === review.id;

    return (
      <li key={review.id} className="space-y-3 py-3.5 first:pt-1 last:pb-1">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: review.subjectColor }}
                aria-hidden="true"
              />
              <span className="truncate text-sm font-medium text-text-primary">
                {review.topicTitle}
              </span>
              {statusBadge}
            </div>

            <p className="text-xs text-text-muted tabular-nums">
              {review.subjectName} · Intervalo de {review.intervalDays}d · Prevista para{' '}
              {formatDatePtBr(review.scheduledFor)}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={busyReviewId !== null}
              onClick={() => void handleStartReview(review)}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Iniciar revisão</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              loading={isBusy && !isRescheduling}
              disabled={busyReviewId !== null && !isBusy}
              onClick={() => void handleCompleteReview(review)}
            >
              <Check className="h-3.5 w-3.5 text-[var(--success-text)]" aria-hidden="true" />
              <span>Marcar concluída</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              disabled={busyReviewId !== null}
              onClick={() =>
                isRescheduling ? setReschedulingId(null) : handleOpenReschedule(review)
              }
            >
              <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reagendar</span>
            </Button>

            <Button
              variant="ghost"
              size="sm"
              disabled={busyReviewId !== null}
              onClick={() => void handleSkipReview(review)}
            >
              <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pular</span>
            </Button>
          </div>
        </div>

        {isRescheduling && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-surface-0 px-3 py-2">
            <label
              htmlFor={`reschedule-date-${review.id}`}
              className="text-xs font-medium text-text-primary"
            >
              Nova data:
            </label>
            <input
              id={`reschedule-date-${review.id}`}
              type="date"
              aria-label={`Nova data para revisão de ${review.topicTitle}`}
              value={rescheduleDate}
              disabled={isBusy}
              onChange={(event) => setRescheduleDate(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  setReschedulingId(null);
                }
              }}
              className={cn(inputClassName, 'h-8 w-40 py-1 text-xs tabular-nums')}
            />
            <Button
              size="sm"
              loading={isBusy}
              onClick={() => void handleSaveReschedule(review)}
            >
              Salvar
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={() => setReschedulingId(null)}
            >
              Cancelar
            </Button>
          </div>
        )}
      </li>
    );
  }

  if (!activePlan) {
    return null;
  }

  const showInitialLoading = buckets === null && (loading || loadError === null);
  const todayDate = toLocalDateString();
  const overdueCount = buckets?.overdue.length ?? 0;
  const todayCount = buckets?.today.length ?? 0;
  const pendingCount = overdueCount + todayCount;
  const upcomingCount = buckets?.upcoming.length ?? 0;
  const completedCount = buckets?.completed.length ?? 0;
  const intervalsLabel = activePlan.reviewIntervals.map((days) => `${days}d`).join(' · ');

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
            Revisões
          </h1>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">
            Gerencie revisões atrasadas, agendadas para hoje, próximas e concluídas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PlanHeaderActions planName={activePlan.name} />
          <Button variant="secondary" size="sm" onClick={() => setRoute('settings')}>
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Configurar intervalos</span>
            <span className="text-xs text-text-muted tabular-nums">({intervalsLabel})</span>
          </Button>
        </div>
      </header>

      <PageBanners
        conflictMessage={conflictAlertVisible ? CONFLICT_MESSAGE : null}
        onGoToToday={() => setRoute('today')}
        onDismissConflict={() => setConflictAlertVisible(false)}
        loadError={loadError}
        onRetryLoad={() => bumpRevision()}
        actionError={actionError}
        onDismissActionError={() => setActionError(null)}
        actionSuccess={actionSuccess}
        onDismissActionSuccess={() => setActionSuccess(null)}
      />

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Categorias de revisões"
        className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-border-subtle bg-surface-1 p-1"
      >
        {(
          [
            {
              id: 'pending' as const,
              label: 'Pendentes',
              count: pendingCount,
              badgeVariant: overdueCount > 0 ? ('danger' as const) : ('highlight' as const)
            },
            {
              id: 'upcoming' as const,
              label: 'Próximas',
              count: upcomingCount,
              badgeVariant: 'neutral' as const
            },
            {
              id: 'completed' as const,
              label: 'Concluídas',
              count: completedCount,
              badgeVariant: 'neutral' as const
            }
          ] as const
        ).map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'inline-flex h-8 cursor-pointer items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
                isSelected
                  ? 'bg-interactive text-text-primary'
                  : 'text-text-muted hover:bg-interactive hover:text-text-primary'
              )}
            >
              <span>{tab.label}</span>
              <Badge
                variant={tab.count > 0 ? tab.badgeVariant : 'neutral'}
                size="sm"
                className="tabular-nums"
              >
                {tab.count}
              </Badge>
            </button>
          );
        })}
      </div>

      {showInitialLoading ? (
        <LoadingPanel label="Carregando revisões..." />
      ) : !buckets ? null : activeTab === 'pending' ? (
        pendingCount === 0 ? (
          <EmptyState
            icon={<RotateCcw className="h-5 w-5" aria-hidden="true" />}
            title="Nenhuma revisão pendente para hoje"
            description="Você está em dia! Agende revisões direto em um tópico do Edital ou ao registrar uma sessão de estudo."
            action={
              <Button variant="secondary" size="sm" onClick={() => setRoute('syllabus')}>
                Ir para Edital
              </Button>
            }
          />
        ) : (
          <div className="space-y-6">
            {buckets.overdue.length > 0 && (
              <Card
                title={
                  <div className="flex items-center gap-2">
                    <span>Atrasadas</span>
                    <Badge variant="danger" className="tabular-nums">
                      {buckets.overdue.length}
                    </Badge>
                  </div>
                }
                subtitle="Revisões cujo prazo previsto já passou — priorize para colocar em dia."
              >
                <ul className="divide-y divide-border-subtle">
                  {buckets.overdue.map((review) =>
                    renderPendingRow(
                      review,
                      <Badge variant="danger" size="sm" className="tabular-nums">
                        {review.daysOverdue}d atraso
                      </Badge>
                    )
                  )}
                </ul>
              </Card>
            )}

            {buckets.today.length > 0 && (
              <Card
                title={
                  <div className="flex items-center gap-2">
                    <span>Para hoje</span>
                    <Badge variant="highlight" className="tabular-nums">
                      {buckets.today.length}
                    </Badge>
                  </div>
                }
                subtitle="Revisões previstas para a data de hoje."
              >
                <ul className="divide-y divide-border-subtle">
                  {buckets.today.map((review) =>
                    renderPendingRow(
                      review,
                      <Badge variant="highlight" size="sm">
                        Hoje
                      </Badge>
                    )
                  )}
                </ul>
              </Card>
            )}
          </div>
        )
      ) : activeTab === 'upcoming' ? (
        buckets.upcoming.length === 0 ? (
          <EmptyState
            icon={<Clock className="h-5 w-5" aria-hidden="true" />}
            title="Nenhuma revisão futura agendada"
            description="Ao concluir ou agendar revisões nos tópicos do Edital, as próximas datas aparecerão aqui."
          />
        ) : (
          <Card
            title="Próximas revisões"
            subtitle="Revisões agendadas para datas futuras — você também pode antecipar ou reagendar."
          >
            <ul className="divide-y divide-border-subtle">
              {buckets.upcoming.map((review) => {
                const daysUntil = diffDays(todayDate, review.scheduledFor);
                return renderPendingRow(
                  review,
                  <Badge variant="neutral" size="sm" className="tabular-nums">
                    {daysUntil === 1 ? 'Amanhã' : `Em ${daysUntil}d`}
                  </Badge>
                );
              })}
            </ul>
          </Card>
        )
      ) : buckets.completed.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-5 w-5" aria-hidden="true" />}
          title="Nenhuma revisão concluída ou pulada ainda"
          description="Seu histórico de revisões aparecerá aqui conforme você concluir ou pular a fila."
        />
      ) : (
        <Card title="Histórico de revisões" subtitle="Revisões concluídas e puladas neste plano.">
          <ul className="divide-y divide-border-subtle">
            {buckets.completed.map((review) => {
              const isCompleted = review.status === 'completed';
              return (
                <li
                  key={review.id}
                  className="flex flex-col gap-1.5 py-3 first:pt-1 last:pb-1 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: review.subjectColor }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm font-medium text-text-primary">
                        {review.topicTitle}
                      </span>
                      <Badge variant={isCompleted ? 'success' : 'neutral'} size="sm">
                        {isCompleted ? 'Concluída' : 'Pulada'}
                      </Badge>
                    </div>

                    <p className="text-xs text-text-muted tabular-nums">
                      {review.subjectName} · Intervalo de {review.intervalDays}d · Prevista para{' '}
                      {formatDatePtBr(review.scheduledFor)}
                      {review.completedAt &&
                        ` · ${isCompleted ? 'Concluída' : 'Pulada'} em ${formatDatePtBr(review.completedAt)}`}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
