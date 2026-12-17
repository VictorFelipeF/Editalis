import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Pencil,
  Play,
  Plus,
  Trash2,
  TrendingUp
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import type { MockExamWithScores, StudyMode, SubjectWithStats } from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingPanel,
  ProgressBar,
  cn,
  inputClassName
} from '@renderer/components/ui';
import { PageBanners } from '@renderer/components/layout/PageBanners';
import { PlanHeaderActions } from '@renderer/components/layout/PlanHeaderActions';
import { MockExamModal } from '@renderer/components/timer/MockExamModal';
import { getChartTheme } from '@renderer/utils/chart-theme';
import {
  formatDatePtBr,
  formatPercentPtBr,
  formatShortDatePtBr,
  formatStudiedDuration,
  getAccuracyBadgeVariant,
  getErrorMessage
} from '@renderer/utils/format';

const CONFLICT_MESSAGE =
  'Já existe um cronômetro em andamento. Finalize ou descarte a sessão atual antes de iniciar o simulado.';

const MODE_LABELS: Record<StudyMode, string> = {
  stopwatch: 'Cronômetro',
  pomodoro: 'Pomodoro',
  manual: 'Manual'
};

interface LoadedMockExamsState {
  planId: number;
  mockExams: MockExamWithScores[];
  subjects: SubjectWithStats[];
}

interface MockExamChartPoint {
  examId: number;
  title: string;
  examDate: string;
  shortDate: string;
  accuracyPercent: number;
  correct: number;
  total: number;
}

interface SubjectAverageRow {
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  isArchived: boolean;
  correct: number;
  wrong: number;
  total: number;
  examCount: number;
  accuracyPercent: number;
}

type ModalState =
  | { open: false }
  | { open: true; mode: 'manual' }
  | { open: true; mode: 'edit'; mockExam: MockExamWithScores };

interface MockExamTooltipProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: MockExamChartPoint }>;
}

function MockExamChartTooltip({ active, payload }: MockExamTooltipProps) {
  const point = payload?.[0]?.payload;
  if (!active || !point) {
    return null;
  }

  return (
    <div className="rounded-md border border-border-subtle bg-surface-elevated px-3 py-2 text-xs shadow-[var(--shadow-md)]">
      <p className="max-w-[220px] truncate font-semibold text-text-primary">{point.title}</p>
      <p className="mt-0.5 text-xs text-text-muted tabular-nums">
        {formatDatePtBr(point.examDate)}
      </p>
      <div className="mt-1.5 flex items-center justify-between gap-4 tabular-nums">
        <span className="font-semibold text-[var(--accent-text)]">
          {formatPercentPtBr(point.accuracyPercent, { alwaysDecimal: true })}
        </span>
        <span className="text-text-muted">
          {point.correct}/{point.total} acertos
        </span>
      </div>
    </div>
  );
}

/**
 * Mock exams page ("Simulados") featuring timed start or manual entry,
 * accuracy evolution chart (overall or per subject), per-subject averages,
 * and expandable mock exam records with edit/delete actions.
 */
export function MockExamsPage() {
  const activePlan = useAppStore((state) => state.activePlan);
  const revision = useAppStore((state) => state.revision);
  const resolvedTheme = useAppStore((state) => state.resolvedTheme);
  const setRoute = useAppStore((state) => state.setRoute);
  const bumpRevision = useAppStore((state) => state.bumpRevision);

  const timer = useTimerStore((state) => state.timer);
  const prefillAndStartMockExam = useTimerStore((state) => state.prefillAndStartMockExam);
  const clearPendingPrefill = useTimerStore((state) => state.clearPendingPrefill);

  const planId = activePlan?.id ?? null;

  const [mockState, setMockState] = useState<LoadedMockExamsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [conflictAlertVisible, setConflictAlertVisible] = useState(false);

  const [startingMockExam, setStartingMockExam] = useState(false);
  const [modalState, setModalState] = useState<ModalState>({ open: false });
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<number | 'all'>('all');
  const [expandedExamIds, setExpandedExamIds] = useState<Record<number, boolean>>({});
  const [confirmDeleteExamId, setConfirmDeleteExamId] = useState<number | null>(null);
  const [deletingExamId, setDeletingExamId] = useState<number | null>(null);

  const requestIdRef = useRef(0);
  const lastPlanIdRef = useRef<number | null>(null);

  const currentData = planId !== null && mockState?.planId === planId ? mockState : null;
  const mockExams = currentData?.mockExams ?? [];
  const subjects = currentData?.subjects ?? [];

  const fetchMockExamsData = useCallback(async (targetPlanId: number, showSpinner: boolean) => {
    const requestId = ++requestIdRef.current;
    if (showSpinner) {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const [examList, subjectList] = await Promise.all([
        api.mockExams.list(targetPlanId),
        api.syllabus.listSubjects(targetPlanId, { includeArchived: true })
      ]);

      if (requestIdRef.current !== requestId) {
        return;
      }

      setMockState({
        planId: targetPlanId,
        mockExams: examList,
        subjects: subjectList
      });
    } catch (err) {
      if (requestIdRef.current === requestId) {
        setLoadError(getErrorMessage(err, 'Não foi possível carregar os simulados.'));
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
      setMockState(null);
      setLoadError(null);
      setActionError(null);
      setActionSuccess(null);
      setConflictAlertVisible(false);
      setModalState({ open: false });
      setSelectedSubjectFilter('all');
      setExpandedExamIds({});
      setConfirmDeleteExamId(null);
      setDeletingExamId(null);
      void fetchMockExamsData(planId, true);
      return;
    }

    const needsSpinner = mockState?.planId !== planId;
    void fetchMockExamsData(planId, needsSpinner);
  }, [planId, revision, fetchMockExamsData]);

  useEffect(() => {
    if (timer === null) {
      setConflictAlertVisible(false);
    }
  }, [timer]);

  const subjectById = useMemo(() => {
    const map = new Map<number, SubjectWithStats>();
    for (const subject of subjects) {
      map.set(subject.id, subject);
    }
    return map;
  }, [subjects]);

  // Aggregate subject performance across all loaded mock exams
  const subjectAverages: SubjectAverageRow[] = useMemo(() => {
    const agg = new Map<
      number,
      {
        subjectId: number;
        subjectName: string;
        subjectColor: string;
        isArchived: boolean;
        correct: number;
        wrong: number;
        examCount: number;
      }
    >();

    for (const exam of mockExams) {
      for (const score of exam.scores) {
        const subjectMeta = subjectById.get(score.subjectId);
        const existing = agg.get(score.subjectId);
        if (existing) {
          existing.correct += score.correctCount;
          existing.wrong += score.wrongCount;
          existing.examCount += 1;
        } else {
          agg.set(score.subjectId, {
            subjectId: score.subjectId,
            subjectName: score.subjectName,
            subjectColor: score.subjectColor,
            isArchived: subjectMeta?.isArchived ?? false,
            correct: score.correctCount,
            wrong: score.wrongCount,
            examCount: 1
          });
        }
      }
    }

    return Array.from(agg.values())
      .map((entry) => {
        const total = entry.correct + entry.wrong;
        const accuracyPercent =
          total > 0 ? Math.round((entry.correct / total) * 1000) / 10 : 0;
        return {
          ...entry,
          total,
          accuracyPercent
        };
      })
      .sort((a, b) => {
        if (a.isArchived !== b.isArchived) {
          return a.isArchived ? 1 : -1;
        }
        const orderA = subjectById.get(a.subjectId)?.sortOrder ?? Number.MAX_SAFE_INTEGER;
        const orderB = subjectById.get(b.subjectId)?.sortOrder ?? Number.MAX_SAFE_INTEGER;
        return orderA - orderB || a.subjectName.localeCompare(b.subjectName, 'pt-BR');
      });
  }, [mockExams, subjectById]);

  // Keep subject chart filter valid when exams are edited or deleted
  useEffect(() => {
    if (
      selectedSubjectFilter !== 'all' &&
      !subjectAverages.some((row) => row.subjectId === selectedSubjectFilter)
    ) {
      setSelectedSubjectFilter('all');
    }
  }, [selectedSubjectFilter, subjectAverages]);

  const selectedSubjectMeta = useMemo(() => {
    if (selectedSubjectFilter === 'all') {
      return null;
    }
    return subjectAverages.find((item) => item.subjectId === selectedSubjectFilter) ?? null;
  }, [selectedSubjectFilter, subjectAverages]);

  const chartData: MockExamChartPoint[] = useMemo(() => {
    const chronological = [...mockExams].sort(
      (a, b) => a.examDate.localeCompare(b.examDate) || a.id - b.id
    );

    if (selectedSubjectFilter === 'all') {
      return chronological.map((exam) => ({
        examId: exam.id,
        title: exam.title,
        examDate: exam.examDate,
        shortDate: formatShortDatePtBr(exam.examDate),
        accuracyPercent: exam.overallAccuracyPercent,
        correct: exam.totalCorrect,
        total: exam.totalQuestions
      }));
    }

    const points: MockExamChartPoint[] = [];
    for (const exam of chronological) {
      const score = exam.scores.find((item) => item.subjectId === selectedSubjectFilter);
      if (!score || score.accuracyPercent === null) {
        continue;
      }
      points.push({
        examId: exam.id,
        title: exam.title,
        examDate: exam.examDate,
        shortDate: formatShortDatePtBr(exam.examDate),
        accuracyPercent: score.accuracyPercent,
        correct: score.correctCount,
        total: score.totalQuestions
      });
    }
    return points;
  }, [mockExams, selectedSubjectFilter]);

  const shortDateByExamId = useMemo(() => {
    const map = new Map<number, string>();
    for (const point of chartData) {
      map.set(point.examId, point.shortDate);
    }
    return map;
  }, [chartData]);

  async function handleStartMockExam() {
    if (!activePlan || startingMockExam) {
      return;
    }

    setActionError(null);
    setActionSuccess(null);
    setConflictAlertVisible(false);
    setStartingMockExam(true);

    try {
      const result = await prefillAndStartMockExam(activePlan.id);
      if (result.conflict) {
        clearPendingPrefill();
        setConflictAlertVisible(true);
        return;
      }
      setRoute('today');
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível iniciar o cronômetro de simulado.'));
    } finally {
      setStartingMockExam(false);
    }
  }

  async function handleDeleteMockExam(exam: MockExamWithScores) {
    if (!activePlan || deletingExamId !== null) {
      return;
    }

    setDeletingExamId(exam.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      await api.mockExams.delete(exam.id);
      setConfirmDeleteExamId(null);
      setActionSuccess(`Simulado "${exam.title}" excluído.`);
      await fetchMockExamsData(activePlan.id, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível excluir o simulado.'));
    } finally {
      setDeletingExamId(null);
    }
  }

  function toggleExamExpanded(examId: number) {
    setExpandedExamIds((prev) => ({
      ...prev,
      [examId]: !prev[examId]
    }));
  }

  if (!activePlan) {
    return null;
  }

  const showInitialLoading = currentData === null && (loading || loadError === null);
  const chartTheme = getChartTheme(resolvedTheme);
  const gridStroke = chartTheme.gridStroke;
  const axisTickColor = chartTheme.axisTickColor;
  const axisLineColor = chartTheme.axisLineColor;
  const dotStroke = chartTheme.dotStroke;
  const lineStroke =
    selectedSubjectMeta !== null
      ? selectedSubjectMeta.subjectColor
      : chartTheme.mockExamLineStroke;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
            Simulados
          </h1>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">
            Registre simulados cronometrados ou manuais e acompanhe a evolução de acertos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PlanHeaderActions planName={activePlan.name} />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setModalState({ open: true, mode: 'manual' })}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Lançar manual</span>
          </Button>
          <Button
            variant="highlight"
            size="sm"
            loading={startingMockExam}
            onClick={() => void handleStartMockExam()}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Iniciar simulado</span>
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

      {showInitialLoading ? (
        <LoadingPanel label="Carregando simulados..." />
      ) : currentData === null ? null : mockExams.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck className="h-5 w-5" aria-hidden="true" />}
          title="Nenhum simulado registrado"
          description="Inicie um simulado cronometrado agora ou lance manualmente um simulado já realizado."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setModalState({ open: true, mode: 'manual' })}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lançar manual</span>
              </Button>
              <Button
                size="sm"
                loading={startingMockExam}
                onClick={() => void handleStartMockExam()}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Iniciar simulado</span>
              </Button>
            </div>
          }
        />
      ) : (
        <>
          {/* Evolution LineChart Card */}
          <Card
            title={
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                <span>Evolução nos simulados</span>
              </div>
            }
            subtitle={
              selectedSubjectMeta
                ? `Aproveitamento em ${selectedSubjectMeta.subjectName} ao longo do tempo`
                : 'Aproveitamento geral ao longo do tempo'
            }
            action={
              <div className="flex items-center gap-2">
                <label htmlFor="mock-exam-chart-subject" className="sr-only">
                  Filtrar gráfico por matéria
                </label>
                <select
                  id="mock-exam-chart-subject"
                  aria-label="Filtrar evolução por matéria"
                  value={selectedSubjectFilter === 'all' ? 'all' : String(selectedSubjectFilter)}
                  onChange={(event) => {
                    const val = event.target.value;
                    setSelectedSubjectFilter(val === 'all' ? 'all' : Number(val));
                  }}
                  className={cn(
                    inputClassName,
                    'h-8 w-auto cursor-pointer px-2.5 text-xs font-medium'
                  )}
                >
                  <option value="all">Geral (todas as matérias)</option>
                  {subjectAverages.map((row) => (
                    <option key={row.subjectId} value={row.subjectId}>
                      {row.subjectName}
                      {row.isArchived ? ' (arquivada)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            }
          >
            {chartData.length === 0 ? (
              <p className="py-12 text-center text-xs text-text-muted">
                Nenhum simulado avaliou a matéria selecionada.
              </p>
            ) : (
              <div className="h-64 w-full tabular-nums">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="examId"
                      tickFormatter={(examId) => shortDateByExamId.get(Number(examId)) ?? ''}
                      tick={{ fill: axisTickColor, fontSize: 12 }}
                      axisLine={{ stroke: axisLineColor }}
                      tickLine={{ stroke: axisLineColor }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      width={44}
                      tickFormatter={(value) => `${value}%`}
                      tick={{ fill: axisTickColor, fontSize: 12 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<MockExamChartTooltip />} />
                    <Line
                      type="monotone"
                      dataKey="accuracyPercent"
                      stroke={lineStroke}
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: lineStroke, strokeWidth: 2, stroke: dotStroke }}
                      activeDot={{ r: 6, fill: lineStroke }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </Card>

          {/* Per-Subject Averages Summary Grid */}
          <Card
            title="Média por matéria em simulados"
            subtitle="Consolidado de acertos e erros em todos os simulados registrados neste plano."
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {subjectAverages.map((row) => (
                <div
                  key={row.subjectId}
                  className="rounded-md border border-border-subtle bg-surface-0 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: row.subjectColor }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm font-medium text-text-primary">
                        {row.subjectName}
                      </span>
                      {row.isArchived && (
                        <Badge variant="neutral" size="sm">
                          Arquivada
                        </Badge>
                      )}
                    </div>

                    <Badge
                      variant={getAccuracyBadgeVariant(row.accuracyPercent)}
                      size="sm"
                      className="shrink-0 tabular-nums"
                    >
                      {formatPercentPtBr(row.accuracyPercent, { alwaysDecimal: true })}
                    </Badge>
                  </div>

                  <p className="mt-2 text-xs text-text-muted tabular-nums">
                    {row.correct}/{row.total} acertos · {row.examCount}{' '}
                    {row.examCount === 1 ? 'simulado' : 'simulados'}
                  </p>

                  <ProgressBar
                    value={row.accuracyPercent}
                    max={100}
                    color={row.subjectColor}
                    size="sm"
                    label={`${row.subjectName}: ${formatPercentPtBr(row.accuracyPercent)}`}
                    className="mt-2.5"
                  />
                </div>
              ))}
            </div>
          </Card>

          {/* Expandable List of Mock Exams */}
          <Card
            title="Simulados realizados"
            subtitle={
              <span className="tabular-nums">
                {mockExams.length}{' '}
                {mockExams.length === 1 ? 'simulado registrado' : 'simulados registrados'}
              </span>
            }
          >
            <div className="space-y-3">
              {mockExams.map((exam) => {
                const isExpanded = Boolean(expandedExamIds[exam.id]);
                const isConfirmingDelete = confirmDeleteExamId === exam.id;
                const isDeleting = deletingExamId === exam.id;

                return (
                  <div
                    key={exam.id}
                    className="overflow-hidden rounded-md border border-border-subtle bg-surface-0"
                  >
                    <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => toggleExamExpanded(exam.id)}
                        className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-sm text-left transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:text-text-primary active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <span className="mt-0.5 shrink-0 text-text-muted">
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-4 w-4" aria-hidden="true" />
                          )}
                        </span>

                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-semibold text-text-primary">
                              {exam.title}
                            </span>
                            <Badge variant="neutral" size="sm">
                              {MODE_LABELS[exam.mode]}
                            </Badge>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted tabular-nums">
                            <span>{formatDatePtBr(exam.examDate)}</span>
                            <span>·</span>
                            <span>Duração: {formatStudiedDuration(exam.durationSeconds)}</span>
                            <span>·</span>
                            <span>
                              {exam.totalCorrect}/{exam.totalQuestions} questões
                            </span>
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 flex-wrap items-center gap-2 pl-6 lg:pl-0">
                        <Badge
                          variant={getAccuracyBadgeVariant(exam.overallAccuracyPercent)}
                          size="md"
                          className="tabular-nums"
                        >
                          {formatPercentPtBr(exam.overallAccuracyPercent, { alwaysDecimal: true })}
                        </Badge>

                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={deletingExamId !== null}
                          onClick={() =>
                            setModalState({ open: true, mode: 'edit', mockExam: exam })
                          }
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Editar</span>
                        </Button>

                        {isConfirmingDelete ? (
                          <div className="flex items-center gap-1.5 rounded-md border border-[var(--danger-border)] bg-[var(--danger-surface)] px-2.5 py-1">
                            <span className="text-xs font-medium text-[var(--danger-text)]">
                              Excluir?
                            </span>
                            <Button
                              variant="danger"
                              size="sm"
                              loading={isDeleting}
                              onClick={() => void handleDeleteMockExam(exam)}
                            >
                              Confirmar
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isDeleting}
                              onClick={() => setConfirmDeleteExamId(null)}
                            >
                              Cancelar
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={deletingExamId !== null}
                            onClick={() => setConfirmDeleteExamId(exam.id)}
                            className="text-[var(--danger-text)] hover:bg-[var(--danger-surface)] hover:text-[var(--danger-text)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Excluir</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-border-subtle bg-surface-1 px-4 py-3">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-border-subtle text-xs font-medium text-text-muted">
                                <th scope="col" className="py-2 pr-4 font-medium">
                                  Matéria
                                </th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">
                                  Acertos
                                </th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">
                                  Erros
                                </th>
                                <th scope="col" className="px-3 py-2 text-right font-medium">
                                  Total
                                </th>
                                <th scope="col" className="py-2 pl-3 text-right font-medium">
                                  Aproveitamento
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border-subtle">
                              {exam.scores.map((score) => (
                                <tr key={score.id}>
                                  <td className="py-2 pr-4">
                                    <div className="flex items-center gap-2">
                                      <span
                                        className="h-2 w-2 shrink-0 rounded-full"
                                        style={{ backgroundColor: score.subjectColor }}
                                        aria-hidden="true"
                                      />
                                      <span className="font-medium text-text-primary">
                                        {score.subjectName}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2 text-right text-text-muted tabular-nums">
                                    {score.correctCount}
                                  </td>
                                  <td className="px-3 py-2 text-right text-text-muted tabular-nums">
                                    {score.wrongCount}
                                  </td>
                                  <td className="px-3 py-2 text-right text-text-muted tabular-nums">
                                    {score.totalQuestions}
                                  </td>
                                  <td className="py-2 pl-3 text-right font-medium tabular-nums">
                                    <span
                                      className={cn(
                                        score.accuracyPercent === null
                                          ? 'text-text-muted'
                                          : score.accuracyPercent >= 75
                                            ? 'text-[var(--success-text)]'
                                            : score.accuracyPercent >= 50
                                              ? 'text-[var(--accent-text)]'
                                              : 'text-[var(--warning-text)]'
                                      )}
                                    >
                                      {formatPercentPtBr(score.accuracyPercent, {
                                        alwaysDecimal: true
                                      })}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        </>
      )}

      {/* Manual / Edit Mock Exam Modal */}
      <MockExamModal
        open={modalState.open && currentData !== null}
        onClose={() => setModalState({ open: false })}
        mode={modalState.open ? modalState.mode : 'manual'}
        planId={activePlan.id}
        initialMockExam={modalState.open && modalState.mode === 'edit' ? modalState.mockExam : null}
        subjects={subjects}
        onSaved={(saved, mode) => {
          setActionSuccess(
            mode === 'edit'
              ? `Simulado "${saved.title}" atualizado.`
              : `Simulado "${saved.title}" registrado.`
          );
        }}
      />
    </div>
  );
}
