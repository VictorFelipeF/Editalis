import type { DatabaseSync } from 'node:sqlite';
import type {
  ActiveTimerSnapshot,
  PomodoroPhase,
  StartTimerInput,
  TimerMode,
  TimerStatus,
  TimerTargetType,
  UpdateTimerTargetInput
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';
import { getPlanById } from './plans.service';
import { isPositiveInt } from './service-helpers';
import { getAppSettings } from './settings.service';

const VALID_TARGET_TYPES = new Set<TimerTargetType>(['session', 'mock_exam']);
const VALID_MODES = new Set<TimerMode>(['stopwatch', 'pomodoro']);

const ACTIVE_TIMER_SELECT = `
  SELECT
    id,
    plan_id,
    target_type,
    subject_id,
    topic_id,
    review_id,
    mode,
    status,
    accumulated_seconds,
    started_at,
    pomodoro_phase,
    pomodoro_phase_elapsed_seconds,
    pomodoro_completed_blocks,
    updated_at
  FROM active_timer
  WHERE id = 1
`;

interface ActiveTimerRow {
  id: number;
  plan_id: number;
  target_type: string;
  subject_id: number | null;
  topic_id: number | null;
  review_id: number | null;
  mode: string;
  status: string;
  accumulated_seconds: number;
  started_at: string | null;
  pomodoro_phase: string;
  pomodoro_phase_elapsed_seconds: number;
  pomodoro_completed_blocks: number;
  updated_at: string;
}

interface SubjectRefRow {
  id: number;
  plan_id: number;
  is_archived: number;
}

interface TopicRefRow {
  id: number;
  subject_id: number;
}

interface ReviewRefRow {
  id: number;
  plan_id: number;
  subject_id: number;
  topic_id: number;
  status: string;
}

interface ValidatedTargetRefs {
  subjectId: number | null;
  topicId: number | null;
  reviewId: number | null;
}

function assertValidNow(now: Date): string {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new DomainError('VALIDATION', 'Data/hora informada para o cronômetro é inválida.');
  }
  return now.toISOString();
}

function assertTargetType(value: unknown): TimerTargetType {
  if (typeof value !== 'string' || !VALID_TARGET_TYPES.has(value as TimerTargetType)) {
    throw new DomainError(
      'VALIDATION',
      'Tipo de destino do cronômetro inválido. Use "session" ou "mock_exam".'
    );
  }
  return value as TimerTargetType;
}

function assertTimerMode(value: unknown): TimerMode {
  if (typeof value !== 'string' || !VALID_MODES.has(value as TimerMode)) {
    throw new DomainError(
      'VALIDATION',
      'Modo do cronômetro inválido. Use "stopwatch" ou "pomodoro".'
    );
  }
  return value as TimerMode;
}

function computeElapsedSeconds(startedAt: string | null, status: TimerStatus, now: Date): number {
  if (status !== 'running' || startedAt === null) {
    return 0;
  }
  const parsedStart = Date.parse(startedAt);
  if (!Number.isFinite(parsedStart)) {
    return 0;
  }
  return Math.max(0, Math.floor((now.getTime() - parsedStart) / 1000));
}

function computeLiveCounters(
  mode: TimerMode,
  status: TimerStatus,
  accumulatedSeconds: number,
  startedAt: string | null,
  pomodoroPhase: PomodoroPhase,
  pomodoroPhaseElapsedSeconds: number,
  now: Date
): { currentAccumulatedSeconds: number; currentPhaseElapsedSeconds: number } {
  const elapsedSinceStart = computeElapsedSeconds(startedAt, status, now);
  const currentPhaseElapsedSeconds =
    mode === 'pomodoro' ? pomodoroPhaseElapsedSeconds + elapsedSinceStart : pomodoroPhaseElapsedSeconds;
  const addsToNetStudy = mode === 'stopwatch' || pomodoroPhase === 'focus';
  const currentAccumulatedSeconds = addsToNetStudy
    ? accumulatedSeconds + elapsedSinceStart
    : accumulatedSeconds;

  return { currentAccumulatedSeconds, currentPhaseElapsedSeconds };
}

function mapTimerRow(
  row: ActiveTimerRow,
  now: Date,
  wasRecoveredRunning: boolean
): ActiveTimerSnapshot {
  const mode = String(row.mode) as TimerMode;
  const status = String(row.status) as TimerStatus;
  const accumulatedSeconds = Number(row.accumulated_seconds);
  const startedAt = row.started_at === null ? null : String(row.started_at);
  const pomodoroPhase = String(row.pomodoro_phase) as PomodoroPhase;
  const pomodoroPhaseElapsedSeconds = Number(row.pomodoro_phase_elapsed_seconds);

  const { currentAccumulatedSeconds, currentPhaseElapsedSeconds } = computeLiveCounters(
    mode,
    status,
    accumulatedSeconds,
    startedAt,
    pomodoroPhase,
    pomodoroPhaseElapsedSeconds,
    now
  );

  return {
    id: 1,
    planId: Number(row.plan_id),
    targetType: String(row.target_type) as TimerTargetType,
    subjectId: row.subject_id === null ? null : Number(row.subject_id),
    topicId: row.topic_id === null ? null : Number(row.topic_id),
    reviewId: row.review_id === null ? null : Number(row.review_id),
    mode,
    status,
    accumulatedSeconds,
    startedAt,
    pomodoroPhase,
    pomodoroPhaseElapsedSeconds,
    pomodoroCompletedBlocks: Number(row.pomodoro_completed_blocks),
    updatedAt: String(row.updated_at),
    currentAccumulatedSeconds,
    currentPhaseElapsedSeconds,
    wasRecoveredRunning
  };
}

function selectActiveTimerRow(db: DatabaseSync): ActiveTimerRow | undefined {
  return db.prepare(ACTIVE_TIMER_SELECT).get() as unknown as ActiveTimerRow | undefined;
}

function requireActiveTimerRow(db: DatabaseSync): ActiveTimerRow {
  const row = selectActiveTimerRow(db);
  if (!row) {
    throw new DomainError('NOT_FOUND', 'Não há cronômetro ativo no momento.');
  }
  return row;
}

function validateTargetReferences(
  db: DatabaseSync,
  planId: number,
  targetType: TimerTargetType,
  subjectId: number | null | undefined,
  topicId: number | null | undefined,
  reviewId: number | null | undefined
): ValidatedTargetRefs {
  getPlanById(db, planId);

  if (targetType === 'mock_exam') {
    return { subjectId: null, topicId: null, reviewId: null };
  }

  const normalizedSubjectId = subjectId ?? null;
  const normalizedTopicId = topicId ?? null;
  const normalizedReviewId = reviewId ?? null;

  if (normalizedSubjectId !== null) {
    if (!isPositiveInt(normalizedSubjectId)) {
      throw new DomainError('NOT_FOUND', `Disciplina ${String(normalizedSubjectId)} não encontrada.`);
    }
    const subjectRow = db
      .prepare('SELECT id, plan_id, is_archived FROM subjects WHERE id = ?')
      .get(normalizedSubjectId) as unknown as SubjectRefRow | undefined;
    if (!subjectRow) {
      throw new DomainError('NOT_FOUND', `Disciplina ${normalizedSubjectId} não encontrada.`);
    }
    if (Number(subjectRow.plan_id) !== planId) {
      throw new DomainError('VALIDATION', 'Disciplina selecionada não pertence ao plano ativo.');
    }
    if (Number(subjectRow.is_archived) === 1) {
      throw new DomainError('VALIDATION', 'Não é possível iniciar cronômetro para disciplina arquivada.');
    }
  }

  if (normalizedTopicId !== null) {
    if (normalizedSubjectId === null) {
      throw new DomainError('VALIDATION', 'Selecione uma disciplina antes de vincular um tópico.');
    }
    if (!isPositiveInt(normalizedTopicId)) {
      throw new DomainError('NOT_FOUND', `Tópico ${String(normalizedTopicId)} não encontrado.`);
    }
    const topicRow = db
      .prepare('SELECT id, subject_id FROM topics WHERE id = ?')
      .get(normalizedTopicId) as unknown as TopicRefRow | undefined;
    if (!topicRow) {
      throw new DomainError('NOT_FOUND', `Tópico ${normalizedTopicId} não encontrado.`);
    }
    if (Number(topicRow.subject_id) !== normalizedSubjectId) {
      throw new DomainError('VALIDATION', 'Tópico selecionado não pertence à disciplina informada.');
    }
  }

  if (normalizedReviewId !== null) {
    if (!isPositiveInt(normalizedReviewId)) {
      throw new DomainError('NOT_FOUND', `Revisão ${String(normalizedReviewId)} não encontrada.`);
    }
    const reviewRow = db
      .prepare('SELECT id, plan_id, subject_id, topic_id, status FROM reviews WHERE id = ?')
      .get(normalizedReviewId) as unknown as ReviewRefRow | undefined;
    if (!reviewRow) {
      throw new DomainError('NOT_FOUND', `Revisão ${normalizedReviewId} não encontrada.`);
    }
    if (String(reviewRow.status) !== 'pending') {
      throw new DomainError('VALIDATION', 'Somente revisões pendentes podem ser vinculadas ao cronômetro.');
    }
    if (Number(reviewRow.plan_id) !== planId) {
      throw new DomainError('VALIDATION', 'Revisão selecionada não pertence ao plano do cronômetro.');
    }
    if (normalizedSubjectId !== null && Number(reviewRow.subject_id) !== normalizedSubjectId) {
      throw new DomainError('VALIDATION', 'Revisão selecionada não pertence à disciplina informada.');
    }
    if (normalizedTopicId !== null && Number(reviewRow.topic_id) !== normalizedTopicId) {
      throw new DomainError('VALIDATION', 'Revisão selecionada não pertence ao tópico informado.');
    }
  }

  return {
    subjectId: normalizedSubjectId,
    topicId: normalizedTopicId,
    reviewId: normalizedReviewId
  };
}

/**
 * Reads the persisted singleton `active_timer` row and computes live elapsed seconds.
 */
export function getActiveTimer(
  db: DatabaseSync,
  now: Date = new Date()
): ActiveTimerSnapshot | null {
  assertValidNow(now);
  const row = selectActiveTimerRow(db);
  if (!row) {
    return null;
  }
  return mapTimerRow(row, now, String(row.status) === 'running');
}

/**
 * Starts a new singleton active timer, throwing `CONFLICT` if one already exists.
 */
export function startTimer(
  db: DatabaseSync,
  input: StartTimerInput,
  now: Date = new Date()
): ActiveTimerSnapshot {
  const nowIso = assertValidNow(now);
  const targetType = assertTargetType(input.targetType);
  const mode = assertTimerMode(input.mode);

  return withTransaction(db, () => {
    if (selectActiveTimerRow(db)) {
      throw new DomainError('CONFLICT', 'Já existe um cronômetro ativo em andamento.');
    }

    const refs = validateTargetReferences(
      db,
      input.planId,
      targetType,
      input.subjectId,
      input.topicId,
      input.reviewId
    );

    db.prepare(
      `INSERT INTO active_timer (
        id,
        plan_id,
        target_type,
        subject_id,
        topic_id,
        review_id,
        mode,
        status,
        accumulated_seconds,
        started_at,
        pomodoro_phase,
        pomodoro_phase_elapsed_seconds,
        pomodoro_completed_blocks,
        updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, 'running', 0, ?, 'focus', 0, 0, ?)`
    ).run(
      input.planId,
      targetType,
      refs.subjectId,
      refs.topicId,
      refs.reviewId,
      mode,
      nowIso,
      nowIso
    );

    return mapTimerRow(requireActiveTimerRow(db), now, false);
  });
}

/**
 * Pauses the active timer and commits any elapsed focus/stopwatch seconds.
 */
export function pauseTimer(db: DatabaseSync, now: Date = new Date()): ActiveTimerSnapshot {
  const nowIso = assertValidNow(now);

  return withTransaction(db, () => {
    const row = requireActiveTimerRow(db);
    const status = String(row.status) as TimerStatus;
    if (status === 'paused') {
      return mapTimerRow(row, now, false);
    }

    const { currentAccumulatedSeconds, currentPhaseElapsedSeconds } = computeLiveCounters(
      String(row.mode) as TimerMode,
      status,
      Number(row.accumulated_seconds),
      row.started_at === null ? null : String(row.started_at),
      String(row.pomodoro_phase) as PomodoroPhase,
      Number(row.pomodoro_phase_elapsed_seconds),
      now
    );

    db.prepare(
      `UPDATE active_timer
       SET status = 'paused',
           started_at = NULL,
           accumulated_seconds = ?,
           pomodoro_phase_elapsed_seconds = ?,
           updated_at = ?
       WHERE id = 1`
    ).run(currentAccumulatedSeconds, currentPhaseElapsedSeconds, nowIso);

    return mapTimerRow(requireActiveTimerRow(db), now, false);
  });
}

/**
 * Resumes a paused active timer without modifying previously accumulated seconds.
 */
export function resumeTimer(db: DatabaseSync, now: Date = new Date()): ActiveTimerSnapshot {
  const nowIso = assertValidNow(now);

  return withTransaction(db, () => {
    const row = requireActiveTimerRow(db);
    if (String(row.status) === 'running') {
      return mapTimerRow(row, now, false);
    }

    db.prepare(
      `UPDATE active_timer
       SET status = 'running',
           started_at = ?,
           updated_at = ?
       WHERE id = 1`
    ).run(nowIso, nowIso);

    return mapTimerRow(requireActiveTimerRow(db), now, false);
  });
}

/**
 * Updates the target metadata and/or mode of the active timer while preserving net elapsed time.
 */
export function updateTimerTarget(
  db: DatabaseSync,
  patch: UpdateTimerTargetInput,
  now: Date = new Date()
): ActiveTimerSnapshot {
  const nowIso = assertValidNow(now);
  const nextTargetTypePatch =
    patch.targetType !== undefined ? assertTargetType(patch.targetType) : undefined;
  const nextModePatch = patch.mode !== undefined ? assertTimerMode(patch.mode) : undefined;

  return withTransaction(db, () => {
    const row = requireActiveTimerRow(db);
    const planId = Number(row.plan_id);
    const existingTargetType = String(row.target_type) as TimerTargetType;
    const existingSubjectId = row.subject_id === null ? null : Number(row.subject_id);
    const existingTopicId = row.topic_id === null ? null : Number(row.topic_id);
    const existingReviewId = row.review_id === null ? null : Number(row.review_id);
    const existingMode = String(row.mode) as TimerMode;
    const existingStatus = String(row.status) as TimerStatus;
    const existingPhase = String(row.pomodoro_phase) as PomodoroPhase;

    const nextTargetType = nextTargetTypePatch ?? existingTargetType;
    const nextMode = nextModePatch ?? existingMode;

    const subjectChanged =
      patch.subjectId !== undefined && patch.subjectId !== existingSubjectId;
    const rawNextSubjectId =
      patch.subjectId !== undefined ? patch.subjectId : existingSubjectId;
    const rawNextTopicId =
      patch.topicId !== undefined ? patch.topicId : subjectChanged ? null : existingTopicId;
    const topicChanged = rawNextTopicId !== existingTopicId;
    const rawNextReviewId = subjectChanged || topicChanged ? null : existingReviewId;

    const refs = validateTargetReferences(
      db,
      planId,
      nextTargetType,
      rawNextSubjectId,
      rawNextTopicId,
      rawNextReviewId
    );

    let nextAccumulatedSeconds = Number(row.accumulated_seconds);
    let nextStartedAt = row.started_at === null ? null : String(row.started_at);
    let nextPomodoroPhase = existingPhase;
    let nextPomodoroPhaseElapsed = Number(row.pomodoro_phase_elapsed_seconds);

    if (nextMode !== existingMode) {
      const committed = computeLiveCounters(
        existingMode,
        existingStatus,
        nextAccumulatedSeconds,
        nextStartedAt,
        existingPhase,
        nextPomodoroPhaseElapsed,
        now
      );
      nextAccumulatedSeconds = committed.currentAccumulatedSeconds;
      nextStartedAt = existingStatus === 'running' ? nowIso : null;

      if (nextMode === 'stopwatch') {
        nextPomodoroPhase = 'focus';
        nextPomodoroPhaseElapsed = 0;
      } else {
        nextPomodoroPhaseElapsed = committed.currentPhaseElapsedSeconds;
      }
    }

    db.prepare(
      `UPDATE active_timer
       SET target_type = ?,
           subject_id = ?,
           topic_id = ?,
           review_id = ?,
           mode = ?,
           accumulated_seconds = ?,
           started_at = ?,
           pomodoro_phase = ?,
           pomodoro_phase_elapsed_seconds = ?,
           updated_at = ?
       WHERE id = 1`
    ).run(
      nextTargetType,
      refs.subjectId,
      refs.topicId,
      refs.reviewId,
      nextMode,
      nextAccumulatedSeconds,
      nextStartedAt,
      nextPomodoroPhase,
      nextPomodoroPhaseElapsed,
      nowIso
    );

    return mapTimerRow(requireActiveTimerRow(db), now, false);
  });
}

/**
 * Transitions the active Pomodoro timer between focus and break phases, committing focus seconds only.
 */
export function advancePomodoroPhase(
  db: DatabaseSync,
  now: Date = new Date()
): ActiveTimerSnapshot {
  const nowIso = assertValidNow(now);

  return withTransaction(db, () => {
    const row = requireActiveTimerRow(db);
    if (String(row.mode) !== 'pomodoro') {
      throw new DomainError('VALIDATION', 'Avanço de fase está disponível apenas no modo Pomodoro.');
    }

    const settings = getAppSettings(db);
    const status = String(row.status) as TimerStatus;
    const currentPhase = String(row.pomodoro_phase) as PomodoroPhase;
    const elapsedSinceStart = computeElapsedSeconds(
      row.started_at === null ? null : String(row.started_at),
      status,
      now
    );

    let nextAccumulatedSeconds = Number(row.accumulated_seconds);
    let nextCompletedBlocks = Number(row.pomodoro_completed_blocks);
    let nextPhase: PomodoroPhase;

    if (currentPhase === 'focus') {
      nextAccumulatedSeconds += elapsedSinceStart;
      nextCompletedBlocks += 1;
      nextPhase =
        nextCompletedBlocks % settings.pomodoroCyclesBeforeLongBreak === 0
          ? 'long_break'
          : 'short_break';
    } else {
      nextPhase = 'focus';
    }

    const nextStartedAt = status === 'running' ? nowIso : null;

    db.prepare(
      `UPDATE active_timer
       SET accumulated_seconds = ?,
           started_at = ?,
           pomodoro_phase = ?,
           pomodoro_phase_elapsed_seconds = 0,
           pomodoro_completed_blocks = ?,
           updated_at = ?
       WHERE id = 1`
    ).run(nextAccumulatedSeconds, nextStartedAt, nextPhase, nextCompletedBlocks, nowIso);

    return mapTimerRow(requireActiveTimerRow(db), now, false);
  });
}

/**
 * Deletes the singleton active timer row if present.
 */
export function discardTimer(db: DatabaseSync): void {
  db.prepare('DELETE FROM active_timer WHERE id = 1').run();
}
