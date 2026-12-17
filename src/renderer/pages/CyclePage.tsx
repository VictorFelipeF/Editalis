import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  History,
  Pencil,
  Play,
  RefreshCw,
  RotateCw,
  Target
} from 'lucide-react';
import type {
  ActiveCycleSummary,
  CompletedCycleSummary,
  CycleItemInput,
  SubjectWithStats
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
  HoursMinutesInput,
  LoadingPanel,
  Modal,
  ProgressBar,
  checkboxClassName,
  cn,
  formatMinutesShort,
  parseHmToMinutes,
  splitMinutesToHm
} from '@renderer/components/ui';
import { PageBanners } from '@renderer/components/layout/PageBanners';
import { PlanHeaderActions } from '@renderer/components/layout/PlanHeaderActions';
import {
  formatDatePtBr,
  formatPercentPtBr,
  formatStudiedDuration,
  getErrorMessage
} from '@renderer/utils/format';

const MAX_CYCLE_SUBJECT_MINUTES = 30000; // 500h max per subject in a cycle
const CONFLICT_MESSAGE =
  'Já existe um cronômetro em andamento. Finalize ou descarte a sessão atual antes de iniciar outra.';

interface LoadedCycleState {
  planId: number;
  activeCycle: ActiveCycleSummary | null;
  history: CompletedCycleSummary[];
  subjects: SubjectWithStats[];
}

interface CycleDraftRow {
  selected: boolean;
  hours: string;
  minutes: string;
}

/**
 * Study cycle page ("Ciclo") managing flexible per-subject hour targets,
 * one-click timer start, cycle rollover ("virar ciclo"), and completed cycle history.
 */
export function CyclePage() {
  const activePlan = useAppStore((state) => state.activePlan);
  const revision = useAppStore((state) => state.revision);
  const setRoute = useAppStore((state) => state.setRoute);
  const bumpRevision = useAppStore((state) => state.bumpRevision);

  const timer = useTimerStore((state) => state.timer);
  const prefillAndStartSubject = useTimerStore((state) => state.prefillAndStartSubject);
  const clearPendingPrefill = useTimerStore((state) => state.clearPendingPrefill);

  const planId = activePlan?.id ?? null;

  const [cycleState, setCycleState] = useState<LoadedCycleState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [conflictAlertVisible, setConflictAlertVisible] = useState(false);

  const [startingSubjectId, setStartingSubjectId] = useState<number | null>(null);
  const [completingCycle, setCompletingCycle] = useState(false);
  const [confirmEarlyComplete, setConfirmEarlyComplete] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);

  // Cycle editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, CycleDraftRow>>({});
  const [editorError, setEditorError] = useState<string | null>(null);
  const [savingEditor, setSavingEditor] = useState(false);

  const requestIdRef = useRef(0);
  const lastPlanIdRef = useRef<number | null>(null);
  const editorFormId = useId();

  const currentData = planId !== null && cycleState?.planId === planId ? cycleState : null;
  const activeCycle = currentData?.activeCycle ?? null;
  const history = currentData?.history ?? [];
  const activeSubjects = useMemo(
    () => (currentData?.subjects ?? []).filter((item) => !item.isArchived),
    [currentData]
  );

  const fetchCycleData = useCallback(async (targetPlanId: number, showSpinner: boolean) => {
    const requestId = ++requestIdRef.current;
    if (showSpinner) {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const [active, cycleHistory, subjectList] = await Promise.all([
        api.cycles.getActive(targetPlanId),
        api.cycles.listHistory(targetPlanId),
        api.syllabus.listSubjects(targetPlanId, { includeArchived: false })
      ]);

      if (requestIdRef.current !== requestId) {
        return;
      }

      setCycleState({
        planId: targetPlanId,
        activeCycle: active,
        history: cycleHistory,
        subjects: subjectList
      });
    } catch (err) {
      if (requestIdRef.current === requestId) {
        setLoadError(getErrorMessage(err, 'Não foi possível carregar o ciclo de estudos.'));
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
      setCycleState(null);
      setLoadError(null);
      setActionError(null);
      setActionSuccess(null);
      setConflictAlertVisible(false);
      setStartingSubjectId(null);
      setConfirmEarlyComplete(false);
      setHistoryExpanded(false);
      setEditorOpen(false);
      setDrafts({});
      setEditorError(null);
      void fetchCycleData(planId, true);
      return;
    }

    const needsSpinner = cycleState?.planId !== planId;
    void fetchCycleData(planId, needsSpinner);
  }, [planId, revision, fetchCycleData]);

  useEffect(() => {
    if (timer === null) {
      setConflictAlertVisible(false);
    }
  }, [timer]);

  function openCycleEditor() {
    const existingBySubjectId = new Map(
      (activeCycle?.items ?? []).map((item) => [item.subjectId, item.targetMinutes])
    );

    const nextDrafts: Record<number, CycleDraftRow> = {};
    for (const subject of activeSubjects) {
      const existingMinutes = existingBySubjectId.get(subject.id);
      if (existingMinutes !== undefined) {
        const hm = splitMinutesToHm(existingMinutes);
        nextDrafts[subject.id] = {
          selected: true,
          hours: hm.hours,
          minutes: hm.minutes
        };
      } else {
        nextDrafts[subject.id] = {
          selected: false,
          hours: '2',
          minutes: '0'
        };
      }
    }

    setDrafts(nextDrafts);
    setEditorError(null);
    setSavingEditor(false);
    setEditorOpen(true);
  }

  function updateDraft(subjectId: number, patch: Partial<CycleDraftRow>) {
    setDrafts((prev) => {
      const current = prev[subjectId] ?? { selected: false, hours: '2', minutes: '0' };
      return {
        ...prev,
        [subjectId]: {
          ...current,
          ...patch
        }
      };
    });
    setEditorError(null);
  }

  const editorSummary = useMemo(() => {
    let selectedCount = 0;
    let totalMinutes = 0;

    for (const subject of activeSubjects) {
      const draft = drafts[subject.id];
      if (!draft?.selected) {
        continue;
      }
      selectedCount += 1;
      const parsed = parseHmToMinutes(
        draft.hours,
        draft.minutes,
        MAX_CYCLE_SUBJECT_MINUTES,
        subject.name
      );
      if (parsed.ok) {
        totalMinutes += parsed.minutes;
      }
    }

    return { selectedCount, totalMinutes };
  }, [activeSubjects, drafts]);

  async function handleSaveCycleItems(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePlan || savingEditor) {
      return;
    }

    const items: CycleItemInput[] = [];
    for (const subject of activeSubjects) {
      const draft = drafts[subject.id];
      if (!draft?.selected) {
        continue;
      }
      const parsed = parseHmToMinutes(
        draft.hours,
        draft.minutes,
        MAX_CYCLE_SUBJECT_MINUTES,
        subject.name
      );
      if (!parsed.ok) {
        setEditorError(parsed.error);
        return;
      }
      items.push({
        subjectId: subject.id,
        targetMinutes: parsed.minutes
      });
    }

    if (items.length === 0) {
      setEditorError('Selecione ao menos uma matéria para compor o ciclo.');
      return;
    }

    setSavingEditor(true);
    setEditorError(null);
    setActionError(null);
    setActionSuccess(null);

    try {
      const saved = await api.cycles.saveItems(activePlan.id, items);
      setEditorOpen(false);
      setConfirmEarlyComplete(false);
      setActionSuccess(`Cargas do Ciclo #${saved.cycleNumber} atualizadas.`);
      await fetchCycleData(activePlan.id, false);
      bumpRevision();
    } catch (err) {
      setEditorError(getErrorMessage(err, 'Não foi possível salvar as cargas do ciclo.'));
    } finally {
      setSavingEditor(false);
    }
  }

  async function executeCompleteAndNext() {
    if (!activePlan || !activeCycle || completingCycle) {
      return;
    }

    setCompletingCycle(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const nextCycle = await api.cycles.completeAndNext(activePlan.id);
      setConfirmEarlyComplete(false);
      setActionSuccess(
        `Ciclo #${activeCycle.cycleNumber} concluído! Ciclo #${nextCycle.cycleNumber} iniciado.`
      );
      await fetchCycleData(activePlan.id, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível virar o ciclo.'));
    } finally {
      setCompletingCycle(false);
    }
  }

  function handleCompleteCycleClick() {
    if (!activeCycle || completingCycle) {
      return;
    }
    if (activeCycle.isComplete) {
      void executeCompleteAndNext();
      return;
    }
    setConfirmEarlyComplete(true);
  }

  async function handleStudySubject(subjectId: number) {
    if (!activePlan || startingSubjectId !== null) {
      return;
    }

    setActionError(null);
    setConflictAlertVisible(false);
    setStartingSubjectId(subjectId);

    try {
      const result = await prefillAndStartSubject(activePlan.id, subjectId);
      if (result.conflict) {
        clearPendingPrefill();
        setConflictAlertVisible(true);
        return;
      }
      setRoute('today');
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível iniciar o estudo desta matéria.'));
    } finally {
      setStartingSubjectId(null);
    }
  }

  if (!activePlan) {
    return null;
  }

  const showInitialLoading = currentData === null && (loading || loadError === null);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
            Ciclo de Estudos
          </h1>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">
            Distribuição de carga horária por matéria sem ordem fixa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PlanHeaderActions planName={activePlan.name} />
          {activeCycle && (
            <Button variant="secondary" size="sm" onClick={openCycleEditor}>
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Editar cargas do ciclo</span>
            </Button>
          )}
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

      {showInitialLoading ? (
        <LoadingPanel label="Carregando ciclo de estudos..." />
      ) : currentData === null ? null : (
        <>
          {/* Active Cycle Card or Empty State */}
          {!activeCycle ? (
            activeSubjects.length === 0 ? (
              <EmptyState
                icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
                title="Nenhuma matéria ativa no edital"
                description="Cadastre ao menos uma matéria na aba Edital antes de montar o seu ciclo de estudos."
                action={
                  <Button onClick={() => setRoute('syllabus')}>
                    <BookOpen className="h-4 w-4" aria-hidden="true" />
                    <span>Ir para Edital</span>
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<RefreshCw className="h-5 w-5" aria-hidden="true" />}
                title="Nenhum ciclo de estudos configurado"
                description="Escolha as matérias ativas e defina quantas horas deseja estudar em cada uma por ciclo."
                action={
                  <Button onClick={openCycleEditor}>
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <span>Montar Ciclo de Estudos</span>
                  </Button>
                }
              />
            )
          ) : (
            <Card
              title={
                <div className="flex flex-wrap items-center gap-2">
                  <span>Ciclo #{activeCycle.cycleNumber}</span>
                  {activeCycle.isComplete ? (
                    <Badge variant="success">Metas atingidas · 100%</Badge>
                  ) : (
                    <Badge variant="accent" className="tabular-nums">
                      {formatPercentPtBr(activeCycle.overallPercent)}
                    </Badge>
                  )}
                </div>
              }
              subtitle={
                <span className="tabular-nums">
                  Iniciado em {formatDatePtBr(activeCycle.startedDate)} ·{' '}
                  {formatStudiedDuration(activeCycle.totalStudiedSeconds)} de{' '}
                  {formatMinutesShort(activeCycle.totalTargetMinutes)}
                </span>
              }
              action={
                <Button
                  variant={activeCycle.isComplete ? 'success' : 'secondary'}
                  size="sm"
                  loading={completingCycle}
                  disabled={activeCycle.items.length === 0 || completingCycle}
                  onClick={handleCompleteCycleClick}
                >
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    Concluir Ciclo #{activeCycle.cycleNumber} e iniciar Ciclo #
                    {activeCycle.cycleNumber + 1}
                  </span>
                </Button>
              }
            >
              <div className="space-y-5">
                {/* Completion Highlight Banner */}
                {activeCycle.isComplete && (
                  <AlertBanner
                    variant="success"
                    role="status"
                    icon={<Target className="h-4 w-4 shrink-0" aria-hidden="true" />}
                  >
                    <span className="font-medium">
                      Parabéns! Todas as matérias do Ciclo #{activeCycle.cycleNumber} atingiram a
                      meta prevista.
                    </span>
                  </AlertBanner>
                )}

                {/* Early Cycle Rollover Confirmation */}
                {confirmEarlyComplete && !activeCycle.isComplete && (
                  <AlertBanner
                    variant="warning"
                    action={
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={completingCycle}
                          onClick={() => setConfirmEarlyComplete(false)}
                        >
                          Cancelar
                        </Button>
                        <Button
                          size="sm"
                          loading={completingCycle}
                          onClick={() => void executeCompleteAndNext()}
                        >
                          Confirmar virada
                        </Button>
                      </>
                    }
                  >
                    Ainda há matérias abaixo da meta no Ciclo #{activeCycle.cycleNumber}. Deseja
                    concluir mesmo assim e iniciar o Ciclo #{activeCycle.cycleNumber + 1}?
                  </AlertBanner>
                )}

                {/* Overall Cycle Progress */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-text-muted tabular-nums">
                    <span>Progresso total do ciclo</span>
                    <span className="font-medium text-text-primary">
                      {formatStudiedDuration(activeCycle.totalStudiedSeconds)} /{' '}
                      {formatMinutesShort(activeCycle.totalTargetMinutes)} (
                      {formatPercentPtBr(activeCycle.overallPercent)})
                    </span>
                  </div>
                  <ProgressBar
                    value={activeCycle.overallPercent}
                    max={100}
                    size="md"
                    label={`Progresso do Ciclo #${activeCycle.cycleNumber}`}
                  />
                </div>

                {/* Per-Subject Rows */}
                {activeCycle.items.length === 0 ? (
                  <EmptyState
                    icon={<RefreshCw className="h-5 w-5" aria-hidden="true" />}
                    title="Ciclo sem matérias ativas"
                    description="As matérias anteriores deste ciclo foram arquivadas. Edite as cargas para incluir matérias ativas."
                    action={
                      <Button size="sm" onClick={openCycleEditor}>
                        Editar cargas do ciclo
                      </Button>
                    }
                  />
                ) : (
                  <ul className="space-y-3">
                    {activeCycle.items.map((item) => {
                      const isStarting = startingSubjectId === item.subjectId;
                      return (
                        <li
                          key={item.subjectId}
                          className="rounded-md border border-border-subtle bg-surface-0 p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: item.subjectColor }}
                                  aria-hidden="true"
                                />
                                <span className="truncate text-sm font-medium text-text-primary">
                                  {item.subjectName}
                                </span>
                                {item.surplusSeconds > 0 ? (
                                  <Badge variant="success" size="sm" className="tabular-nums">
                                    +{formatStudiedDuration(item.surplusSeconds)}
                                  </Badge>
                                ) : item.isMet ? (
                                  <Badge variant="success" size="sm">
                                    Meta atingida
                                  </Badge>
                                ) : null}
                              </div>

                              <div className="flex items-center justify-between text-xs text-text-muted tabular-nums">
                                <span>
                                  {formatStudiedDuration(item.studiedSeconds)} /{' '}
                                  {formatMinutesShort(item.targetMinutes)}
                                </span>
                                <span className="font-medium text-text-primary">
                                  {formatPercentPtBr(item.progressPercent)}
                                </span>
                              </div>
                            </div>

                            <Button
                              variant="secondary"
                              size="sm"
                              loading={isStarting}
                              disabled={startingSubjectId !== null && !isStarting}
                              onClick={() => void handleStudySubject(item.subjectId)}
                            >
                              <Play className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Estudar</span>
                            </Button>
                          </div>

                          <ProgressBar
                            value={item.progressPercent}
                            max={100}
                            color={item.subjectColor}
                            size="sm"
                            label={`${item.subjectName}: ${formatPercentPtBr(item.progressPercent)}`}
                            className="mt-2.5"
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </Card>
          )}

          {/* Collapsible Cycle History */}
          <Card padding="none">
            <button
              type="button"
              aria-expanded={historyExpanded}
              onClick={() => setHistoryExpanded((prev) => !prev)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-5 py-4 text-left transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive active:bg-interactive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
            >
              <div className="flex items-center gap-2.5">
                <History className="h-4 w-4 text-text-muted" aria-hidden="true" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold tracking-tight text-text-primary">
                      Histórico de Ciclos
                    </span>
                    <Badge variant="neutral" className="tabular-nums">
                      {history.length}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-text-muted">
                    Ciclos concluídos com comparativo de horas realizadas vs. planejadas.
                  </p>
                </div>
              </div>

              {historyExpanded ? (
                <ChevronDown className="h-4 w-4 text-text-muted" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4 text-text-muted" aria-hidden="true" />
              )}
            </button>

            {historyExpanded && (
              <div className="border-t border-border-subtle px-5 py-4">
                {history.length === 0 ? (
                  <p className="py-4 text-center text-xs text-text-muted">
                    Nenhum ciclo foi concluído neste plano ainda.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {history.map((cycle) => (
                      <div
                        key={cycle.id}
                        className="rounded-md border border-border-subtle bg-surface-0 p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
                          <div>
                            <h3 className="text-sm font-medium text-text-primary">
                              Ciclo #{cycle.cycleNumber}
                            </h3>
                            <p className="text-xs text-text-muted tabular-nums">
                              {formatDatePtBr(cycle.startedDate)} –{' '}
                              {formatDatePtBr(cycle.completedAt)}
                            </p>
                          </div>

                          <Badge variant="neutral" className="tabular-nums">
                            {formatStudiedDuration(cycle.totalStudiedSeconds)} /{' '}
                            {formatMinutesShort(cycle.totalTargetMinutes)}
                          </Badge>
                        </div>

                        <ul className="mt-3 divide-y divide-border-subtle">
                          {cycle.items.map((item) => (
                            <li
                              key={`${cycle.id}-${item.subjectId}`}
                              className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs first:pt-0 last:pb-0"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: item.subjectColor }}
                                  aria-hidden="true"
                                />
                                <span className="truncate font-medium text-text-primary">
                                  {item.subjectName}
                                </span>
                                {item.isArchived && (
                                  <Badge variant="neutral" size="sm">
                                    Arquivada
                                  </Badge>
                                )}
                              </div>

                              <div className="flex items-center gap-2 tabular-nums">
                                {item.surplusSeconds > 0 && (
                                  <Badge variant="success" size="sm">
                                    +{formatStudiedDuration(item.surplusSeconds)}
                                  </Badge>
                                )}
                                <span className="text-text-muted">
                                  {formatStudiedDuration(item.studiedSeconds)} /{' '}
                                  {formatMinutesShort(item.targetMinutes)}
                                </span>
                                <span className="w-12 text-right font-medium text-text-primary">
                                  {formatPercentPtBr(item.progressPercent)}
                                </span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>
        </>
      )}

      {/* Cycle Items Editor Modal */}
      <Modal
        open={editorOpen && currentData !== null}
        onClose={() => !savingEditor && setEditorOpen(false)}
        title={
          activeCycle
            ? `Editar cargas do Ciclo #${activeCycle.cycleNumber}`
            : 'Montar Ciclo de Estudos'
        }
        subtitle="Marque as matérias ativas desejadas e defina a meta de horas para cada uma."
        size="lg"
        closeOnBackdrop={!savingEditor}
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-text-muted tabular-nums">
              {editorSummary.selectedCount}{' '}
              {editorSummary.selectedCount === 1
                ? 'matéria selecionada'
                : 'matérias selecionadas'}{' '}
              · Carga total: {formatMinutesShort(editorSummary.totalMinutes)}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                disabled={savingEditor}
                onClick={() => setEditorOpen(false)}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                form={editorFormId}
                loading={savingEditor}
                disabled={activeSubjects.length === 0}
              >
                Salvar ciclo
              </Button>
            </div>
          </div>
        }
      >
        {activeSubjects.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
            title="Nenhuma matéria ativa"
            description="Cadastre matérias na aba Edital antes de montar o ciclo de estudos."
          />
        ) : (
          <form id={editorFormId} onSubmit={handleSaveCycleItems} className="space-y-3">
            {editorError !== null && <AlertBanner variant="danger">{editorError}</AlertBanner>}

            <div className="divide-y divide-border-subtle rounded-md border border-border-subtle bg-surface-0">
              {activeSubjects.map((subject) => {
                const draft = drafts[subject.id] ?? { selected: false, hours: '2', minutes: '0' };

                return (
                  <div
                    key={subject.id}
                    className={cn(
                      'flex flex-col gap-3 p-3.5 transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none sm:flex-row sm:items-center sm:justify-between',
                      !draft.selected && 'bg-surface-1/50'
                    )}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 select-none">
                      <input
                        type="checkbox"
                        aria-label={`Incluir ${subject.name} no ciclo`}
                        checked={draft.selected}
                        disabled={savingEditor}
                        onChange={(event) =>
                          updateDraft(subject.id, { selected: event.target.checked })
                        }
                        className={checkboxClassName}
                      />
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: subject.color }}
                        aria-hidden="true"
                      />
                      <span
                        className={cn(
                          'truncate text-sm font-medium',
                          draft.selected ? 'text-text-primary' : 'text-text-muted'
                        )}
                      >
                        {subject.name}
                      </span>
                    </label>

                    <div className="w-full sm:w-56">
                      <HoursMinutesInput
                        label="Carga horária"
                        hours={draft.hours}
                        minutes={draft.minutes}
                        maxHours={500}
                        disabled={!draft.selected || savingEditor}
                        onHoursChange={(val) => updateDraft(subject.id, { hours: val })}
                        onMinutesChange={(val) => updateDraft(subject.id, { minutes: val })}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
