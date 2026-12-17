import type { DatabaseSync } from 'node:sqlite';
import { ZodError } from 'zod';
import { IPC_CHANNELS, type IpcChannel } from '@shared/ipc-channels';
import {
  booleanSchema,
  bulkCreateTopicsSchema,
  createFlashcardDeckSchema,
  createFlashcardSchema,
  createMockExamSchema,
  createPlanSchema,
  createSessionSchema,
  createSubjectSchema,
  createTopicSchema,
  listPlansOptionsSchema,
  listSubjectsOptionsSchema,
  localDateSchema,
  optionalNullableIdSchema,
  positiveIdSchema,
  saveCycleItemsSchema,
  scheduleReviewsSchema,
  sessionListFilterSchema,
  startTimerSchema,
  statsFilterSchema,
  updateAppSettingsSchema,
  updateFlashcardDeckSchema,
  updateFlashcardSchema,
  updateMockExamSchema,
  updatePlanSchema,
  updateSessionSchema,
  updateSubjectSchema,
  updateTimerTargetSchema,
  updateTopicSchema
} from '@shared/schemas';
import type { IpcError, Result } from '@shared/types';
import { getStats, getTodaySummary } from '../services/analytics.service';
import {
  completeAndStartNextCycle,
  getActiveCycle,
  listCycleHistory,
  saveCycleItems
} from '../services/cycles.service';
import { DomainError } from '../services/errors';
import {
  createFlashcard,
  createFlashcardDeck,
  deleteFlashcard,
  deleteFlashcardDeck,
  listFlashcardDecks,
  listFlashcards,
  updateFlashcard,
  updateFlashcardDeck
} from '../services/flashcards.service';
import {
  createMockExam,
  deleteMockExam,
  listMockExams,
  updateMockExam
} from '../services/mock-exams.service';
import {
  archivePlan,
  createPlan,
  getPlanById,
  listPlans,
  unarchivePlan,
  updatePlan
} from '../services/plans.service';
import {
  completeReview,
  countPendingReviewsForTopic,
  listReviews,
  rescheduleReview,
  scheduleReviewsForTopic,
  skipReview
} from '../services/reviews.service';
import {
  createSession,
  deleteSession,
  listSessions,
  updateSession
} from '../services/sessions.service';
import { getAppSettings, updateAppSettings } from '../services/settings.service';
import {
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
} from '../services/syllabus.service';
import {
  advancePomodoroPhase,
  discardTimer,
  getActiveTimer,
  pauseTimer,
  resumeTimer,
  startTimer,
  updateTimerTarget
} from '../services/timer.service';
import {
  createUnsupportedUpdaterController,
  type UpdaterController
} from '../services/updater.service';

const FALLBACK_APP_VERSION = '0.0.0';

export interface IpcMainLike {
  handle(channel: string, listener: (_event: unknown, ...args: unknown[]) => unknown): void;
}

function formatZodError(error: ZodError): string {
  const messages = error.issues.map((issue) =>
    issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message
  );
  return messages.join('; ') || 'Dados de entrada inválidos.';
}

function toIpcError(error: unknown): IpcError {
  if (error instanceof ZodError) {
    return {
      code: 'VALIDATION',
      message: formatZodError(error)
    };
  }
  if (error instanceof DomainError) {
    return {
      code: error.code,
      message: error.message
    };
  }
  console.error('[IPC] Unexpected error:', error);
  return {
    code: 'INTERNAL',
    message: 'Erro interno inesperado'
  };
}

function registerHandler<T>(
  ipcMain: IpcMainLike,
  channel: IpcChannel,
  handler: (...args: unknown[]) => T | Promise<T>
): void {
  ipcMain.handle(channel, async (_event, ...args): Promise<Result<T>> => {
    try {
      const data = await handler(...args);
      return { ok: true, data };
    } catch (error) {
      return { ok: false, error: toIpcError(error) };
    }
  });
}

/**
 * Registers all typed IPC handlers on `ipcMain` with Zod payload validation and structured error mapping.
 */
export function registerIpcHandlers(
  ipcMain: IpcMainLike,
  db: DatabaseSync,
  updater: UpdaterController = createUnsupportedUpdaterController(FALLBACK_APP_VERSION)
): void {
  // Settings
  registerHandler(ipcMain, IPC_CHANNELS.SETTINGS_GET, () => getAppSettings(db));
  registerHandler(ipcMain, IPC_CHANNELS.SETTINGS_UPDATE, (rawPatch) =>
    updateAppSettings(db, updateAppSettingsSchema.parse(rawPatch))
  );

  // Plans
  registerHandler(ipcMain, IPC_CHANNELS.PLANS_LIST, (rawOpts) =>
    listPlans(db, listPlansOptionsSchema.parse(rawOpts))
  );
  registerHandler(ipcMain, IPC_CHANNELS.PLANS_GET, (rawPlanId) =>
    getPlanById(db, positiveIdSchema.parse(rawPlanId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.PLANS_CREATE, (rawInput) =>
    createPlan(db, createPlanSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.PLANS_UPDATE, (rawPlanId, rawPatch) =>
    updatePlan(db, positiveIdSchema.parse(rawPlanId), updatePlanSchema.parse(rawPatch))
  );
  registerHandler(ipcMain, IPC_CHANNELS.PLANS_ARCHIVE, (rawPlanId) =>
    archivePlan(db, positiveIdSchema.parse(rawPlanId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.PLANS_UNARCHIVE, (rawPlanId) =>
    unarchivePlan(db, positiveIdSchema.parse(rawPlanId))
  );

  // Syllabus
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_LIST_SUBJECTS, (rawPlanId, rawOpts) =>
    listSubjects(db, positiveIdSchema.parse(rawPlanId), listSubjectsOptionsSchema.parse(rawOpts))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_CREATE_SUBJECT, (rawInput) =>
    createSubject(db, createSubjectSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_UPDATE_SUBJECT, (rawSubjectId, rawPatch) =>
    updateSubject(db, positiveIdSchema.parse(rawSubjectId), updateSubjectSchema.parse(rawPatch))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_ARCHIVE_SUBJECT, (rawSubjectId) =>
    archiveSubject(db, positiveIdSchema.parse(rawSubjectId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_UNARCHIVE_SUBJECT, (rawSubjectId) =>
    unarchiveSubject(db, positiveIdSchema.parse(rawSubjectId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_DELETE_SUBJECT, (rawSubjectId) =>
    deleteSubject(db, positiveIdSchema.parse(rawSubjectId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_LIST_TOPICS, (rawSubjectId) =>
    listTopics(db, positiveIdSchema.parse(rawSubjectId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_CREATE_TOPIC, (rawInput) =>
    createTopic(db, createTopicSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_BULK_CREATE_TOPICS, (rawInput) =>
    bulkCreateTopics(db, bulkCreateTopicsSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_UPDATE_TOPIC, (rawTopicId, rawPatch) =>
    updateTopic(db, positiveIdSchema.parse(rawTopicId), updateTopicSchema.parse(rawPatch))
  );
  registerHandler(
    ipcMain,
    IPC_CHANNELS.SYLLABUS_TOGGLE_TOPIC_COMPLETED,
    (rawTopicId, rawIsCompleted) =>
      toggleTopicCompleted(db, positiveIdSchema.parse(rawTopicId), booleanSchema.parse(rawIsCompleted))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_DELETE_TOPIC, (rawTopicId) =>
    deleteTopic(db, positiveIdSchema.parse(rawTopicId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SYLLABUS_GET_PROGRESS, (rawPlanId) =>
    getPlanSyllabusProgress(db, positiveIdSchema.parse(rawPlanId))
  );

  // Timer
  registerHandler(ipcMain, IPC_CHANNELS.TIMER_GET, () => getActiveTimer(db));
  registerHandler(ipcMain, IPC_CHANNELS.TIMER_START, (rawInput) =>
    startTimer(db, startTimerSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.TIMER_PAUSE, () => pauseTimer(db));
  registerHandler(ipcMain, IPC_CHANNELS.TIMER_RESUME, () => resumeTimer(db));
  registerHandler(ipcMain, IPC_CHANNELS.TIMER_UPDATE_TARGET, (rawPatch) =>
    updateTimerTarget(db, updateTimerTargetSchema.parse(rawPatch))
  );
  registerHandler(ipcMain, IPC_CHANNELS.TIMER_ADVANCE_PHASE, () => advancePomodoroPhase(db));
  registerHandler(ipcMain, IPC_CHANNELS.TIMER_DISCARD, () => discardTimer(db));

  // Cycles
  registerHandler(ipcMain, IPC_CHANNELS.CYCLES_GET_ACTIVE, (rawPlanId) =>
    getActiveCycle(db, positiveIdSchema.parse(rawPlanId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.CYCLES_SAVE_ITEMS, (rawPlanId, rawItems) =>
    saveCycleItems(db, positiveIdSchema.parse(rawPlanId), saveCycleItemsSchema.parse(rawItems))
  );
  registerHandler(ipcMain, IPC_CHANNELS.CYCLES_COMPLETE_AND_NEXT, (rawPlanId) =>
    completeAndStartNextCycle(db, positiveIdSchema.parse(rawPlanId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.CYCLES_LIST_HISTORY, (rawPlanId) =>
    listCycleHistory(db, positiveIdSchema.parse(rawPlanId))
  );

  // Reviews
  registerHandler(ipcMain, IPC_CHANNELS.REVIEWS_LIST, (rawPlanId) =>
    listReviews(db, positiveIdSchema.parse(rawPlanId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.REVIEWS_SCHEDULE_FOR_TOPIC, (rawInput) =>
    scheduleReviewsForTopic(db, scheduleReviewsSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.REVIEWS_COUNT_PENDING_FOR_TOPIC, (rawTopicId) =>
    countPendingReviewsForTopic(db, positiveIdSchema.parse(rawTopicId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.REVIEWS_COMPLETE, (rawReviewId, rawCompletedSessionId) =>
    completeReview(
      db,
      positiveIdSchema.parse(rawReviewId),
      optionalNullableIdSchema.parse(rawCompletedSessionId)
    )
  );
  registerHandler(ipcMain, IPC_CHANNELS.REVIEWS_RESCHEDULE, (rawReviewId, rawNewDate) =>
    rescheduleReview(db, positiveIdSchema.parse(rawReviewId), localDateSchema.parse(rawNewDate))
  );
  registerHandler(ipcMain, IPC_CHANNELS.REVIEWS_SKIP, (rawReviewId) =>
    skipReview(db, positiveIdSchema.parse(rawReviewId))
  );

  // Sessions
  registerHandler(ipcMain, IPC_CHANNELS.SESSIONS_CREATE, (rawInput) =>
    createSession(db, createSessionSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SESSIONS_LIST, (rawPlanId, rawFilter) =>
    listSessions(db, positiveIdSchema.parse(rawPlanId), sessionListFilterSchema.parse(rawFilter))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SESSIONS_UPDATE, (rawSessionId, rawPatch) =>
    updateSession(db, positiveIdSchema.parse(rawSessionId), updateSessionSchema.parse(rawPatch))
  );
  registerHandler(ipcMain, IPC_CHANNELS.SESSIONS_DELETE, (rawSessionId) =>
    deleteSession(db, positiveIdSchema.parse(rawSessionId))
  );

  // Mock Exams
  registerHandler(ipcMain, IPC_CHANNELS.MOCK_EXAMS_CREATE, (rawInput) =>
    createMockExam(db, createMockExamSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.MOCK_EXAMS_LIST, (rawPlanId) =>
    listMockExams(db, positiveIdSchema.parse(rawPlanId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.MOCK_EXAMS_UPDATE, (rawMockExamId, rawInput) =>
    updateMockExam(db, positiveIdSchema.parse(rawMockExamId), updateMockExamSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.MOCK_EXAMS_DELETE, (rawMockExamId) =>
    deleteMockExam(db, positiveIdSchema.parse(rawMockExamId))
  );

  // Analytics
  registerHandler(ipcMain, IPC_CHANNELS.ANALYTICS_GET_TODAY_SUMMARY, (rawPlanId) =>
    getTodaySummary(db, positiveIdSchema.parse(rawPlanId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.ANALYTICS_GET_STATS, (rawPlanId, rawFilter) =>
    getStats(db, positiveIdSchema.parse(rawPlanId), statsFilterSchema.parse(rawFilter))
  );

  // Flashcards (global, independent of study plans)
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_LIST_DECKS, () => listFlashcardDecks(db));
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_CREATE_DECK, (rawInput) =>
    createFlashcardDeck(db, createFlashcardDeckSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_UPDATE_DECK, (rawDeckId, rawPatch) =>
    updateFlashcardDeck(
      db,
      positiveIdSchema.parse(rawDeckId),
      updateFlashcardDeckSchema.parse(rawPatch)
    )
  );
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_DELETE_DECK, (rawDeckId) =>
    deleteFlashcardDeck(db, positiveIdSchema.parse(rawDeckId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_LIST_CARDS, (rawDeckId) =>
    listFlashcards(db, positiveIdSchema.parse(rawDeckId))
  );
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_CREATE_CARD, (rawInput) =>
    createFlashcard(db, createFlashcardSchema.parse(rawInput))
  );
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_UPDATE_CARD, (rawCardId, rawPatch) =>
    updateFlashcard(db, positiveIdSchema.parse(rawCardId), updateFlashcardSchema.parse(rawPatch))
  );
  registerHandler(ipcMain, IPC_CHANNELS.FLASHCARDS_DELETE_CARD, (rawCardId) =>
    deleteFlashcard(db, positiveIdSchema.parse(rawCardId))
  );

  // Updater
  registerHandler(ipcMain, IPC_CHANNELS.UPDATER_GET_STATE, () => updater.getState());
  registerHandler(ipcMain, IPC_CHANNELS.UPDATER_CHECK, () => updater.checkForUpdates('manual'));
  registerHandler(ipcMain, IPC_CHANNELS.UPDATER_INSTALL, () => updater.installAndRestart());
  registerHandler(ipcMain, IPC_CHANNELS.UPDATER_OPEN_RELEASE, () => updater.openReleasePage());
  registerHandler(ipcMain, IPC_CHANNELS.UPDATER_SHOW_DOWNLOAD, () => updater.showDownloadedFile());
}
