import type { DatabaseSync } from 'node:sqlite';
import { isValidLocalDateString, toLocalDateString } from '@shared/date';
import type { StudyMode } from '@shared/types';
import { DomainError } from './errors';

const VALID_STUDY_MODES = new Set<StudyMode>(['stopwatch', 'pomodoro', 'manual']);

export interface SubjectRefRow {
  id: number;
  plan_id: number;
  is_archived: number;
}

export interface TopicRefRow {
  id: number;
  subject_id: number;
}

/** @internal */
export function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** @internal */
export function requirePositiveInt(value: unknown, label: string): number {
  if (!isPositiveInt(value)) {
    throw new DomainError('VALIDATION', `${label} deve ser um número inteiro positivo.`);
  }
  return value;
}

/** @internal */
export function requireNonNegativeInt(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new DomainError('VALIDATION', `${label} deve ser um número inteiro maior ou igual a zero.`);
  }
  return value;
}

/** @internal */
export function requireRequiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError('VALIDATION', `${label} é obrigatório.`);
  }
  return value.trim();
}

/** @internal */
export function requireValidLocalDate(value: unknown, label: string): string {
  if (typeof value !== 'string' || !isValidLocalDateString(value)) {
    throw new DomainError('VALIDATION', `${label} é inválida. Use o formato YYYY-MM-DD.`);
  }
  return value;
}

/** @internal */
export function resolveTodayDate(todayDate?: string, label = 'Data de referência'): string {
  return todayDate === undefined
    ? toLocalDateString()
    : requireValidLocalDate(todayDate, label);
}

/** @internal */
export function assertNotFutureDate(date: string, todayDate: string, label: string): void {
  if (date > todayDate) {
    throw new DomainError('VALIDATION', `${label} não pode ser futura.`);
  }
}

/** @internal */
export function assertValidStudyMode(mode: unknown): StudyMode {
  if (typeof mode !== 'string' || !VALID_STUDY_MODES.has(mode as StudyMode)) {
    throw new DomainError('VALIDATION', 'Modo de registro inválido.');
  }
  return mode as StudyMode;
}

/** @internal */
export function computeAccuracyPercent(correct: number, total: number): number | null {
  if (total <= 0) {
    return null;
  }
  return Math.round((correct / total) * 1000) / 10;
}

/** @internal */
export function requireSubjectInPlan(
  db: DatabaseSync,
  subjectId: number,
  planId: number,
  opts?: { allowArchived?: boolean }
): SubjectRefRow {
  if (!isPositiveInt(subjectId)) {
    throw new DomainError('NOT_FOUND', `Disciplina ${String(subjectId)} não encontrada.`);
  }

  const row = db
    .prepare('SELECT id, plan_id, is_archived FROM subjects WHERE id = ?')
    .get(subjectId) as unknown as SubjectRefRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Disciplina ${subjectId} não encontrada.`);
  }
  if (Number(row.plan_id) !== planId) {
    throw new DomainError('VALIDATION', 'A disciplina informada não pertence ao plano selecionado.');
  }
  if (!opts?.allowArchived && Number(row.is_archived) === 1) {
    throw new DomainError('VALIDATION', 'Não é possível usar uma disciplina arquivada nesta operação.');
  }

  return row;
}

/** @internal */
export function requireTopicInSubject(
  db: DatabaseSync,
  topicId: number,
  subjectId: number
): TopicRefRow {
  if (!isPositiveInt(topicId)) {
    throw new DomainError('NOT_FOUND', `Tópico ${String(topicId)} não encontrado.`);
  }

  const row = db
    .prepare('SELECT id, subject_id FROM topics WHERE id = ?')
    .get(topicId) as unknown as TopicRefRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Tópico ${topicId} não encontrado.`);
  }
  if (Number(row.subject_id) !== subjectId) {
    throw new DomainError('VALIDATION', 'O tópico informado não pertence à disciplina selecionada.');
  }

  return row;
}
