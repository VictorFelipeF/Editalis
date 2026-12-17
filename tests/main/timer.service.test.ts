import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { DomainError } from '../../src/main/services/errors';
import { createPlan } from '../../src/main/services/plans.service';
import { updateAppSettings } from '../../src/main/services/settings.service';
import { archiveSubject, createSubject, createTopic } from '../../src/main/services/syllabus.service';
import {
  advancePomodoroPhase,
  discardTimer,
  getActiveTimer,
  pauseTimer,
  resumeTimer,
  startTimer,
  updateTimerTarget
} from '../../src/main/services/timer.service';

describe('timer.service', () => {
  const openDbs: DatabaseSync[] = [];

  function createDb(): DatabaseSync {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    return db;
  }

  function addSeconds(base: Date, seconds: number): Date {
    return new Date(base.getTime() + seconds * 1000);
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('returns null when empty and tracks stopwatch start, pause, resume excluding paused intervals', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso PF' });
    const subject = createSubject(db, { planId: plan.id, name: 'Direito Penal' });
    const topic = createTopic(db, { subjectId: subject.id, title: 'Tipicidade' });

    const t0 = new Date('2026-11-29T10:00:00.000Z');
    expect(getActiveTimer(db, t0)).toBeNull();
    expect(() => discardTimer(db)).not.toThrow();

    const started = startTimer(
      db,
      {
        planId: plan.id,
        targetType: 'session',
        subjectId: subject.id,
        topicId: topic.id,
        mode: 'stopwatch'
      },
      t0
    );

    expect(Object.getPrototypeOf(started)).toBe(Object.prototype);
    expect(started).toEqual({
      id: 1,
      planId: plan.id,
      targetType: 'session',
      subjectId: subject.id,
      topicId: topic.id,
      reviewId: null,
      mode: 'stopwatch',
      status: 'running',
      accumulatedSeconds: 0,
      startedAt: t0.toISOString(),
      pomodoroPhase: 'focus',
      pomodoroPhaseElapsedSeconds: 0,
      pomodoroCompletedBlocks: 0,
      updatedAt: t0.toISOString(),
      currentAccumulatedSeconds: 0,
      currentPhaseElapsedSeconds: 0,
      wasRecoveredRunning: false
    });

    const t1 = addSeconds(t0, 120);
    const paused = pauseTimer(db, t1);
    expect(paused.status).toBe('paused');
    expect(paused.startedAt).toBeNull();
    expect(paused.accumulatedSeconds).toBe(120);
    expect(paused.currentAccumulatedSeconds).toBe(120);
    expect(paused.wasRecoveredRunning).toBe(false);

    // 300s while paused must not add to accumulated seconds
    const t2 = addSeconds(t1, 300);
    const whilePaused = getActiveTimer(db, t2);
    expect(whilePaused?.currentAccumulatedSeconds).toBe(120);
    expect(whilePaused?.wasRecoveredRunning).toBe(false);

    const resumed = resumeTimer(db, t2);
    expect(resumed.status).toBe('running');
    expect(resumed.startedAt).toBe(t2.toISOString());
    expect(resumed.accumulatedSeconds).toBe(120);
    expect(resumed.currentAccumulatedSeconds).toBe(120);
    expect(resumed.wasRecoveredRunning).toBe(false);

    const t3 = addSeconds(t2, 60);
    const afterResume = getActiveTimer(db, t3);
    expect(afterResume?.accumulatedSeconds).toBe(120);
    expect(afterResume?.currentAccumulatedSeconds).toBe(180);
    expect(afterResume?.wasRecoveredRunning).toBe(true);
  });

  it('supports crash recovery and clamps backwards clock skew to zero', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'TRF' });
    const subject = createSubject(db, { planId: plan.id, name: 'Português' });

    const t0 = new Date('2026-11-29T12:00:00.000Z');
    startTimer(
      db,
      {
        planId: plan.id,
        targetType: 'session',
        subjectId: subject.id,
        mode: 'stopwatch'
      },
      t0
    );

    const recovered = getActiveTimer(db, addSeconds(t0, 600));
    expect(recovered?.currentAccumulatedSeconds).toBe(600);
    expect(recovered?.wasRecoveredRunning).toBe(true);

    const skewedNow = addSeconds(t0, -120);
    const skewedRead = getActiveTimer(db, skewedNow);
    expect(skewedRead?.currentAccumulatedSeconds).toBe(0);

    const pausedAtSkew = pauseTimer(db, skewedNow);
    expect(pausedAtSkew.accumulatedSeconds).toBe(0);
    expect(pausedAtSkew.currentAccumulatedSeconds).toBe(0);
  });

  it('runs full Pomodoro focus/short_break/long_break cycle and never adds break time to net study seconds', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'ENEM' });
    const subject = createSubject(db, { planId: plan.id, name: 'Matemática' });
    updateAppSettings(db, { pomodoroCyclesBeforeLongBreak: 4 });

    let cursor = new Date('2026-11-29T08:00:00.000Z');
    startTimer(
      db,
      {
        planId: plan.id,
        targetType: 'session',
        subjectId: subject.id,
        mode: 'pomodoro'
      },
      cursor
    );

    // Block 1: 25 min focus (1500s) -> short_break
    cursor = addSeconds(cursor, 1500);
    const liveEndFocus1 = getActiveTimer(db, cursor);
    expect(liveEndFocus1?.currentAccumulatedSeconds).toBe(1500);
    expect(liveEndFocus1?.currentPhaseElapsedSeconds).toBe(1500);

    const break1 = advancePomodoroPhase(db, cursor);
    expect(break1.pomodoroPhase).toBe('short_break');
    expect(break1.pomodoroCompletedBlocks).toBe(1);
    expect(break1.accumulatedSeconds).toBe(1500);
    expect(break1.currentAccumulatedSeconds).toBe(1500);
    expect(break1.pomodoroPhaseElapsedSeconds).toBe(0);
    expect(break1.currentPhaseElapsedSeconds).toBe(0);
    expect(break1.status).toBe('running');
    expect(break1.startedAt).toBe(cursor.toISOString());

    // 5 min in short_break (300s) must NOT add to currentAccumulatedSeconds
    cursor = addSeconds(cursor, 300);
    const liveDuringBreak1 = getActiveTimer(db, cursor);
    expect(liveDuringBreak1?.currentPhaseElapsedSeconds).toBe(300);
    expect(liveDuringBreak1?.currentAccumulatedSeconds).toBe(1500);

    const focus2 = advancePomodoroPhase(db, cursor);
    expect(focus2.pomodoroPhase).toBe('focus');
    expect(focus2.pomodoroCompletedBlocks).toBe(1);
    expect(focus2.accumulatedSeconds).toBe(1500);
    expect(focus2.currentAccumulatedSeconds).toBe(1500);
    expect(focus2.pomodoroPhaseElapsedSeconds).toBe(0);
    expect(focus2.currentPhaseElapsedSeconds).toBe(0);

    // Blocks 2 and 3 -> short_break -> focus
    cursor = addSeconds(cursor, 1500);
    const break2 = advancePomodoroPhase(db, cursor);
    expect(break2.pomodoroPhase).toBe('short_break');
    expect(break2.pomodoroCompletedBlocks).toBe(2);
    expect(break2.accumulatedSeconds).toBe(3000);

    cursor = addSeconds(cursor, 300);
    advancePomodoroPhase(db, cursor);

    cursor = addSeconds(cursor, 1500);
    const break3 = advancePomodoroPhase(db, cursor);
    expect(break3.pomodoroPhase).toBe('short_break');
    expect(break3.pomodoroCompletedBlocks).toBe(3);
    expect(break3.accumulatedSeconds).toBe(4500);

    // Pause during break, advance while paused keeps status === 'paused'
    cursor = addSeconds(cursor, 120);
    const pausedBreak3 = pauseTimer(db, cursor);
    expect(pausedBreak3.accumulatedSeconds).toBe(4500);
    expect(pausedBreak3.pomodoroPhaseElapsedSeconds).toBe(120);

    const pausedFocus4 = advancePomodoroPhase(db, cursor);
    expect(pausedFocus4.status).toBe('paused');
    expect(pausedFocus4.startedAt).toBeNull();
    expect(pausedFocus4.pomodoroPhase).toBe('focus');
    expect(pausedFocus4.pomodoroPhaseElapsedSeconds).toBe(0);
    expect(pausedFocus4.accumulatedSeconds).toBe(4500);

    // Resume block 4, pause mid-focus after 500s, wait 600s paused, resume for 1000s -> long_break
    resumeTimer(db, cursor);
    cursor = addSeconds(cursor, 500);
    const pausedFocus4Mid = pauseTimer(db, cursor);
    expect(pausedFocus4Mid.accumulatedSeconds).toBe(5000);
    expect(pausedFocus4Mid.pomodoroPhaseElapsedSeconds).toBe(500);

    cursor = addSeconds(cursor, 600);
    resumeTimer(db, cursor);
    cursor = addSeconds(cursor, 1000);
    const longBreak = advancePomodoroPhase(db, cursor);
    expect(longBreak.pomodoroPhase).toBe('long_break');
    expect(longBreak.pomodoroCompletedBlocks).toBe(4);
    expect(longBreak.accumulatedSeconds).toBe(6000);
    expect(longBreak.currentAccumulatedSeconds).toBe(6000);

    // 15 min in long_break must not add to accumulatedSeconds
    cursor = addSeconds(cursor, 900);
    const focus5 = advancePomodoroPhase(db, cursor);
    expect(focus5.pomodoroPhase).toBe('focus');
    expect(focus5.accumulatedSeconds).toBe(6000);
  });

  it('supports mock_exam targetType in stopwatch and pomodoro modes and clears timer on discard', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'OAB' });
    const subject = createSubject(db, { planId: plan.id, name: 'Ética' });

    const t0 = new Date('2026-11-29T14:00:00.000Z');
    const mockStopwatch = startTimer(
      db,
      {
        planId: plan.id,
        targetType: 'mock_exam',
        subjectId: subject.id,
        mode: 'stopwatch'
      },
      t0
    );

    expect(mockStopwatch.targetType).toBe('mock_exam');
    expect(mockStopwatch.subjectId).toBeNull();
    expect(mockStopwatch.topicId).toBeNull();
    expect(mockStopwatch.reviewId).toBeNull();
    expect(getActiveTimer(db, addSeconds(t0, 90))?.currentAccumulatedSeconds).toBe(90);

    discardTimer(db);
    expect(getActiveTimer(db)).toBeNull();

    const mockPomodoro = startTimer(
      db,
      {
        planId: plan.id,
        targetType: 'mock_exam',
        mode: 'pomodoro'
      },
      t0
    );
    expect(mockPomodoro.mode).toBe('pomodoro');
    expect(mockPomodoro.subjectId).toBeNull();

    const toBreak = advancePomodoroPhase(db, addSeconds(t0, 600));
    expect(toBreak.pomodoroPhase).toBe('short_break');
    expect(toBreak.accumulatedSeconds).toBe(600);

    discardTimer(db);
    expect(getActiveTimer(db)).toBeNull();
  });

  it('rejects conflicting starts, missing timers, and invalid target references', () => {
    const db = createDb();
    const planA = createPlan(db, { name: 'Plano A' });
    const planB = createPlan(db, { name: 'Plano B' });
    const subjectA = createSubject(db, { planId: planA.id, name: 'Constitucional' });
    const topicA = createTopic(db, { subjectId: subjectA.id, title: 'Princípios' });
    const subjectB = createSubject(db, { planId: planB.id, name: 'Civil' });
    const archivedSubject = archiveSubject(
      db,
      createSubject(db, { planId: planA.id, name: 'Arquivada' }).id
    );

    // Seed reviews with different statuses
    db.prepare(
      `INSERT INTO reviews (plan_id, subject_id, topic_id, interval_days, scheduled_for, status, created_at)
       VALUES (?, ?, ?, 1, '2026-11-30', 'pending', '2026-11-29T00:00:00.000Z')`
    ).run(planA.id, subjectA.id, topicA.id);
    const pendingReviewId = 1;

    db.prepare(
      `INSERT INTO reviews (plan_id, subject_id, topic_id, interval_days, scheduled_for, status, created_at)
       VALUES (?, ?, ?, 7, '2026-12-06', 'completed', '2026-11-29T00:00:00.000Z')`
    ).run(planA.id, subjectA.id, topicA.id);
    const completedReviewId = 2;

    expect(() => pauseTimer(db)).toThrowError(DomainError);
    expect(() => resumeTimer(db)).toThrowError(DomainError);
    expect(() => updateTimerTarget(db, { mode: 'pomodoro' })).toThrowError(DomainError);
    expect(() => advancePomodoroPhase(db)).toThrowError(DomainError);

    expect(() =>
      startTimer(db, { planId: 999, targetType: 'mock_exam', mode: 'stopwatch' })
    ).toThrowError(DomainError);
    expect(() =>
      startTimer(db, {
        planId: planA.id,
        targetType: 'session',
        subjectId: archivedSubject.id,
        mode: 'stopwatch'
      })
    ).toThrowError(DomainError);
    expect(() =>
      startTimer(db, {
        planId: planA.id,
        targetType: 'session',
        subjectId: subjectB.id,
        mode: 'stopwatch'
      })
    ).toThrowError(DomainError);
    expect(() =>
      startTimer(db, {
        planId: planA.id,
        targetType: 'session',
        subjectId: subjectB.id,
        topicId: topicA.id,
        mode: 'stopwatch'
      })
    ).toThrowError(DomainError);
    expect(() =>
      startTimer(db, {
        planId: planA.id,
        targetType: 'session',
        subjectId: subjectA.id,
        topicId: topicA.id,
        reviewId: completedReviewId,
        mode: 'stopwatch'
      })
    ).toThrowError(DomainError);

    const t0 = new Date('2026-11-29T16:00:00.000Z');
    const active = startTimer(
      db,
      {
        planId: planA.id,
        targetType: 'session',
        subjectId: subjectA.id,
        topicId: topicA.id,
        reviewId: pendingReviewId,
        mode: 'stopwatch'
      },
      t0
    );
    expect(active.reviewId).toBe(pendingReviewId);

    // Calling advancePomodoroPhase on stopwatch mode fails with VALIDATION
    try {
      advancePomodoroPhase(db, t0);
      expect.unreachable('Expected DomainError');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('VALIDATION');
    }

    // Starting a second timer fails with CONFLICT
    try {
      startTimer(db, { planId: planA.id, targetType: 'mock_exam', mode: 'stopwatch' }, t0);
      expect.unreachable('Expected DomainError');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('CONFLICT');
    }
  });

  it('commits elapsed time cleanly when switching modes and clears target links when switching to mock_exam', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Receita Federal' });
    const subj1 = createSubject(db, { planId: plan.id, name: 'Contabilidade' });
    const topic1 = createTopic(db, { subjectId: subj1.id, title: 'Balanço Patrimonial' });
    const subj2 = createSubject(db, { planId: plan.id, name: 'Tributário' });

    const t0 = new Date('2026-11-29T09:00:00.000Z');
    startTimer(
      db,
      {
        planId: plan.id,
        targetType: 'session',
        subjectId: subj1.id,
        topicId: topic1.id,
        mode: 'stopwatch'
      },
      t0
    );

    // Switch subject without passing topicId clears stale topicId
    const retargeted = updateTimerTarget(db, { subjectId: subj2.id }, addSeconds(t0, 45));
    expect(retargeted.subjectId).toBe(subj2.id);
    expect(retargeted.topicId).toBeNull();
    expect(retargeted.currentAccumulatedSeconds).toBe(45);

    // Switch stopwatch -> pomodoro at t0 + 100s commits 100s
    const toPomodoro = updateTimerTarget(db, { mode: 'pomodoro' }, addSeconds(t0, 100));
    expect(toPomodoro.mode).toBe('pomodoro');
    expect(toPomodoro.pomodoroPhase).toBe('focus');
    expect(toPomodoro.accumulatedSeconds).toBe(100);
    expect(toPomodoro.currentAccumulatedSeconds).toBe(100);
    expect(toPomodoro.startedAt).toBe(addSeconds(t0, 100).toISOString());

    // Advance focus after 200s -> short_break (accumulated = 300s)
    const inBreak = advancePomodoroPhase(db, addSeconds(t0, 300));
    expect(inBreak.pomodoroPhase).toBe('short_break');
    expect(inBreak.accumulatedSeconds).toBe(300);

    // Spend 60s in short_break then switch mode to stopwatch AND targetType to mock_exam
    // Break seconds must NOT be added to accumulatedSeconds, pomodoro fields reset, subject cleared
    const backToStopwatch = updateTimerTarget(
      db,
      { mode: 'stopwatch', targetType: 'mock_exam' },
      addSeconds(t0, 360)
    );
    expect(backToStopwatch.mode).toBe('stopwatch');
    expect(backToStopwatch.targetType).toBe('mock_exam');
    expect(backToStopwatch.subjectId).toBeNull();
    expect(backToStopwatch.topicId).toBeNull();
    expect(backToStopwatch.reviewId).toBeNull();
    expect(backToStopwatch.pomodoroPhase).toBe('focus');
    expect(backToStopwatch.pomodoroPhaseElapsedSeconds).toBe(0);
    expect(backToStopwatch.accumulatedSeconds).toBe(300);
    expect(backToStopwatch.currentAccumulatedSeconds).toBe(300);
    expect(backToStopwatch.startedAt).toBe(addSeconds(t0, 360).toISOString());

    // Subsequent 30s in stopwatch adds to 330s
    expect(getActiveTimer(db, addSeconds(t0, 390))?.currentAccumulatedSeconds).toBe(330);
  });
});
