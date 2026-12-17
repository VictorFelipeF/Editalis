import type { DatabaseSync } from 'node:sqlite';
import { addDays, diffDays } from '@shared/date';
import type {
  ReviewItem,
  ReviewsBuckets,
  ReviewStatus,
  ScheduleReviewsInput
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';
import { getPlanById } from './plans.service';
import {
  isPositiveInt,
  requireSubjectInPlan,
  requireTopicInSubject,
  requireValidLocalDate,
  resolveTodayDate
} from './service-helpers';

interface ReviewJoinRow {
  id: number;
  plan_id: number;
  subject_id: number;
  subject_name: string;
  subject_color: string;
  topic_id: number;
  topic_title: string;
  source_session_id: number | null;
  interval_days: number;
  scheduled_for: string;
  status: string;
  completed_at: string | null;
  completed_session_id: number | null;
  created_at: string;
}

interface ReviewRefRow {
  id: number;
  plan_id: number;
  subject_id: number;
  topic_id: number;
  status: string;
}

interface SessionRefRow {
  id: number;
  plan_id: number;
  subject_id: number;
  topic_id: number | null;
}

const REVIEW_JOIN_SELECT = `
  SELECT
    r.id,
    r.plan_id,
    r.subject_id,
    s.name AS subject_name,
    s.color AS subject_color,
    r.topic_id,
    tp.title AS topic_title,
    r.source_session_id,
    r.interval_days,
    r.scheduled_for,
    r.status,
    r.completed_at,
    r.completed_session_id,
    r.created_at
  FROM reviews r
  INNER JOIN subjects s ON s.id = r.subject_id
  INNER JOIN topics tp ON tp.id = r.topic_id
`;

function mapReviewRow(row: ReviewJoinRow, daysOverdue = 0): ReviewItem {
  return {
    id: Number(row.id),
    planId: Number(row.plan_id),
    subjectId: Number(row.subject_id),
    subjectName: String(row.subject_name),
    subjectColor: String(row.subject_color),
    topicId: Number(row.topic_id),
    topicTitle: String(row.topic_title),
    sourceSessionId: row.source_session_id === null ? null : Number(row.source_session_id),
    intervalDays: Number(row.interval_days),
    scheduledFor: String(row.scheduled_for),
    status: String(row.status) as ReviewStatus,
    completedAt: row.completed_at === null ? null : String(row.completed_at),
    completedSessionId:
      row.completed_session_id === null ? null : Number(row.completed_session_id),
    createdAt: String(row.created_at),
    daysOverdue
  };
}

function getReviewById(db: DatabaseSync, reviewId: number): ReviewItem {
  if (!isPositiveInt(reviewId)) {
    throw new DomainError('NOT_FOUND', `Revisão ${String(reviewId)} não encontrada.`);
  }

  const row = db
    .prepare(`${REVIEW_JOIN_SELECT} WHERE r.id = ?`)
    .get(reviewId) as unknown as ReviewJoinRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Revisão ${reviewId} não encontrada.`);
  }

  return mapReviewRow(row, 0);
}

function requirePendingReviewRow(db: DatabaseSync, reviewId: number, actionLabel: string): ReviewRefRow {
  if (!isPositiveInt(reviewId)) {
    throw new DomainError('NOT_FOUND', `Revisão ${String(reviewId)} não encontrada.`);
  }

  const row = db
    .prepare('SELECT id, plan_id, subject_id, topic_id, status FROM reviews WHERE id = ?')
    .get(reviewId) as unknown as ReviewRefRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Revisão ${reviewId} não encontrada.`);
  }
  if (String(row.status) !== 'pending') {
    throw new DomainError('VALIDATION', `Somente revisões pendentes podem ser ${actionLabel}.`);
  }

  return row;
}

/**
 * Replaces pending reviews for a topic within an existing transaction without nesting `BEGIN IMMEDIATE`.
 * @internal
 */
export function scheduleReviewsForTopicInTx(
  db: DatabaseSync,
  input: ScheduleReviewsInput
): ReviewItem[] {
  const plan = getPlanById(db, input.planId);
  requireSubjectInPlan(db, input.subjectId, input.planId);
  requireTopicInSubject(db, input.topicId, input.subjectId);
  const baseDate = requireValidLocalDate(input.baseDate, 'Data base da revisão');

  const sourceSessionId = input.sourceSessionId ?? null;
  if (sourceSessionId !== null) {
    if (!isPositiveInt(sourceSessionId)) {
      throw new DomainError('NOT_FOUND', `Sessão ${String(sourceSessionId)} não encontrada.`);
    }
    const sessionRow = db
      .prepare('SELECT id, plan_id, subject_id, topic_id FROM study_sessions WHERE id = ?')
      .get(sourceSessionId) as unknown as SessionRefRow | undefined;
    if (!sessionRow) {
      throw new DomainError('NOT_FOUND', `Sessão ${sourceSessionId} não encontrada.`);
    }
    if (
      Number(sessionRow.plan_id) !== input.planId ||
      Number(sessionRow.subject_id) !== input.subjectId ||
      (sessionRow.topic_id !== null && Number(sessionRow.topic_id) !== input.topicId)
    ) {
      throw new DomainError(
        'VALIDATION',
        'A sessão de origem não corresponde ao plano, disciplina ou tópico da revisão.'
      );
    }
  }

  // Delete only pending reviews so completed/skipped review history stays intact.
  db.prepare("DELETE FROM reviews WHERE topic_id = ? AND status = 'pending'").run(input.topicId);

  const createdAt = new Date().toISOString();
  const insertStmt = db.prepare(
    `INSERT INTO reviews (
      plan_id,
      subject_id,
      topic_id,
      source_session_id,
      interval_days,
      scheduled_for,
      status,
      completed_at,
      completed_session_id,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?)`
  );

  for (const intervalDays of plan.reviewIntervals) {
    const scheduledFor = addDays(baseDate, intervalDays);
    insertStmt.run(
      input.planId,
      input.subjectId,
      input.topicId,
      sourceSessionId,
      intervalDays,
      scheduledFor,
      createdAt
    );
  }

  const rows = db
    .prepare(
      `${REVIEW_JOIN_SELECT}
       WHERE r.topic_id = ? AND r.status = 'pending'
       ORDER BY r.interval_days ASC, r.id ASC`
    )
    .all(input.topicId) as unknown as ReviewJoinRow[];

  return rows.map((row) => mapReviewRow(row, 0));
}

/**
 * Replaces pending reviews for a topic using the plan's configured review intervals while preserving completed/skipped history.
 */
export function scheduleReviewsForTopic(
  db: DatabaseSync,
  input: ScheduleReviewsInput
): ReviewItem[] {
  return withTransaction(db, () => scheduleReviewsForTopicInTx(db, input));
}

/**
 * Lists reviews for a plan grouped into `overdue`, `today`, `upcoming` (hiding archived subjects) and `completed` history.
 */
export function listReviews(
  db: DatabaseSync,
  planId: number,
  todayDate?: string
): ReviewsBuckets {
  getPlanById(db, planId);
  const resolvedToday = resolveTodayDate(todayDate);

  const pendingRows = db
    .prepare(
      `${REVIEW_JOIN_SELECT}
       WHERE r.plan_id = ? AND r.status = 'pending' AND s.is_archived = 0
       ORDER BY r.scheduled_for ASC, r.interval_days ASC, r.id ASC`
    )
    .all(planId) as unknown as ReviewJoinRow[];

  const overdue: ReviewItem[] = [];
  const today: ReviewItem[] = [];
  const upcoming: ReviewItem[] = [];

  for (const row of pendingRows) {
    const scheduledFor = String(row.scheduled_for);
    if (scheduledFor < resolvedToday) {
      overdue.push(mapReviewRow(row, diffDays(scheduledFor, resolvedToday)));
    } else if (scheduledFor === resolvedToday) {
      today.push(mapReviewRow(row, 0));
    } else {
      upcoming.push(mapReviewRow(row, 0));
    }
  }

  const completedRows = db
    .prepare(
      `${REVIEW_JOIN_SELECT}
       WHERE r.plan_id = ? AND r.status IN ('completed', 'skipped')
       ORDER BY COALESCE(r.completed_at, r.created_at) DESC, r.id DESC`
    )
    .all(planId) as unknown as ReviewJoinRow[];

  return {
    overdue,
    today,
    upcoming,
    completed: completedRows.map((row) => mapReviewRow(row, 0))
  };
}

/**
 * Counts how many reviews are currently pending for a given topic.
 */
export function countPendingReviewsForTopic(db: DatabaseSync, topicId: number): number {
  if (!isPositiveInt(topicId)) {
    throw new DomainError('NOT_FOUND', `Tópico ${String(topicId)} não encontrado.`);
  }

  const topicRow = db.prepare('SELECT id FROM topics WHERE id = ?').get(topicId) as
    | { id: number }
    | undefined;
  if (!topicRow) {
    throw new DomainError('NOT_FOUND', `Tópico ${topicId} não encontrado.`);
  }

  const countRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM reviews WHERE topic_id = ? AND status = 'pending'")
    .get(topicId) as { cnt: number };

  return Number(countRow.cnt);
}

/**
 * Marks a pending review as completed inside an existing transaction.
 * @internal
 */
export function completeReviewInTx(
  db: DatabaseSync,
  reviewId: number,
  completedSessionId?: number | null
): ReviewItem {
  const reviewRow = requirePendingReviewRow(db, reviewId, 'concluídas');
  const normalizedSessionId = completedSessionId ?? null;

  if (normalizedSessionId !== null) {
    if (!isPositiveInt(normalizedSessionId)) {
      throw new DomainError('NOT_FOUND', `Sessão ${String(normalizedSessionId)} não encontrada.`);
    }
    const sessionRow = db
      .prepare('SELECT id, plan_id, subject_id, topic_id FROM study_sessions WHERE id = ?')
      .get(normalizedSessionId) as unknown as SessionRefRow | undefined;
    if (!sessionRow) {
      throw new DomainError('NOT_FOUND', `Sessão ${normalizedSessionId} não encontrada.`);
    }
    if (
      Number(sessionRow.plan_id) !== Number(reviewRow.plan_id) ||
      Number(sessionRow.subject_id) !== Number(reviewRow.subject_id) ||
      sessionRow.topic_id === null ||
      Number(sessionRow.topic_id) !== Number(reviewRow.topic_id)
    ) {
      throw new DomainError(
        'VALIDATION',
        'A sessão vinculada não corresponde ao plano, disciplina ou tópico da revisão.'
      );
    }
  }

  const completedAt = new Date().toISOString();
  db.prepare(
    `UPDATE reviews
     SET status = 'completed',
         completed_at = ?,
         completed_session_id = ?
     WHERE id = ?`
  ).run(completedAt, normalizedSessionId, reviewId);

  // Clear stale timer review link if this review was completed outside timer submission.
  db.prepare('UPDATE active_timer SET review_id = NULL WHERE review_id = ?').run(reviewId);

  return getReviewById(db, reviewId);
}

/**
 * Marks a pending review as completed, optionally linking the completing study session.
 */
export function completeReview(
  db: DatabaseSync,
  reviewId: number,
  completedSessionId?: number | null
): ReviewItem {
  return withTransaction(db, () => completeReviewInTx(db, reviewId, completedSessionId));
}

/**
 * Changes the scheduled local date (`YYYY-MM-DD`) of a pending review.
 */
export function rescheduleReview(
  db: DatabaseSync,
  reviewId: number,
  newDate: string
): ReviewItem {
  const normalizedDate = requireValidLocalDate(newDate, 'Nova data da revisão');

  return withTransaction(db, () => {
    requirePendingReviewRow(db, reviewId, 'reagendadas');
    db.prepare('UPDATE reviews SET scheduled_for = ? WHERE id = ?').run(normalizedDate, reviewId);
    return getReviewById(db, reviewId);
  });
}

/**
 * Marks a pending review as skipped and moves it into the completed/skipped history bucket.
 */
export function skipReview(db: DatabaseSync, reviewId: number): ReviewItem {
  return withTransaction(db, () => {
    requirePendingReviewRow(db, reviewId, 'puladas');
    const completedAt = new Date().toISOString();
    db.prepare(
      `UPDATE reviews
       SET status = 'skipped',
           completed_at = ?,
           completed_session_id = NULL
       WHERE id = ?`
    ).run(completedAt, reviewId);
    db.prepare('UPDATE active_timer SET review_id = NULL WHERE review_id = ?').run(reviewId);
    return getReviewById(db, reviewId);
  });
}
