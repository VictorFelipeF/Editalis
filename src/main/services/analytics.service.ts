import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { addDays, diffDays, enumerateDateRange, getWeekBounds } from '@shared/date';
import type {
  ExamCountdownStatus,
  ExamPaceSummary,
  HeatmapCell,
  PaceStatus,
  QuestionSourceFilter,
  StatsFilter,
  StatsPayload,
  StatsPeriod,
  TodaySummary
} from '@shared/types';
import { DomainError } from './errors';
import { getPlanById } from './plans.service';
import { computeAccuracyPercent, requireSubjectInPlan, resolveTodayDate } from './service-helpers';

const HEATMAP_WEEKS = 20;
const PACE_WINDOW_DAYS = 14;
const PACE_ON_TRACK_MIN_PERCENT = 85;
const PACE_ON_TARGET_MIN_PERCENT = 100;
const HEATMAP_LEVEL_2_MIN_SECONDS = 3600;
const HEATMAP_LEVEL_3_MIN_SECONDS = 7200;
const HEATMAP_LEVEL_4_MIN_SECONDS = 14400;
const MOCK_EXAM_BUCKET_NAME = 'Simulados';
const MOCK_EXAM_BUCKET_COLOR = '#6366F1';

const VALID_PERIODS = new Set<StatsPeriod>(['7d', '30d', '90d', 'all']);
const VALID_QUESTION_SOURCES = new Set<QuestionSourceFilter>(['all', 'sessions', 'mock_exams']);

interface DailyDurationRow {
  date: string;
  seconds: number;
}

interface SessionTotalsRow {
  session_seconds: number;
  total_sessions: number;
  questions_correct: number;
  questions_wrong: number;
  avg_focus: number | null;
  avg_difficulty: number | null;
}

interface MockTotalsRow {
  mock_exam_seconds: number;
  total_mock_exams: number;
}

interface QuestionTotalsRow {
  questions_correct: number;
  questions_wrong: number;
}

interface SubjectRow {
  id: number;
  name: string;
  color: string;
  sort_order: number;
  is_archived: number;
}

interface HoursBySubjectRow {
  subject_id: number;
  name: string;
  color: string;
  seconds: number;
}

interface SubjectQuestionAggregateRow {
  subject_id: number;
  questions_correct: number;
  questions_wrong: number;
}

interface WeakestTopicRow {
  topic_id: number;
  topic_title: string;
  subject_id: number;
  subject_name: string;
  subject_color: string;
  correct: number;
  wrong: number;
  avg_difficulty: number | null;
}

interface FocusDifficultyBySubjectRow {
  subject_id: number;
  name: string;
  color: string;
  avg_focus: number | null;
  avg_difficulty: number | null;
  rated_sessions: number;
}

interface FocusDifficultyTrendRow {
  date: string;
  avg_focus: number | null;
  avg_difficulty: number | null;
}

interface MockExamEvolutionRow {
  mock_exam_id: number;
  title: string;
  exam_date: string;
  total_correct: number;
  total_wrong: number;
  subject_correct: number;
  subject_wrong: number;
}

interface WhereClause {
  sql: string;
  params: SQLInputValue[];
}

interface NormalizedStatsFilter {
  period: StatsPeriod;
  subjectId: number | null;
  questionSource: QuestionSourceFilter;
}

interface StatsQueryContext {
  planId: number;
  todayDate: string;
  startDate: string | null;
  filter: NormalizedStatsFilter;
  sessionWhere: WhereClause;
  mockWhere: WhereClause;
  mockQuestionWhere: WhereClause;
}

function roundOneDecimal(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  return Math.round(value * 10) / 10;
}

function computeGoalPercent(studiedSeconds: number, goalMinutes: number): number {
  const goalSeconds = goalMinutes * 60;
  if (goalSeconds <= 0 || studiedSeconds <= 0) {
    return 0;
  }
  return Math.round((studiedSeconds / goalSeconds) * 1000) / 10;
}

function computeHeatmapLevel(totalSeconds: number): 0 | 1 | 2 | 3 | 4 {
  if (totalSeconds <= 0) {
    return 0;
  }
  if (totalSeconds < HEATMAP_LEVEL_2_MIN_SECONDS) {
    return 1;
  }
  if (totalSeconds < HEATMAP_LEVEL_3_MIN_SECONDS) {
    return 2;
  }
  if (totalSeconds < HEATMAP_LEVEL_4_MIN_SECONDS) {
    return 3;
  }
  return 4;
}

function computeStreak(
  activeDates: ReadonlySet<string>,
  todayDate: string
): { currentDays: number; bestDays: number } {
  if (activeDates.size === 0) {
    return { currentDays: 0, bestDays: 0 };
  }

  const yesterday = addDays(todayDate, -1);
  let cursor: string | null = activeDates.has(todayDate)
    ? todayDate
    : activeDates.has(yesterday)
      ? yesterday
      : null;

  let currentDays = 0;
  while (cursor !== null && activeDates.has(cursor)) {
    currentDays += 1;
    cursor = addDays(cursor, -1);
  }

  const sortedDates = Array.from(activeDates).sort();
  let bestDays = 0;
  let run = 0;
  for (let i = 0; i < sortedDates.length; i++) {
    run = i === 0 || diffDays(sortedDates[i - 1], sortedDates[i]) !== 1 ? 1 : run + 1;
    if (run > bestDays) {
      bestDays = run;
    }
  }

  return { currentDays, bestDays };
}

function buildSessionWhere(opts: {
  planId: number | null;
  startDate: string | null;
  endDate: string;
  subjectId: number | null;
}): WhereClause {
  const conditions: string[] = [];
  const params: SQLInputValue[] = [];

  if (opts.planId !== null) {
    conditions.push('ss.plan_id = ?');
    params.push(opts.planId);
  }
  conditions.push('ss.study_date <= ?');
  params.push(opts.endDate);

  if (opts.startDate !== null) {
    conditions.push('ss.study_date >= ?');
    params.push(opts.startDate);
  }
  if (opts.subjectId !== null) {
    conditions.push('ss.subject_id = ?');
    params.push(opts.subjectId);
  }

  return { sql: conditions.join(' AND '), params };
}

function buildMockExamWhere(opts: {
  planId: number | null;
  startDate: string | null;
  endDate: string;
}): WhereClause {
  const conditions: string[] = [];
  const params: SQLInputValue[] = [];

  if (opts.planId !== null) {
    conditions.push('me.plan_id = ?');
    params.push(opts.planId);
  }
  conditions.push('me.exam_date <= ?');
  params.push(opts.endDate);

  if (opts.startDate !== null) {
    conditions.push('me.exam_date >= ?');
    params.push(opts.startDate);
  }

  return { sql: conditions.join(' AND '), params };
}

function queryDailyDurationMap(
  db: DatabaseSync,
  source: 'study_sessions' | 'mock_exams',
  where: WhereClause
): Map<string, number> {
  const sql =
    source === 'study_sessions'
      ? `SELECT ss.study_date AS date, COALESCE(SUM(ss.duration_seconds), 0) AS seconds
         FROM study_sessions ss
         WHERE ${where.sql}
         GROUP BY ss.study_date`
      : `SELECT me.exam_date AS date, COALESCE(SUM(me.duration_seconds), 0) AS seconds
         FROM mock_exams me
         WHERE ${where.sql}
         GROUP BY me.exam_date`;

  const rows = db.prepare(sql).all(...where.params) as unknown as DailyDurationRow[];
  const result = new Map<string, number>();
  for (const row of rows) {
    const seconds = Number(row.seconds);
    if (seconds > 0) {
      result.set(String(row.date), seconds);
    }
  }
  return result;
}

function normalizeStatsFilter(filter: StatsFilter): NormalizedStatsFilter {
  if (!filter || typeof filter !== 'object') {
    throw new DomainError('VALIDATION', 'Filtro de estatísticas inválido.');
  }
  if (!VALID_PERIODS.has(filter.period)) {
    throw new DomainError('VALIDATION', 'Período de estatísticas inválido.');
  }
  const questionSource: QuestionSourceFilter = filter.questionSource ?? 'all';
  if (!VALID_QUESTION_SOURCES.has(questionSource)) {
    throw new DomainError('VALIDATION', 'Fonte de questões inválida.');
  }
  return {
    period: filter.period,
    subjectId: filter.subjectId ?? null,
    questionSource
  };
}

function resolvePeriodStartDate(period: StatsPeriod, todayDate: string): string | null {
  switch (period) {
    case '7d':
      return addDays(todayDate, -6);
    case '30d':
      return addDays(todayDate, -29);
    case '90d':
      return addDays(todayDate, -89);
    case 'all':
      return null;
  }
}

function buildStatsContext(
  db: DatabaseSync,
  planId: number,
  filter: StatsFilter,
  todayDate?: string
): StatsQueryContext {
  getPlanById(db, planId);
  const resolvedToday = resolveTodayDate(todayDate);
  const normalized = normalizeStatsFilter(filter);

  if (normalized.subjectId !== null) {
    requireSubjectInPlan(db, normalized.subjectId, planId, { allowArchived: true });
  }

  const startDate = resolvePeriodStartDate(normalized.period, resolvedToday);
  const sessionWhere = buildSessionWhere({
    planId,
    startDate,
    endDate: resolvedToday,
    subjectId: normalized.subjectId
  });
  const mockWhere = buildMockExamWhere({
    planId,
    startDate,
    endDate: resolvedToday
  });

  const mockQuestionConditions = [mockWhere.sql];
  const mockQuestionParams: SQLInputValue[] = [...mockWhere.params];
  if (normalized.subjectId !== null) {
    mockQuestionConditions.push('mes.subject_id = ?');
    mockQuestionParams.push(normalized.subjectId);
  }

  return {
    planId,
    todayDate: resolvedToday,
    startDate,
    filter: normalized,
    sessionWhere,
    mockWhere,
    mockQuestionWhere: {
      sql: mockQuestionConditions.join(' AND '),
      params: mockQuestionParams
    }
  };
}

function resolveEarliestDate(
  sessionByDate: ReadonlyMap<string, number>,
  mockByDate: ReadonlyMap<string, number>
): string | null {
  let earliest: string | null = null;
  for (const date of [...sessionByDate.keys(), ...mockByDate.keys()]) {
    if (earliest === null || date < earliest) {
      earliest = date;
    }
  }
  return earliest;
}

function buildDailyHours(db: DatabaseSync, ctx: StatsQueryContext): StatsPayload['dailyHours'] {
  const sessionByDate = queryDailyDurationMap(db, 'study_sessions', ctx.sessionWhere);
  const mockByDate =
    ctx.filter.subjectId === null
      ? queryDailyDurationMap(db, 'mock_exams', ctx.mockWhere)
      : new Map<string, number>();

  const effectiveStart =
    ctx.startDate !== null ? ctx.startDate : resolveEarliestDate(sessionByDate, mockByDate);

  if (effectiveStart === null) {
    return [];
  }

  return enumerateDateRange(effectiveStart, ctx.todayDate).map((date) => {
    const sessionSeconds = sessionByDate.get(date) ?? 0;
    const mockExamSeconds = mockByDate.get(date) ?? 0;
    return {
      date,
      sessionSeconds,
      mockExamSeconds,
      totalSeconds: sessionSeconds + mockExamSeconds
    };
  });
}

function queryStatsTotals(db: DatabaseSync, ctx: StatsQueryContext): StatsPayload['totals'] {
  const sessionRow = db
    .prepare(
      `SELECT
        COALESCE(SUM(ss.duration_seconds), 0) AS session_seconds,
        COUNT(*) AS total_sessions,
        COALESCE(SUM(COALESCE(ss.questions_correct, 0)), 0) AS questions_correct,
        COALESCE(SUM(COALESCE(ss.questions_wrong, 0)), 0) AS questions_wrong,
        AVG(ss.focus_rating) AS avg_focus,
        AVG(ss.difficulty_rating) AS avg_difficulty
       FROM study_sessions ss
       WHERE ${ctx.sessionWhere.sql}`
    )
    .get(...ctx.sessionWhere.params) as unknown as SessionTotalsRow;

  const sessionSeconds = Number(sessionRow.session_seconds);
  const totalSessions = Number(sessionRow.total_sessions);

  let mockExamSeconds = 0;
  let totalMockExams = 0;
  if (ctx.filter.subjectId === null) {
    const mockRow = db
      .prepare(
        `SELECT
          COALESCE(SUM(me.duration_seconds), 0) AS mock_exam_seconds,
          COUNT(*) AS total_mock_exams
         FROM mock_exams me
         WHERE ${ctx.mockWhere.sql}`
      )
      .get(...ctx.mockWhere.params) as unknown as MockTotalsRow;
    mockExamSeconds = Number(mockRow.mock_exam_seconds);
    totalMockExams = Number(mockRow.total_mock_exams);
  }

  const mockQuestionsRow = db
    .prepare(
      `SELECT
        COALESCE(SUM(mes.correct_count), 0) AS questions_correct,
        COALESCE(SUM(mes.wrong_count), 0) AS questions_wrong
       FROM mock_exam_scores mes
       INNER JOIN mock_exams me ON me.id = mes.mock_exam_id
       WHERE ${ctx.mockQuestionWhere.sql}`
    )
    .get(...ctx.mockQuestionWhere.params) as unknown as QuestionTotalsRow;

  const includeSessions = ctx.filter.questionSource !== 'mock_exams';
  const includeMockExams = ctx.filter.questionSource !== 'sessions';

  const totalCorrect =
    (includeSessions ? Number(sessionRow.questions_correct) : 0) +
    (includeMockExams ? Number(mockQuestionsRow.questions_correct) : 0);
  const totalWrong =
    (includeSessions ? Number(sessionRow.questions_wrong) : 0) +
    (includeMockExams ? Number(mockQuestionsRow.questions_wrong) : 0);
  const totalQuestions = totalCorrect + totalWrong;

  return {
    totalSeconds: sessionSeconds + mockExamSeconds,
    sessionSeconds,
    mockExamSeconds,
    totalSessions,
    totalMockExams,
    totalQuestions,
    totalCorrect,
    accuracyPercent: computeAccuracyPercent(totalCorrect, totalQuestions),
    avgFocus: roundOneDecimal(sessionRow.avg_focus === null ? null : Number(sessionRow.avg_focus)),
    avgDifficulty: roundOneDecimal(
      sessionRow.avg_difficulty === null ? null : Number(sessionRow.avg_difficulty)
    )
  };
}

function queryHoursBySubject(
  db: DatabaseSync,
  ctx: StatsQueryContext,
  mockExamSeconds: number
): StatsPayload['hoursBySubject'] {
  const rows = db
    .prepare(
      `SELECT
        s.id AS subject_id,
        s.name,
        s.color,
        COALESCE(SUM(ss.duration_seconds), 0) AS seconds
       FROM study_sessions ss
       INNER JOIN subjects s ON s.id = ss.subject_id
       WHERE ${ctx.sessionWhere.sql}
       GROUP BY s.id, s.name, s.color
       HAVING seconds > 0
       ORDER BY seconds DESC, s.sort_order ASC, s.id ASC`
    )
    .all(...ctx.sessionWhere.params) as unknown as HoursBySubjectRow[];

  const result: StatsPayload['hoursBySubject'] = rows.map((row) => ({
    subjectId: Number(row.subject_id),
    name: String(row.name),
    color: String(row.color),
    seconds: Number(row.seconds),
    isMockExamBucket: false
  }));

  if (ctx.filter.subjectId === null && mockExamSeconds > 0) {
    result.push({
      subjectId: null,
      name: MOCK_EXAM_BUCKET_NAME,
      color: MOCK_EXAM_BUCKET_COLOR,
      seconds: mockExamSeconds,
      isMockExamBucket: true
    });
    result.sort((a, b) => {
      if (b.seconds !== a.seconds) {
        return b.seconds - a.seconds;
      }
      return Number(a.isMockExamBucket) - Number(b.isMockExamBucket);
    });
  }

  return result;
}

function mapAggregatedQuestionsBySubject(
  rows: SubjectQuestionAggregateRow[]
): Map<number, { correct: number; wrong: number }> {
  const result = new Map<number, { correct: number; wrong: number }>();
  for (const row of rows) {
    result.set(Number(row.subject_id), {
      correct: Number(row.questions_correct),
      wrong: Number(row.questions_wrong)
    });
  }
  return result;
}

function queryQuestionAccuracyBySubject(
  db: DatabaseSync,
  ctx: StatsQueryContext
): StatsPayload['questionAccuracyBySubject'] {
  const sessionBySubject = mapAggregatedQuestionsBySubject(
    db
      .prepare(
        `SELECT
          ss.subject_id,
          COALESCE(SUM(COALESCE(ss.questions_correct, 0)), 0) AS questions_correct,
          COALESCE(SUM(COALESCE(ss.questions_wrong, 0)), 0) AS questions_wrong
         FROM study_sessions ss
         WHERE ${ctx.sessionWhere.sql}
         GROUP BY ss.subject_id`
      )
      .all(...ctx.sessionWhere.params) as unknown as SubjectQuestionAggregateRow[]
  );

  const mockBySubject = mapAggregatedQuestionsBySubject(
    db
      .prepare(
        `SELECT
          mes.subject_id,
          COALESCE(SUM(mes.correct_count), 0) AS questions_correct,
          COALESCE(SUM(mes.wrong_count), 0) AS questions_wrong
         FROM mock_exam_scores mes
         INNER JOIN mock_exams me ON me.id = mes.mock_exam_id
         WHERE ${ctx.mockQuestionWhere.sql}
         GROUP BY mes.subject_id`
      )
      .all(...ctx.mockQuestionWhere.params) as unknown as SubjectQuestionAggregateRow[]
  );

  const activeSubjectIds = new Set<number>([
    ...sessionBySubject.keys(),
    ...mockBySubject.keys()
  ]);

  const subjectSql =
    ctx.filter.subjectId !== null
      ? `SELECT id, name, color, sort_order, is_archived
         FROM subjects
         WHERE plan_id = ? AND id = ?`
      : `SELECT id, name, color, sort_order, is_archived
         FROM subjects
         WHERE plan_id = ?
         ORDER BY sort_order ASC, id ASC`;
  const subjectParams: SQLInputValue[] =
    ctx.filter.subjectId !== null ? [ctx.planId, ctx.filter.subjectId] : [ctx.planId];

  const subjects = db.prepare(subjectSql).all(...subjectParams) as unknown as SubjectRow[];
  const includeSessions = ctx.filter.questionSource !== 'mock_exams';
  const includeMockExams = ctx.filter.questionSource !== 'sessions';

  return subjects
    .filter((subject) => {
      const id = Number(subject.id);
      return (
        ctx.filter.subjectId !== null ||
        Number(subject.is_archived) === 0 ||
        activeSubjectIds.has(id)
      );
    })
    .map((subject) => {
      const subjectId = Number(subject.id);
      const sess = sessionBySubject.get(subjectId) ?? { correct: 0, wrong: 0 };
      const mock = mockBySubject.get(subjectId) ?? { correct: 0, wrong: 0 };
      const correct = (includeSessions ? sess.correct : 0) + (includeMockExams ? mock.correct : 0);
      const wrong = (includeSessions ? sess.wrong : 0) + (includeMockExams ? mock.wrong : 0);
      const total = correct + wrong;
      return {
        subjectId,
        name: String(subject.name),
        color: String(subject.color),
        correct,
        wrong,
        total,
        accuracyPercent: computeAccuracyPercent(correct, total)
      };
    });
}

function queryWeakestTopics(
  db: DatabaseSync,
  ctx: StatsQueryContext
): StatsPayload['weakestTopics'] {
  const rows = db
    .prepare(
      `SELECT
        tp.id AS topic_id,
        tp.title AS topic_title,
        s.id AS subject_id,
        s.name AS subject_name,
        s.color AS subject_color,
        COALESCE(SUM(COALESCE(ss.questions_correct, 0)), 0) AS correct,
        COALESCE(SUM(COALESCE(ss.questions_wrong, 0)), 0) AS wrong,
        AVG(ss.difficulty_rating) AS avg_difficulty
       FROM study_sessions ss
       INNER JOIN topics tp ON tp.id = ss.topic_id
       INNER JOIN subjects s ON s.id = ss.subject_id
       WHERE ss.topic_id IS NOT NULL AND ${ctx.sessionWhere.sql}
       GROUP BY tp.id, tp.title, s.id, s.name, s.color
       HAVING (correct + wrong) > 0`
    )
    .all(...ctx.sessionWhere.params) as unknown as WeakestTopicRow[];

  return rows
    .map((row) => {
      const correct = Number(row.correct);
      const wrong = Number(row.wrong);
      const total = correct + wrong;
      return {
        topicId: Number(row.topic_id),
        topicTitle: String(row.topic_title),
        subjectId: Number(row.subject_id),
        subjectName: String(row.subject_name),
        subjectColor: String(row.subject_color),
        correct,
        wrong,
        total,
        accuracyPercent: computeAccuracyPercent(correct, total) ?? 0,
        avgDifficulty: roundOneDecimal(
          row.avg_difficulty === null ? null : Number(row.avg_difficulty)
        )
      };
    })
    .sort((a, b) => {
      if (a.accuracyPercent !== b.accuracyPercent) {
        return a.accuracyPercent - b.accuracyPercent;
      }
      if (b.total !== a.total) {
        return b.total - a.total;
      }
      return a.topicId - b.topicId;
    });
}

function queryFocusAndDifficulty(
  db: DatabaseSync,
  ctx: StatsQueryContext
): Pick<StatsPayload, 'focusAndDifficultyBySubject' | 'focusAndDifficultyTrend'> {
  const bySubjectRows = db
    .prepare(
      `SELECT
        s.id AS subject_id,
        s.name,
        s.color,
        AVG(ss.focus_rating) AS avg_focus,
        AVG(ss.difficulty_rating) AS avg_difficulty,
        COUNT(CASE WHEN ss.focus_rating IS NOT NULL OR ss.difficulty_rating IS NOT NULL THEN 1 END) AS rated_sessions
       FROM study_sessions ss
       INNER JOIN subjects s ON s.id = ss.subject_id
       WHERE ${ctx.sessionWhere.sql}
       GROUP BY s.id, s.name, s.color
       ORDER BY s.sort_order ASC, s.id ASC`
    )
    .all(...ctx.sessionWhere.params) as unknown as FocusDifficultyBySubjectRow[];

  const trendRows = db
    .prepare(
      `SELECT
        ss.study_date AS date,
        AVG(ss.focus_rating) AS avg_focus,
        AVG(ss.difficulty_rating) AS avg_difficulty
       FROM study_sessions ss
       WHERE ${ctx.sessionWhere.sql}
         AND (ss.focus_rating IS NOT NULL OR ss.difficulty_rating IS NOT NULL)
       GROUP BY ss.study_date
       ORDER BY ss.study_date ASC`
    )
    .all(...ctx.sessionWhere.params) as unknown as FocusDifficultyTrendRow[];

  return {
    focusAndDifficultyBySubject: bySubjectRows.map((row) => ({
      subjectId: Number(row.subject_id),
      name: String(row.name),
      color: String(row.color),
      avgFocus: roundOneDecimal(row.avg_focus === null ? null : Number(row.avg_focus)),
      avgDifficulty: roundOneDecimal(
        row.avg_difficulty === null ? null : Number(row.avg_difficulty)
      ),
      ratedSessions: Number(row.rated_sessions)
    })),
    focusAndDifficultyTrend: trendRows.map((row) => ({
      date: String(row.date),
      avgFocus: roundOneDecimal(row.avg_focus === null ? null : Number(row.avg_focus)),
      avgDifficulty: roundOneDecimal(
        row.avg_difficulty === null ? null : Number(row.avg_difficulty)
      )
    }))
  };
}

function queryMockExamEvolution(
  db: DatabaseSync,
  ctx: StatsQueryContext
): StatsPayload['mockExamEvolution'] {
  const targetSubjectId = ctx.filter.subjectId ?? -1;
  const rows = db
    .prepare(
      `SELECT
        me.id AS mock_exam_id,
        me.title,
        me.exam_date,
        COALESCE(SUM(mes.correct_count), 0) AS total_correct,
        COALESCE(SUM(mes.wrong_count), 0) AS total_wrong,
        COALESCE(SUM(CASE WHEN mes.subject_id = ? THEN mes.correct_count ELSE 0 END), 0) AS subject_correct,
        COALESCE(SUM(CASE WHEN mes.subject_id = ? THEN mes.wrong_count ELSE 0 END), 0) AS subject_wrong
       FROM mock_exams me
       LEFT JOIN mock_exam_scores mes ON mes.mock_exam_id = me.id
       WHERE ${ctx.mockWhere.sql}
       GROUP BY me.id, me.title, me.exam_date
       ORDER BY me.exam_date ASC, me.id ASC`
    )
    .all(
      targetSubjectId,
      targetSubjectId,
      ...ctx.mockWhere.params
    ) as unknown as MockExamEvolutionRow[];

  return rows.map((row) => {
    const overallCorrect = Number(row.total_correct);
    const overallTotal = overallCorrect + Number(row.total_wrong);
    const subjCorrect = Number(row.subject_correct);
    const subjTotal = subjCorrect + Number(row.subject_wrong);

    return {
      mockExamId: Number(row.mock_exam_id),
      title: String(row.title),
      examDate: String(row.exam_date),
      overallPercent: computeAccuracyPercent(overallCorrect, overallTotal) ?? 0,
      subjectPercent:
        ctx.filter.subjectId === null ? null : computeAccuracyPercent(subjCorrect, subjTotal)
    };
  });
}

function computeExamPace(
  examDate: string,
  resolvedToday: string,
  studiedSeconds14d: number,
  weeklyGoalMinutes: number
): ExamPaceSummary {
  const daysRemaining = diffDays(resolvedToday, examDate);
  const examStatus: ExamCountdownStatus =
    daysRemaining > 0 ? 'upcoming' : daysRemaining === 0 ? 'today' : 'past';
  const avgWeeklySeconds14d = Math.round(studiedSeconds14d / 2);
  const pacePercent = computeGoalPercent(avgWeeklySeconds14d, weeklyGoalMinutes);
  const paceStatus: PaceStatus =
    studiedSeconds14d <= 0
      ? 'no_data'
      : pacePercent >= PACE_ON_TARGET_MIN_PERCENT
        ? 'on_target'
        : pacePercent >= PACE_ON_TRACK_MIN_PERCENT
          ? 'on_track'
          : 'behind';

  return {
    examDate,
    daysRemaining,
    examStatus,
    windowDays: PACE_WINDOW_DAYS,
    studiedSeconds14d,
    avgWeeklySeconds14d,
    weeklyGoalMinutes,
    pacePercent,
    paceStatus
  };
}

/**
 * Computes Today cockpit metrics: plan-scoped daily/weekly goal progress and optional 14-day exam pace
 * (sessions + mock exams), plus global active/best daily streaks and a 20-week Monday-aligned heatmap across all plans.
 */
export function getTodaySummary(
  db: DatabaseSync,
  planId: number,
  todayDate?: string
): TodaySummary {
  const plan = getPlanById(db, planId);
  const resolvedToday = resolveTodayDate(todayDate);
  const weekBounds = getWeekBounds(resolvedToday);
  const paceStart = addDays(resolvedToday, -(PACE_WINDOW_DAYS - 1));
  const planQueryStart = weekBounds.start < paceStart ? weekBounds.start : paceStart;
  const heatmapStart = addDays(weekBounds.start, -(HEATMAP_WEEKS - 1) * 7);

  const planSessionByDate = queryDailyDurationMap(
    db,
    'study_sessions',
    buildSessionWhere({
      planId,
      startDate: planQueryStart,
      endDate: resolvedToday,
      subjectId: null
    })
  );
  const planMockByDate = queryDailyDurationMap(
    db,
    'mock_exams',
    buildMockExamWhere({ planId, startDate: planQueryStart, endDate: resolvedToday })
  );

  const globalSessionByDate = queryDailyDurationMap(
    db,
    'study_sessions',
    buildSessionWhere({ planId: null, startDate: null, endDate: resolvedToday, subjectId: null })
  );
  const globalMockByDate = queryDailyDurationMap(
    db,
    'mock_exams',
    buildMockExamWhere({ planId: null, startDate: null, endDate: resolvedToday })
  );

  const activeDates = new Set<string>([
    ...globalSessionByDate.keys(),
    ...globalMockByDate.keys()
  ]);

  const dailySessionSeconds = planSessionByDate.get(resolvedToday) ?? 0;
  const dailyMockExamSeconds = planMockByDate.get(resolvedToday) ?? 0;
  const dailyStudiedSeconds = dailySessionSeconds + dailyMockExamSeconds;

  let weeklySessionSeconds = 0;
  let weeklyMockExamSeconds = 0;
  for (const date of enumerateDateRange(weekBounds.start, resolvedToday)) {
    weeklySessionSeconds += planSessionByDate.get(date) ?? 0;
    weeklyMockExamSeconds += planMockByDate.get(date) ?? 0;
  }
  const weeklyStudiedSeconds = weeklySessionSeconds + weeklyMockExamSeconds;

  let examPace: ExamPaceSummary | null = null;
  if (plan.examDate !== null) {
    let studiedSeconds14d = 0;
    for (const date of enumerateDateRange(paceStart, resolvedToday)) {
      studiedSeconds14d += (planSessionByDate.get(date) ?? 0) + (planMockByDate.get(date) ?? 0);
    }
    examPace = computeExamPace(
      plan.examDate,
      resolvedToday,
      studiedSeconds14d,
      plan.weeklyGoalMinutes
    );
  }

  const heatmap: HeatmapCell[] = enumerateDateRange(heatmapStart, weekBounds.end).map((date) => {
    const totalSeconds =
      (globalSessionByDate.get(date) ?? 0) + (globalMockByDate.get(date) ?? 0);
    return {
      date,
      totalSeconds,
      level: computeHeatmapLevel(totalSeconds)
    };
  });

  return {
    daily: {
      studiedSeconds: dailyStudiedSeconds,
      sessionSeconds: dailySessionSeconds,
      mockExamSeconds: dailyMockExamSeconds,
      goalMinutes: plan.dailyGoalMinutes,
      percent: computeGoalPercent(dailyStudiedSeconds, plan.dailyGoalMinutes)
    },
    weekly: {
      startDate: weekBounds.start,
      endDate: weekBounds.end,
      studiedSeconds: weeklyStudiedSeconds,
      sessionSeconds: weeklySessionSeconds,
      mockExamSeconds: weeklyMockExamSeconds,
      goalMinutes: plan.weeklyGoalMinutes,
      percent: computeGoalPercent(weeklyStudiedSeconds, plan.weeklyGoalMinutes)
    },
    streak: computeStreak(activeDates, resolvedToday),
    examPace,
    heatmap
  };
}

/**
 * Aggregates deep Statistics charts and indicators for a plan over a period,
 * optional subject filter, and question source (`all` | `sessions` | `mock_exams`).
 */
export function getStats(
  db: DatabaseSync,
  planId: number,
  filter: StatsFilter,
  todayDate?: string
): StatsPayload {
  const ctx = buildStatsContext(db, planId, filter, todayDate);
  const totals = queryStatsTotals(db, ctx);
  const { focusAndDifficultyBySubject, focusAndDifficultyTrend } = queryFocusAndDifficulty(
    db,
    ctx
  );

  return {
    filter: {
      period: ctx.filter.period,
      subjectId: ctx.filter.subjectId,
      questionSource: ctx.filter.questionSource
    },
    totals,
    dailyHours: buildDailyHours(db, ctx),
    hoursBySubject: queryHoursBySubject(db, ctx, totals.mockExamSeconds),
    questionAccuracyBySubject: queryQuestionAccuracyBySubject(db, ctx),
    weakestTopics: queryWeakestTopics(db, ctx),
    focusAndDifficultyBySubject,
    focusAndDifficultyTrend,
    mockExamEvolution: queryMockExamEvolution(db, ctx)
  };
}
