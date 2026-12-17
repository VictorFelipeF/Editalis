import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateSessionInput,
  SessionListFilter,
  StudyMode,
  StudySessionWithMeta,
  UpdateSessionInput
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { getActiveCycle } from './cycles.service';
import { DomainError } from './errors';
import { getPlanById } from './plans.service';
import { completeReviewInTx, scheduleReviewsForTopicInTx } from './reviews.service';
import {
  assertNotFutureDate,
  assertValidStudyMode,
  computeAccuracyPercent,
  isPositiveInt,
  requireNonNegativeInt,
  requirePositiveInt,
  requireSubjectInPlan,
  requireTopicInSubject,
  requireValidLocalDate,
  resolveTodayDate
} from './service-helpers';

const MAX_SESSION_NOTES_LENGTH = 2000;

interface SessionJoinRow {
  id: number;
  plan_id: number;
  subject_id: number;
  topic_id: number | null;
  cycle_id: number | null;
  study_date: string;
  duration_seconds: number;
  mode: string;
  questions_correct: number | null;
  questions_wrong: number | null;
  focus_rating: number | null;
  difficulty_rating: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  subject_name: string;
  subject_color: string;
  topic_title: string | null;
}

interface ReviewLinkRow {
  id: number;
  plan_id: number;
  subject_id: number;
  topic_id: number;
  status: string;
}

const SESSION_JOIN_SELECT = `
  SELECT
    ss.id,
    ss.plan_id,
    ss.subject_id,
    ss.topic_id,
    ss.cycle_id,
    ss.study_date,
    ss.duration_seconds,
    ss.mode,
    ss.questions_correct,
    ss.questions_wrong,
    ss.focus_rating,
    ss.difficulty_rating,
    ss.notes,
    ss.created_at,
    ss.updated_at,
    s.name AS subject_name,
    s.color AS subject_color,
    tp.title AS topic_title
  FROM study_sessions ss
  INNER JOIN subjects s ON s.id = ss.subject_id
  LEFT JOIN topics tp ON tp.id = ss.topic_id
`;

function normalizeNotes(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new DomainError('VALIDATION', 'Anotações devem ser um texto.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_SESSION_NOTES_LENGTH) {
    throw new DomainError(
      'VALIDATION',
      `Anotações devem ter no máximo ${MAX_SESSION_NOTES_LENGTH} caracteres.`
    );
  }
  return trimmed;
}

function normalizeRating(value: number | null | undefined, label: string): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    throw new DomainError('VALIDATION', `${label} deve ser um inteiro entre 1 e 5.`);
  }
  return value;
}

function normalizeQuestions(
  questionsCorrect: number | null | undefined,
  questionsWrong: number | null | undefined
): { questionsCorrect: number | null; questionsWrong: number | null } {
  const hasCorrect = questionsCorrect !== undefined && questionsCorrect !== null;
  const hasWrong = questionsWrong !== undefined && questionsWrong !== null;

  if (!hasCorrect && !hasWrong) {
    return { questionsCorrect: null, questionsWrong: null };
  }

  return {
    questionsCorrect: hasCorrect ? requireNonNegativeInt(questionsCorrect, 'Acertos') : 0,
    questionsWrong: hasWrong ? requireNonNegativeInt(questionsWrong, 'Erros') : 0
  };
}

function mapSessionRow(row: SessionJoinRow): StudySessionWithMeta {
  const questionsCorrect = row.questions_correct === null ? null : Number(row.questions_correct);
  const questionsWrong = row.questions_wrong === null ? null : Number(row.questions_wrong);
  const totalQuestions =
    questionsCorrect === null && questionsWrong === null
      ? 0
      : (questionsCorrect ?? 0) + (questionsWrong ?? 0);

  return {
    id: Number(row.id),
    planId: Number(row.plan_id),
    subjectId: Number(row.subject_id),
    topicId: row.topic_id === null ? null : Number(row.topic_id),
    cycleId: row.cycle_id === null ? null : Number(row.cycle_id),
    studyDate: String(row.study_date),
    durationSeconds: Number(row.duration_seconds),
    mode: String(row.mode) as StudyMode,
    questionsCorrect,
    questionsWrong,
    focusRating: row.focus_rating === null ? null : Number(row.focus_rating),
    difficultyRating: row.difficulty_rating === null ? null : Number(row.difficulty_rating),
    notes: row.notes === null ? null : String(row.notes),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    subjectName: String(row.subject_name),
    subjectColor: String(row.subject_color),
    topicTitle: row.topic_title === null ? null : String(row.topic_title),
    accuracyPercent:
      questionsCorrect === null ? null : computeAccuracyPercent(questionsCorrect, totalQuestions)
  };
}

function getSessionById(db: DatabaseSync, sessionId: number): StudySessionWithMeta {
  if (!isPositiveInt(sessionId)) {
    throw new DomainError('NOT_FOUND', `Sessão ${String(sessionId)} não encontrada.`);
  }

  const row = db
    .prepare(`${SESSION_JOIN_SELECT} WHERE ss.id = ?`)
    .get(sessionId) as unknown as SessionJoinRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Sessão ${sessionId} não encontrada.`);
  }

  return mapSessionRow(row);
}

/**
 * Records a study session atomically, optionally clearing the active timer, linking the active cycle,
 * completing a target review, or scheduling spaced reviews for the studied topic.
 */
export function createSession(
  db: DatabaseSync,
  input: CreateSessionInput,
  todayDate?: string
): StudySessionWithMeta {
  getPlanById(db, input.planId);
  const resolvedToday = resolveTodayDate(todayDate);
  const studyDate =
    input.studyDate !== undefined
      ? requireValidLocalDate(input.studyDate, 'Data da sessão')
      : resolvedToday;
  assertNotFutureDate(studyDate, resolvedToday, 'A data da sessão');

  const durationSeconds = requirePositiveInt(input.durationSeconds, 'Duração da sessão');
  const mode = assertValidStudyMode(input.mode);
  const questions = normalizeQuestions(input.questionsCorrect, input.questionsWrong);
  const focusRating = normalizeRating(input.focusRating, 'Nota de foco');
  const difficultyRating = normalizeRating(input.difficultyRating, 'Nota de dificuldade');
  const notes = normalizeNotes(input.notes);

  return withTransaction(db, () => {
    requireSubjectInPlan(db, input.subjectId, input.planId);

    const reviewId = input.reviewId ?? null;
    let topicId: number | null;

    if (reviewId !== null) {
      if (!isPositiveInt(reviewId)) {
        throw new DomainError('NOT_FOUND', `Revisão ${String(reviewId)} não encontrada.`);
      }
      const reviewRow = db
        .prepare('SELECT id, plan_id, subject_id, topic_id, status FROM reviews WHERE id = ?')
        .get(reviewId) as unknown as ReviewLinkRow | undefined;
      if (!reviewRow) {
        throw new DomainError('NOT_FOUND', `Revisão ${reviewId} não encontrada.`);
      }
      if (String(reviewRow.status) !== 'pending') {
        throw new DomainError('VALIDATION', 'Somente revisões pendentes podem ser concluídas.');
      }
      if (Number(reviewRow.plan_id) !== input.planId) {
        throw new DomainError('VALIDATION', 'A revisão informada não pertence ao plano da sessão.');
      }
      if (Number(reviewRow.subject_id) !== input.subjectId) {
        throw new DomainError(
          'VALIDATION',
          'A revisão informada não pertence à disciplina da sessão.'
        );
      }

      const reviewTopicId = Number(reviewRow.topic_id);
      if (input.topicId !== undefined && input.topicId !== reviewTopicId) {
        throw new DomainError('VALIDATION', 'O tópico da sessão não corresponde ao tópico da revisão.');
      }
      topicId = reviewTopicId;
    } else {
      topicId = input.topicId ?? null;
    }

    if (topicId !== null) {
      requireTopicInSubject(db, topicId, input.subjectId);
    }

    let cycleId: number | null = null;
    if (input.linkToActiveCycle !== false) {
      const activeCycle = getActiveCycle(db, input.planId);
      if (activeCycle && studyDate >= activeCycle.startedDate) {
        cycleId = activeCycle.id;
      }
    }

    if (input.fromTimer === true) {
      db.prepare('DELETE FROM active_timer WHERE id = 1').run();
    }

    const nowIso = new Date().toISOString();
    const insertResult = db
      .prepare(
        `INSERT INTO study_sessions (
          plan_id,
          subject_id,
          topic_id,
          cycle_id,
          study_date,
          duration_seconds,
          mode,
          questions_correct,
          questions_wrong,
          focus_rating,
          difficulty_rating,
          notes,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.planId,
        input.subjectId,
        topicId,
        cycleId,
        studyDate,
        durationSeconds,
        mode,
        questions.questionsCorrect,
        questions.questionsWrong,
        focusRating,
        difficultyRating,
        notes,
        nowIso,
        nowIso
      );

    const sessionId = Number(insertResult.lastInsertRowid);

    if (reviewId !== null) {
      completeReviewInTx(db, reviewId, sessionId);
    } else if (input.scheduleReviews === true && topicId !== null) {
      scheduleReviewsForTopicInTx(db, {
        planId: input.planId,
        subjectId: input.subjectId,
        topicId,
        baseDate: studyDate,
        sourceSessionId: sessionId
      });
    }

    return getSessionById(db, sessionId);
  });
}

/**
 * Lists study sessions for a plan filtered by optional date range, subject, and limit, newest first.
 */
export function listSessions(
  db: DatabaseSync,
  planId: number,
  filter?: SessionListFilter
): StudySessionWithMeta[] {
  getPlanById(db, planId);

  const conditions: string[] = ['ss.plan_id = ?'];
  const params: (number | string)[] = [planId];

  if (filter?.startDate !== undefined) {
    conditions.push('ss.study_date >= ?');
    params.push(requireValidLocalDate(filter.startDate, 'Data inicial do filtro'));
  }
  if (filter?.endDate !== undefined) {
    conditions.push('ss.study_date <= ?');
    params.push(requireValidLocalDate(filter.endDate, 'Data final do filtro'));
  }
  if (filter?.subjectId !== undefined) {
    if (!isPositiveInt(filter.subjectId)) {
      throw new DomainError('NOT_FOUND', `Disciplina ${String(filter.subjectId)} não encontrada.`);
    }
    conditions.push('ss.subject_id = ?');
    params.push(filter.subjectId);
  }
  if (filter?.topicId !== undefined) {
    if (!isPositiveInt(filter.topicId)) {
      throw new DomainError('NOT_FOUND', `Tópico ${String(filter.topicId)} não encontrado.`);
    }
    conditions.push('ss.topic_id = ?');
    params.push(filter.topicId);
  }
  if (filter?.onlyWithNotes === true) {
    conditions.push("ss.notes IS NOT NULL AND TRIM(ss.notes) != ''");
  }

  let limitClause = '';
  if (filter?.limit !== undefined) {
    const limit = requirePositiveInt(filter.limit, 'Limite da listagem');
    limitClause = 'LIMIT ?';
    params.push(limit);
  }

  const sql = `
    ${SESSION_JOIN_SELECT}
    WHERE ${conditions.join(' AND ')}
    ORDER BY ss.study_date DESC, ss.id DESC
    ${limitClause}
  `;

  const rows = db.prepare(sql).all(...params) as unknown as SessionJoinRow[];
  return rows.map(mapSessionRow);
}

/**
 * Updates an existing study session and reverts any completed review linked to it if subject or topic changes.
 */
export function updateSession(
  db: DatabaseSync,
  sessionId: number,
  patch: UpdateSessionInput,
  todayDate?: string
): StudySessionWithMeta {
  const resolvedToday = resolveTodayDate(todayDate);

  return withTransaction(db, () => {
    const existing = getSessionById(db, sessionId);

    const nextSubjectId = patch.subjectId !== undefined ? patch.subjectId : existing.subjectId;
    if (patch.subjectId !== undefined) {
      requireSubjectInPlan(db, nextSubjectId, existing.planId, {
        allowArchived: nextSubjectId === existing.subjectId
      });
    }

    let nextTopicId: number | null;
    if (patch.topicId !== undefined) {
      nextTopicId = patch.topicId;
    } else if (nextSubjectId !== existing.subjectId) {
      nextTopicId = null;
    } else {
      nextTopicId = existing.topicId;
    }

    if (nextTopicId !== null) {
      requireTopicInSubject(db, nextTopicId, nextSubjectId);
    }

    const nextStudyDate =
      patch.studyDate !== undefined
        ? requireValidLocalDate(patch.studyDate, 'Data da sessão')
        : existing.studyDate;
    assertNotFutureDate(nextStudyDate, resolvedToday, 'A data da sessão');

    const nextDurationSeconds =
      patch.durationSeconds !== undefined
        ? requirePositiveInt(patch.durationSeconds, 'Duração da sessão')
        : existing.durationSeconds;

    const nextQuestions = normalizeQuestions(
      patch.questionsCorrect !== undefined ? patch.questionsCorrect : existing.questionsCorrect,
      patch.questionsWrong !== undefined ? patch.questionsWrong : existing.questionsWrong
    );

    const nextFocusRating =
      patch.focusRating !== undefined
        ? normalizeRating(patch.focusRating, 'Nota de foco')
        : existing.focusRating;
    const nextDifficultyRating =
      patch.difficultyRating !== undefined
        ? normalizeRating(patch.difficultyRating, 'Nota de dificuldade')
        : existing.difficultyRating;
    const nextNotes =
      patch.notes !== undefined ? normalizeNotes(patch.notes) : existing.notes;

    let nextCycleId = existing.cycleId;
    if (patch.linkToActiveCycle === false) {
      nextCycleId = null;
    } else if (patch.linkToActiveCycle === true || patch.studyDate !== undefined) {
      const activeCycle = getActiveCycle(db, existing.planId);
      if (activeCycle) {
        if (existing.cycleId === activeCycle.id && nextStudyDate < activeCycle.startedDate) {
          nextCycleId = null;
        } else if (existing.cycleId === null && nextStudyDate >= activeCycle.startedDate) {
          nextCycleId = activeCycle.id;
        }
      }
    }

    // Revert any completed review tied to this session if its subject or topic moved away.
    if (nextSubjectId !== existing.subjectId || nextTopicId !== existing.topicId) {
      db.prepare(
        `UPDATE reviews
         SET status = 'pending',
             completed_at = NULL,
             completed_session_id = NULL
         WHERE completed_session_id = ?`
      ).run(sessionId);
    }

    const updatedAt = new Date().toISOString();
    db.prepare(
      `UPDATE study_sessions
       SET subject_id = ?,
           topic_id = ?,
           cycle_id = ?,
           study_date = ?,
           duration_seconds = ?,
           questions_correct = ?,
           questions_wrong = ?,
           focus_rating = ?,
           difficulty_rating = ?,
           notes = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      nextSubjectId,
      nextTopicId,
      nextCycleId,
      nextStudyDate,
      nextDurationSeconds,
      nextQuestions.questionsCorrect,
      nextQuestions.questionsWrong,
      nextFocusRating,
      nextDifficultyRating,
      nextNotes,
      updatedAt,
      sessionId
    );

    return getSessionById(db, sessionId);
  });
}

/**
 * Deletes a study session inside a transaction, explicitly reverting any review it completed back to `pending`
 * while preserving reviews where it was only the `source_session_id`.
 */
export function deleteSession(db: DatabaseSync, sessionId: number): void {
  if (!isPositiveInt(sessionId)) {
    throw new DomainError('NOT_FOUND', `Sessão ${String(sessionId)} não encontrada.`);
  }

  withTransaction(db, () => {
    const existing = db
      .prepare('SELECT id FROM study_sessions WHERE id = ?')
      .get(sessionId) as { id: number } | undefined;
    if (!existing) {
      throw new DomainError('NOT_FOUND', `Sessão ${sessionId} não encontrada.`);
    }

    // Must run BEFORE DELETE FROM study_sessions so FK ON DELETE SET NULL does not leave completed reviews orphaned.
    db.prepare(
      `UPDATE reviews
       SET status = 'pending',
           completed_at = NULL,
           completed_session_id = NULL
       WHERE completed_session_id = ?`
    ).run(sessionId);

    db.prepare('DELETE FROM study_sessions WHERE id = ?').run(sessionId);
  });
}
