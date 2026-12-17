import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Clock,
  Filter,
  Flame,
  Gauge,
  History,
  Layers,
  Pencil,
  Plus,
  StickyNote,
  Target,
  Trash2,
  TrendingDown
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  Rectangle,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type BarShapeProps
} from 'recharts';
import { addDays, toLocalDateString } from '@shared/date';
import type {
  QuestionSourceFilter,
  SessionListFilter,
  StatsFilter,
  StatsPayload,
  StatsPeriod,
  StudyMode,
  StudySessionWithMeta,
  SubjectWithStats
} from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingPanel,
  Modal,
  ProgressBar,
  SubjectDot,
  cn,
  inputClassName
} from '@renderer/components/ui';
import { PageBanners } from '@renderer/components/layout/PageBanners';
import { PlanHeaderActions } from '@renderer/components/layout/PlanHeaderActions';
import { SessionModal } from '@renderer/components/timer/SessionModal';
import {
  getChartTheme,
  resolveHoursBySubjectBarColor,
  type ChartThemeTokens
} from '@renderer/utils/chart-theme';
import {
  formatDatePtBr,
  formatPercentPtBr,
  formatShortDatePtBr,
  formatStudiedDuration,
  getAccuracyBadgeVariant,
  getErrorMessage
} from '@renderer/utils/format';

type StatsSubTab = 'charts' | 'history';

type SessionModalState =
  | { open: false }
  | { open: true; mode: 'manual' }
  | { open: true; mode: 'edit'; session: StudySessionWithMeta };

interface LoadedStatsState {
  planId: number;
  stats: StatsPayload;
  sessions: StudySessionWithMeta[];
  subjects: SubjectWithStats[];
}

interface DailyChartDatum {
  date: string;
  sessionSeconds: number;
  mockExamSeconds: number;
  totalSeconds: number;
  sessionHours: number;
  mockExamHours: number;
}

interface HoursBySubjectDatum {
  axisKey: string;
  subjectId: number | null;
  name: string;
  color: string;
  seconds: number;
  hours: number;
  isMockExamBucket: boolean;
}

interface FocusDifficultySubjectDatum {
  axisKey: string;
  subjectId: number;
  name: string;
  color: string;
  avgFocus: number | null;
  avgDifficulty: number | null;
  ratedSessions: number;
}

interface FocusDifficultyTrendDatum {
  date: string;
  avgFocus: number | null;
  avgDifficulty: number | null;
}

const PERIOD_OPTIONS: readonly { value: StatsPeriod; label: string }[] = [
  { value: '7d', label: '7 dias' },
  { value: '30d', label: '30 dias' },
  { value: '90d', label: '90 dias' },
  { value: 'all', label: 'Tudo' }
];

const QUESTION_SOURCE_OPTIONS: readonly { value: QuestionSourceFilter; label: string }[] = [
  { value: 'all', label: 'Tudo' },
  { value: 'sessions', label: 'Só sessões' },
  { value: 'mock_exams', label: 'Só simulados' }
];

const MODE_LABELS: Record<StudyMode, string> = {
  stopwatch: 'Cronômetro',
  pomodoro: 'Pomodoro',
  manual: 'Manual'
};

function buildSessionListFilter(
  period: StatsPeriod,
  subjectId: number | null,
  todayDate: string
): SessionListFilter {
  const filter: SessionListFilter = {
    endDate: todayDate
  };

  if (period === '7d') {
    filter.startDate = addDays(todayDate, -6);
  } else if (period === '30d') {
    filter.startDate = addDays(todayDate, -29);
  } else if (period === '90d') {
    filter.startDate = addDays(todayDate, -89);
  }

  if (subjectId !== null) {
    filter.subjectId = subjectId;
  }

  return filter;
}

function formatHoursAxis(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) {
    return '0h';
  }
  if (hours < 1) {
    return `${Math.round(hours * 60)}m`;
  }
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded)
    ? `${rounded}h`
    : `${rounded.toFixed(1).replace('.', ',')}h`;
}

function formatRatingAverage(value: number | null): string {
  if (value === null || !Number.isFinite(value)) {
    return '—';
  }
  return `${value.toFixed(1).replace('.', ',')}/5`;
}

function getAccuracyTextClass(percent: number | null): string {
  if (percent === null) {
    return 'text-text-muted';
  }
  if (percent >= 75) {
    return 'text-[var(--success-text)]';
  }
  if (percent >= 50) {
    return 'text-[var(--accent-text)]';
  }
  return 'text-[var(--warning-text)]';
}

function truncateLabel(text: string, maxLength = 18): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength - 1)}…`;
}

function renderLegendLabel(value: string) {
  return <span className="text-xs text-text-muted">{value}</span>;
}

function renderSubjectColorBar(props: BarShapeProps) {
  const payload = props.payload as HoursBySubjectDatum | undefined;
  return (
    <Rectangle
      x={props.x}
      y={props.y}
      width={props.width}
      height={props.height}
      radius={[0, 6, 6, 0]}
      fill={payload?.color ?? props.fill}
    />
  );
}

function renderStackedSessionBar(props: BarShapeProps) {
  const payload = props.payload as DailyChartDatum | undefined;
  const hasMockExamAbove = (payload?.mockExamSeconds ?? 0) > 0;
  return (
    <Rectangle
      x={props.x}
      y={props.y}
      width={props.width}
      height={props.height}
      radius={hasMockExamAbove ? [0, 0, 0, 0] : [4, 4, 0, 0]}
      fill={props.fill}
    />
  );
}

function DailyHoursTooltip({
  active,
  payload,
  showMockSeries
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: DailyChartDatum }>;
  showMockSeries: boolean;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) {
    return null;
  }

  return (
    <div className="rounded-md border border-border-subtle bg-surface-elevated px-3 py-2 text-xs shadow-[var(--shadow-md)] tabular-nums">
      <p className="font-semibold text-text-primary">{formatDatePtBr(point.date)}</p>
      <div className="mt-1.5 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-text-muted">Sessões</span>
          <span className="font-medium text-text-primary">
            {formatStudiedDuration(point.sessionSeconds)}
          </span>
        </div>
        {(showMockSeries || point.mockExamSeconds > 0) && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-text-muted">Simulados</span>
            <span className="font-medium text-text-primary">
              {formatStudiedDuration(point.mockExamSeconds)}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-4 border-t border-border-subtle pt-1">
          <span className="font-medium text-text-muted">Total</span>
          <span className="font-semibold text-[var(--accent-text)]">
            {formatStudiedDuration(point.totalSeconds)}
          </span>
        </div>
      </div>
    </div>
  );
}

function HoursBySubjectTooltip({
  active,
  payload,
  totalSeconds
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: HoursBySubjectDatum }>;
  totalSeconds: number;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) {
    return null;
  }

  const sharePercent = totalSeconds > 0 ? (point.seconds / totalSeconds) * 100 : null;

  return (
    <div className="rounded-md border border-border-subtle bg-surface-elevated px-3 py-2 text-xs shadow-[var(--shadow-md)] tabular-nums">
      <div className="flex items-center gap-2">
        <SubjectDot color={point.color} />
        <span className="max-w-[220px] truncate font-semibold text-text-primary">
          {point.name}
        </span>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-4">
        <span className="font-medium text-text-primary">
          {formatStudiedDuration(point.seconds)}
        </span>
        {sharePercent !== null && (
          <span className="text-text-muted">{formatPercentPtBr(sharePercent)}</span>
        )}
      </div>
    </div>
  );
}

function FocusDifficultySubjectTooltip({
  active,
  payload
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: FocusDifficultySubjectDatum }>;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) {
    return null;
  }

  return (
    <div className="rounded-md border border-border-subtle bg-surface-elevated px-3 py-2 text-xs shadow-[var(--shadow-md)] tabular-nums">
      <div className="flex items-center gap-2">
        <SubjectDot color={point.color} />
        <span className="max-w-[220px] truncate font-semibold text-text-primary">
          {point.name}
        </span>
      </div>
      <div className="mt-1.5 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-text-muted">Foco médio</span>
          <span className="font-medium text-[var(--success-text)]">
            {formatRatingAverage(point.avgFocus)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-text-muted">Dificuldade média</span>
          <span className="font-medium text-[var(--highlight-text)]">
            {formatRatingAverage(point.avgDifficulty)}
          </span>
        </div>
        <p className="border-t border-border-subtle pt-1 text-xs text-text-muted">
          {point.ratedSessions} {point.ratedSessions === 1 ? 'sessão avaliada' : 'sessões avaliadas'}
        </p>
      </div>
    </div>
  );
}

function FocusDifficultyTrendTooltip({
  active,
  payload
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: FocusDifficultyTrendDatum }>;
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) {
    return null;
  }

  return (
    <div className="rounded-md border border-border-subtle bg-surface-elevated px-3 py-2 text-xs shadow-[var(--shadow-md)] tabular-nums">
      <p className="font-semibold text-text-primary">{formatDatePtBr(point.date)}</p>
      <div className="mt-1.5 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-text-muted">Foco médio</span>
          <span className="font-medium text-[var(--success-text)]">
            {formatRatingAverage(point.avgFocus)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-text-muted">Dificuldade média</span>
          <span className="font-medium text-[var(--highlight-text)]">
            {formatRatingAverage(point.avgDifficulty)}
          </span>
        </div>
      </div>
    </div>
  );
}

function StatsKpiStrip({
  totals,
  questionSource
}: {
  totals: StatsPayload['totals'];
  questionSource: QuestionSourceFilter;
}) {
  const hoursSubtitle =
    totals.mockExamSeconds > 0
      ? `Sessões: ${formatStudiedDuration(totals.sessionSeconds)} · Simulados: ${formatStudiedDuration(totals.mockExamSeconds)}`
      : `${totals.totalSessions} ${totals.totalSessions === 1 ? 'sessão registrada' : 'sessões registradas'}`;

  const sourceSuffix =
    questionSource === 'sessions'
      ? ' · Só sessões'
      : questionSource === 'mock_exams'
        ? ' · Só simulados'
        : '';

  const accuracySubtitle =
    totals.totalQuestions > 0
      ? `${totals.totalCorrect}/${totals.totalQuestions} questões${sourceSuffix}`
      : `Nenhuma questão registrada${sourceSuffix}`;

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Card padding="sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-text-muted">Horas líquidas</p>
          <Clock className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-[var(--tracking-display)] text-text-primary tabular-nums">
          {formatStudiedDuration(totals.totalSeconds)}
        </p>
        <p className="mt-1 truncate text-xs text-text-muted tabular-nums">{hoursSubtitle}</p>
      </Card>

      <Card padding="sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-text-muted">Aproveitamento em questões</p>
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-[var(--tracking-display)] text-text-primary tabular-nums">
          {formatPercentPtBr(totals.accuracyPercent)}
        </p>
        <p className="mt-1 truncate text-xs text-text-muted tabular-nums">{accuracySubtitle}</p>
      </Card>

      <Card padding="sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-text-muted">Foco médio</p>
          <Flame className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-[var(--tracking-display)] text-text-primary tabular-nums">
          {formatRatingAverage(totals.avgFocus)}
        </p>
        <p className="mt-1 text-xs text-text-muted">Escala de 1 a 5 nas sessões</p>
      </Card>

      <Card padding="sm">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-text-muted">Dificuldade média</p>
          <Gauge className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
        </div>
        <p className="mt-2 text-2xl font-semibold tracking-[var(--tracking-display)] text-text-primary tabular-nums">
          {formatRatingAverage(totals.avgDifficulty)}
        </p>
        <p className="mt-1 text-xs text-text-muted">Escala de 1 a 5 nas sessões</p>
      </Card>
    </div>
  );
}

function DailyHoursCard({
  dailyHours,
  theme
}: {
  dailyHours: StatsPayload['dailyHours'];
  theme: ChartThemeTokens;
}) {
  const chartData: DailyChartDatum[] = useMemo(
    () =>
      dailyHours.map((item) => ({
        date: item.date,
        sessionSeconds: item.sessionSeconds,
        mockExamSeconds: item.mockExamSeconds,
        totalSeconds: item.totalSeconds,
        sessionHours: Number((item.sessionSeconds / 3600).toFixed(4)),
        mockExamHours: Number((item.mockExamSeconds / 3600).toFixed(4))
      })),
    [dailyHours]
  );

  const hasData = chartData.some((item) => item.totalSeconds > 0);
  const showMockSeries = chartData.some((item) => item.mockExamSeconds > 0);

  return (
    <Card
      title={
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
          <span>Horas líquidas por dia</span>
        </div>
      }
      subtitle="Tempo líquido diário dividido entre sessões de estudo e simulados."
    >
      {!hasData ? (
        <EmptyState
          icon={<Clock className="h-5 w-5" aria-hidden="true" />}
          title="Sem horas registradas no período"
          description="Registre sessões no cronômetro, manualmente ou em simulados para visualizar a evolução diária."
        />
      ) : (
        <div className="h-72 w-full tabular-nums">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={theme.gridStroke} vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(value) => formatShortDatePtBr(String(value))}
                minTickGap={24}
                tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                axisLine={{ stroke: theme.axisLineColor }}
                tickLine={{ stroke: theme.axisLineColor }}
              />
              <YAxis
                width={44}
                tickFormatter={(value) => formatHoursAxis(Number(value))}
                tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: theme.barCursorFill }}
                content={<DailyHoursTooltip showMockSeries={showMockSeries} />}
              />
              <Legend formatter={renderLegendLabel} />
              <Bar
                dataKey="sessionHours"
                name="Sessões"
                stackId="hours"
                fill={theme.sessionBarFill}
                shape={renderStackedSessionBar}
                maxBarSize={36}
              />
              {showMockSeries && (
                <Bar
                  dataKey="mockExamHours"
                  name="Simulados"
                  stackId="hours"
                  fill={theme.mockBarFill}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

function HoursBySubjectCard({
  hoursBySubject,
  theme
}: {
  hoursBySubject: StatsPayload['hoursBySubject'];
  theme: ChartThemeTokens;
}) {
  const { chartData, totalSeconds, tickLabelsByAxisKey } = useMemo(() => {
    let total = 0;
    const labels = new Map<string, string>();
    const mapped: HoursBySubjectDatum[] = hoursBySubject.map((item) => {
      total += item.seconds;
      const axisKey = item.isMockExamBucket ? 'mock-exams' : String(item.subjectId);
      labels.set(axisKey, truncateLabel(item.name, 18));
      return {
        axisKey,
        subjectId: item.subjectId,
        name: item.name,
        color: resolveHoursBySubjectBarColor(item, theme),
        seconds: item.seconds,
        hours: Number((item.seconds / 3600).toFixed(4)),
        isMockExamBucket: item.isMockExamBucket
      };
    });
    return { chartData: mapped, totalSeconds: total, tickLabelsByAxisKey: labels };
  }, [hoursBySubject, theme]);

  const chartHeight = Math.max(240, Math.min(440, chartData.length * 40 + 40));

  return (
    <Card
      title={
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
          <span>Distribuição de horas por matéria</span>
        </div>
      }
      subtitle="Total líquido dedicado por matéria e simulados no filtro atual."
    >
      {chartData.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-5 w-5" aria-hidden="true" />}
          title="Nenhuma distribuição disponível"
          description="Ainda não há tempo líquido registrado para compor a divisão por matéria."
        />
      ) : (
        <div className="w-full tabular-nums" style={{ height: `${chartHeight}px` }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              layout="vertical"
              data={chartData}
              margin={{ top: 6, right: 20, left: 6, bottom: 6 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={theme.gridStroke} horizontal={false} />
              <XAxis
                type="number"
                tickFormatter={(value) => formatHoursAxis(Number(value))}
                tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                axisLine={{ stroke: theme.axisLineColor }}
                tickLine={{ stroke: theme.axisLineColor }}
              />
              <YAxis
                type="category"
                dataKey="axisKey"
                tickFormatter={(key) => tickLabelsByAxisKey.get(String(key)) ?? ''}
                width={140}
                tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                cursor={{ fill: theme.barCursorFill }}
                content={<HoursBySubjectTooltip totalSeconds={totalSeconds} />}
              />
              <Bar dataKey="hours" name="Horas líquidas" barSize={20} shape={renderSubjectColorBar} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

function QuestionPerformanceSection({
  questionAccuracyBySubject,
  weakestTopics,
  questionSource,
  onChangeQuestionSource
}: {
  questionAccuracyBySubject: StatsPayload['questionAccuracyBySubject'];
  weakestTopics: StatsPayload['weakestTopics'];
  questionSource: QuestionSourceFilter;
  onChangeQuestionSource: (source: QuestionSourceFilter) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Subject question accuracy */}
      <Card
        className="xl:col-span-6"
        title={
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Desempenho em questões por matéria</span>
          </div>
        }
        subtitle="Percentual de acertos e volume de questões resolvidas por disciplina."
        action={
          <div
            role="group"
            aria-label="Fonte de questões"
            className="inline-flex rounded-md border border-border-subtle bg-surface-0 p-0.5"
          >
            {QUESTION_SOURCE_OPTIONS.map((option) => {
              const active = questionSource === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeQuestionSource(option.value)}
                  className={cn(
                    'cursor-pointer rounded-sm px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
                    active
                      ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                      : 'border border-transparent text-text-muted hover:text-text-primary'
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        }
      >
        {questionAccuracyBySubject.length === 0 ? (
          <EmptyState
            icon={<Target className="h-5 w-5" aria-hidden="true" />}
            title="Nenhuma matéria encontrada"
            description="Cadastre matérias no Edital e registre questões para acompanhar o aproveitamento."
          />
        ) : (
          <div className="space-y-3">
            {questionAccuracyBySubject.map((item) => (
              <div
                key={item.subjectId}
                className="rounded-md border border-border-subtle bg-surface-0 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <SubjectDot color={item.color} />
                    <span className="truncate text-sm font-medium text-text-primary">
                      {item.name}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 tabular-nums">
                    <span className="text-xs text-text-muted">
                      {item.correct}/{item.total}
                    </span>
                    <Badge variant={getAccuracyBadgeVariant(item.accuracyPercent)} size="sm">
                      {formatPercentPtBr(item.accuracyPercent)}
                    </Badge>
                  </div>
                </div>

                <ProgressBar
                  value={item.accuracyPercent ?? 0}
                  max={100}
                  color={item.color}
                  size="sm"
                  label={`${item.name}: ${formatPercentPtBr(item.accuracyPercent)}`}
                  className="mt-2"
                />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Weakest topics table */}
      <Card
        className="xl:col-span-6"
        title={
          <div className="flex items-center gap-2">
            <TrendingDown className="h-4 w-4 text-[var(--warning-text)]" aria-hidden="true" />
            <span>Tópicos com menor aproveitamento</span>
          </div>
        }
        subtitle="Tópicos de sessões ordenados do menor para o maior percentual de acertos."
      >
        {weakestTopics.length === 0 ? (
          <EmptyState
            icon={<TrendingDown className="h-5 w-5" aria-hidden="true" />}
            title="Nenhum tópico com questões registradas"
            description="Ao salvar sessões vinculadas a um tópico com acertos ou erros, os pontos críticos aparecerão aqui."
          />
        ) : (
          <div className="max-h-[420px] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-surface-1">
                <tr className="border-b border-border-subtle text-xs font-medium text-text-muted">
                  <th scope="col" className="py-2 pr-3 font-medium">
                    Tópico
                  </th>
                  <th scope="col" className="px-2.5 py-2 font-medium">
                    Matéria
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    Acertos
                  </th>
                  <th scope="col" className="px-2.5 py-2 text-right font-medium">
                    %
                  </th>
                  <th scope="col" className="py-2 pl-2.5 text-right font-medium">
                    Dificuldade
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {weakestTopics.map((topic) => (
                  <tr
                    key={topic.topicId}
                    className="transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive"
                  >
                    <td className="max-w-[200px] py-2.5 pr-3">
                      <span className="line-clamp-2 font-medium text-text-primary">
                        {topic.topicTitle}
                      </span>
                    </td>
                    <td className="px-2.5 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <SubjectDot color={topic.subjectColor} size="sm" />
                        <span className="max-w-[130px] truncate text-text-muted">
                          {topic.subjectName}
                        </span>
                      </div>
                    </td>
                    <td className="px-2.5 py-2.5 text-right whitespace-nowrap text-text-muted tabular-nums">
                      {topic.correct}/{topic.total}
                    </td>
                    <td
                      className={cn(
                        'px-2.5 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums',
                        getAccuracyTextClass(topic.accuracyPercent)
                      )}
                    >
                      {formatPercentPtBr(topic.accuracyPercent)}
                    </td>
                    <td className="py-2.5 pl-2.5 text-right whitespace-nowrap text-text-muted tabular-nums">
                      {formatRatingAverage(topic.avgDifficulty)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function FocusAndDifficultySection({
  bySubject,
  trend,
  theme
}: {
  bySubject: StatsPayload['focusAndDifficultyBySubject'];
  trend: StatsPayload['focusAndDifficultyTrend'];
  theme: ChartThemeTokens;
}) {
  const { bySubjectData, tickLabelsByAxisKey } = useMemo(() => {
    const labels = new Map<string, string>();
    const mapped: FocusDifficultySubjectDatum[] = bySubject
      .filter((item) => item.avgFocus !== null || item.avgDifficulty !== null)
      .map((item) => {
        const axisKey = String(item.subjectId);
        labels.set(axisKey, truncateLabel(item.name, 14));
        return {
          axisKey,
          subjectId: item.subjectId,
          name: item.name,
          color: item.color,
          avgFocus: item.avgFocus,
          avgDifficulty: item.avgDifficulty,
          ratedSessions: item.ratedSessions
        };
      });
    return { bySubjectData: mapped, tickLabelsByAxisKey: labels };
  }, [bySubject]);

  const trendData: FocusDifficultyTrendDatum[] = useMemo(
    () =>
      trend.map((point) => ({
        date: point.date,
        avgFocus: point.avgFocus,
        avgDifficulty: point.avgDifficulty
      })),
    [trend]
  );

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      <Card
        className="xl:col-span-6"
        title={
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Foco e Dificuldade por matéria</span>
          </div>
        }
        subtitle="Média das avaliações (1–5) registradas nas sessões de cada matéria."
      >
        {bySubjectData.length === 0 ? (
          <EmptyState
            icon={<Gauge className="h-5 w-5" aria-hidden="true" />}
            title="Sem avaliações de foco ou dificuldade"
            description="Atribua notas de foco ou dificuldade ao registrar sessões para comparar as matérias."
          />
        ) : (
          <div className="h-72 w-full tabular-nums">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bySubjectData} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={theme.gridStroke} vertical={false} />
                <XAxis
                  dataKey="axisKey"
                  tickFormatter={(key) => tickLabelsByAxisKey.get(String(key)) ?? ''}
                  minTickGap={8}
                  tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                  axisLine={{ stroke: theme.axisLineColor }}
                  tickLine={{ stroke: theme.axisLineColor }}
                />
                <YAxis
                  domain={[0, 5]}
                  ticks={[0, 1, 2, 3, 4, 5]}
                  width={32}
                  tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: theme.barCursorFill }}
                  content={<FocusDifficultySubjectTooltip />}
                />
                <Legend formatter={renderLegendLabel} />
                <Bar
                  dataKey="avgFocus"
                  name="Foco médio"
                  fill={theme.focusColor}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={26}
                />
                <Bar
                  dataKey="avgDifficulty"
                  name="Dificuldade média"
                  fill={theme.difficultyColor}
                  radius={[4, 4, 0, 0]}
                  maxBarSize={26}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card
        className="xl:col-span-6"
        title={
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Evolução de Foco e Dificuldade</span>
          </div>
        }
        subtitle="Tendência diária das médias de foco (1–5) e dificuldade (1–5)."
      >
        {trendData.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" aria-hidden="true" />}
            title="Sem série temporal disponível"
            description="Registre notas de foco ou dificuldade em suas sessões para acompanhar a evolução ao longo dos dias."
          />
        ) : (
          <div className="h-72 w-full tabular-nums">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={theme.gridStroke} vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(value) => formatShortDatePtBr(String(value))}
                  minTickGap={24}
                  tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                  axisLine={{ stroke: theme.axisLineColor }}
                  tickLine={{ stroke: theme.axisLineColor }}
                />
                <YAxis
                  domain={[0, 5]}
                  ticks={[0, 1, 2, 3, 4, 5]}
                  width={32}
                  tick={{ fill: theme.axisTickColor, fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<FocusDifficultyTrendTooltip />} />
                <Legend formatter={renderLegendLabel} />
                <Line
                  type="monotone"
                  dataKey="avgFocus"
                  name="Foco médio"
                  stroke={theme.focusColor}
                  strokeWidth={2.25}
                  dot={{
                    r: 3.5,
                    fill: theme.focusColor,
                    strokeWidth: 2,
                    stroke: theme.dotStroke
                  }}
                  activeDot={{ r: 5.5, fill: theme.focusColor }}
                  connectNulls
                />
                <Line
                  type="monotone"
                  dataKey="avgDifficulty"
                  name="Dificuldade média"
                  stroke={theme.difficultyColor}
                  strokeWidth={2.25}
                  dot={{
                    r: 3.5,
                    fill: theme.difficultyColor,
                    strokeWidth: 2,
                    stroke: theme.dotStroke
                  }}
                  activeDot={{ r: 5.5, fill: theme.difficultyColor }}
                  connectNulls
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>
    </div>
  );
}

function formatSessionQuestionsSummary(session: StudySessionWithMeta): string {
  if (session.questionsCorrect === null && session.questionsWrong === null) {
    return '—';
  }
  const correct = session.questionsCorrect ?? 0;
  const wrong = session.questionsWrong ?? 0;
  const total = correct + wrong;
  if (total === 0 || session.accuracyPercent === null) {
    return `${correct}/${total}`;
  }
  return `${correct}/${total} · ${formatPercentPtBr(session.accuracyPercent)}`;
}

function SessionHistorySection({
  sessions,
  subjectById,
  hasActiveSubjects,
  onOpenManual,
  onEditSession,
  onDeleteSession
}: {
  sessions: StudySessionWithMeta[];
  subjectById: ReadonlyMap<number, SubjectWithStats>;
  hasActiveSubjects: boolean;
  onOpenManual: () => void;
  onEditSession: (session: StudySessionWithMeta) => void;
  onDeleteSession: (session: StudySessionWithMeta) => void;
}) {
  return (
    <Card
      title="Histórico de sessões"
      subtitle={
        <span className="tabular-nums">
          {sessions.length}{' '}
          {sessions.length === 1 ? 'sessão registrada' : 'sessões registradas'} no filtro atual
        </span>
      }
      action={
        <Button size="sm" onClick={onOpenManual} disabled={!hasActiveSubjects}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Lançar manual</span>
        </Button>
      }
    >
      {sessions.length === 0 ? (
        <EmptyState
          icon={<History className="h-5 w-5" aria-hidden="true" />}
          title="Nenhuma sessão encontrada"
          description={
            hasActiveSubjects
              ? 'Ajuste o período ou a matéria no filtro acima, ou registre manualmente uma sessão realizada.'
              : 'Cadastre ao menos uma matéria ativa no Edital antes de lançar sessões manualmente.'
          }
          action={
            hasActiveSubjects ? (
              <Button size="sm" onClick={onOpenManual}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lançar manual</span>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border-subtle text-xs font-medium text-text-muted">
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Data
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Matéria
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Tópico
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Duração
                </th>
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Modo
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Questões
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Foco
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  Dificuldade
                </th>
                <th scope="col" className="py-2.5 pl-3 text-right font-medium">
                  Ações
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {sessions.map((session) => {
                const isArchivedSubject = subjectById.get(session.subjectId)?.isArchived ?? false;

                return (
                  <tr
                    key={session.id}
                    className="transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive"
                  >
                    <td className="py-3 pr-3 whitespace-nowrap text-text-muted tabular-nums">
                      {formatDatePtBr(session.studyDate)}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <SubjectDot color={session.subjectColor} />
                        <span className="max-w-[180px] truncate font-medium text-text-primary">
                          {session.subjectName}
                        </span>
                        {isArchivedSubject && (
                          <Badge variant="neutral" size="sm">
                            Arquivada
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="max-w-[210px] px-3 py-3 text-text-muted">
                      <span className="line-clamp-2">{session.topicTitle ?? '—'}</span>
                      {session.notes !== null && (
                        <div className="mt-1 flex items-start gap-1 text-xs text-text-muted">
                          <StickyNote
                            className="mt-0.5 h-3 w-3 shrink-0 text-[var(--accent-text)]"
                            aria-hidden="true"
                          />
                          <span className="line-clamp-2 whitespace-pre-line break-words">
                            {session.notes}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-medium whitespace-nowrap text-text-primary tabular-nums">
                      {formatStudiedDuration(session.durationSeconds)}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <Badge variant="neutral" size="sm">
                        {MODE_LABELS[session.mode]}
                      </Badge>
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap text-text-muted tabular-nums">
                      {formatSessionQuestionsSummary(session)}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap text-text-muted tabular-nums">
                      {session.focusRating !== null ? `${session.focusRating}/5` : '—'}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap text-text-muted tabular-nums">
                      {session.difficultyRating !== null ? `${session.difficultyRating}/5` : '—'}
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onEditSession(session)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Editar</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onDeleteSession(session)}
                          className="text-[var(--danger-text)] hover:bg-[var(--danger-surface)] hover:text-[var(--danger-text)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Excluir</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/**
 * Deep statistics & session history page ("Estatísticas") featuring period/subject filtering,
 * KPI summary strip, Recharts visualizations, weakest topics diagnostics, and editable session history.
 */
export function StatsPage() {
  const activePlan = useAppStore((state) => state.activePlan);
  const revision = useAppStore((state) => state.revision);
  const resolvedTheme = useAppStore((state) => state.resolvedTheme);
  const bumpRevision = useAppStore((state) => state.bumpRevision);

  const planId = activePlan?.id ?? null;

  const [period, setPeriod] = useState<StatsPeriod>('30d');
  const [questionSource, setQuestionSource] = useState<QuestionSourceFilter>('all');
  const [subTab, setSubTab] = useState<StatsSubTab>('charts');
  const [subjectFilterState, setSubjectFilterState] = useState<{
    planId: number;
    subjectId: number | null;
  } | null>(null);

  const selectedSubjectId =
    planId !== null && subjectFilterState?.planId === planId
      ? subjectFilterState.subjectId
      : null;

  const [loadedState, setLoadedState] = useState<LoadedStatsState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [sessionModalState, setSessionModalState] = useState<SessionModalState>({ open: false });
  const [deleteTargetSession, setDeleteTargetSession] = useState<StudySessionWithMeta | null>(null);
  const [deleteModalError, setDeleteModalError] = useState<string | null>(null);
  const [deletingSession, setDeletingSession] = useState(false);

  const requestIdRef = useRef(0);
  const lastPlanIdRef = useRef<number | null>(null);

  const currentData = planId !== null && loadedState?.planId === planId ? loadedState : null;

  const fetchStatsData = useCallback(
    async (
      targetPlanId: number,
      filter: StatsFilter,
      showFullSpinner: boolean
    ) => {
      const requestId = ++requestIdRef.current;
      if (showFullSpinner) {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const today = toLocalDateString();
        const sessionFilter = buildSessionListFilter(
          filter.period,
          filter.subjectId ?? null,
          today
        );

        const [statsPayload, sessionList, subjectList] = await Promise.all([
          api.analytics.getStats(targetPlanId, filter),
          api.sessions.list(targetPlanId, sessionFilter),
          api.syllabus.listSubjects(targetPlanId, { includeArchived: true })
        ]);

        if (requestIdRef.current !== requestId) {
          return;
        }

        setLoadedState({
          planId: targetPlanId,
          stats: statsPayload,
          sessions: sessionList,
          subjects: subjectList
        });
      } catch (err) {
        if (requestIdRef.current === requestId) {
          setLoadError(getErrorMessage(err, 'Não foi possível carregar as estatísticas.'));
        }
      } finally {
        if (requestIdRef.current === requestId) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (planId === null) {
      return;
    }

    const isPlanSwitch = lastPlanIdRef.current !== planId;
    lastPlanIdRef.current = planId;

    if (isPlanSwitch) {
      setLoadedState(null);
      setLoadError(null);
      setActionError(null);
      setActionSuccess(null);
      setSessionModalState({ open: false });
      setDeleteTargetSession(null);
      setDeleteModalError(null);
      setDeletingSession(false);
    }

    const filter: StatsFilter = {
      period,
      subjectId: selectedSubjectId,
      questionSource
    };

    const needsFullSpinner = isPlanSwitch || loadedState?.planId !== planId;
    void fetchStatsData(planId, filter, needsFullSpinner);
  }, [planId, period, selectedSubjectId, questionSource, revision, fetchStatsData]);

  const subjects = currentData?.subjects ?? [];
  const sessions = currentData?.sessions ?? [];
  const stats = currentData?.stats ?? null;

  const sortedSubjectsForSelect = useMemo(() => {
    return [...subjects].sort((a, b) => {
      if (a.isArchived !== b.isArchived) {
        return a.isArchived ? 1 : -1;
      }
      return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt-BR');
    });
  }, [subjects]);

  const subjectById = useMemo(() => {
    const map = new Map<number, SubjectWithStats>();
    for (const subject of subjects) {
      map.set(subject.id, subject);
    }
    return map;
  }, [subjects]);

  const hasActiveSubjects = useMemo(
    () => subjects.some((subject) => !subject.isArchived),
    [subjects]
  );

  const chartTheme: ChartThemeTokens = useMemo(
    () => getChartTheme(resolvedTheme),
    [resolvedTheme]
  );

  function closeDeleteModal() {
    if (!deletingSession) {
      setDeleteTargetSession(null);
      setDeleteModalError(null);
    }
  }

  async function handleConfirmDeleteSession() {
    if (!activePlan || !deleteTargetSession || deletingSession) {
      return;
    }

    setDeletingSession(true);
    setDeleteModalError(null);
    setActionError(null);
    setActionSuccess(null);

    try {
      await api.sessions.delete(deleteTargetSession.id);
      setDeleteTargetSession(null);
      setDeleteModalError(null);
      setActionSuccess('Sessão de estudo excluída.');
      bumpRevision();
    } catch (err) {
      setDeleteModalError(getErrorMessage(err, 'Não foi possível excluir a sessão.'));
    } finally {
      setDeletingSession(false);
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
            Estatísticas
          </h1>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">
            Analise horas líquidas, desempenho por matéria, foco, dificuldade e gerencie o histórico
            de sessões.
          </p>
        </div>

        <PlanHeaderActions planName={activePlan.name} />
      </header>

      <PageBanners
        loadError={loadError}
        onRetryLoad={() => bumpRevision()}
        actionError={actionError}
        onDismissActionError={() => setActionError(null)}
        actionSuccess={actionSuccess}
        onDismissActionSuccess={() => setActionSuccess(null)}
      />

      {/* Top Filter Bar & Sub-tabs */}
      <section
        aria-label="Filtros e visualizações de estatísticas"
        className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-1 p-3.5 shadow-[var(--shadow-sm)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Period segmented pills + Subject selector */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Período"
              className="inline-flex rounded-md border border-border-subtle bg-surface-0 p-0.5"
            >
              {PERIOD_OPTIONS.map((option) => {
                const active = period === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPeriod(option.value)}
                    className={cn(
                      'cursor-pointer rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
                      active
                        ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                        : 'border border-transparent text-text-muted hover:text-text-primary'
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5">
              <Filter className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
              <label htmlFor="stats-subject-filter" className="sr-only">
                Filtrar por matéria
              </label>
              <select
                id="stats-subject-filter"
                aria-label="Filtrar por matéria"
                value={selectedSubjectId !== null ? String(selectedSubjectId) : ''}
                onChange={(event) => {
                  const raw = event.target.value;
                  setSubjectFilterState({
                    planId: activePlan.id,
                    subjectId: raw === '' ? null : Number(raw)
                  });
                }}
                className={cn(
                  inputClassName,
                  'h-8 w-auto max-w-[240px] cursor-pointer px-2.5 text-xs font-medium'
                )}
              >
                <option value="">Todas as matérias</option>
                {sortedSubjectsForSelect.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                    {subject.isArchived ? ' (arquivada)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Sub-tabs */}
          <div
            role="tablist"
            aria-label="Seções de estatísticas"
            className="inline-flex rounded-md border border-border-subtle bg-surface-0 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'charts'}
              onClick={() => setSubTab('charts')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
                subTab === 'charts'
                  ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                  : 'border border-transparent text-text-muted hover:text-text-primary'
              )}
            >
              <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Gráficos e Indicadores</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'history'}
              onClick={() => setSubTab('history')}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
                subTab === 'history'
                  ? 'border border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)] shadow-[var(--shadow-sm)]'
                  : 'border border-transparent text-text-muted hover:text-text-primary'
              )}
            >
              <History className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Histórico de Sessões</span>
              {currentData !== null && (
                <Badge
                  variant={subTab === 'history' ? 'accent' : 'neutral'}
                  size="sm"
                  className="tabular-nums"
                >
                  {sessions.length}
                </Badge>
              )}
            </button>
          </div>
        </div>
      </section>

      {showInitialLoading ? (
        <LoadingPanel label="Carregando estatísticas..." />
      ) : currentData === null || stats === null ? null : subTab === 'charts' ? (
        <div className="space-y-6">
          <StatsKpiStrip totals={stats.totals} questionSource={questionSource} />

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="xl:col-span-7">
              <DailyHoursCard dailyHours={stats.dailyHours} theme={chartTheme} />
            </div>
            <div className="xl:col-span-5">
              <HoursBySubjectCard hoursBySubject={stats.hoursBySubject} theme={chartTheme} />
            </div>
          </div>

          <QuestionPerformanceSection
            questionAccuracyBySubject={stats.questionAccuracyBySubject}
            weakestTopics={stats.weakestTopics}
            questionSource={questionSource}
            onChangeQuestionSource={setQuestionSource}
          />

          <FocusAndDifficultySection
            bySubject={stats.focusAndDifficultyBySubject}
            trend={stats.focusAndDifficultyTrend}
            theme={chartTheme}
          />
        </div>
      ) : (
        <SessionHistorySection
          sessions={sessions}
          subjectById={subjectById}
          hasActiveSubjects={hasActiveSubjects}
          onOpenManual={() => {
            setActionError(null);
            setActionSuccess(null);
            setSessionModalState({ open: true, mode: 'manual' });
          }}
          onEditSession={(session) => {
            setActionError(null);
            setActionSuccess(null);
            setSessionModalState({ open: true, mode: 'edit', session });
          }}
          onDeleteSession={(session) => {
            setActionError(null);
            setActionSuccess(null);
            setDeleteModalError(null);
            setDeleteTargetSession(session);
          }}
        />
      )}

      {/* Manual / Edit Session Modal */}
      <SessionModal
        open={sessionModalState.open && currentData !== null}
        onClose={() => setSessionModalState({ open: false })}
        mode={sessionModalState.open ? sessionModalState.mode : 'manual'}
        planId={activePlan.id}
        initialSession={
          sessionModalState.open && sessionModalState.mode === 'edit'
            ? sessionModalState.session
            : null
        }
        subjects={subjects}
        onSaved={(saved, mode) => {
          setActionSuccess(
            mode === 'edit'
              ? `Sessão de ${saved.subjectName} atualizada.`
              : `Sessão de ${saved.subjectName} registrada para ${formatDatePtBr(saved.studyDate)}.`
          );
        }}
      />

      {/* Delete Session Confirmation Modal */}
      <Modal
        open={deleteTargetSession !== null && currentData !== null}
        onClose={closeDeleteModal}
        title="Excluir sessão de estudo?"
        subtitle={
          deleteTargetSession
            ? `${deleteTargetSession.subjectName} · ${formatDatePtBr(deleteTargetSession.studyDate)}`
            : undefined
        }
        size="sm"
        closeOnBackdrop={!deletingSession}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deletingSession}
              onClick={closeDeleteModal}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deletingSession}
              onClick={() => void handleConfirmDeleteSession()}
            >
              Excluir sessão
            </Button>
          </>
        }
      >
        {deleteTargetSession && (
          <div className="space-y-3 text-xs leading-relaxed text-text-muted">
            {deleteModalError !== null && (
              <AlertBanner variant="danger">{deleteModalError}</AlertBanner>
            )}
            <p className="max-w-prose">
              Você está prestes a remover a sessão de{' '}
              <strong className="font-semibold text-text-primary tabular-nums">
                {formatStudiedDuration(deleteTargetSession.durationSeconds)}
              </strong>
              {deleteTargetSession.topicTitle ? (
                <>
                  {' '}
                  no tópico{' '}
                  <strong className="font-semibold text-text-primary">
                    {deleteTargetSession.topicTitle}
                  </strong>
                </>
              ) : null}
              .
            </p>
            <p className="max-w-prose text-text-muted">
              As estatísticas, as metas diária e semanal e o progresso do ciclo serão recalculados.
              Se esta sessão concluiu uma revisão agendada, a revisão voltará para pendente.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
