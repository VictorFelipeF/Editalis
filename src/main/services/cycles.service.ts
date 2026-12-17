import type { DatabaseSync } from 'node:sqlite';
import type {
  ActiveCycleSummary,
  CompletedCycleItemSummary,
  CompletedCycleSummary,
  CycleItemInput,
  CycleItemProgress
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';
import { getPlanById } from './plans.service';
import { isPositiveInt, resolveTodayDate } from './service-helpers';

interface StudyCycleRow {
  id: number;
  plan_id: number;
  cycle_number: number;
  status: string;
  started_date: string;
  started_at: string;
  completed_at: string | null;
}

interface ActiveCycleItemRow {
  subject_id: number;
  subject_name: string;
  subject_color: string;
  target_minutes: number;
  studied_seconds: number;
}

interface CompletedCycleItemRow extends ActiveCycleItemRow {
  cycle_id: number;
  is_archived: number;
}

interface SubjectRefRow {
  id: number;
  plan_id: number;
  is_archived: number;
}

interface RolloverItemRow {
  subject_id: number;
  target_minutes: number;
}

function computeProgressPercent(studiedSeconds: number, targetSeconds: number): number {
  if (targetSeconds <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((studiedSeconds / targetSeconds) * 1000) / 10);
}

function mapActiveCycleItem(row: ActiveCycleItemRow): CycleItemProgress {
  const targetMinutes = Number(row.target_minutes);
  const targetSeconds = targetMinutes * 60;
  const studiedSeconds = Number(row.studied_seconds);

  return {
    subjectId: Number(row.subject_id),
    subjectName: String(row.subject_name),
    subjectColor: String(row.subject_color),
    targetMinutes,
    studiedSeconds,
    progressPercent: computeProgressPercent(studiedSeconds, targetSeconds),
    surplusSeconds: Math.max(0, studiedSeconds - targetSeconds),
    isMet: studiedSeconds >= targetSeconds
  };
}

function mapCompletedCycleItem(row: CompletedCycleItemRow): CompletedCycleItemSummary {
  const targetMinutes = Number(row.target_minutes);
  const targetSeconds = targetMinutes * 60;
  const studiedSeconds = Number(row.studied_seconds);

  return {
    subjectId: Number(row.subject_id),
    subjectName: String(row.subject_name),
    subjectColor: String(row.subject_color),
    isArchived: Number(row.is_archived) === 1,
    targetMinutes,
    studiedSeconds,
    progressPercent: computeProgressPercent(studiedSeconds, targetSeconds),
    surplusSeconds: Math.max(0, studiedSeconds - targetSeconds)
  };
}

function findActiveCycleRow(db: DatabaseSync, planId: number): StudyCycleRow | undefined {
  return db
    .prepare(
      `SELECT id, plan_id, cycle_number, status, started_date, started_at, completed_at
       FROM study_cycles
       WHERE plan_id = ? AND status = 'active'
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(planId) as unknown as StudyCycleRow | undefined;
}

function validateAndNormalizeItems(
  db: DatabaseSync,
  planId: number,
  items: CycleItemInput[]
): CycleItemInput[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new DomainError('VALIDATION', 'O ciclo deve conter ao menos uma disciplina.');
  }

  const seenSubjects = new Set<number>();
  const normalized: CycleItemInput[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') {
      throw new DomainError('VALIDATION', 'Item de ciclo inválido.');
    }
    if (!isPositiveInt(item.subjectId)) {
      throw new DomainError('NOT_FOUND', `Disciplina ${String(item.subjectId)} não encontrada.`);
    }
    if (seenSubjects.has(item.subjectId)) {
      throw new DomainError('VALIDATION', 'Não é permitido repetir a mesma disciplina no ciclo.');
    }
    if (!isPositiveInt(item.targetMinutes)) {
      throw new DomainError(
        'VALIDATION',
        'A meta em minutos de cada disciplina deve ser um número inteiro positivo.'
      );
    }

    const subjectRow = db
      .prepare('SELECT id, plan_id, is_archived FROM subjects WHERE id = ?')
      .get(item.subjectId) as unknown as SubjectRefRow | undefined;

    if (!subjectRow) {
      throw new DomainError('NOT_FOUND', `Disciplina ${item.subjectId} não encontrada.`);
    }
    if (Number(subjectRow.plan_id) !== planId) {
      throw new DomainError('VALIDATION', 'Todas as disciplinas do ciclo devem pertencer ao plano.');
    }
    if (Number(subjectRow.is_archived) === 1) {
      throw new DomainError('VALIDATION', 'Disciplinas arquivadas não podem ser adicionadas ao ciclo.');
    }

    seenSubjects.add(item.subjectId);
    normalized.push({ subjectId: item.subjectId, targetMinutes: item.targetMinutes });
  }

  return normalized;
}

function buildActiveCycleSummary(db: DatabaseSync, cycleRow: StudyCycleRow): ActiveCycleSummary {
  const cycleId = Number(cycleRow.id);
  const itemRows = db
    .prepare(
      `SELECT
        ci.subject_id,
        s.name AS subject_name,
        s.color AS subject_color,
        ci.target_minutes,
        COALESCE(ss.studied_seconds, 0) AS studied_seconds
       FROM cycle_items ci
       INNER JOIN subjects s ON s.id = ci.subject_id
       LEFT JOIN (
         SELECT subject_id, COALESCE(SUM(duration_seconds), 0) AS studied_seconds
         FROM study_sessions
         WHERE cycle_id = ?
         GROUP BY subject_id
       ) ss ON ss.subject_id = ci.subject_id
       WHERE ci.cycle_id = ? AND s.is_archived = 0
       ORDER BY ci.sort_order ASC, ci.id ASC`
    )
    .all(cycleId, cycleId) as unknown as ActiveCycleItemRow[];

  const items = itemRows.map(mapActiveCycleItem);
  const totalTargetMinutes = items.reduce((sum, item) => sum + item.targetMinutes, 0);
  const totalStudiedSeconds = items.reduce((sum, item) => sum + item.studiedSeconds, 0);
  const cappedStudiedSeconds = items.reduce(
    (sum, item) => sum + Math.min(item.studiedSeconds, item.targetMinutes * 60),
    0
  );
  const overallPercent = computeProgressPercent(cappedStudiedSeconds, totalTargetMinutes * 60);
  const isComplete = items.length > 0 && items.every((item) => item.isMet);

  return {
    id: cycleId,
    planId: Number(cycleRow.plan_id),
    cycleNumber: Number(cycleRow.cycle_number),
    startedDate: String(cycleRow.started_date),
    startedAt: String(cycleRow.started_at),
    items,
    totalTargetMinutes,
    totalStudiedSeconds,
    overallPercent,
    isComplete
  };
}

/**
 * Returns the active study cycle for a plan with per-subject progress excluding archived subjects, or `null` if none exists.
 */
export function getActiveCycle(db: DatabaseSync, planId: number): ActiveCycleSummary | null {
  getPlanById(db, planId);
  const cycleRow = findActiveCycleRow(db, planId);
  return cycleRow ? buildActiveCycleSummary(db, cycleRow) : null;
}

/**
 * Creates Cycle #1 if needed or replaces the active cycle's non-archived items while preserving hidden archived items.
 */
export function saveCycleItems(
  db: DatabaseSync,
  planId: number,
  items: CycleItemInput[],
  todayDate?: string
): ActiveCycleSummary {
  getPlanById(db, planId);
  const resolvedDate = resolveTodayDate(todayDate, 'Data informada para o ciclo');

  return withTransaction(db, () => {
    const validatedItems = validateAndNormalizeItems(db, planId, items);
    let activeCycle = findActiveCycleRow(db, planId);
    let cycleId: number;

    if (!activeCycle) {
      const nextNumberRow = db
        .prepare(
          'SELECT COALESCE(MAX(cycle_number), 0) + 1 AS next_number FROM study_cycles WHERE plan_id = ?'
        )
        .get(planId) as { next_number: number };
      const nowIso = new Date().toISOString();

      const insertResult = db
        .prepare(
          `INSERT INTO study_cycles (plan_id, cycle_number, status, started_date, started_at, completed_at)
           VALUES (?, ?, 'active', ?, ?, NULL)`
        )
        .run(planId, Number(nextNumberRow.next_number), resolvedDate, nowIso);
      cycleId = Number(insertResult.lastInsertRowid);
      activeCycle = findActiveCycleRow(db, planId)!;
    } else {
      cycleId = Number(activeCycle.id);
      db.prepare(
        `DELETE FROM cycle_items
         WHERE cycle_id = ?
           AND subject_id IN (SELECT id FROM subjects WHERE plan_id = ? AND is_archived = 0)`
      ).run(cycleId, planId);
    }

    const insertItemStmt = db.prepare(
      `INSERT INTO cycle_items (cycle_id, subject_id, target_minutes, sort_order)
       VALUES (?, ?, ?, ?)`
    );
    for (let index = 0; index < validatedItems.length; index++) {
      const item = validatedItems[index];
      insertItemStmt.run(cycleId, item.subjectId, item.targetMinutes, index);
    }

    return buildActiveCycleSummary(db, activeCycle);
  });
}

/**
 * Marks the current active cycle as completed and starts cycle `#N+1` copying only active non-archived items.
 */
export function completeAndStartNextCycle(
  db: DatabaseSync,
  planId: number,
  todayDate?: string
): ActiveCycleSummary {
  getPlanById(db, planId);
  const resolvedDate = resolveTodayDate(todayDate, 'Data informada para o ciclo');

  return withTransaction(db, () => {
    const activeCycle = findActiveCycleRow(db, planId);
    if (!activeCycle) {
      throw new DomainError('NOT_FOUND', 'Não há ciclo ativo para concluir neste plano.');
    }

    const currentCycleId = Number(activeCycle.id);
    const activeItems = db
      .prepare(
        `SELECT ci.subject_id, ci.target_minutes
         FROM cycle_items ci
         INNER JOIN subjects s ON s.id = ci.subject_id
         WHERE ci.cycle_id = ? AND s.is_archived = 0
         ORDER BY ci.sort_order ASC, ci.id ASC`
      )
      .all(currentCycleId) as unknown as RolloverItemRow[];

    if (activeItems.length === 0) {
      throw new DomainError(
        'VALIDATION',
        'Adicione ao menos uma matéria ativa ao ciclo antes de iniciar o próximo.'
      );
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `UPDATE study_cycles
       SET status = 'completed', completed_at = ?
       WHERE id = ?`
    ).run(nowIso, currentCycleId);

    const nextCycleNumber = Number(activeCycle.cycle_number) + 1;
    const insertCycleResult = db
      .prepare(
        `INSERT INTO study_cycles (plan_id, cycle_number, status, started_date, started_at, completed_at)
         VALUES (?, ?, 'active', ?, ?, NULL)`
      )
      .run(planId, nextCycleNumber, resolvedDate, nowIso);
    const nextCycleId = Number(insertCycleResult.lastInsertRowid);

    const insertItemStmt = db.prepare(
      `INSERT INTO cycle_items (cycle_id, subject_id, target_minutes, sort_order)
       VALUES (?, ?, ?, ?)`
    );
    for (let index = 0; index < activeItems.length; index++) {
      const item = activeItems[index];
      insertItemStmt.run(nextCycleId, Number(item.subject_id), Number(item.target_minutes), index);
    }

    const nextCycleRow = findActiveCycleRow(db, planId)!;
    return buildActiveCycleSummary(db, nextCycleRow);
  });
}

/**
 * Lists completed study cycles for a plan ordered newest first, preserving all cycle items including archived subjects.
 */
export function listCycleHistory(db: DatabaseSync, planId: number): CompletedCycleSummary[] {
  getPlanById(db, planId);

  const cycleRows = db
    .prepare(
      `SELECT id, plan_id, cycle_number, status, started_date, started_at, completed_at
       FROM study_cycles
       WHERE plan_id = ? AND status = 'completed'
       ORDER BY cycle_number DESC, id DESC`
    )
    .all(planId) as unknown as StudyCycleRow[];

  if (cycleRows.length === 0) {
    return [];
  }

  const itemRows = db
    .prepare(
      `SELECT
        ci.cycle_id,
        ci.subject_id,
        s.name AS subject_name,
        s.color AS subject_color,
        s.is_archived AS is_archived,
        ci.target_minutes,
        COALESCE(ss.studied_seconds, 0) AS studied_seconds
       FROM cycle_items ci
       INNER JOIN study_cycles sc ON sc.id = ci.cycle_id
       INNER JOIN subjects s ON s.id = ci.subject_id
       LEFT JOIN (
         SELECT cycle_id, subject_id, COALESCE(SUM(duration_seconds), 0) AS studied_seconds
         FROM study_sessions
         WHERE plan_id = ? AND cycle_id IS NOT NULL
         GROUP BY cycle_id, subject_id
       ) ss ON ss.cycle_id = ci.cycle_id AND ss.subject_id = ci.subject_id
       WHERE sc.plan_id = ? AND sc.status = 'completed'
       ORDER BY sc.cycle_number DESC, ci.sort_order ASC, ci.id ASC`
    )
    .all(planId, planId) as unknown as CompletedCycleItemRow[];

  const itemsByCycleId = new Map<number, CompletedCycleItemSummary[]>();
  for (const row of itemRows) {
    const cycleId = Number(row.cycle_id);
    const list = itemsByCycleId.get(cycleId) ?? [];
    list.push(mapCompletedCycleItem(row));
    itemsByCycleId.set(cycleId, list);
  }

  return cycleRows.map((cycleRow) => {
    const cycleId = Number(cycleRow.id);
    const items = itemsByCycleId.get(cycleId) ?? [];
    const totalTargetMinutes = items.reduce((sum, item) => sum + item.targetMinutes, 0);
    const totalStudiedSeconds = items.reduce((sum, item) => sum + item.studiedSeconds, 0);

    return {
      id: cycleId,
      planId: Number(cycleRow.plan_id),
      cycleNumber: Number(cycleRow.cycle_number),
      startedDate: String(cycleRow.started_date),
      startedAt: String(cycleRow.started_at),
      completedAt: cycleRow.completed_at === null ? '' : String(cycleRow.completed_at),
      totalTargetMinutes,
      totalStudiedSeconds,
      items
    };
  });
}
