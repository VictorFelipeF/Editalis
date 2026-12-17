import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { DomainError } from '../../src/main/services/errors';
import { createPlan } from '../../src/main/services/plans.service';
import { scheduleReviewsForTopic } from '../../src/main/services/reviews.service';
import {
  SUBJECT_COLORS,
  archiveSubject,
  bulkCreateTopics,
  createSubject,
  createTopic,
  deleteSubject,
  deleteTopic,
  getPlanSyllabusProgress,
  listSubjects,
  listTopics,
  toggleTopicCompleted,
  unarchiveSubject,
  updateSubject,
  updateTopic
} from '../../src/main/services/syllabus.service';
import {
  getActiveTimer,
  pauseTimer,
  resumeTimer,
  startTimer
} from '../../src/main/services/timer.service';

describe('syllabus.service', () => {
  const openDbs: DatabaseSync[] = [];

  function createDb(): DatabaseSync {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    return db;
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('exposes 12 distinct valid hex SUBJECT_COLORS and deterministically cycles auto-assigned colors', () => {
    expect(SUBJECT_COLORS).toHaveLength(12);
    expect(new Set(SUBJECT_COLORS).size).toBe(12);
    for (const color of SUBJECT_COLORS) {
      expect(color).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }

    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso PF' });

    const createdColors: string[] = [];
    for (let i = 0; i < 13; i++) {
      const subject = createSubject(db, { planId: plan.id, name: `Matéria ${i + 1}` });
      expect(Object.getPrototypeOf(subject)).toBe(Object.prototype);
      expect(subject.sortOrder).toBe(i);
      createdColors.push(subject.color);
    }

    expect(createdColors.slice(0, 12)).toEqual([...SUBJECT_COLORS]);
    expect(createdColors[12]).toBe(SUBJECT_COLORS[0]);
  });

  it('validates subject inputs, supports explicit colors, updates, and archive/unarchive', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'OAB' });

    const created = createSubject(db, {
      planId: plan.id,
      name: '  Direito Constitucional  ',
      color: '#2563EB'
    });

    expect(created).toMatchObject({
      planId: plan.id,
      name: 'Direito Constitucional',
      color: '#2563EB',
      isArchived: false,
      totalTopics: 0,
      completedTopics: 0,
      completionPercent: null,
      sessionCount: 0,
      mockExamScoreCount: 0,
      canDelete: true
    });

    const updated = updateSubject(db, created.id, {
      name: 'Direito Const. Atualizado',
      color: '#16A34A'
    });
    expect(updated.name).toBe('Direito Const. Atualizado');
    expect(updated.color).toBe('#16A34A');

    const archived = archiveSubject(db, created.id);
    expect(archived.isArchived).toBe(true);
    expect(listSubjects(db, plan.id)).toEqual([]);
    expect(listSubjects(db, plan.id, { includeArchived: true })).toHaveLength(1);

    const unarchived = unarchiveSubject(db, created.id);
    expect(unarchived.isArchived).toBe(false);
    expect(listSubjects(db, plan.id)).toHaveLength(1);

    expect(() => createSubject(db, { planId: 999, name: 'Inexistente' })).toThrowError(DomainError);
    expect(() => createSubject(db, { planId: plan.id, name: '   ' })).toThrowError(DomainError);
    expect(() =>
      createSubject(db, { planId: plan.id, name: 'Ok', color: 'not-a-color' })
    ).toThrowError(DomainError);
    expect(() => updateSubject(db, 999, { name: 'X' })).toThrowError(DomainError);
    expect(() => updateSubject(db, created.id, { name: '' })).toThrowError(DomainError);
    expect(() => updateSubject(db, created.id, { color: '#123' })).toThrowError(DomainError);
  });

  it('bulkCreateTopics trims lines, skips blanks, and preserves official numbering in exact sortOrder', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'TRF' });
    const subject = createSubject(db, { planId: plan.id, name: 'Direito Constitucional' });

    const first = createTopic(db, { subjectId: subject.id, title: '  0. Introdução  ' });
    expect(Object.getPrototypeOf(first)).toBe(Object.prototype);
    expect(first.title).toBe('0. Introdução');
    expect(first.sortOrder).toBe(0);

    const rawText = '  1.1 Princípios  \r\n\r\n  1.2 Direitos Fundamentais\n   \n2. Organização ';
    const bulk = bulkCreateTopics(db, { subjectId: subject.id, rawText });

    expect(bulk.map((t) => t.title)).toEqual([
      '1.1 Princípios',
      '1.2 Direitos Fundamentais',
      '2. Organização'
    ]);
    expect(bulk.map((t) => t.sortOrder)).toEqual([1, 2, 3]);

    const listed = listTopics(db, subject.id);
    expect(listed.map((t) => t.title)).toEqual([
      '0. Introdução',
      '1.1 Princípios',
      '1.2 Direitos Fundamentais',
      '2. Organização'
    ]);

    expect(() =>
      bulkCreateTopics(db, { subjectId: subject.id, rawText: '  \r\n \n\t  ' })
    ).toThrowError(DomainError);

    try {
      bulkCreateTopics(db, { subjectId: subject.id, rawText: '\n  \n' });
    } catch (err) {
      expect((err as DomainError).code).toBe('VALIDATION');
    }
  });

  it('getPlanSyllabusProgress returns null when empty, computes active %, and excludes archived subjects', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Auditor Fiscal' });

    expect(getPlanSyllabusProgress(db, plan.id)).toEqual({
      totalTopics: 0,
      completedTopics: 0,
      completionPercent: null
    });

    const activeSubject = createSubject(db, { planId: plan.id, name: 'Contabilidade' });
    const toArchiveSubject = createSubject(db, { planId: plan.id, name: 'TI' });

    const [t1, t2] = bulkCreateTopics(db, {
      subjectId: activeSubject.id,
      rawText: '1. Balanço\n2. DRE'
    });
    const [t3, t4] = bulkCreateTopics(db, {
      subjectId: toArchiveSubject.id,
      rawText: '1. SQL\n2. Redes'
    });

    toggleTopicCompleted(db, t1.id, true);
    toggleTopicCompleted(db, t2.id, true);
    toggleTopicCompleted(db, t3.id, true);
    // t4 remains incomplete

    expect(getPlanSyllabusProgress(db, plan.id)).toEqual({
      totalTopics: 4,
      completedTopics: 3,
      completionPercent: 75
    });

    // Archiving the incomplete subject lets the active plan syllabus reach 100%
    archiveSubject(db, toArchiveSubject.id);

    expect(getPlanSyllabusProgress(db, plan.id)).toEqual({
      totalTopics: 2,
      completedTopics: 2,
      completionPercent: 100
    });

    // Unarchiving brings it back to 75%
    unarchiveSubject(db, toArchiveSubject.id);
    expect(getPlanSyllabusProgress(db, plan.id)).toEqual({
      totalTopics: 4,
      completedTopics: 3,
      completionPercent: 75
    });

    // Toggling t4 completed also reaches 100%
    const completedT4 = toggleTopicCompleted(db, t4.id, true);
    expect(completedT4.isCompleted).toBe(true);
    expect(completedT4.completedAt).not.toBeNull();

    expect(getPlanSyllabusProgress(db, plan.id).completionPercent).toBe(100);

    const uncheckedT4 = toggleTopicCompleted(db, t4.id, false);
    expect(uncheckedT4.isCompleted).toBe(false);
    expect(uncheckedT4.completedAt).toBeNull();
  });

  it('deleteSubject succeeds when clean and throws SUBJECT_HAS_HISTORY when referenced by sessions or mock exam scores', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'MPF' });

    const cleanSubject = createSubject(db, { planId: plan.id, name: 'Vazia' });
    createTopic(db, { subjectId: cleanSubject.id, title: 'Tópico descartável' });

    deleteSubject(db, cleanSubject.id);
    expect(listSubjects(db, plan.id, { includeArchived: true })).toEqual([]);

    const withSession = createSubject(db, { planId: plan.id, name: 'Com Sessão' });
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO study_sessions (
        plan_id, subject_id, topic_id, cycle_id, study_date, duration_seconds, mode, created_at, updated_at
      ) VALUES (?, ?, NULL, NULL, '2026-11-20', 1800, 'manual', ?, ?)`
    ).run(plan.id, withSession.id, now, now);

    expect(() => deleteSubject(db, withSession.id)).toThrowError(DomainError);
    try {
      deleteSubject(db, withSession.id);
    } catch (err) {
      expect((err as DomainError).code).toBe('SUBJECT_HAS_HISTORY');
    }

    const withMockExam = createSubject(db, { planId: plan.id, name: 'Com Simulado' });
    const examRes = db
      .prepare(
        `INSERT INTO mock_exams (plan_id, title, exam_date, duration_seconds, mode, created_at, updated_at)
         VALUES (?, 'Simulado 1', '2026-11-21', 7200, 'manual', ?, ?)`
      )
      .run(plan.id, now, now);
    db.prepare(
      `INSERT INTO mock_exam_scores (mock_exam_id, subject_id, correct_count, wrong_count)
       VALUES (?, ?, 8, 2)`
    ).run(Number(examRes.lastInsertRowid), withMockExam.id);

    expect(() => deleteSubject(db, withMockExam.id)).toThrowError(DomainError);
    try {
      deleteSubject(db, withMockExam.id);
    } catch (err) {
      expect((err as DomainError).code).toBe('SUBJECT_HAS_HISTORY');
    }

    const stats = listSubjects(db, plan.id);
    expect(stats.find((s) => s.id === withSession.id)?.canDelete).toBe(false);
    expect(stats.find((s) => s.id === withMockExam.id)?.canDelete).toBe(false);
  });

  it('deleteTopic deletes pending reviews while preserving study_sessions with topic_id = null', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Magistratura' });
    const subject = createSubject(db, { planId: plan.id, name: 'Civil' });
    const topic = createTopic(db, { subjectId: subject.id, title: 'Contratos' });
    const otherTopic = createTopic(db, { subjectId: subject.id, title: 'Obrigações' });
    const now = new Date().toISOString();

    const sessionRes = db
      .prepare(
        `INSERT INTO study_sessions (
          plan_id, subject_id, topic_id, cycle_id, study_date, duration_seconds, mode,
          questions_correct, questions_wrong, difficulty_rating, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, '2026-11-25', 3600, 'stopwatch', 8, 2, 3, ?, ?)`
      )
      .run(plan.id, subject.id, topic.id, now, now);
    const sessionId = Number(sessionRes.lastInsertRowid);

    db.prepare(
      `INSERT INTO reviews (
        plan_id, subject_id, topic_id, source_session_id, interval_days, scheduled_for, status, created_at
      ) VALUES (?, ?, ?, ?, 1, '2026-11-26', 'pending', ?)`
    ).run(plan.id, subject.id, topic.id, sessionId, now);

    db.prepare(
      `INSERT INTO reviews (
        plan_id, subject_id, topic_id, source_session_id, interval_days, scheduled_for, status, created_at
      ) VALUES (?, ?, ?, NULL, 1, '2026-11-26', 'pending', ?)`
    ).run(plan.id, subject.id, otherTopic.id, now);

    deleteTopic(db, topic.id);

    expect(listTopics(db, subject.id).map((t) => t.id)).toEqual([otherTopic.id]);

    const sessionRow = db
      .prepare('SELECT id, topic_id, duration_seconds FROM study_sessions WHERE id = ?')
      .get(sessionId) as { id: number; topic_id: number | null; duration_seconds: number } | undefined;
    expect(sessionRow).toBeDefined();
    expect(sessionRow?.topic_id).toBeNull();
    expect(sessionRow?.duration_seconds).toBe(3600);

    const remainingTopicReviews = db
      .prepare('SELECT topic_id FROM reviews')
      .all() as { topic_id: number }[];
    expect(remainingTopicReviews.map((r) => Number(r.topic_id))).toEqual([otherTopic.id]);
  });

  it('aggregates listTopics stats and avoids Cartesian count multiplication in listSubjects', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Receita Federal' });
    const subject = createSubject(db, { planId: plan.id, name: 'Tributário' });
    const [t1, t2] = bulkCreateTopics(db, {
      subjectId: subject.id,
      rawText: '1. Competência\n2. Impostos'
    });
    const now = new Date().toISOString();

    // Topic 1: 2 sessions (8+6=14 correct, 2+4=6 wrong -> 70%), difficulty ratings 4 and NULL -> avg 4
    db.prepare(
      `INSERT INTO study_sessions (
        plan_id, subject_id, topic_id, cycle_id, study_date, duration_seconds, mode,
        questions_correct, questions_wrong, difficulty_rating, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, '2026-11-20', 1800, 'manual', 8, 2, 4, ?, ?)`
    ).run(plan.id, subject.id, t1.id, now, now);

    db.prepare(
      `INSERT INTO study_sessions (
        plan_id, subject_id, topic_id, cycle_id, study_date, duration_seconds, mode,
        questions_correct, questions_wrong, difficulty_rating, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, '2026-11-21', 1800, 'manual', 6, 4, NULL, ?, ?)`
    ).run(plan.id, subject.id, t1.id, now, now);

    // Reviews on t1: 1 completed, 2 pending, 1 skipped
    db.prepare(
      `INSERT INTO reviews (
        plan_id, subject_id, topic_id, interval_days, scheduled_for, status, completed_at, created_at
      ) VALUES
        (?, ?, ?, 1, '2026-11-21', 'completed', '2026-11-21T14:00:00.000Z', ?),
        (?, ?, ?, 7, '2026-11-28', 'pending', NULL, ?),
        (?, ?, ?, 30, '2026-12-21', 'pending', NULL, ?),
        (?, ?, ?, 1, '2026-11-19', 'skipped', NULL, ?)`
    ).run(
      plan.id, subject.id, t1.id, now,
      plan.id, subject.id, t1.id, now,
      plan.id, subject.id, t1.id, now,
      plan.id, subject.id, t1.id, now
    );

    const examRes = db
      .prepare(
        `INSERT INTO mock_exams (plan_id, title, exam_date, duration_seconds, mode, created_at, updated_at)
         VALUES (?, 'Simulado Tributário', '2026-11-22', 3600, 'manual', ?, ?)`
      )
      .run(plan.id, now, now);
    db.prepare(
      `INSERT INTO mock_exam_scores (mock_exam_id, subject_id, correct_count, wrong_count)
       VALUES (?, ?, 10, 5)`
    ).run(Number(examRes.lastInsertRowid), subject.id);

    const updatedT2 = updateTopic(db, t2.id, { title: '2. Impostos Federais' });
    expect(updatedT2.title).toBe('2. Impostos Federais');

    const topics = listTopics(db, subject.id);
    expect(topics).toHaveLength(2);
    expect(topics[0]).toMatchObject({
      id: t1.id,
      sessionCount: 2,
      questionsCorrect: 14,
      questionsWrong: 6,
      accuracyPercent: 70,
      avgDifficulty: 4,
      lastReviewDate: '2026-11-21T14:00:00.000Z',
      pendingReviewsCount: 2
    });
    expect(topics[1]).toMatchObject({
      id: t2.id,
      title: '2. Impostos Federais',
      sessionCount: 0,
      questionsCorrect: 0,
      questionsWrong: 0,
      accuracyPercent: null,
      avgDifficulty: null,
      lastReviewDate: null,
      pendingReviewsCount: 0
    });

    const subjects = listSubjects(db, plan.id);
    expect(subjects).toHaveLength(1);
    expect(subjects[0]).toMatchObject({
      id: subject.id,
      totalTopics: 2,
      completedTopics: 0,
      completionPercent: 0,
      sessionCount: 2,
      mockExamScoreCount: 1,
      canDelete: false
    });
  });

  it('archiveSubject clears active_timer subject/topic/review references while preserving elapsed seconds and status', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso PF' });
    const targetSubject = createSubject(db, { planId: plan.id, name: 'Direito Penal' });
    const otherSubject = createSubject(db, { planId: plan.id, name: 'Informática' });
    const topic = createTopic(db, { subjectId: targetSubject.id, title: 'Inquérito Policial' });
    const [pendingReview] = scheduleReviewsForTopic(db, {
      planId: plan.id,
      subjectId: targetSubject.id,
      topicId: topic.id,
      baseDate: '2026-11-29'
    });

    const t0 = new Date('2026-11-29T10:00:00.000Z');
    startTimer(
      db,
      {
        planId: plan.id,
        targetType: 'session',
        subjectId: targetSubject.id,
        topicId: topic.id,
        reviewId: pendingReview.id,
        mode: 'stopwatch'
      },
      t0
    );

    const t1 = new Date('2026-11-29T10:07:00.000Z'); // +420s accumulated
    pauseTimer(db, t1);
    const t2 = new Date('2026-11-29T10:10:00.000Z');
    resumeTimer(db, t2);

    // Archiving an unrelated subject must leave the active timer untouched
    archiveSubject(db, otherSubject.id);
    const untouchedTimer = getActiveTimer(db, t2);
    expect(untouchedTimer).toMatchObject({
      subjectId: targetSubject.id,
      topicId: topic.id,
      reviewId: pendingReview.id,
      accumulatedSeconds: 420,
      status: 'running'
    });

    // Archiving the targeted subject clears subjectId/topicId/reviewId while keeping elapsed time and running status
    const archived = archiveSubject(db, targetSubject.id);
    expect(archived.isArchived).toBe(true);

    const t3 = new Date('2026-11-29T10:11:00.000Z'); // +60s while running
    const updatedTimer = getActiveTimer(db, t3);
    expect(updatedTimer).not.toBeNull();
    expect(updatedTimer).toMatchObject({
      planId: plan.id,
      targetType: 'session',
      subjectId: null,
      topicId: null,
      reviewId: null,
      status: 'running',
      accumulatedSeconds: 420,
      currentAccumulatedSeconds: 480
    });
  });
});
