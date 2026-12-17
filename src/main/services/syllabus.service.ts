import type { DatabaseSync } from 'node:sqlite';
import type {
  BulkCreateTopicsInput,
  CreateSubjectInput,
  CreateTopicInput,
  ListSubjectsOptions,
  PlanSyllabusProgress,
  SubjectWithStats,
  TopicWithStats,
  UpdateSubjectInput,
  UpdateTopicInput
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';
import { getPlanById } from './plans.service';

export const SUBJECT_COLORS: readonly string[] = [
  '#2563EB',
  '#0D9488',
  '#16A34A',
  '#D97706',
  '#DC2626',
  '#9333EA',
  '#DB2777',
  '#EA580C',
  '#0891B2',
  '#4F46E5',
  '#65A30D',
  '#E11D48'
];

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

interface SubjectStatsRow {
  id: number;
  plan_id: number;
  name: string;
  color: string;
  sort_order: number;
  is_archived: number;
  created_at: string;
  total_topics: number;
  completed_topics: number;
  session_count: number;
  mock_exam_score_count: number;
}

interface TopicStatsRow {
  id: number;
  subject_id: number;
  title: string;
  sort_order: number;
  is_completed: number;
  completed_at: string | null;
  created_at: string;
  session_count: number;
  questions_correct: number;
  questions_wrong: number;
  avg_difficulty: number | null;
  last_review_date: string | null;
  pending_reviews_count: number;
}

const SUBJECT_STATS_SELECT = `
  SELECT
    s.id,
    s.plan_id,
    s.name,
    s.color,
    s.sort_order,
    s.is_archived,
    s.created_at,
    COALESCE(t.total_topics, 0) AS total_topics,
    COALESCE(t.completed_topics, 0) AS completed_topics,
    COALESCE(ss.session_count, 0) AS session_count,
    COALESCE(mes.mock_exam_score_count, 0) AS mock_exam_score_count
  FROM subjects s
  LEFT JOIN (
    SELECT
      subject_id,
      COUNT(*) AS total_topics,
      COALESCE(SUM(CASE WHEN is_completed = 1 THEN 1 ELSE 0 END), 0) AS completed_topics
    FROM topics
    GROUP BY subject_id
  ) t ON t.subject_id = s.id
  LEFT JOIN (
    SELECT
      subject_id,
      COUNT(*) AS session_count
    FROM study_sessions
    GROUP BY subject_id
  ) ss ON ss.subject_id = s.id
  LEFT JOIN (
    SELECT
      subject_id,
      COUNT(*) AS mock_exam_score_count
    FROM mock_exam_scores
    GROUP BY subject_id
  ) mes ON mes.subject_id = s.id
`;

const TOPIC_STATS_SELECT = `
  SELECT
    tp.id,
    tp.subject_id,
    tp.title,
    tp.sort_order,
    tp.is_completed,
    tp.completed_at,
    tp.created_at,
    COALESCE(ss.session_count, 0) AS session_count,
    COALESCE(ss.questions_correct, 0) AS questions_correct,
    COALESCE(ss.questions_wrong, 0) AS questions_wrong,
    ss.avg_difficulty,
    rv.last_review_date,
    COALESCE(rv.pending_reviews_count, 0) AS pending_reviews_count
  FROM topics tp
  LEFT JOIN (
    SELECT
      topic_id,
      COUNT(*) AS session_count,
      COALESCE(SUM(COALESCE(questions_correct, 0)), 0) AS questions_correct,
      COALESCE(SUM(COALESCE(questions_wrong, 0)), 0) AS questions_wrong,
      AVG(difficulty_rating) AS avg_difficulty
    FROM study_sessions
    WHERE topic_id IS NOT NULL
    GROUP BY topic_id
  ) ss ON ss.topic_id = tp.id
  LEFT JOIN (
    SELECT
      topic_id,
      MAX(CASE WHEN status = 'completed' THEN COALESCE(completed_at, scheduled_for) END) AS last_review_date,
      COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending_reviews_count
    FROM reviews
    GROUP BY topic_id
  ) rv ON rv.topic_id = tp.id
`;

function computePercent(part: number, total: number): number | null {
  if (total === 0) {
    return null;
  }
  return Math.round((part / total) * 10000) / 100;
}

function normalizeRequiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError('VALIDATION', `${label} é obrigatório.`);
  }
  return value.trim();
}

function normalizeColor(color: unknown): string {
  if (typeof color !== 'string') {
    throw new DomainError('VALIDATION', 'Cor da disciplina deve ser um código hexadecimal válido.');
  }
  const trimmed = color.trim();
  if (!HEX_COLOR_PATTERN.test(trimmed)) {
    throw new DomainError('VALIDATION', 'Cor da disciplina deve estar no formato #RRGGBB.');
  }
  return trimmed;
}

function isPositiveIntId(id: number): boolean {
  return Number.isInteger(id) && id > 0;
}

function mapSubjectStatsRow(row: SubjectStatsRow): SubjectWithStats {
  const totalTopics = Number(row.total_topics);
  const completedTopics = Number(row.completed_topics);
  const sessionCount = Number(row.session_count);
  const mockExamScoreCount = Number(row.mock_exam_score_count);

  return {
    id: Number(row.id),
    planId: Number(row.plan_id),
    name: String(row.name),
    color: String(row.color),
    sortOrder: Number(row.sort_order),
    isArchived: Number(row.is_archived) === 1,
    createdAt: String(row.created_at),
    totalTopics,
    completedTopics,
    completionPercent: computePercent(completedTopics, totalTopics),
    sessionCount,
    mockExamScoreCount,
    canDelete: sessionCount === 0 && mockExamScoreCount === 0
  };
}

function mapTopicStatsRow(row: TopicStatsRow): TopicWithStats {
  const questionsCorrect = Number(row.questions_correct);
  const questionsWrong = Number(row.questions_wrong);
  const totalQuestions = questionsCorrect + questionsWrong;

  return {
    id: Number(row.id),
    subjectId: Number(row.subject_id),
    title: String(row.title),
    sortOrder: Number(row.sort_order),
    isCompleted: Number(row.is_completed) === 1,
    completedAt: row.completed_at === null ? null : String(row.completed_at),
    createdAt: String(row.created_at),
    sessionCount: Number(row.session_count),
    questionsCorrect,
    questionsWrong,
    accuracyPercent: computePercent(questionsCorrect, totalQuestions),
    avgDifficulty:
      row.avg_difficulty === null ? null : Math.round(Number(row.avg_difficulty) * 100) / 100,
    lastReviewDate: row.last_review_date === null ? null : String(row.last_review_date),
    pendingReviewsCount: Number(row.pending_reviews_count)
  };
}

function getSubjectStatsById(db: DatabaseSync, subjectId: number): SubjectWithStats {
  if (!isPositiveIntId(subjectId)) {
    throw new DomainError('NOT_FOUND', `Disciplina ${subjectId} não encontrada.`);
  }

  const row = db
    .prepare(`${SUBJECT_STATS_SELECT} WHERE s.id = ?`)
    .get(subjectId) as unknown as SubjectStatsRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Disciplina ${subjectId} não encontrada.`);
  }

  return mapSubjectStatsRow(row);
}

function getTopicStatsById(db: DatabaseSync, topicId: number): TopicWithStats {
  if (!isPositiveIntId(topicId)) {
    throw new DomainError('NOT_FOUND', `Tópico ${topicId} não encontrado.`);
  }

  const row = db
    .prepare(`${TOPIC_STATS_SELECT} WHERE tp.id = ?`)
    .get(topicId) as unknown as TopicStatsRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Tópico ${topicId} não encontrado.`);
  }

  return mapTopicStatsRow(row);
}

function assertSubjectExists(db: DatabaseSync, subjectId: number): void {
  if (!isPositiveIntId(subjectId)) {
    throw new DomainError('NOT_FOUND', `Disciplina ${subjectId} não encontrada.`);
  }

  const row = db.prepare('SELECT id FROM subjects WHERE id = ?').get(subjectId) as
    | { id: number }
    | undefined;
  if (!row) {
    throw new DomainError('NOT_FOUND', `Disciplina ${subjectId} não encontrada.`);
  }
}

function setSubjectArchived(
  db: DatabaseSync,
  subjectId: number,
  isArchived: boolean
): SubjectWithStats {
  return withTransaction(db, () => {
    assertSubjectExists(db, subjectId);
    db.prepare('UPDATE subjects SET is_archived = ? WHERE id = ?').run(
      isArchived ? 1 : 0,
      subjectId
    );
    if (isArchived) {
      db.prepare(
        `UPDATE active_timer
         SET subject_id = NULL, topic_id = NULL, review_id = NULL
         WHERE subject_id = ?`
      ).run(subjectId);
    }
    return getSubjectStatsById(db, subjectId);
  });
}

/**
 * Creates a subject in a study plan, rotating `SUBJECT_COLORS` deterministically when `color` is omitted.
 */
export function createSubject(db: DatabaseSync, input: CreateSubjectInput): SubjectWithStats {
  getPlanById(db, input.planId);
  const name = normalizeRequiredText(input.name, 'Nome da disciplina');

  return withTransaction(db, () => {
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS subject_count, COALESCE(MAX(sort_order), -1) + 1 AS next_order
         FROM subjects
         WHERE plan_id = ?`
      )
      .get(input.planId) as { subject_count: number; next_order: number };

    const color =
      input.color !== undefined
        ? normalizeColor(input.color)
        : SUBJECT_COLORS[Number(countRow.subject_count) % SUBJECT_COLORS.length];

    const createdAt = new Date().toISOString();
    const result = db
      .prepare(
        `INSERT INTO subjects (plan_id, name, color, sort_order, is_archived, created_at)
         VALUES (?, ?, ?, ?, 0, ?)`
      )
      .run(input.planId, name, color, Number(countRow.next_order), createdAt);

    return getSubjectStatsById(db, Number(result.lastInsertRowid));
  });
}

/**
 * Lists subjects for a study plan with aggregated topic, session, and mock exam counts.
 */
export function listSubjects(
  db: DatabaseSync,
  planId: number,
  opts?: ListSubjectsOptions
): SubjectWithStats[] {
  getPlanById(db, planId);
  const includeArchived = opts?.includeArchived ?? false;

  const sql = includeArchived
    ? `${SUBJECT_STATS_SELECT}
       WHERE s.plan_id = ?
       ORDER BY s.is_archived ASC, s.sort_order ASC, s.id ASC`
    : `${SUBJECT_STATS_SELECT}
       WHERE s.plan_id = ? AND s.is_archived = 0
       ORDER BY s.sort_order ASC, s.id ASC`;

  const rows = db.prepare(sql).all(planId) as unknown as SubjectStatsRow[];
  return rows.map(mapSubjectStatsRow);
}

/**
 * Updates a subject's name and/or color.
 */
export function updateSubject(
  db: DatabaseSync,
  subjectId: number,
  patch: UpdateSubjectInput
): SubjectWithStats {
  const existing = getSubjectStatsById(db, subjectId);
  const name =
    patch.name !== undefined ? normalizeRequiredText(patch.name, 'Nome da disciplina') : existing.name;
  const color = patch.color !== undefined ? normalizeColor(patch.color) : existing.color;

  db.prepare('UPDATE subjects SET name = ?, color = ? WHERE id = ?').run(name, color, subjectId);
  return getSubjectStatsById(db, subjectId);
}

/**
 * Archives a subject so it leaves active syllabus calculations without losing historical records.
 */
export function archiveSubject(db: DatabaseSync, subjectId: number): SubjectWithStats {
  return setSubjectArchived(db, subjectId, true);
}

/**
 * Restores an archived subject back into active syllabus listings and calculations.
 */
export function unarchiveSubject(db: DatabaseSync, subjectId: number): SubjectWithStats {
  return setSubjectArchived(db, subjectId, false);
}

/**
 * Permanently deletes a subject only when it has no associated study sessions or mock exam scores.
 */
export function deleteSubject(db: DatabaseSync, subjectId: number): void {
  withTransaction(db, () => {
    assertSubjectExists(db, subjectId);

    const sessionRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM study_sessions WHERE subject_id = ?')
      .get(subjectId) as { cnt: number };
    const mockExamRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM mock_exam_scores WHERE subject_id = ?')
      .get(subjectId) as { cnt: number };

    if (Number(sessionRow.cnt) > 0 || Number(mockExamRow.cnt) > 0) {
      throw new DomainError(
        'SUBJECT_HAS_HISTORY',
        'Não é possível excluir uma disciplina que possui sessões de estudo ou simulados registrados. Arquive-a para preservar o histórico.'
      );
    }

    db.prepare('DELETE FROM subjects WHERE id = ?').run(subjectId);
  });
}

/**
 * Creates a single syllabus topic inside a subject.
 */
export function createTopic(db: DatabaseSync, input: CreateTopicInput): TopicWithStats {
  assertSubjectExists(db, input.subjectId);
  const title = normalizeRequiredText(input.title, 'Título do tópico');

  return withTransaction(db, () => {
    const orderRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM topics WHERE subject_id = ?')
      .get(input.subjectId) as { next_order: number };

    const createdAt = new Date().toISOString();
    const result = db
      .prepare(
        `INSERT INTO topics (subject_id, title, sort_order, is_completed, completed_at, created_at)
         VALUES (?, ?, ?, 0, NULL, ?)`
      )
      .run(input.subjectId, title, Number(orderRow.next_order), createdAt);

    return getTopicStatsById(db, Number(result.lastInsertRowid));
  });
}

/**
 * Parses a multi-line verticalized syllabus snippet and inserts all non-blank lines in order.
 */
export function bulkCreateTopics(db: DatabaseSync, input: BulkCreateTopicsInput): TopicWithStats[] {
  assertSubjectExists(db, input.subjectId);

  if (typeof input.rawText !== 'string') {
    throw new DomainError('VALIDATION', 'Texto do edital verticalizado é obrigatório.');
  }

  const titles = input.rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (titles.length === 0) {
    throw new DomainError(
      'VALIDATION',
      'Informe ao menos um tópico não vazio para importação em lote.'
    );
  }

  return withTransaction(db, () => {
    const orderRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM topics WHERE subject_id = ?')
      .get(input.subjectId) as { next_order: number };
    const startOrder = Number(orderRow.next_order);
    const createdAt = new Date().toISOString();

    const insertStmt = db.prepare(
      `INSERT INTO topics (subject_id, title, sort_order, is_completed, completed_at, created_at)
       VALUES (?, ?, ?, 0, NULL, ?)`
    );

    const insertedIds: number[] = [];
    for (let index = 0; index < titles.length; index++) {
      const result = insertStmt.run(input.subjectId, titles[index], startOrder + index, createdAt);
      insertedIds.push(Number(result.lastInsertRowid));
    }

    return insertedIds.map((id) => getTopicStatsById(db, id));
  });
}

/**
 * Lists all topics of a subject ordered by `sortOrder` with study and review statistics.
 */
export function listTopics(db: DatabaseSync, subjectId: number): TopicWithStats[] {
  assertSubjectExists(db, subjectId);

  const rows = db
    .prepare(
      `${TOPIC_STATS_SELECT}
       WHERE tp.subject_id = ?
       ORDER BY tp.sort_order ASC, tp.id ASC`
    )
    .all(subjectId) as unknown as TopicStatsRow[];

  return rows.map(mapTopicStatsRow);
}

/**
 * Updates a topic's title.
 */
export function updateTopic(
  db: DatabaseSync,
  topicId: number,
  patch: UpdateTopicInput
): TopicWithStats {
  const existing = getTopicStatsById(db, topicId);
  const title =
    patch.title !== undefined ? normalizeRequiredText(patch.title, 'Título do tópico') : existing.title;

  db.prepare('UPDATE topics SET title = ? WHERE id = ?').run(title, topicId);
  return getTopicStatsById(db, topicId);
}

/**
 * Marks a topic as completed or incomplete, recording or clearing `completedAt`.
 */
export function toggleTopicCompleted(
  db: DatabaseSync,
  topicId: number,
  isCompleted: boolean
): TopicWithStats {
  if (typeof isCompleted !== 'boolean') {
    throw new DomainError('VALIDATION', 'Estado de conclusão do tópico deve ser booleano.');
  }

  const existing = getTopicStatsById(db, topicId);
  const completedAt = isCompleted ? existing.completedAt ?? new Date().toISOString() : null;

  db.prepare('UPDATE topics SET is_completed = ?, completed_at = ? WHERE id = ?').run(
    isCompleted ? 1 : 0,
    completedAt,
    topicId
  );

  return getTopicStatsById(db, topicId);
}

/**
 * Deletes a topic and its pending reviews while preserving past study sessions (`topic_id` becomes `NULL`).
 */
export function deleteTopic(db: DatabaseSync, topicId: number): void {
  withTransaction(db, () => {
    getTopicStatsById(db, topicId);
    db.prepare("DELETE FROM reviews WHERE topic_id = ? AND status = 'pending'").run(topicId);
    db.prepare('DELETE FROM topics WHERE id = ?').run(topicId);
  });
}

/**
 * Computes overall syllabus completion across non-archived subjects in a study plan.
 */
export function getPlanSyllabusProgress(db: DatabaseSync, planId: number): PlanSyllabusProgress {
  getPlanById(db, planId);

  const row = db
    .prepare(
      `SELECT
         COUNT(t.id) AS total_topics,
         COALESCE(SUM(CASE WHEN t.is_completed = 1 THEN 1 ELSE 0 END), 0) AS completed_topics
       FROM subjects s
       LEFT JOIN topics t ON t.subject_id = s.id
       WHERE s.plan_id = ? AND s.is_archived = 0`
    )
    .get(planId) as { total_topics: number; completed_topics: number };

  const totalTopics = Number(row.total_topics);
  const completedTopics = Number(row.completed_topics);

  return {
    totalTopics,
    completedTopics,
    completionPercent: computePercent(completedTopics, totalTopics)
  };
}
