import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import {
  getStats,
  getTodaySummary
} from '../../src/main/services/analytics.service';
import { getActiveCycle, saveCycleItems } from '../../src/main/services/cycles.service';
import { DomainError } from '../../src/main/services/errors';
import { createMockExam } from '../../src/main/services/mock-exams.service';
import { archivePlan, createPlan, updatePlan } from '../../src/main/services/plans.service';
import { createSession } from '../../src/main/services/sessions.service';
import {
  archiveSubject,
  createSubject,
  createTopic
} from '../../src/main/services/syllabus.service';
import { addDays, diffDays, toLocalDateString } from '../../src/shared/date';

describe('analytics.service', () => {
  const openDbs: DatabaseSync[] = [];

  function createDb(): DatabaseSync {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    return db;
  }

  function expectDomainError(fn: () => unknown, expectedCode: DomainError['code']): void {
    try {
      fn();
      expect.unreachable(`Expected DomainError(${expectedCode})`);
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe(expectedCode);
    }
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('validates planId, todayDate, and filter inputs and returns empty structures for a fresh plan', () => {
    const db = createDb();
    const plan = createPlan(db, {
      name: 'Concurso PF',
      dailyGoalMinutes: 120,
      weeklyGoalMinutes: 600
    });
    const otherPlan = createPlan(db, { name: 'Outro Plano' });
    const otherSubject = createSubject(db, {
      planId: otherPlan.id,
      name: 'Inglês',
      color: '#0D9488'
    });

    expectDomainError(() => getTodaySummary(db, 9999, '2026-11-29'), 'NOT_FOUND');
    expectDomainError(() => getTodaySummary(db, plan.id, '2026-02-30'), 'VALIDATION');
    expectDomainError(
      () => getStats(db, 9999, { period: '7d' }, '2026-11-29'),
      'NOT_FOUND'
    );
    expectDomainError(
      () => getStats(db, plan.id, { period: '7d' }, 'invalid-date'),
      'VALIDATION'
    );
    expectDomainError(
      () => getStats(db, plan.id, { period: '15d' as '7d' }, '2026-11-29'),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        getStats(
          db,
          plan.id,
          { period: '7d', questionSource: 'invalid' as 'all' },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () => getStats(db, plan.id, { period: '7d', subjectId: 9999 }, '2026-11-29'),
      'NOT_FOUND'
    );
    expectDomainError(
      () => getStats(db, plan.id, { period: '7d', subjectId: otherSubject.id }, '2026-11-29'),
      'VALIDATION'
    );

    const todaySummary = getTodaySummary(db, plan.id, '2026-11-29');
    expect(Object.getPrototypeOf(todaySummary)).toBe(Object.prototype);
    expect(todaySummary.daily).toEqual({
      studiedSeconds: 0,
      sessionSeconds: 0,
      mockExamSeconds: 0,
      goalMinutes: 120,
      percent: 0
    });
    expect(todaySummary.weekly).toEqual({
      startDate: '2026-11-23',
      endDate: '2026-11-29',
      studiedSeconds: 0,
      sessionSeconds: 0,
      mockExamSeconds: 0,
      goalMinutes: 600,
      percent: 0
    });
    expect(todaySummary.streak).toEqual({
      currentDays: 0,
      bestDays: 0
    });
    expect(todaySummary.examPace).toBeNull();
    expect(todaySummary.heatmap).toHaveLength(140);
    expect(todaySummary.heatmap[0]).toEqual({
      date: '2026-07-13',
      totalSeconds: 0,
      level: 0
    });
    expect(todaySummary.heatmap[139]).toEqual({
      date: '2026-11-29',
      totalSeconds: 0,
      level: 0
    });

    const stats7d = getStats(db, plan.id, { period: '7d' }, '2026-11-29');
    expect(Object.getPrototypeOf(stats7d)).toBe(Object.prototype);
    expect(stats7d.filter).toEqual({
      period: '7d',
      subjectId: null,
      questionSource: 'all'
    });
    expect(stats7d.totals).toEqual({
      totalSeconds: 0,
      sessionSeconds: 0,
      mockExamSeconds: 0,
      totalSessions: 0,
      totalMockExams: 0,
      totalQuestions: 0,
      totalCorrect: 0,
      accuracyPercent: null,
      avgFocus: null,
      avgDifficulty: null
    });
    expect(stats7d.dailyHours).toHaveLength(7);
    expect(stats7d.dailyHours[0]).toEqual({
      date: '2026-11-23',
      sessionSeconds: 0,
      mockExamSeconds: 0,
      totalSeconds: 0
    });
    expect(stats7d.hoursBySubject).toEqual([]);
    expect(stats7d.questionAccuracyBySubject).toEqual([]);
    expect(stats7d.weakestTopics).toEqual([]);
    expect(stats7d.focusAndDifficultyBySubject).toEqual([]);
    expect(stats7d.focusAndDifficultyTrend).toEqual([]);
    expect(stats7d.mockExamEvolution).toEqual([]);

    const statsAll = getStats(db, plan.id, { period: 'all' }, '2026-11-29');
    expect(statsAll.dailyHours).toEqual([]);
  });

  it('integrates Sunday-only 4h mock exam into daily/weekly goals, streak, heatmap, and Simulados bucket without entering study cycle', () => {
    const db = createDb();
    const plan = createPlan(db, {
      name: 'Concurso Magistratura',
      dailyGoalMinutes: 120,
      weeklyGoalMinutes: 600
    });
    const otherPlan = createPlan(db, { name: 'Plano Isolado' });

    const dirConst = createSubject(db, {
      planId: plan.id,
      name: 'Direito Constitucional',
      color: '#2563EB'
    });
    const dirAdm = createSubject(db, {
      planId: plan.id,
      name: 'Direito Administrativo',
      color: '#16A34A'
    });
    const otherSubject = createSubject(db, {
      planId: otherPlan.id,
      name: 'Física',
      color: '#DC2626'
    });

    saveCycleItems(
      db,
      plan.id,
      [
        { subjectId: dirConst.id, targetMinutes: 180 },
        { subjectId: dirAdm.id, targetMinutes: 180 }
      ],
      '2026-11-23'
    );

    // Local 2026-11-23 .. 2026-11-28 sessions covering different heatmap intensity levels:
    // Goal = 120m = 7200s
    // Mon 2026-11-23: 15m (900s) -> 12.5% -> level 1
    // Tue 2026-11-24: 45m (2700s) -> 37.5% -> level 2
    // Wed 2026-11-25: 90m (5400s) -> 75% -> level 3
    // Thu 2026-11-26: 120m (7200s) -> 100% -> level 4 (goalMet: true)
    // Fri 2026-11-27: 60m (3600s)
    // Sat 2026-11-28 (at 23:30 local date): 30m (1800s)
    const saturdayLateLocalDate = toLocalDateString(new Date(2026, 10, 28, 23, 30, 0));
    expect(saturdayLateLocalDate).toBe('2026-11-28');

    createSession(
      db,
      { planId: plan.id, subjectId: dirConst.id, studyDate: '2026-11-23', durationSeconds: 900, mode: 'manual' },
      '2026-11-29'
    );
    createSession(
      db,
      { planId: plan.id, subjectId: dirAdm.id, studyDate: '2026-11-24', durationSeconds: 2700, mode: 'manual' },
      '2026-11-29'
    );
    createSession(
      db,
      { planId: plan.id, subjectId: dirConst.id, studyDate: '2026-11-25', durationSeconds: 5400, mode: 'manual' },
      '2026-11-29'
    );
    createSession(
      db,
      { planId: plan.id, subjectId: dirAdm.id, studyDate: '2026-11-26', durationSeconds: 7200, mode: 'manual' },
      '2026-11-29'
    );
    createSession(
      db,
      { planId: plan.id, subjectId: dirConst.id, studyDate: '2026-11-27', durationSeconds: 3600, mode: 'manual' },
      '2026-11-29'
    );
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: dirAdm.id,
        studyDate: saturdayLateLocalDate,
        durationSeconds: 1800,
        mode: 'stopwatch'
      },
      '2026-11-29'
    );

    // Sunday 2026-11-29: ONLY a 4h (14400s) mock exam
    createMockExam(
      db,
      {
        planId: plan.id,
        title: 'Simulado Nacional #01',
        examDate: '2026-11-29',
        durationSeconds: 14400,
        mode: 'stopwatch',
        scores: [
          { subjectId: dirConst.id, correctCount: 18, wrongCount: 2 },
          { subjectId: dirAdm.id, correctCount: 14, wrongCount: 6 }
        ]
      },
      '2026-11-29'
    );

    // Another plan's session must not bleed into plan.id goals/stats, but IS aggregated into global heatmap/streak
    createSession(
      db,
      { planId: otherPlan.id, subjectId: otherSubject.id, studyDate: '2026-11-29', durationSeconds: 5000, mode: 'manual' },
      '2026-11-29'
    );

    const summary = getTodaySummary(db, plan.id, '2026-11-29');
    expect(summary.daily).toEqual({
      studiedSeconds: 14400,
      sessionSeconds: 0,
      mockExamSeconds: 14400,
      goalMinutes: 120,
      percent: 200
    });

    const totalSessionSeconds = 900 + 2700 + 5400 + 7200 + 3600 + 1800; // 21600s
    const totalWeeklySeconds = totalSessionSeconds + 14400; // 36000s (600 min -> 100%)
    expect(summary.weekly).toEqual({
      startDate: '2026-11-23',
      endDate: '2026-11-29',
      studiedSeconds: totalWeeklySeconds,
      sessionSeconds: totalSessionSeconds,
      mockExamSeconds: 14400,
      goalMinutes: 600,
      percent: 100
    });

    expect(summary.streak).toEqual({
      currentDays: 7,
      bestDays: 7
    });

    const cellByDate = new Map(summary.heatmap.map((cell) => [cell.date, cell]));
    expect(cellByDate.get('2026-11-22')).toEqual({
      date: '2026-11-22',
      totalSeconds: 0,
      level: 0
    });
    expect(cellByDate.get('2026-11-23')).toEqual({
      date: '2026-11-23',
      totalSeconds: 900,
      level: 1
    });
    expect(cellByDate.get('2026-11-24')).toEqual({
      date: '2026-11-24',
      totalSeconds: 2700,
      level: 1
    });
    expect(cellByDate.get('2026-11-25')).toEqual({
      date: '2026-11-25',
      totalSeconds: 5400,
      level: 2
    });
    expect(cellByDate.get('2026-11-26')).toEqual({
      date: '2026-11-26',
      totalSeconds: 7200,
      level: 3
    });
    expect(cellByDate.get('2026-11-29')).toEqual({
      date: '2026-11-29',
      totalSeconds: 19400,
      level: 4
    });

    // Mock exam must NOT credit the subject Study Cycle
    const activeCycle = getActiveCycle(db, plan.id);
    expect(activeCycle).not.toBeNull();
    expect(activeCycle?.totalStudiedSeconds).toBe(totalSessionSeconds);

    // Stats reconciliation via "Simulados" bucket
    const stats = getStats(db, plan.id, { period: '7d' }, '2026-11-29');
    expect(stats.totals.sessionSeconds).toBe(totalSessionSeconds);
    expect(stats.totals.mockExamSeconds).toBe(14400);
    expect(stats.totals.totalSeconds).toBe(totalWeeklySeconds);
    expect(stats.totals.totalSessions).toBe(6);
    expect(stats.totals.totalMockExams).toBe(1);

    const sumHoursBySubject = stats.hoursBySubject.reduce((sum, item) => sum + item.seconds, 0);
    expect(sumHoursBySubject).toBe(stats.totals.totalSeconds);

    const mockBucket = stats.hoursBySubject.find((item) => item.isMockExamBucket);
    expect(mockBucket).toEqual({
      subjectId: null,
      name: 'Simulados',
      color: '#6366F1',
      seconds: 14400,
      isMockExamBucket: true
    });

    const sundayHours = stats.dailyHours.find((day) => day.date === '2026-11-29');
    expect(sundayHours).toEqual({
      date: '2026-11-29',
      sessionSeconds: 0,
      mockExamSeconds: 14400,
      totalSeconds: 14400
    });
  });

  it('computes streak keeping active runs alive through yesterday, resetting on full-day gaps, and preserving bestDays beyond 20 weeks', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso MP' });
    const subject = createSubject(db, {
      planId: plan.id,
      name: 'Direito Civil',
      color: '#2563EB'
    });

    const today = '2026-11-29';

    // Historical 5-day streak well outside the 140-day heatmap window (160..156 days before today)
    for (let offset = -160; offset <= -156; offset++) {
      createSession(
        db,
        {
          planId: plan.id,
          subjectId: subject.id,
          studyDate: addDays(today, offset),
          durationSeconds: 600,
          mode: 'manual'
        },
        today
      );
    }

    // Active 3-day streak ending yesterday (Nov 26, 27, 28), nothing yet on Nov 29 (8 AM scenario)
    for (let offset = -3; offset <= -1; offset++) {
      createSession(
        db,
        {
          planId: plan.id,
          subjectId: subject.id,
          studyDate: addDays(today, offset),
          durationSeconds: 900,
          mode: 'manual'
        },
        today
      );
    }

    const morningSummary = getTodaySummary(db, plan.id, today);
    expect(morningSummary.daily.studiedSeconds).toBe(0);
    expect(morningSummary.streak).toEqual({
      currentDays: 3,
      bestDays: 5
    });

    // If user skips Nov 29 AND Nov 30 (checked on Dec 1), 1 full day gap resets currentDays to 0, preserving bestDays
    const afterFullGap = getTodaySummary(db, plan.id, '2026-12-01');
    expect(afterFullGap.streak).toEqual({
      currentDays: 0,
      bestDays: 5
    });

    // Studying on Dec 1 starts a new 1-day streak while preserving bestDays = 5
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: '2026-12-01',
        durationSeconds: 1200,
        mode: 'manual'
      },
      '2026-12-01'
    );
    const restartedSummary = getTodaySummary(db, plan.id, '2026-12-01');
    expect(restartedSummary.streak).toEqual({
      currentDays: 1,
      bestDays: 5
    });
  });

  it('aggregates streak and heatmap globally across active and archived plans with fixed hour bands while isolating daily/weekly goals', () => {
    const db = createDb();
    const planA = createPlan(db, {
      name: 'Plano A (Meta Curta)',
      dailyGoalMinutes: 60,
      weeklyGoalMinutes: 300
    });
    const planB = createPlan(db, {
      name: 'Plano B (Meta Longa)',
      dailyGoalMinutes: 300,
      weeklyGoalMinutes: 1500
    });
    const archivedPlan = createPlan(db, {
      name: 'Plano Arquivado',
      dailyGoalMinutes: 120,
      weeklyGoalMinutes: 600
    });

    const subjA = createSubject(db, { planId: planA.id, name: 'Constitucional', color: '#2563EB' });
    const subjB = createSubject(db, { planId: planB.id, name: 'Algoritmos', color: '#16A34A' });
    const subjArchived = createSubject(db, {
      planId: archivedPlan.id,
      name: 'Português',
      color: '#D97706'
    });

    // Wednesday 2026-11-25 -> weekBounds: Mon 2026-11-23 .. Sun 2026-11-29
    const today = '2026-11-25';

    // Historical 6-day cross-plan streak beyond the 20-week heatmap window (-160..-155)
    for (let offset = -160; offset <= -155; offset++) {
      const usePlanA = Math.abs(offset) % 2 === 0;
      createSession(
        db,
        {
          planId: usePlanA ? planA.id : archivedPlan.id,
          subjectId: usePlanA ? subjA.id : subjArchived.id,
          studyDate: addDays(today, offset),
          durationSeconds: 600,
          mode: 'manual'
        },
        today
      );
    }

    // Exact fixed-band boundaries inside the 20-week heatmap (spaced apart so max run here is 1)
    // 2026-11-01: 0s -> level 0
    // 2026-11-02: 1s (planA) -> level 1
    // 2026-11-04: 3599s (planB) -> level 1
    // 2026-11-06: 1800s (planA) + 1800s (planB) = 3600s -> level 2 (cross-plan sum crosses 1h)
    // 2026-11-08: 7199s (archivedPlan) -> level 2
    // 2026-11-10: 7200s (planA) -> level 3
    // 2026-11-12: 14399s (planB) -> level 3
    // 2026-11-14: 14400s (archivedPlan mock exam) -> level 4
    createSession(
      db,
      { planId: planA.id, subjectId: subjA.id, studyDate: '2026-11-02', durationSeconds: 1, mode: 'manual' },
      today
    );
    createSession(
      db,
      { planId: planB.id, subjectId: subjB.id, studyDate: '2026-11-04', durationSeconds: 3599, mode: 'manual' },
      today
    );
    createSession(
      db,
      { planId: planA.id, subjectId: subjA.id, studyDate: '2026-11-06', durationSeconds: 1800, mode: 'manual' },
      today
    );
    createSession(
      db,
      { planId: planB.id, subjectId: subjB.id, studyDate: '2026-11-06', durationSeconds: 1800, mode: 'manual' },
      today
    );
    createSession(
      db,
      {
        planId: archivedPlan.id,
        subjectId: subjArchived.id,
        studyDate: '2026-11-08',
        durationSeconds: 7199,
        mode: 'manual'
      },
      today
    );
    createSession(
      db,
      { planId: planA.id, subjectId: subjA.id, studyDate: '2026-11-10', durationSeconds: 7200, mode: 'manual' },
      today
    );
    createSession(
      db,
      { planId: planB.id, subjectId: subjB.id, studyDate: '2026-11-12', durationSeconds: 14399, mode: 'manual' },
      today
    );
    createMockExam(
      db,
      {
        planId: archivedPlan.id,
        title: 'Simulado Arquivado #01',
        examDate: '2026-11-14',
        durationSeconds: 14400,
        mode: 'manual',
        scores: [{ subjectId: subjArchived.id, correctCount: 15, wrongCount: 5 }]
      },
      today
    );

    // Active 3-day cross-plan streak in current week:
    // Mon 2026-11-23 (planA session), Tue 2026-11-24 (archivedPlan mock exam), Wed 2026-11-25 (planB session)
    createSession(
      db,
      { planId: planA.id, subjectId: subjA.id, studyDate: '2026-11-23', durationSeconds: 1800, mode: 'manual' },
      today
    );
    createMockExam(
      db,
      {
        planId: archivedPlan.id,
        title: 'Simulado Arquivado #02',
        examDate: '2026-11-24',
        durationSeconds: 5400,
        mode: 'manual',
        scores: [{ subjectId: subjArchived.id, correctCount: 10, wrongCount: 2 }]
      },
      today
    );
    createSession(
      db,
      { planId: planB.id, subjectId: subjB.id, studyDate: '2026-11-25', durationSeconds: 7200, mode: 'manual' },
      today
    );

    // Future record (Thu 2026-11-26) in planB must NOT leak into today='2026-11-25'
    createSession(
      db,
      { planId: planB.id, subjectId: subjB.id, studyDate: '2026-11-26', durationSeconds: 14400, mode: 'manual' },
      '2026-11-26'
    );

    archivePlan(db, archivedPlan.id);

    const summaryA = getTodaySummary(db, planA.id, today);
    const summaryB = getTodaySummary(db, planB.id, today);

    // Global streak & heatmap are 100% identical across plans regardless of dailyGoalMinutes
    expect(summaryA.streak).toEqual({ currentDays: 3, bestDays: 6 });
    expect(summaryB.streak).toEqual(summaryA.streak);
    expect(summaryB.heatmap).toEqual(summaryA.heatmap);

    const cellByDate = new Map(summaryA.heatmap.map((cell) => [cell.date, cell]));
    expect(cellByDate.get('2026-11-01')).toEqual({ date: '2026-11-01', totalSeconds: 0, level: 0 });
    expect(cellByDate.get('2026-11-02')).toEqual({ date: '2026-11-02', totalSeconds: 1, level: 1 });
    expect(cellByDate.get('2026-11-04')).toEqual({ date: '2026-11-04', totalSeconds: 3599, level: 1 });
    expect(cellByDate.get('2026-11-06')).toEqual({ date: '2026-11-06', totalSeconds: 3600, level: 2 });
    expect(cellByDate.get('2026-11-08')).toEqual({ date: '2026-11-08', totalSeconds: 7199, level: 2 });
    expect(cellByDate.get('2026-11-10')).toEqual({ date: '2026-11-10', totalSeconds: 7200, level: 3 });
    expect(cellByDate.get('2026-11-12')).toEqual({ date: '2026-11-12', totalSeconds: 14399, level: 3 });
    expect(cellByDate.get('2026-11-14')).toEqual({ date: '2026-11-14', totalSeconds: 14400, level: 4 });
    expect(cellByDate.get('2026-11-23')).toEqual({ date: '2026-11-23', totalSeconds: 1800, level: 1 });
    expect(cellByDate.get('2026-11-24')).toEqual({ date: '2026-11-24', totalSeconds: 5400, level: 2 });
    expect(cellByDate.get('2026-11-25')).toEqual({ date: '2026-11-25', totalSeconds: 7200, level: 3 });
    expect(cellByDate.get('2026-11-26')).toEqual({ date: '2026-11-26', totalSeconds: 0, level: 0 });

    // Daily & weekly goals stay isolated to each active plan
    expect(summaryA.daily).toEqual({
      studiedSeconds: 0,
      sessionSeconds: 0,
      mockExamSeconds: 0,
      goalMinutes: 60,
      percent: 0
    });
    expect(summaryA.weekly).toEqual({
      startDate: '2026-11-23',
      endDate: '2026-11-29',
      studiedSeconds: 1800,
      sessionSeconds: 1800,
      mockExamSeconds: 0,
      goalMinutes: 300,
      percent: 10
    });
    expect(summaryB.daily).toEqual({
      studiedSeconds: 7200,
      sessionSeconds: 7200,
      mockExamSeconds: 0,
      goalMinutes: 300,
      percent: 40
    });
    expect(summaryB.weekly).toEqual({
      startDate: '2026-11-23',
      endDate: '2026-11-29',
      studiedSeconds: 7200,
      sessionSeconds: 7200,
      mockExamSeconds: 0,
      goalMinutes: 1500,
      percent: 8
    });

    // getStats stays strictly scoped to planA (excludes planB and archivedPlan)
    const statsA = getStats(db, planA.id, { period: 'all' }, today);
    expect(statsA.totals.totalSeconds).toBe(3 * 600 + 1 + 1800 + 7200 + 1800);
    expect(statsA.totals.mockExamSeconds).toBe(0);
  });

  it('filters question accuracy by questionSource (all, sessions, mock_exams) and returns null for 0 questions', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso Auditor' });

    const portugues = createSubject(db, { planId: plan.id, name: 'Português', color: '#2563EB' });
    const contabilidade = createSubject(db, {
      planId: plan.id,
      name: 'Contabilidade',
      color: '#0D9488'
    });
    const auditoria = createSubject(db, { planId: plan.id, name: 'Auditoria', color: '#16A34A' });
    const legislacao = createSubject(db, { planId: plan.id, name: 'Legislação', color: '#D97706' });

    // Português: 8/10 in session + 6/10 in mock = 14/20 (70%)
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: portugues.id,
        studyDate: '2026-11-28',
        durationSeconds: 1800,
        mode: 'manual',
        questionsCorrect: 8,
        questionsWrong: 2
      },
      '2026-11-29'
    );

    // Auditoria: 3/6 in session only (50%)
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: auditoria.id,
        studyDate: '2026-11-28',
        durationSeconds: 1800,
        mode: 'manual',
        questionsCorrect: 3,
        questionsWrong: 3
      },
      '2026-11-29'
    );

    // Legislação: session with NO questions logged (null) -> 0 total, accuracyPercent: null
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: legislacao.id,
        studyDate: '2026-11-29',
        durationSeconds: 1800,
        mode: 'manual'
      },
      '2026-11-29'
    );

    // Mock exam: Português 6/10, Contabilidade 4/5 (80%), Legislação 0/0
    createMockExam(
      db,
      {
        planId: plan.id,
        title: 'Simulado SEFAZ',
        examDate: '2026-11-29',
        durationSeconds: 7200,
        mode: 'manual',
        scores: [
          { subjectId: portugues.id, correctCount: 6, wrongCount: 4 },
          { subjectId: contabilidade.id, correctCount: 4, wrongCount: 1 },
          { subjectId: legislacao.id, correctCount: 0, wrongCount: 0 }
        ]
      },
      '2026-11-29'
    );

    const allStats = getStats(db, plan.id, { period: '7d', questionSource: 'all' }, '2026-11-29');
    expect(allStats.totals.totalQuestions).toBe(31);
    expect(allStats.totals.totalCorrect).toBe(21);
    expect(allStats.totals.accuracyPercent).toBe(67.7);

    const allBySubj = new Map(allStats.questionAccuracyBySubject.map((s) => [s.subjectId, s]));
    expect(allBySubj.get(portugues.id)).toMatchObject({
      correct: 14,
      wrong: 6,
      total: 20,
      accuracyPercent: 70
    });
    expect(allBySubj.get(contabilidade.id)).toMatchObject({
      correct: 4,
      wrong: 1,
      total: 5,
      accuracyPercent: 80
    });
    expect(allBySubj.get(auditoria.id)).toMatchObject({
      correct: 3,
      wrong: 3,
      total: 6,
      accuracyPercent: 50
    });
    expect(allBySubj.get(legislacao.id)).toMatchObject({
      correct: 0,
      wrong: 0,
      total: 0,
      accuracyPercent: null
    });

    const sessionsOnly = getStats(
      db,
      plan.id,
      { period: '7d', questionSource: 'sessions' },
      '2026-11-29'
    );
    expect(sessionsOnly.totals.totalQuestions).toBe(16);
    expect(sessionsOnly.totals.totalCorrect).toBe(11);
    expect(sessionsOnly.totals.accuracyPercent).toBe(68.8);
    const sessionsBySubj = new Map(
      sessionsOnly.questionAccuracyBySubject.map((s) => [s.subjectId, s])
    );
    expect(sessionsBySubj.get(portugues.id)?.accuracyPercent).toBe(80);
    expect(sessionsBySubj.get(contabilidade.id)).toMatchObject({
      correct: 0,
      wrong: 0,
      total: 0,
      accuracyPercent: null
    });
    expect(sessionsBySubj.get(auditoria.id)?.accuracyPercent).toBe(50);

    const mocksOnly = getStats(
      db,
      plan.id,
      { period: '7d', questionSource: 'mock_exams' },
      '2026-11-29'
    );
    expect(mocksOnly.totals.totalQuestions).toBe(15);
    expect(mocksOnly.totals.totalCorrect).toBe(10);
    expect(mocksOnly.totals.accuracyPercent).toBe(66.7);
    const mocksBySubj = new Map(mocksOnly.questionAccuracyBySubject.map((s) => [s.subjectId, s]));
    expect(mocksBySubj.get(portugues.id)?.accuracyPercent).toBe(60);
    expect(mocksBySubj.get(contabilidade.id)?.accuracyPercent).toBe(80);
    expect(mocksBySubj.get(auditoria.id)).toMatchObject({
      correct: 0,
      wrong: 0,
      total: 0,
      accuracyPercent: null
    });

    // questionSource filter affects question totals only; totalSeconds & Simulados hoursBySubject stay reconciled
    expect(sessionsOnly.totals.totalSeconds).toBe(12600);
    expect(
      sessionsOnly.hoursBySubject.reduce((sum, item) => sum + item.seconds, 0)
    ).toBe(sessionsOnly.totals.totalSeconds);
  });

  it('preserves archived subjects historical hours, question accuracy, weakestTopics, and totals while hiding inactive archived subjects', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso TCU' });

    const activeSubject = createSubject(db, {
      planId: plan.id,
      name: 'Direito Constitucional',
      color: '#2563EB'
    });
    const archivedWithHistory = createSubject(db, {
      planId: plan.id,
      name: 'Informática',
      color: '#9333EA'
    });
    const archivedWithoutActivity = createSubject(db, {
      planId: plan.id,
      name: 'Arquivologia',
      color: '#EA580C'
    });

    const archivedTopic = createTopic(db, {
      subjectId: archivedWithHistory.id,
      title: 'Redes de Computadores'
    });

    createSession(
      db,
      {
        planId: plan.id,
        subjectId: activeSubject.id,
        studyDate: '2026-11-28',
        durationSeconds: 3600,
        mode: 'manual',
        questionsCorrect: 9,
        questionsWrong: 1,
        focusRating: 5,
        difficultyRating: 2
      },
      '2026-11-29'
    );

    createSession(
      db,
      {
        planId: plan.id,
        subjectId: archivedWithHistory.id,
        topicId: archivedTopic.id,
        studyDate: '2026-11-27',
        durationSeconds: 1800,
        mode: 'manual',
        questionsCorrect: 2,
        questionsWrong: 8,
        focusRating: 3,
        difficultyRating: 5
      },
      '2026-11-29'
    );

    createMockExam(
      db,
      {
        planId: plan.id,
        title: 'Simulado #01',
        examDate: '2026-11-29',
        durationSeconds: 3600,
        mode: 'manual',
        scores: [
          { subjectId: activeSubject.id, correctCount: 15, wrongCount: 5 },
          { subjectId: archivedWithHistory.id, correctCount: 4, wrongCount: 6 }
        ]
      },
      '2026-11-29'
    );

    archiveSubject(db, archivedWithHistory.id);
    archiveSubject(db, archivedWithoutActivity.id);

    const stats = getStats(db, plan.id, { period: '7d' }, '2026-11-29');

    expect(stats.totals.sessionSeconds).toBe(5400);
    expect(stats.totals.mockExamSeconds).toBe(3600);
    expect(stats.totals.totalSeconds).toBe(9000);
    expect(stats.totals.totalQuestions).toBe(50); // 10 + 10 + 20 + 10
    expect(stats.totals.totalCorrect).toBe(30); // 9 + 2 + 15 + 4

    expect(stats.hoursBySubject.some((item) => item.subjectId === archivedWithHistory.id)).toBe(
      true
    );
    expect(stats.hoursBySubject.some((item) => item.subjectId === archivedWithoutActivity.id)).toBe(
      false
    );
    expect(
      stats.hoursBySubject.find((item) => item.subjectId === archivedWithHistory.id)?.seconds
    ).toBe(1800);

    const accBySubj = new Map(stats.questionAccuracyBySubject.map((item) => [item.subjectId, item]));
    expect(accBySubj.has(archivedWithoutActivity.id)).toBe(false);
    expect(accBySubj.get(archivedWithHistory.id)).toMatchObject({
      correct: 6,
      wrong: 14,
      total: 20,
      accuracyPercent: 30
    });

    expect(stats.weakestTopics.some((t) => t.topicId === archivedTopic.id)).toBe(true);
    expect(
      stats.focusAndDifficultyBySubject.some((item) => item.subjectId === archivedWithHistory.id)
    ).toBe(true);

    // Filtering explicitly by the archived subject is allowed and keeps its historical metrics
    const archivedFiltered = getStats(
      db,
      plan.id,
      { period: '7d', subjectId: archivedWithHistory.id },
      '2026-11-29'
    );
    expect(archivedFiltered.totals.totalSeconds).toBe(1800);
    expect(archivedFiltered.totals.mockExamSeconds).toBe(0);
    expect(archivedFiltered.totals.totalQuestions).toBe(20);
    expect(archivedFiltered.totals.totalCorrect).toBe(6);
    expect(archivedFiltered.mockExamEvolution[0]?.subjectPercent).toBe(40);
  });

  it('computes weakestTopics ordering, ignores null focus/difficulty ratings cleanly, and sorts mockExamEvolution chronologically', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso ENEM' });

    const mat = createSubject(db, { planId: plan.id, name: 'Matemática', color: '#2563EB' });
    const bio = createSubject(db, { planId: plan.id, name: 'Biologia', color: '#16A34A' });
    const hist = createSubject(db, { planId: plan.id, name: 'História', color: '#D97706' });

    const tGeom = createTopic(db, { subjectId: mat.id, title: 'Geometria' });
    const tProb = createTopic(db, { subjectId: mat.id, title: 'Probabilidade' });
    const tGen = createTopic(db, { subjectId: bio.id, title: 'Genética' });
    const tEmpty = createTopic(db, { subjectId: hist.id, title: 'Brasil Colônia' });

    // tProb: 2/10 = 20% (total 10), difficulty null
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: mat.id,
        topicId: tProb.id,
        studyDate: '2026-11-26',
        durationSeconds: 1800,
        mode: 'manual',
        questionsCorrect: 2,
        questionsWrong: 8,
        focusRating: 4,
        difficultyRating: null
      },
      '2026-11-29'
    );

    // tGeom: 1/5 = 20% (total 5 -> after tProb due to lower total), focus 5, difficulty 4
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: mat.id,
        topicId: tGeom.id,
        studyDate: '2026-11-27',
        durationSeconds: 1800,
        mode: 'manual',
        questionsCorrect: 1,
        questionsWrong: 4,
        focusRating: 5,
        difficultyRating: 4
      },
      '2026-11-29'
    );

    // Unrated session for Matemática (must NOT dilute avgFocus or avgDifficulty or increment ratedSessions)
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: mat.id,
        topicId: tGeom.id,
        studyDate: '2026-11-27',
        durationSeconds: 900,
        mode: 'manual'
      },
      '2026-11-29'
    );

    // tGen: 3/20 = 15% (weakest overall!), focus 3, difficulty 5
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: bio.id,
        topicId: tGen.id,
        studyDate: '2026-11-28',
        durationSeconds: 2400,
        mode: 'manual',
        questionsCorrect: 3,
        questionsWrong: 17,
        focusRating: 3,
        difficultyRating: 5
      },
      '2026-11-29'
    );

    // História: session with topic tEmpty, 0 questions (null), no ratings
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: hist.id,
        topicId: tEmpty.id,
        studyDate: '2026-11-29',
        durationSeconds: 1200,
        mode: 'manual'
      },
      '2026-11-29'
    );

    // Session without topic (must NOT appear in weakestTopics)
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: bio.id,
        topicId: null,
        studyDate: '2026-11-28',
        durationSeconds: 600,
        mode: 'manual',
        questionsCorrect: 0,
        questionsWrong: 5,
        focusRating: 4,
        difficultyRating: 3
      },
      '2026-11-29'
    );

    // Mock exams inserted out of chronological order
    const exam2 = createMockExam(
      db,
      {
        planId: plan.id,
        title: 'Simulado #02',
        examDate: '2026-11-28',
        durationSeconds: 3600,
        mode: 'manual',
        scores: [
          { subjectId: mat.id, correctCount: 9, wrongCount: 1 },
          { subjectId: bio.id, correctCount: 6, wrongCount: 4 }
        ]
      },
      '2026-11-29'
    );
    const exam1 = createMockExam(
      db,
      {
        planId: plan.id,
        title: 'Simulado #01',
        examDate: '2026-11-25',
        durationSeconds: 3600,
        mode: 'manual',
        scores: [{ subjectId: bio.id, correctCount: 5, wrongCount: 5 }]
      },
      '2026-11-29'
    );

    const stats = getStats(db, plan.id, { period: '7d' }, '2026-11-29');

    // weakestTopics: tGen (15%, total 20) -> tProb (20%, total 10) -> tGeom (20%, total 5)
    expect(stats.weakestTopics).toEqual([
      {
        topicId: tGen.id,
        topicTitle: 'Genética',
        subjectId: bio.id,
        subjectName: 'Biologia',
        subjectColor: '#16A34A',
        correct: 3,
        wrong: 17,
        total: 20,
        accuracyPercent: 15,
        avgDifficulty: 5
      },
      {
        topicId: tProb.id,
        topicTitle: 'Probabilidade',
        subjectId: mat.id,
        subjectName: 'Matemática',
        subjectColor: '#2563EB',
        correct: 2,
        wrong: 8,
        total: 10,
        accuracyPercent: 20,
        avgDifficulty: null
      },
      {
        topicId: tGeom.id,
        topicTitle: 'Geometria',
        subjectId: mat.id,
        subjectName: 'Matemática',
        subjectColor: '#2563EB',
        correct: 1,
        wrong: 4,
        total: 5,
        accuracyPercent: 20,
        avgDifficulty: 4
      }
    ]);

    // Totals avgFocus: (4 + 5 + 3 + 4) / 4 = 4; avgDifficulty: (4 + 5 + 3) / 3 = 4
    expect(stats.totals.avgFocus).toBe(4);
    expect(stats.totals.avgDifficulty).toBe(4);

    // focusAndDifficultyBySubject:
    // Matemática: ratedSessions=2, avgFocus=(4+5)/2=4.5, avgDifficulty=4
    // Biologia: ratedSessions=2, avgFocus=(3+4)/2=3.5, avgDifficulty=(5+3)/2=4
    // História: ratedSessions=0, avgFocus=null, avgDifficulty=null
    const fdBySubj = new Map(stats.focusAndDifficultyBySubject.map((item) => [item.subjectId, item]));
    expect(fdBySubj.get(mat.id)).toEqual({
      subjectId: mat.id,
      name: 'Matemática',
      color: '#2563EB',
      avgFocus: 4.5,
      avgDifficulty: 4,
      ratedSessions: 2
    });
    expect(fdBySubj.get(bio.id)).toEqual({
      subjectId: bio.id,
      name: 'Biologia',
      color: '#16A34A',
      avgFocus: 3.5,
      avgDifficulty: 4,
      ratedSessions: 2
    });
    expect(fdBySubj.get(hist.id)).toEqual({
      subjectId: hist.id,
      name: 'História',
      color: '#D97706',
      avgFocus: null,
      avgDifficulty: null,
      ratedSessions: 0
    });

    // focusAndDifficultyTrend: only rated days in chronological order (Nov 26, Nov 27, Nov 28)
    expect(stats.focusAndDifficultyTrend).toEqual([
      { date: '2026-11-26', avgFocus: 4, avgDifficulty: null },
      { date: '2026-11-27', avgFocus: 5, avgDifficulty: 4 },
      { date: '2026-11-28', avgFocus: 3.5, avgDifficulty: 4 }
    ]);

    // mockExamEvolution unfiltered: chronological ASC, subjectPercent: null
    expect(stats.mockExamEvolution).toEqual([
      {
        mockExamId: exam1.id,
        title: 'Simulado #01',
        examDate: '2026-11-25',
        overallPercent: 50,
        subjectPercent: null
      },
      {
        mockExamId: exam2.id,
        title: 'Simulado #02',
        examDate: '2026-11-28',
        overallPercent: 75,
        subjectPercent: null
      }
    ]);

    // Subject filter on Matemática: mockExamSeconds=0, subjectPercent populated (null for exam1 which omitted Matemática)
    const matFiltered = getStats(
      db,
      plan.id,
      { period: '7d', subjectId: mat.id },
      '2026-11-29'
    );
    expect(matFiltered.totals.sessionSeconds).toBe(4500);
    expect(matFiltered.totals.mockExamSeconds).toBe(0);
    expect(matFiltered.totals.totalSeconds).toBe(4500);
    expect(matFiltered.totals.totalMockExams).toBe(0);
    expect(matFiltered.totals.totalQuestions).toBe(25); // 10 + 5 from sessions + 10 from exam2
    expect(matFiltered.totals.totalCorrect).toBe(12); // 2 + 1 + 9
    expect(matFiltered.totals.accuracyPercent).toBe(48);
    expect(matFiltered.hoursBySubject).toEqual([
      {
        subjectId: mat.id,
        name: 'Matemática',
        color: '#2563EB',
        seconds: 4500,
        isMockExamBucket: false
      }
    ]);
    expect(matFiltered.mockExamEvolution).toEqual([
      {
        mockExamId: exam1.id,
        title: 'Simulado #01',
        examDate: '2026-11-25',
        overallPercent: 50,
        subjectPercent: null
      },
      {
        mockExamId: exam2.id,
        title: 'Simulado #02',
        examDate: '2026-11-28',
        overallPercent: 75,
        subjectPercent: 90
      }
    ]);
  });

  it('respects exact inclusive period boundaries for 7d, 30d, 90d, and all', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso BACEN' });
    const subject = createSubject(db, { planId: plan.id, name: 'Economia', color: '#2563EB' });
    const today = '2026-11-29';

    // Exact boundaries relative to 2026-11-29:
    // 7d start = 2026-11-23 (outside: 2026-11-22)
    // 30d start = 2026-10-31 (outside: 2026-10-30)
    // 90d start = 2026-09-01 (outside: 2026-08-31)
    const dates = [
      '2026-08-31',
      '2026-09-01',
      '2026-10-30',
      '2026-10-31',
      '2026-11-22',
      '2026-11-23'
    ];
    for (const date of dates) {
      createSession(
        db,
        {
          planId: plan.id,
          subjectId: subject.id,
          studyDate: date,
          durationSeconds: 1000,
          mode: 'manual'
        },
        today
      );
    }

    const s7 = getStats(db, plan.id, { period: '7d' }, today);
    expect(s7.dailyHours).toHaveLength(7);
    expect(s7.dailyHours[0].date).toBe('2026-11-23');
    expect(s7.dailyHours[6].date).toBe(today);
    expect(s7.totals.totalSeconds).toBe(1000);

    const s30 = getStats(db, plan.id, { period: '30d' }, today);
    expect(s30.dailyHours).toHaveLength(30);
    expect(s30.dailyHours[0].date).toBe('2026-10-31');
    expect(s30.totals.totalSeconds).toBe(3000);

    const s90 = getStats(db, plan.id, { period: '90d' }, today);
    expect(s90.dailyHours).toHaveLength(90);
    expect(s90.dailyHours[0].date).toBe('2026-09-01');
    expect(s90.totals.totalSeconds).toBe(5000);

    const sAll = getStats(db, plan.id, { period: 'all' }, today);
    expect(sAll.dailyHours).toHaveLength(diffDays('2026-08-31', today) + 1);
    expect(sAll.dailyHours[0].date).toBe('2026-08-31');
    expect(sAll.dailyHours[sAll.dailyHours.length - 1].date).toBe(today);
    expect(sAll.totals.totalSeconds).toBe(6000);
  });

  it('rounds focus/difficulty averages to 1 decimal, uses plain objects everywhere, handles subject-filtered all period, and defaults todayDate', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso Default Today' });
    const earlySubj = createSubject(db, { planId: plan.id, name: 'Cedo', color: '#2563EB' });
    const lateSubj = createSubject(db, { planId: plan.id, name: 'Tarde', color: '#16A34A' });
    const zeroSessSubj = createSubject(db, { planId: plan.id, name: 'Sem Sessão', color: '#DC2626' });
    const topic = createTopic(db, { subjectId: lateSubj.id, title: 'Tópico 1' });

    const today = toLocalDateString();
    const tenDaysAgo = addDays(today, -10);
    const twoDaysAgo = addDays(today, -2);

    createSession(
      db,
      {
        planId: plan.id,
        subjectId: earlySubj.id,
        studyDate: tenDaysAgo,
        durationSeconds: 1000,
        mode: 'manual'
      },
      today
    );

    // 3 ratings on lateSubj: focus (4 + 4 + 5) / 3 = 4.3, difficulty (1 + 2 + 2) / 3 = 1.7
    for (const [focusRating, difficultyRating] of [
      [4, 1],
      [4, 2],
      [5, 2]
    ] as const) {
      createSession(
        db,
        {
          planId: plan.id,
          subjectId: lateSubj.id,
          topicId: topic.id,
          studyDate: twoDaysAgo,
          durationSeconds: 600,
          mode: 'manual',
          questionsCorrect: 1,
          questionsWrong: 1,
          focusRating,
          difficultyRating
        },
        today
      );
    }

    // Default todayDate (omitted)
    const defaultToday = getTodaySummary(db, plan.id);
    expect(defaultToday.heatmap[139].date >= today).toBe(true);
    expect(Object.getPrototypeOf(defaultToday.heatmap[0])).toBe(Object.prototype);

    const lateAll = getStats(db, plan.id, { period: 'all', subjectId: lateSubj.id });
    expect(lateAll.totals.avgFocus).toBe(4.3);
    expect(lateAll.totals.avgDifficulty).toBe(1.7);
    expect(lateAll.dailyHours).toHaveLength(3); // twoDaysAgo .. today
    expect(lateAll.dailyHours[0].date).toBe(twoDaysAgo);

    expect(Object.getPrototypeOf(lateAll.totals)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(lateAll.dailyHours[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(lateAll.hoursBySubject[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(lateAll.questionAccuracyBySubject[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(lateAll.weakestTopics[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(lateAll.focusAndDifficultyBySubject[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(lateAll.focusAndDifficultyTrend[0])).toBe(Object.prototype);

    const zeroAll = getStats(db, plan.id, { period: 'all', subjectId: zeroSessSubj.id }, today);
    expect(zeroAll.dailyHours).toEqual([]);
    expect(zeroAll.totals.totalSeconds).toBe(0);
    expect(zeroAll.totals.accuracyPercent).toBeNull();
  });

  it('computes examPace countdown and 14-day rolling pace across thresholds, date boundaries, and plan isolation', () => {
    const db = createDb();
    const today = '2026-12-02';
    // Weekly goal = 600 min = 36000s/week -> 72000s across 14 days = 100%
    const plan = createPlan(db, {
      name: 'Concurso Fiscal',
      dailyGoalMinutes: 120,
      weeklyGoalMinutes: 600,
      examDate: '2026-12-10'
    });
    const otherPlan = createPlan(db, { name: 'Outro Plano' });
    const subject = createSubject(db, { planId: plan.id, name: 'Contabilidade' });
    const otherSubject = createSubject(db, { planId: otherPlan.id, name: 'Português' });

    // No activity in the 14-day window -> no_data
    const emptyPace = getTodaySummary(db, plan.id, today);
    expect(emptyPace.examPace).toEqual({
      examDate: '2026-12-10',
      daysRemaining: 8,
      examStatus: 'upcoming',
      windowDays: 14,
      studiedSeconds14d: 0,
      avgWeeklySeconds14d: 0,
      weeklyGoalMinutes: 600,
      pacePercent: 0,
      paceStatus: 'no_data'
    });

    // Session at today - 14 (outside window) and another plan's session on today must be excluded
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: addDays(today, -14), // 2026-11-18
        durationSeconds: 36000,
        mode: 'manual'
      },
      today
    );
    createSession(
      db,
      {
        planId: otherPlan.id,
        subjectId: otherSubject.id,
        studyDate: today,
        durationSeconds: 36000,
        mode: 'manual'
      },
      today
    );
    expect(getTodaySummary(db, plan.id, today).examPace?.studiedSeconds14d).toBe(0);
    expect(getTodaySummary(db, plan.id, today).examPace?.paceStatus).toBe('no_data');

    // Future-dated session (tomorrow) logged with tomorrow's todayDate must be excluded when querying today
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: addDays(today, 1), // 2026-12-03
        durationSeconds: 18000,
        mode: 'manual'
      },
      addDays(today, 1)
    );
    expect(getTodaySummary(db, plan.id, today).examPace?.studiedSeconds14d).toBe(0);

    // Exact boundary: today - 13 (included) + mock exam on today = 61128s -> avgWeekly 30564s = 84.9% -> behind
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: addDays(today, -13), // 2026-11-19
        durationSeconds: 46728,
        mode: 'manual'
      },
      today
    );
    createMockExam(
      db,
      {
        planId: plan.id,
        title: 'Simulado #1',
        examDate: today,
        durationSeconds: 14400,
        mode: 'manual',
        scores: [{ subjectId: subject.id, correctCount: 15, wrongCount: 5 }]
      },
      today
    );
    const behindSummary = getTodaySummary(db, plan.id, today);
    expect(behindSummary.examPace).toEqual({
      examDate: '2026-12-10',
      daysRemaining: 8,
      examStatus: 'upcoming',
      windowDays: 14,
      studiedSeconds14d: 61128,
      avgWeeklySeconds14d: 30564,
      weeklyGoalMinutes: 600,
      pacePercent: 84.9,
      paceStatus: 'behind'
    });

    // +72s -> 61200s -> avgWeekly 30600s -> exact 85.0% -> on_track
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: addDays(today, -5),
        durationSeconds: 72,
        mode: 'manual'
      },
      today
    );
    const exact85 = getTodaySummary(db, plan.id, today);
    expect(exact85.examPace?.pacePercent).toBe(85);
    expect(exact85.examPace?.paceStatus).toBe('on_track');

    // +10728s -> 71928s -> avgWeekly 35964s -> 99.9% -> still on_track
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: addDays(today, -4),
        durationSeconds: 10728,
        mode: 'manual'
      },
      today
    );
    const near100 = getTodaySummary(db, plan.id, today);
    expect(near100.examPace?.pacePercent).toBe(99.9);
    expect(near100.examPace?.paceStatus).toBe('on_track');

    // +72s -> 72000s -> avgWeekly 36000s -> exact 100.0% -> on_target
    createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: addDays(today, -3),
        durationSeconds: 72,
        mode: 'manual'
      },
      today
    );
    const exact100 = getTodaySummary(db, plan.id, today);
    expect(exact100.examPace?.pacePercent).toBe(100);
    expect(exact100.examPace?.paceStatus).toBe('on_target');

    // examDate === today -> examStatus: 'today', daysRemaining: 0
    updatePlan(db, plan.id, { examDate: today });
    const examToday = getTodaySummary(db, plan.id, today);
    expect(examToday.examPace?.examStatus).toBe('today');
    expect(examToday.examPace?.daysRemaining).toBe(0);

    // examDate < today -> examStatus: 'past', daysRemaining: -3
    updatePlan(db, plan.id, { examDate: '2026-11-29' });
    const examPast = getTodaySummary(db, plan.id, today);
    expect(examPast.examPace?.examStatus).toBe('past');
    expect(examPast.examPace?.daysRemaining).toBe(-3);

    // Clearing examDate -> examPace: null
    updatePlan(db, plan.id, { examDate: null });
    expect(getTodaySummary(db, plan.id, today).examPace).toBeNull();
  });
});
