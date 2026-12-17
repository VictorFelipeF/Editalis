import type { DatabaseSync } from 'node:sqlite';
import type {
  CreatePlanInput,
  ListPlansOptions,
  StudyPlan,
  UpdatePlanInput
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';
import { requireValidLocalDate } from './service-helpers';
import { getAppSettings, writeActivePlanIdSetting } from './settings.service';

const DEFAULT_DAILY_GOAL_MINUTES = 120;
const DEFAULT_WEEKLY_GOAL_MINUTES = 840;
const DEFAULT_REVIEW_INTERVALS: readonly number[] = [1, 7, 30];

interface StudyPlanRow {
  id: number;
  name: string;
  description: string | null;
  daily_goal_minutes: number;
  weekly_goal_minutes: number;
  review_intervals_json: string;
  exam_date: string | null;
  is_archived: number;
  created_at: string;
  updated_at: string;
}

function validatePositiveInt(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new DomainError('VALIDATION', `${label} deve ser um número inteiro positivo.`);
  }
  return value;
}

function normalizePlanName(name: unknown): string {
  if (typeof name !== 'string' || name.trim().length === 0) {
    throw new DomainError('VALIDATION', 'Nome do plano de estudos é obrigatório.');
  }
  return name.trim();
}

function normalizeDescription(description: string | null | undefined): string | null {
  if (description === undefined || description === null) {
    return null;
  }
  if (typeof description !== 'string') {
    throw new DomainError('VALIDATION', 'Descrição do plano deve ser um texto.');
  }
  const trimmed = description.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeReviewIntervals(intervals: unknown): number[] {
  if (!Array.isArray(intervals) || intervals.length === 0) {
    throw new DomainError(
      'VALIDATION',
      'Intervalos de revisão devem conter ao menos um dia inteiro positivo.'
    );
  }

  const unique = new Set<number>();
  for (const item of intervals) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0) {
      throw new DomainError(
        'VALIDATION',
        'Todos os intervalos de revisão devem ser números inteiros positivos.'
      );
    }
    unique.add(item);
  }

  return Array.from(unique).sort((a, b) => a - b);
}

function normalizeExamDate(examDate: string | null | undefined): string | null {
  if (examDate === undefined || examDate === null) {
    return null;
  }
  return requireValidLocalDate(examDate, 'Data da prova');
}

function mapPlanRow(row: StudyPlanRow): StudyPlan {
  let reviewIntervals = [...DEFAULT_REVIEW_INTERVALS];
  try {
    const parsed: unknown = JSON.parse(String(row.review_intervals_json));
    if (Array.isArray(parsed) && parsed.length > 0) {
      reviewIntervals = parsed.map(Number);
    }
  } catch {
    reviewIntervals = [...DEFAULT_REVIEW_INTERVALS];
  }

  return {
    id: Number(row.id),
    name: String(row.name),
    description: row.description === null ? null : String(row.description),
    dailyGoalMinutes: Number(row.daily_goal_minutes),
    weeklyGoalMinutes: Number(row.weekly_goal_minutes),
    reviewIntervals,
    examDate: row.exam_date === null ? null : String(row.exam_date),
    isArchived: Number(row.is_archived) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

/**
 * Creates a study plan and sets it as the active plan when no active plan is configured.
 */
export function createPlan(db: DatabaseSync, input: CreatePlanInput): StudyPlan {
  const name = normalizePlanName(input.name);
  const description = normalizeDescription(input.description);
  const dailyGoalMinutes =
    input.dailyGoalMinutes !== undefined
      ? validatePositiveInt(input.dailyGoalMinutes, 'Meta diária')
      : DEFAULT_DAILY_GOAL_MINUTES;
  const weeklyGoalMinutes =
    input.weeklyGoalMinutes !== undefined
      ? validatePositiveInt(input.weeklyGoalMinutes, 'Meta semanal')
      : DEFAULT_WEEKLY_GOAL_MINUTES;
  const reviewIntervals =
    input.reviewIntervals !== undefined
      ? normalizeReviewIntervals(input.reviewIntervals)
      : [...DEFAULT_REVIEW_INTERVALS];
  const examDate = normalizeExamDate(input.examDate);

  return withTransaction(db, () => {
    const now = new Date().toISOString();
    const result = db
      .prepare(
        `INSERT INTO study_plans (
          name,
          description,
          daily_goal_minutes,
          weekly_goal_minutes,
          review_intervals_json,
          exam_date,
          is_archived,
          created_at,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        name,
        description,
        dailyGoalMinutes,
        weeklyGoalMinutes,
        JSON.stringify(reviewIntervals),
        examDate,
        now,
        now
      );

    const planId = Number(result.lastInsertRowid);
    const settings = getAppSettings(db);
    if (settings.activePlanId === null) {
      writeActivePlanIdSetting(db, planId);
    }

    return getPlanById(db, planId);
  });
}

/**
 * Lists study plans, excluding archived plans unless `includeArchived` is true.
 */
export function listPlans(db: DatabaseSync, opts?: ListPlansOptions): StudyPlan[] {
  const includeArchived = opts?.includeArchived ?? false;
  const sql = includeArchived
    ? `SELECT id, name, description, daily_goal_minutes, weekly_goal_minutes,
              review_intervals_json, exam_date, is_archived, created_at, updated_at
       FROM study_plans
       ORDER BY is_archived ASC, id ASC`
    : `SELECT id, name, description, daily_goal_minutes, weekly_goal_minutes,
              review_intervals_json, exam_date, is_archived, created_at, updated_at
       FROM study_plans
       WHERE is_archived = 0
       ORDER BY id ASC`;

  const rows = db.prepare(sql).all() as unknown as StudyPlanRow[];
  return rows.map(mapPlanRow);
}

/**
 * Retrieves a single study plan by ID or throws `DomainError('NOT_FOUND', ...)`.
 */
export function getPlanById(db: DatabaseSync, planId: number): StudyPlan {
  if (!Number.isInteger(planId) || planId <= 0) {
    throw new DomainError('NOT_FOUND', `Plano de estudos ${planId} não encontrado.`);
  }

  const row = db
    .prepare(
      `SELECT id, name, description, daily_goal_minutes, weekly_goal_minutes,
              review_intervals_json, exam_date, is_archived, created_at, updated_at
       FROM study_plans
       WHERE id = ?`
    )
    .get(planId) as unknown as StudyPlanRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Plano de estudos ${planId} não encontrado.`);
  }

  return mapPlanRow(row);
}

/**
 * Updates mutable fields on an existing study plan and normalizes review intervals.
 */
export function updatePlan(
  db: DatabaseSync,
  planId: number,
  patch: UpdatePlanInput
): StudyPlan {
  const existing = getPlanById(db, planId);

  const name = patch.name !== undefined ? normalizePlanName(patch.name) : existing.name;
  const description =
    patch.description !== undefined
      ? normalizeDescription(patch.description)
      : existing.description;
  const dailyGoalMinutes =
    patch.dailyGoalMinutes !== undefined
      ? validatePositiveInt(patch.dailyGoalMinutes, 'Meta diária')
      : existing.dailyGoalMinutes;
  const weeklyGoalMinutes =
    patch.weeklyGoalMinutes !== undefined
      ? validatePositiveInt(patch.weeklyGoalMinutes, 'Meta semanal')
      : existing.weeklyGoalMinutes;
  const reviewIntervals =
    patch.reviewIntervals !== undefined
      ? normalizeReviewIntervals(patch.reviewIntervals)
      : existing.reviewIntervals;
  const examDate =
    patch.examDate !== undefined ? normalizeExamDate(patch.examDate) : existing.examDate;

  const updatedAt = new Date().toISOString();

  db.prepare(
    `UPDATE study_plans
     SET name = ?,
         description = ?,
         daily_goal_minutes = ?,
         weekly_goal_minutes = ?,
         review_intervals_json = ?,
         exam_date = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    description,
    dailyGoalMinutes,
    weeklyGoalMinutes,
    JSON.stringify(reviewIntervals),
    examDate,
    updatedAt,
    planId
  );

  return getPlanById(db, planId);
}

/**
 * Archives a study plan and reassigns `activePlanId` if it was the active plan.
 */
export function archivePlan(db: DatabaseSync, planId: number): StudyPlan {
  return withTransaction(db, () => {
    getPlanById(db, planId);
    const updatedAt = new Date().toISOString();

    db.prepare('UPDATE study_plans SET is_archived = 1, updated_at = ? WHERE id = ?').run(
      updatedAt,
      planId
    );

    const settings = getAppSettings(db);
    if (settings.activePlanId === planId) {
      const nextActive = db
        .prepare('SELECT id FROM study_plans WHERE is_archived = 0 AND id != ? ORDER BY id ASC LIMIT 1')
        .get(planId) as { id: number } | undefined;

      writeActivePlanIdSetting(db, nextActive ? Number(nextActive.id) : null);
    }

    return getPlanById(db, planId);
  });
}

/**
 * Restores an archived study plan so it is visible in active plan listings again.
 */
export function unarchivePlan(db: DatabaseSync, planId: number): StudyPlan {
  getPlanById(db, planId);
  const updatedAt = new Date().toISOString();

  db.prepare('UPDATE study_plans SET is_archived = 0, updated_at = ? WHERE id = ?').run(
    updatedAt,
    planId
  );

  return getPlanById(db, planId);
}
