import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { getActiveCycle, saveCycleItems } from '../../src/main/services/cycles.service';
import { DomainError } from '../../src/main/services/errors';
import {
  createMockExam,
  deleteMockExam,
  listMockExams,
  updateMockExam
} from '../../src/main/services/mock-exams.service';
import { createPlan, updatePlan } from '../../src/main/services/plans.service';
import {
  completeReview,
  countPendingReviewsForTopic,
  listReviews,
  rescheduleReview,
  scheduleReviewsForTopic,
  skipReview
} from '../../src/main/services/reviews.service';
import {
  createSession,
  deleteSession,
  listSessions,
  updateSession
} from '../../src/main/services/sessions.service';
import {
  archiveSubject,
  createSubject,
  createTopic,
  unarchiveSubject
} from '../../src/main/services/syllabus.service';
import { getActiveTimer, startTimer } from '../../src/main/services/timer.service';

describe('reviews, sessions, and mock exams services', () => {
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

  it('createSession from timer clears active_timer, links cycle, normalizes questions, and schedules [+1d, +7d, +30d] reviews', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso PF' });
    const subject = createSubject(db, {
      planId: plan.id,
      name: 'Direito Constitucional',
      color: '#2563EB'
    });
    const topic = createTopic(db, { subjectId: subject.id, title: 'Direitos Fundamentais' });

    const cycle = saveCycleItems(
      db,
      plan.id,
      [{ subjectId: subject.id, targetMinutes: 120 }],
      '2026-11-25'
    );

    const t0 = new Date('2026-11-29T10:00:00.000Z');
    startTimer(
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
    expect(getActiveTimer(db, t0)).not.toBeNull();

    const session = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: topic.id,
        studyDate: '2026-11-29',
        durationSeconds: 3600,
        mode: 'stopwatch',
        questionsCorrect: 8,
        questionsWrong: undefined,
        focusRating: 5,
        difficultyRating: 3,
        fromTimer: true,
        scheduleReviews: true
      },
      '2026-11-29'
    );

    expect(Object.getPrototypeOf(session)).toBe(Object.prototype);
    expect(getActiveTimer(db, t0)).toBeNull();
    expect(session).toMatchObject({
      planId: plan.id,
      subjectId: subject.id,
      subjectName: 'Direito Constitucional',
      subjectColor: '#2563EB',
      topicId: topic.id,
      topicTitle: 'Direitos Fundamentais',
      cycleId: cycle.id,
      studyDate: '2026-11-29',
      durationSeconds: 3600,
      mode: 'stopwatch',
      questionsCorrect: 8,
      questionsWrong: 0,
      accuracyPercent: 100,
      focusRating: 5,
      difficultyRating: 3
    });

    const activeCycle = getActiveCycle(db, plan.id)!;
    expect(activeCycle.totalStudiedSeconds).toBe(3600);

    expect(countPendingReviewsForTopic(db, topic.id)).toBe(3);
    const buckets = listReviews(db, plan.id, '2026-11-29');
    expect(buckets.upcoming.map((r) => ({ interval: r.intervalDays, date: r.scheduledFor }))).toEqual([
      { interval: 1, date: '2026-11-30' },
      { interval: 7, date: '2026-12-06' },
      { interval: 30, date: '2026-12-29' }
    ]);
    expect(Object.getPrototypeOf(buckets.upcoming[0])).toBe(Object.prototype);
    expect(buckets.upcoming.every((r) => r.sourceSessionId === session.id)).toBe(true);

    // Also test questionsWrong-only normalization and null/null normalization
    const wrongOnly = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: '2026-11-29',
        durationSeconds: 900,
        mode: 'manual',
        questionsWrong: 4
      },
      '2026-11-29'
    );
    expect(wrongOnly.questionsCorrect).toBe(0);
    expect(wrongOnly.questionsWrong).toBe(4);
    expect(wrongOnly.accuracyPercent).toBe(0);

    const noQuestions = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: '2026-11-29',
        durationSeconds: 600,
        mode: 'manual'
      },
      '2026-11-29'
    );
    expect(noQuestions.questionsCorrect).toBeNull();
    expect(noQuestions.questionsWrong).toBeNull();
    expect(noQuestions.accuracyPercent).toBeNull();
  });

  it('links active cycle by studyDate for retroactive sessions, supports unlinking, and rejects future dates or invalid inputs', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'TRF' });
    const otherPlan = createPlan(db, { name: 'Outro Plano' });
    const subject = createSubject(db, { planId: plan.id, name: 'Português' });
    const topic = createTopic(db, { subjectId: subject.id, title: 'Crase' });
    const foreignSubject = createSubject(db, { planId: otherPlan.id, name: 'Física' });
    const foreignTopic = createTopic(db, { subjectId: foreignSubject.id, title: 'Cinemática' });
    const archivedSubject = archiveSubject(
      db,
      createSubject(db, { planId: plan.id, name: 'Arquivada' }).id
    );

    const cycle = saveCycleItems(
      db,
      plan.id,
      [{ subjectId: subject.id, targetMinutes: 180 }],
      '2026-11-25'
    );

    // Retroactive before cycle startedDate -> cycleId === null
    const beforeCycle = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: '2026-11-24',
        durationSeconds: 1800,
        mode: 'manual'
      },
      '2026-11-29'
    );
    expect(beforeCycle.cycleId).toBeNull();

    // Retroactive >= startedDate -> linked automatically
    const onCycleStart = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: '2026-11-25',
        durationSeconds: 2400,
        mode: 'manual'
      },
      '2026-11-29'
    );
    expect(onCycleStart.cycleId).toBe(cycle.id);

    // Explicit linkToActiveCycle: false -> cycleId === null
    const optedOut = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        studyDate: '2026-11-28',
        durationSeconds: 1200,
        mode: 'manual',
        linkToActiveCycle: false
      },
      '2026-11-29'
    );
    expect(optedOut.cycleId).toBeNull();

    // Filtering & ordering of listSessions
    const allSessions = listSessions(db, plan.id);
    expect(allSessions.map((s) => s.id)).toEqual([optedOut.id, onCycleStart.id, beforeCycle.id]);
    expect(
      listSessions(db, plan.id, { startDate: '2026-11-25', endDate: '2026-11-28', limit: 1 }).map(
        (s) => s.id
      )
    ).toEqual([optedOut.id]);

    // If fromTimer: true fails validation, active_timer must remain intact
    const t0 = new Date('2026-11-29T12:00:00.000Z');
    startTimer(
      db,
      { planId: plan.id, targetType: 'session', subjectId: subject.id, mode: 'stopwatch' },
      t0
    );

    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: subject.id,
            studyDate: '2026-11-30',
            durationSeconds: 1200,
            mode: 'stopwatch',
            fromTimer: true
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expect(getActiveTimer(db, t0)).not.toBeNull();

    // Validation & NOT_FOUND guards
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: subject.id,
            studyDate: '2026-02-30',
            durationSeconds: 600,
            mode: 'manual'
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: subject.id,
            durationSeconds: 0,
            mode: 'manual'
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: subject.id,
            durationSeconds: 600,
            mode: 'manual',
            focusRating: 6
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: subject.id,
            durationSeconds: 600,
            mode: 'manual',
            questionsCorrect: -1
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: archivedSubject.id,
            durationSeconds: 600,
            mode: 'manual'
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: foreignSubject.id,
            durationSeconds: 600,
            mode: 'manual'
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: subject.id,
            topicId: foreignTopic.id,
            durationSeconds: 600,
            mode: 'manual'
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: 9999,
            subjectId: subject.id,
            topicId: topic.id,
            durationSeconds: 600,
            mode: 'manual'
          },
          '2026-11-29'
        ),
      'NOT_FOUND'
    );
  });

  it('scheduleReviewsForTopic replaces existing pending reviews while preserving completed and skipped ones', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'OAB', reviewIntervals: [1, 7, 30] });
    const subject = createSubject(db, { planId: plan.id, name: 'Ética' });
    const topic = createTopic(db, { subjectId: subject.id, title: 'Estatuto da OAB' });

    const initial = scheduleReviewsForTopic(db, {
      planId: plan.id,
      subjectId: subject.id,
      topicId: topic.id,
      baseDate: '2026-11-01'
    });
    expect(initial).toHaveLength(3);
    expect(countPendingReviewsForTopic(db, topic.id)).toBe(3);

    // Complete +1d and skip +7d, leaving +30d pending
    const doneReview = completeReview(db, initial[0].id);
    expect(doneReview.status).toBe('completed');
    expect(doneReview.completedAt).toBeTruthy();

    const skippedReview = skipReview(db, initial[1].id);
    expect(skippedReview.status).toBe('skipped');
    expect(countPendingReviewsForTopic(db, topic.id)).toBe(1);

    // Change plan intervals and reschedule topic -> replaces ONLY the remaining pending review
    updatePlan(db, plan.id, { reviewIntervals: [2, 14] });
    const rescheduled = scheduleReviewsForTopic(db, {
      planId: plan.id,
      subjectId: subject.id,
      topicId: topic.id,
      baseDate: '2026-11-20'
    });

    expect(rescheduled.map((r) => ({ interval: r.intervalDays, date: r.scheduledFor }))).toEqual([
      { interval: 2, date: '2026-11-22' },
      { interval: 14, date: '2026-12-04' }
    ]);
    expect(countPendingReviewsForTopic(db, topic.id)).toBe(2);

    const buckets = listReviews(db, plan.id, '2026-11-29');
    expect(buckets.overdue.map((r) => ({ id: r.id, daysOverdue: r.daysOverdue }))).toEqual([
      { id: rescheduled[0].id, daysOverdue: 7 }
    ]);
    expect(buckets.upcoming.map((r) => r.id)).toEqual([rescheduled[1].id]);
    expect(buckets.completed.map((r) => r.id)).toContain(doneReview.id);
    expect(buckets.completed.map((r) => r.id)).toContain(skippedReview.id);
    expect(buckets.completed.map((r) => r.id)).not.toContain(initial[2].id);
  });

  it('reverts completed reviews to pending when completing session is deleted or changes topic, while preserving reviews on source session deletion', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Magistratura', reviewIntervals: [1, 7] });
    const subject = createSubject(db, { planId: plan.id, name: 'Direito Civil' });
    const topic1 = createTopic(db, { subjectId: subject.id, title: 'Contratos' });
    const topic2 = createTopic(db, { subjectId: subject.id, title: 'Obrigações' });

    const sourceSession = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: topic1.id,
        studyDate: '2026-11-20',
        durationSeconds: 3600,
        mode: 'manual',
        scheduleReviews: true
      },
      '2026-11-29'
    );

    const beforeComplete = listReviews(db, plan.id, '2026-11-29');
    expect(beforeComplete.overdue).toHaveLength(2);
    const review1 = beforeComplete.overdue[0];
    const review2 = beforeComplete.overdue[1];
    expect(review1.scheduledFor).toBe('2026-11-21');
    expect(review1.daysOverdue).toBe(8);
    expect(review2.scheduledFor).toBe('2026-11-27');
    expect(review2.daysOverdue).toBe(2);

    // Deleting sourceSession keeps scheduled reviews intact with sourceSessionId = null
    deleteSession(db, sourceSession.id);
    const afterSourceDelete = listReviews(db, plan.id, '2026-11-29');
    expect(afterSourceDelete.overdue).toHaveLength(2);
    expect(afterSourceDelete.overdue.every((r) => r.sourceSessionId === null)).toBe(true);

    // Complete review1 via a session (even if scheduleReviews: true is passed, completing review takes precedence)
    const completingSession1 = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: topic1.id,
        studyDate: '2026-11-29',
        durationSeconds: 1800,
        mode: 'stopwatch',
        reviewId: review1.id,
        scheduleReviews: true
      },
      '2026-11-29'
    );

    const afterComplete = listReviews(db, plan.id, '2026-11-29');
    expect(afterComplete.overdue.map((r) => r.id)).toEqual([review2.id]);
    expect(afterComplete.completed).toHaveLength(1);
    expect(afterComplete.completed[0]).toMatchObject({
      id: review1.id,
      status: 'completed',
      completedSessionId: completingSession1.id,
      daysOverdue: 0
    });
    expect(afterComplete.completed[0].completedAt).toBeTruthy();

    // Deleting completingSession1 MUST revert review1 back to pending (not stay completed with NULL session!)
    deleteSession(db, completingSession1.id);
    const afterDeleteCompleting = listReviews(db, plan.id, '2026-11-29');
    expect(afterDeleteCompleting.completed).toHaveLength(0);
    expect(afterDeleteCompleting.overdue.map((r) => r.id)).toEqual([review1.id, review2.id]);
    const revertedReview1 = afterDeleteCompleting.overdue[0];
    expect(revertedReview1.status).toBe('pending');
    expect(revertedReview1.completedAt).toBeNull();
    expect(revertedReview1.completedSessionId).toBeNull();

    // Re-complete review1 via session2, then change session2's topicId -> must revert review1 back to pending
    const completingSession2 = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: topic1.id,
        studyDate: '2026-11-29',
        durationSeconds: 1500,
        mode: 'manual',
        reviewId: review1.id
      },
      '2026-11-29'
    );
    expect(listReviews(db, plan.id, '2026-11-29').completed).toHaveLength(1);

    const updatedSession2 = updateSession(
      db,
      completingSession2.id,
      { topicId: topic2.id },
      '2026-11-29'
    );
    expect(updatedSession2.topicId).toBe(topic2.id);

    const afterTopicChange = listReviews(db, plan.id, '2026-11-29');
    expect(afterTopicChange.completed).toHaveLength(0);
    expect(afterTopicChange.overdue.map((r) => r.id)).toEqual([review1.id, review2.id]);
    expect(afterTopicChange.overdue[0].completedAt).toBeNull();
    expect(afterTopicChange.overdue[0].completedSessionId).toBeNull();

    // Clearing questions to null/null and moving studyDate across cycle boundary via updateSession
    const cycle = saveCycleItems(
      db,
      plan.id,
      [{ subjectId: subject.id, targetMinutes: 60 }],
      '2026-11-25'
    );
    const editableSession = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: topic1.id,
        studyDate: '2026-11-28',
        durationSeconds: 1800,
        mode: 'manual',
        questionsCorrect: 5,
        questionsWrong: 5
      },
      '2026-11-29'
    );
    expect(editableSession.cycleId).toBe(cycle.id);
    expect(editableSession.accuracyPercent).toBe(50);

    const movedBeforeCycle = updateSession(
      db,
      editableSession.id,
      {
        studyDate: '2026-11-24',
        questionsCorrect: null,
        questionsWrong: null
      },
      '2026-11-29'
    );
    expect(movedBeforeCycle.cycleId).toBeNull();
    expect(movedBeforeCycle.questionsCorrect).toBeNull();
    expect(movedBeforeCycle.questionsWrong).toBeNull();
    expect(movedBeforeCycle.accuracyPercent).toBeNull();

    const movedBackIntoCycle = updateSession(
      db,
      editableSession.id,
      { studyDate: '2026-11-26' },
      '2026-11-29'
    );
    expect(movedBackIntoCycle.cycleId).toBe(cycle.id);

    // Moving studyDate before activeCycle.startedDate while linkToActiveCycle: true must STILL unlink cycleId
    const movedBeforeWithLinkTrue = updateSession(
      db,
      movedBackIntoCycle.id,
      { studyDate: '2026-11-20', linkToActiveCycle: true },
      '2026-11-29'
    );
    expect(movedBeforeWithLinkTrue.cycleId).toBeNull();

    // NOT_FOUND guards across reviews & sessions
    expectDomainError(() => countPendingReviewsForTopic(db, 99999), 'NOT_FOUND');
    expectDomainError(() => completeReview(db, 99999), 'NOT_FOUND');
    expectDomainError(() => rescheduleReview(db, 99999, '2026-12-01'), 'NOT_FOUND');
    expectDomainError(() => skipReview(db, 99999), 'NOT_FOUND');
    expectDomainError(() => updateSession(db, 99999, { durationSeconds: 600 }, '2026-11-29'), 'NOT_FOUND');
    expectDomainError(() => deleteSession(db, 99999), 'NOT_FOUND');
  });

  it('hides pending reviews of archived subjects from listReviews and restores them on unarchive, and supports reschedule', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'ENEM', reviewIntervals: [1, 7] });
    const bio = createSubject(db, { planId: plan.id, name: 'Biologia' });
    const chem = createSubject(db, { planId: plan.id, name: 'Química' });
    const bioTopic = createTopic(db, { subjectId: bio.id, title: 'Citologia' });
    const chemTopic = createTopic(db, { subjectId: chem.id, title: 'Estequiometria' });

    const bioReviews = scheduleReviewsForTopic(db, {
      planId: plan.id,
      subjectId: bio.id,
      topicId: bioTopic.id,
      baseDate: '2026-11-28'
    });
    scheduleReviewsForTopic(db, {
      planId: plan.id,
      subjectId: chem.id,
      topicId: chemTopic.id,
      baseDate: '2026-11-28'
    });

    // Complete one bio review before archiving
    completeReview(db, bioReviews[0].id);

    // Before archiving: today has 2 pending (bio +7 -> 12-05 upcoming, chem +1 -> 11-29 today)
    const initialBuckets = listReviews(db, plan.id, '2026-11-29');
    expect(initialBuckets.today.map((r) => r.subjectId)).toEqual([chem.id]);
    expect(initialBuckets.upcoming.map((r) => r.subjectId)).toEqual([bio.id, chem.id]);
    expect(initialBuckets.completed.map((r) => r.id)).toEqual([bioReviews[0].id]);

    // Reschedule bioReviews[1] to today
    const movedToToday = rescheduleReview(db, bioReviews[1].id, '2026-11-29');
    expect(movedToToday.scheduledFor).toBe('2026-11-29');
    expect(listReviews(db, plan.id, '2026-11-29').today.map((r) => r.id)).toContain(bioReviews[1].id);

    // Archive bio -> pending bioReviews[1] hidden, completed bioReviews[0] stays in history
    archiveSubject(db, bio.id);
    const whileArchived = listReviews(db, plan.id, '2026-11-29');
    expect(whileArchived.today.map((r) => r.subjectId)).toEqual([chem.id]);
    expect(whileArchived.upcoming.map((r) => r.subjectId)).toEqual([chem.id]);
    expect(whileArchived.completed.map((r) => r.id)).toEqual([bioReviews[0].id]);

    // Unarchive bio -> pending bioReviews[1] reappears
    unarchiveSubject(db, bio.id);
    const afterUnarchive = listReviews(db, plan.id, '2026-11-29');
    expect(afterUnarchive.today.map((r) => r.id)).toContain(bioReviews[1].id);

    // Cannot reschedule or skip an already completed review
    expectDomainError(() => rescheduleReview(db, bioReviews[0].id, '2026-12-01'), 'VALIDATION');
    expectDomainError(() => skipReview(db, bioReviews[0].id), 'VALIDATION');
    expectDomainError(() => rescheduleReview(db, bioReviews[1].id, '2026-02-30'), 'VALIDATION');
  });

  it('createMockExam from timer clears active_timer, calculates per-subject & overall %, supports update/delete, and enforces validation', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso Auditor' });
    const otherPlan = createPlan(db, { name: 'Outro' });
    const port = createSubject(db, { planId: plan.id, name: 'Português', color: '#2563EB' });
    const law = createSubject(db, { planId: plan.id, name: 'Direito Tributário', color: '#16A34A' });
    const emptySubj = createSubject(db, { planId: plan.id, name: 'Contabilidade', color: '#D97706' });
    const foreignSubj = createSubject(db, { planId: otherPlan.id, name: 'Inglês' });
    const archivedSubj = archiveSubject(
      db,
      createSubject(db, { planId: plan.id, name: 'Arquivada' }).id
    );

    const cycle = saveCycleItems(
      db,
      plan.id,
      [{ subjectId: port.id, targetMinutes: 60 }],
      '2026-11-20'
    );

    const t0 = new Date('2026-11-29T14:00:00.000Z');
    startTimer(db, { planId: plan.id, targetType: 'mock_exam', mode: 'stopwatch' }, t0);
    expect(getActiveTimer(db, t0)).not.toBeNull();

    // 18 / 25 = 72%
    const exam1 = createMockExam(
      db,
      {
        planId: plan.id,
        title: '  Simulado Geral #01  ',
        examDate: '2026-11-29',
        durationSeconds: 14400,
        mode: 'stopwatch',
        scores: [
          { subjectId: port.id, correctCount: 12, wrongCount: 3 },
          { subjectId: law.id, correctCount: 6, wrongCount: 4 },
          { subjectId: emptySubj.id, correctCount: 0, wrongCount: 0 }
        ],
        fromTimer: true
      },
      '2026-11-29'
    );

    expect(Object.getPrototypeOf(exam1)).toBe(Object.prototype);
    expect(Object.getPrototypeOf(exam1.scores[0])).toBe(Object.prototype);
    expect(getActiveTimer(db, t0)).toBeNull();

    expect(exam1).toMatchObject({
      planId: plan.id,
      title: 'Simulado Geral #01',
      examDate: '2026-11-29',
      durationSeconds: 14400,
      mode: 'stopwatch',
      totalCorrect: 18,
      totalWrong: 7,
      totalQuestions: 25,
      overallAccuracyPercent: 72
    });
    expect(exam1.scores).toEqual([
      {
        id: expect.any(Number),
        mockExamId: exam1.id,
        subjectId: port.id,
        subjectName: 'Português',
        subjectColor: '#2563EB',
        correctCount: 12,
        wrongCount: 3,
        totalQuestions: 15,
        accuracyPercent: 80
      },
      {
        id: expect.any(Number),
        mockExamId: exam1.id,
        subjectId: law.id,
        subjectName: 'Direito Tributário',
        subjectColor: '#16A34A',
        correctCount: 6,
        wrongCount: 4,
        totalQuestions: 10,
        accuracyPercent: 60
      },
      {
        id: expect.any(Number),
        mockExamId: exam1.id,
        subjectId: emptySubj.id,
        subjectName: 'Contabilidade',
        subjectColor: '#D97706',
        correctCount: 0,
        wrongCount: 0,
        totalQuestions: 0,
        accuracyPercent: null
      }
    ]);

    // Mock exam duration must NOT enter active study cycle
    expect(getActiveCycle(db, plan.id)?.id).toBe(cycle.id);
    expect(getActiveCycle(db, plan.id)?.totalStudiedSeconds).toBe(0);

    // Archive law after exam creation: exam history preserves it and updateMockExam still allows existing exam subjects
    archiveSubject(db, law.id);
    const updatedExam1 = updateMockExam(
      db,
      exam1.id,
      {
        title: 'Simulado #01 Corrigido',
        scores: [
          { subjectId: port.id, correctCount: 14, wrongCount: 1 },
          { subjectId: law.id, correctCount: 7, wrongCount: 3 }
        ]
      },
      '2026-11-29'
    );
    expect(updatedExam1.title).toBe('Simulado #01 Corrigido');
    expect(updatedExam1.totalCorrect).toBe(21);
    expect(updatedExam1.totalWrong).toBe(4);
    expect(updatedExam1.overallAccuracyPercent).toBe(84);

    // Adding a newly archived subject that was NOT already in exam1 must fail VALIDATION
    expectDomainError(
      () =>
        updateMockExam(
          db,
          exam1.id,
          {
            scores: [{ subjectId: archivedSubj.id, correctCount: 5, wrongCount: 5 }]
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );

    // Second exam on earlier date -> listMockExams ordered exam_date DESC, id DESC
    const exam2 = createMockExam(
      db,
      {
        planId: plan.id,
        title: 'Simulado Diagnóstico',
        examDate: '2026-11-20',
        durationSeconds: 7200,
        mode: 'manual',
        scores: [{ subjectId: port.id, correctCount: 5, wrongCount: 5 }]
      },
      '2026-11-29'
    );

    expect(listMockExams(db, plan.id).map((e) => e.id)).toEqual([exam1.id, exam2.id]);
    deleteMockExam(db, exam2.id);
    expect(listMockExams(db, plan.id).map((e) => e.id)).toEqual([exam1.id]);

    // Validation & atomic rollback with active_timer
    startTimer(db, { planId: plan.id, targetType: 'mock_exam', mode: 'stopwatch' }, t0);

    // Empty scores -> VALIDATION
    expectDomainError(
      () =>
        createMockExam(
          db,
          {
            planId: plan.id,
            title: 'Inválido',
            durationSeconds: 3600,
            mode: 'stopwatch',
            scores: [],
            fromTimer: true
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );
    expect(getActiveTimer(db, t0)).not.toBeNull();

    // All 0/0 scores -> VALIDATION
    expectDomainError(
      () =>
        createMockExam(
          db,
          {
            planId: plan.id,
            title: 'Zerado',
            durationSeconds: 3600,
            mode: 'manual',
            scores: [{ subjectId: port.id, correctCount: 0, wrongCount: 0 }]
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );

    // durationSeconds <= 0 -> VALIDATION
    expectDomainError(
      () =>
        createMockExam(
          db,
          {
            planId: plan.id,
            title: 'Sem tempo',
            durationSeconds: 0,
            mode: 'manual',
            scores: [{ subjectId: port.id, correctCount: 5, wrongCount: 5 }]
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );

    // Future examDate -> VALIDATION
    expectDomainError(
      () =>
        createMockExam(
          db,
          {
            planId: plan.id,
            title: 'Futuro',
            examDate: '2026-11-30',
            durationSeconds: 3600,
            mode: 'manual',
            scores: [{ subjectId: port.id, correctCount: 5, wrongCount: 5 }]
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );

    // Duplicate subjectId -> VALIDATION
    expectDomainError(
      () =>
        createMockExam(
          db,
          {
            planId: plan.id,
            title: 'Duplicado',
            durationSeconds: 3600,
            mode: 'manual',
            scores: [
              { subjectId: port.id, correctCount: 5, wrongCount: 5 },
              { subjectId: port.id, correctCount: 2, wrongCount: 1 }
            ]
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );

    // Foreign subject -> VALIDATION
    expectDomainError(
      () =>
        createMockExam(
          db,
          {
            planId: plan.id,
            title: 'Outro plano',
            durationSeconds: 3600,
            mode: 'manual',
            scores: [{ subjectId: foreignSubj.id, correctCount: 5, wrongCount: 5 }]
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );

    // Archived subject on create -> VALIDATION
    expectDomainError(
      () =>
        createMockExam(
          db,
          {
            planId: plan.id,
            title: 'Arquivada',
            durationSeconds: 3600,
            mode: 'manual',
            scores: [{ subjectId: archivedSubj.id, correctCount: 5, wrongCount: 5 }]
          },
          '2026-11-29'
        ),
      'VALIDATION'
    );

    // NOT_FOUND guards on mock exams
    expectDomainError(
      () => updateMockExam(db, 99999, { title: 'Inexistente' }, '2026-11-29'),
      'NOT_FOUND'
    );
    expectDomainError(() => deleteMockExam(db, 99999), 'NOT_FOUND');
  });

  it('persists, normalizes, updates, clears, and filters free-form session notes', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso TRF' });
    const otherPlan = createPlan(db, { name: 'Outro Plano' });
    const subject = createSubject(db, { planId: plan.id, name: 'Direito Constitucional' });
    const otherSubject = createSubject(db, { planId: otherPlan.id, name: 'Português' });
    const topic1 = createTopic(db, { subjectId: subject.id, title: 'Direitos Fundamentais' });
    const topic2 = createTopic(db, { subjectId: subject.id, title: 'Organização do Estado' });

    // Create with outer whitespace and internal line breaks -> trimmed outer, preserved internal \n
    const s1 = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: topic1.id,
        studyDate: '2026-11-28',
        durationSeconds: 1800,
        mode: 'stopwatch',
        notes: '  PDF 03 pág. 42\nRevisar art. 5º  '
      },
      '2026-12-02'
    );
    expect(s1.notes).toBe('PDF 03 pág. 42\nRevisar art. 5º');

    // Whitespace-only notes normalize to null
    const sWhitespace = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: topic1.id,
        studyDate: '2026-11-29',
        durationSeconds: 1200,
        mode: 'manual',
        notes: '   \n\t  '
      },
      '2026-12-02'
    );
    expect(sWhitespace.notes).toBeNull();

    // Exact 2000 chars succeeds; 2001 chars fails VALIDATION
    const maxNotes = 'x'.repeat(2000);
    const sMax = createSession(
      db,
      {
        planId: plan.id,
        subjectId: subject.id,
        topicId: null,
        studyDate: '2026-11-27',
        durationSeconds: 900,
        mode: 'manual',
        notes: maxNotes
      },
      '2026-12-02'
    );
    expect(sMax.notes).toBe(maxNotes);

    expectDomainError(
      () =>
        createSession(
          db,
          {
            planId: plan.id,
            subjectId: subject.id,
            studyDate: '2026-12-01',
            durationSeconds: 900,
            mode: 'manual',
            notes: 'x'.repeat(2001)
          },
          '2026-12-02'
        ),
      'VALIDATION'
    );

    // Newer session on same topic1 without notes must NOT hide s1 under onlyWithNotes: true
    const latestForTopic1 = listSessions(db, plan.id, {
      subjectId: subject.id,
      topicId: topic1.id,
      onlyWithNotes: true,
      limit: 1
    });
    expect(latestForTopic1.map((s) => s.id)).toEqual([s1.id]);
    expect(latestForTopic1[0].notes).toBe('PDF 03 pág. 42\nRevisar art. 5º');

    // Topic2 with no annotated session returns [] (no fallback to topic1 or subject-level note)
    expect(
      listSessions(db, plan.id, {
        subjectId: subject.id,
        topicId: topic2.id,
        onlyWithNotes: true,
        limit: 1
      })
    ).toEqual([]);

    // Subject-only lookup (no topicId) returns latest annotated session across the subject (including topicTitle)
    const latestForSubject = listSessions(db, plan.id, {
      subjectId: subject.id,
      onlyWithNotes: true,
      limit: 1
    });
    expect(latestForSubject.map((s) => s.id)).toEqual([s1.id]);
    expect(latestForSubject[0].topicTitle).toBe('Direitos Fundamentais');

    // Plan isolation: annotated session in otherPlan does not leak into plan
    createSession(
      db,
      {
        planId: otherPlan.id,
        subjectId: otherSubject.id,
        studyDate: '2026-12-02',
        durationSeconds: 1800,
        mode: 'manual',
        notes: 'Anotação de outro plano'
      },
      '2026-12-02'
    );
    expect(
      listSessions(db, plan.id, { onlyWithNotes: true }).every((s) => s.planId === plan.id)
    ).toBe(true);

    // Invalid topicId in filter -> NOT_FOUND
    expectDomainError(
      () => listSessions(db, plan.id, { topicId: 0 }),
      'NOT_FOUND'
    );

    // updateSession without notes preserves existing notes
    const untouchedNotes = updateSession(db, s1.id, { focusRating: 4 }, '2026-12-02');
    expect(untouchedNotes.notes).toBe('PDF 03 pág. 42\nRevisar art. 5º');

    // updateSession with updated text saves trimmed text
    const updatedNotes = updateSession(
      db,
      s1.id,
      { notes: '  Atualizado\nPág. 55  ' },
      '2026-12-02'
    );
    expect(updatedNotes.notes).toBe('Atualizado\nPág. 55');

    // updateSession with > 2000 chars fails VALIDATION
    expectDomainError(
      () => updateSession(db, s1.id, { notes: 'y'.repeat(2001) }, '2026-12-02'),
      'VALIDATION'
    );

    // updateSession with whitespace-only or null clears notes explicitly to null
    const clearedViaWhitespace = updateSession(db, s1.id, { notes: '   \n ' }, '2026-12-02');
    expect(clearedViaWhitespace.notes).toBeNull();

    const clearedViaNull = updateSession(db, sMax.id, { notes: null }, '2026-12-02');
    expect(clearedViaNull.notes).toBeNull();

    expect(
      listSessions(db, plan.id, {
        subjectId: subject.id,
        onlyWithNotes: true,
        limit: 1
      })
    ).toEqual([]);
  });
});
