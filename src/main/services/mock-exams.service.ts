import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateMockExamInput,
  MockExamScoreInput,
  MockExamScoreItem,
  MockExamWithScores,
  StudyMode,
  UpdateMockExamInput
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';
import { getPlanById } from './plans.service';
import {
  assertNotFutureDate,
  assertValidStudyMode,
  computeAccuracyPercent,
  isPositiveInt,
  requireNonNegativeInt,
  requirePositiveInt,
  requireRequiredText,
  requireSubjectInPlan,
  requireValidLocalDate,
  resolveTodayDate
} from './service-helpers';

interface MockExamRow {
  id: number;
  plan_id: number;
  title: string;
  exam_date: string;
  duration_seconds: number;
  mode: string;
  created_at: string;
  updated_at: string;
}

interface MockExamScoreJoinRow {
  id: number;
  mock_exam_id: number;
  subject_id: number;
  subject_name: string;
  subject_color: string;
  correct_count: number;
  wrong_count: number;
}

function validateAndNormalizeScores(
  db: DatabaseSync,
  planId: number,
  scores: MockExamScoreInput[],
  allowedArchivedSubjectIds?: ReadonlySet<number>
): MockExamScoreInput[] {
  if (!Array.isArray(scores) || scores.length === 0) {
    throw new DomainError('VALIDATION', 'O simulado deve conter notas de ao menos uma disciplina.');
  }

  const seenSubjects = new Set<number>();
  const normalized: MockExamScoreInput[] = [];

  for (const score of scores) {
    if (!score || typeof score !== 'object') {
      throw new DomainError('VALIDATION', 'Nota de simulado inválida.');
    }
    if (seenSubjects.has(score.subjectId)) {
      throw new DomainError('VALIDATION', 'Não é permitido repetir a mesma disciplina no simulado.');
    }

    requireSubjectInPlan(db, score.subjectId, planId, {
      allowArchived: allowedArchivedSubjectIds?.has(score.subjectId) ?? false
    });

    const correctCount = requireNonNegativeInt(score.correctCount, 'Acertos');
    const wrongCount = requireNonNegativeInt(score.wrongCount, 'Erros');

    seenSubjects.add(score.subjectId);
    normalized.push({
      subjectId: score.subjectId,
      correctCount,
      wrongCount
    });
  }

  if (!normalized.some((item) => item.correctCount + item.wrongCount > 0)) {
    throw new DomainError(
      'VALIDATION',
      'Informe ao menos uma disciplina com questões respondidas (acertos + erros > 0).'
    );
  }

  return normalized;
}

function mapScoreRow(row: MockExamScoreJoinRow): MockExamScoreItem {
  const correctCount = Number(row.correct_count);
  const wrongCount = Number(row.wrong_count);
  const totalQuestions = correctCount + wrongCount;

  return {
    id: Number(row.id),
    mockExamId: Number(row.mock_exam_id),
    subjectId: Number(row.subject_id),
    subjectName: String(row.subject_name),
    subjectColor: String(row.subject_color),
    correctCount,
    wrongCount,
    totalQuestions,
    accuracyPercent: computeAccuracyPercent(correctCount, totalQuestions)
  };
}

function buildMockExamWithScores(
  examRow: MockExamRow,
  scores: MockExamScoreItem[]
): MockExamWithScores {
  const totalCorrect = scores.reduce((sum, score) => sum + score.correctCount, 0);
  const totalWrong = scores.reduce((sum, score) => sum + score.wrongCount, 0);
  const totalQuestions = totalCorrect + totalWrong;
  const overallAccuracyPercent = computeAccuracyPercent(totalCorrect, totalQuestions) ?? 0;

  return {
    id: Number(examRow.id),
    planId: Number(examRow.plan_id),
    title: String(examRow.title),
    examDate: String(examRow.exam_date),
    durationSeconds: Number(examRow.duration_seconds),
    mode: String(examRow.mode) as StudyMode,
    createdAt: String(examRow.created_at),
    updatedAt: String(examRow.updated_at),
    totalCorrect,
    totalWrong,
    totalQuestions,
    overallAccuracyPercent,
    scores
  };
}

function getMockExamById(db: DatabaseSync, mockExamId: number): MockExamWithScores {
  if (!isPositiveInt(mockExamId)) {
    throw new DomainError('NOT_FOUND', `Simulado ${String(mockExamId)} não encontrado.`);
  }

  const examRow = db
    .prepare(
      `SELECT id, plan_id, title, exam_date, duration_seconds, mode, created_at, updated_at
       FROM mock_exams
       WHERE id = ?`
    )
    .get(mockExamId) as unknown as MockExamRow | undefined;

  if (!examRow) {
    throw new DomainError('NOT_FOUND', `Simulado ${mockExamId} não encontrado.`);
  }

  const scoreRows = db
    .prepare(
      `SELECT
        mes.id,
        mes.mock_exam_id,
        mes.subject_id,
        s.name AS subject_name,
        s.color AS subject_color,
        mes.correct_count,
        mes.wrong_count
       FROM mock_exam_scores mes
       INNER JOIN subjects s ON s.id = mes.subject_id
       WHERE mes.mock_exam_id = ?
       ORDER BY s.sort_order ASC, mes.id ASC`
    )
    .all(mockExamId) as unknown as MockExamScoreJoinRow[];

  return buildMockExamWithScores(examRow, scoreRows.map(mapScoreRow));
}

/**
 * Creates a mock exam and its per-subject scores atomically, optionally clearing the active timer.
 */
export function createMockExam(
  db: DatabaseSync,
  input: CreateMockExamInput,
  todayDate?: string
): MockExamWithScores {
  getPlanById(db, input.planId);
  const title = requireRequiredText(input.title, 'Título do simulado');
  const resolvedToday = resolveTodayDate(todayDate);
  const examDate =
    input.examDate !== undefined
      ? requireValidLocalDate(input.examDate, 'Data do simulado')
      : resolvedToday;
  assertNotFutureDate(examDate, resolvedToday, 'A data do simulado');

  const durationSeconds = requirePositiveInt(input.durationSeconds, 'Duração do simulado');
  const mode = assertValidStudyMode(input.mode);

  return withTransaction(db, () => {
    const scores = validateAndNormalizeScores(db, input.planId, input.scores);

    if (input.fromTimer === true) {
      db.prepare('DELETE FROM active_timer WHERE id = 1').run();
    }

    const nowIso = new Date().toISOString();
    const insertExamResult = db
      .prepare(
        `INSERT INTO mock_exams (
          plan_id,
          title,
          exam_date,
          duration_seconds,
          mode,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(input.planId, title, examDate, durationSeconds, mode, nowIso, nowIso);

    const mockExamId = Number(insertExamResult.lastInsertRowid);
    const insertScoreStmt = db.prepare(
      `INSERT INTO mock_exam_scores (mock_exam_id, subject_id, correct_count, wrong_count)
       VALUES (?, ?, ?, ?)`
    );
    for (const score of scores) {
      insertScoreStmt.run(mockExamId, score.subjectId, score.correctCount, score.wrongCount);
    }

    return getMockExamById(db, mockExamId);
  });
}

/**
 * Lists all mock exams of a study plan ordered newest first with per-subject and overall accuracy percentages.
 */
export function listMockExams(db: DatabaseSync, planId: number): MockExamWithScores[] {
  getPlanById(db, planId);

  const examRows = db
    .prepare(
      `SELECT id, plan_id, title, exam_date, duration_seconds, mode, created_at, updated_at
       FROM mock_exams
       WHERE plan_id = ?
       ORDER BY exam_date DESC, id DESC`
    )
    .all(planId) as unknown as MockExamRow[];

  if (examRows.length === 0) {
    return [];
  }

  const scoreRows = db
    .prepare(
      `SELECT
        mes.id,
        mes.mock_exam_id,
        mes.subject_id,
        s.name AS subject_name,
        s.color AS subject_color,
        mes.correct_count,
        mes.wrong_count
       FROM mock_exam_scores mes
       INNER JOIN mock_exams me ON me.id = mes.mock_exam_id
       INNER JOIN subjects s ON s.id = mes.subject_id
       WHERE me.plan_id = ?
       ORDER BY s.sort_order ASC, mes.id ASC`
    )
    .all(planId) as unknown as MockExamScoreJoinRow[];

  const scoresByExamId = new Map<number, MockExamScoreItem[]>();
  for (const row of scoreRows) {
    const examId = Number(row.mock_exam_id);
    const list = scoresByExamId.get(examId) ?? [];
    list.push(mapScoreRow(row));
    scoresByExamId.set(examId, list);
  }

  return examRows.map((examRow) =>
    buildMockExamWithScores(examRow, scoresByExamId.get(Number(examRow.id)) ?? [])
  );
}

/**
 * Updates an existing mock exam's metadata and/or per-subject scores atomically.
 */
export function updateMockExam(
  db: DatabaseSync,
  mockExamId: number,
  input: UpdateMockExamInput,
  todayDate?: string
): MockExamWithScores {
  const resolvedToday = resolveTodayDate(todayDate);

  return withTransaction(db, () => {
    const existing = getMockExamById(db, mockExamId);

    const nextTitle =
      input.title !== undefined
        ? requireRequiredText(input.title, 'Título do simulado')
        : existing.title;
    const nextExamDate =
      input.examDate !== undefined
        ? requireValidLocalDate(input.examDate, 'Data do simulado')
        : existing.examDate;
    assertNotFutureDate(nextExamDate, resolvedToday, 'A data do simulado');

    const nextDurationSeconds =
      input.durationSeconds !== undefined
        ? requirePositiveInt(input.durationSeconds, 'Duração do simulado')
        : existing.durationSeconds;

    if (input.scores !== undefined) {
      const existingSubjectIds = new Set(existing.scores.map((score) => score.subjectId));
      const normalizedScores = validateAndNormalizeScores(
        db,
        existing.planId,
        input.scores,
        existingSubjectIds
      );

      db.prepare('DELETE FROM mock_exam_scores WHERE mock_exam_id = ?').run(mockExamId);
      const insertScoreStmt = db.prepare(
        `INSERT INTO mock_exam_scores (mock_exam_id, subject_id, correct_count, wrong_count)
         VALUES (?, ?, ?, ?)`
      );
      for (const score of normalizedScores) {
        insertScoreStmt.run(mockExamId, score.subjectId, score.correctCount, score.wrongCount);
      }
    }

    const updatedAt = new Date().toISOString();
    db.prepare(
      `UPDATE mock_exams
       SET title = ?,
           exam_date = ?,
           duration_seconds = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(nextTitle, nextExamDate, nextDurationSeconds, updatedAt, mockExamId);

    return getMockExamById(db, mockExamId);
  });
}

/**
 * Deletes a mock exam and its per-subject scores.
 */
export function deleteMockExam(db: DatabaseSync, mockExamId: number): void {
  if (!isPositiveInt(mockExamId)) {
    throw new DomainError('NOT_FOUND', `Simulado ${String(mockExamId)} não encontrado.`);
  }

  const existing = db
    .prepare('SELECT id FROM mock_exams WHERE id = ?')
    .get(mockExamId) as { id: number } | undefined;
  if (!existing) {
    throw new DomainError('NOT_FOUND', `Simulado ${mockExamId} não encontrado.`);
  }

  db.prepare('DELETE FROM mock_exams WHERE id = ?').run(mockExamId);
}
