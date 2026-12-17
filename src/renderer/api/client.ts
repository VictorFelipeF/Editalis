import type { ApiErrorCode, Result } from '@shared/types';
import type { WindowApi } from '@shared/window-api';

export class ApiClientError extends Error {
  readonly code: ApiErrorCode;

  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
  }
}

type UnwrappedApiGroup<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => Promise<Result<infer R>>
    ? (...args: A) => Promise<R>
    : T[K];
};

export type ApiClient = {
  [K in keyof WindowApi]: UnwrappedApiGroup<WindowApi[K]>;
};

async function unwrap<T>(call: Promise<Result<T>>): Promise<T> {
  const result = await call;
  if (!result.ok) {
    throw new ApiClientError(result.error.code, result.error.message);
  }
  return result.data;
}

export const api: ApiClient = {
  settings: {
    get: () => unwrap(window.api.settings.get()),
    update: (patch) => unwrap(window.api.settings.update(patch))
  },
  plans: {
    list: (opts) => unwrap(window.api.plans.list(opts)),
    get: (planId) => unwrap(window.api.plans.get(planId)),
    create: (input) => unwrap(window.api.plans.create(input)),
    update: (planId, patch) => unwrap(window.api.plans.update(planId, patch)),
    archive: (planId) => unwrap(window.api.plans.archive(planId)),
    unarchive: (planId) => unwrap(window.api.plans.unarchive(planId))
  },
  syllabus: {
    listSubjects: (planId, opts) => unwrap(window.api.syllabus.listSubjects(planId, opts)),
    createSubject: (input) => unwrap(window.api.syllabus.createSubject(input)),
    updateSubject: (subjectId, patch) => unwrap(window.api.syllabus.updateSubject(subjectId, patch)),
    archiveSubject: (subjectId) => unwrap(window.api.syllabus.archiveSubject(subjectId)),
    unarchiveSubject: (subjectId) => unwrap(window.api.syllabus.unarchiveSubject(subjectId)),
    deleteSubject: (subjectId) => unwrap(window.api.syllabus.deleteSubject(subjectId)),
    listTopics: (subjectId) => unwrap(window.api.syllabus.listTopics(subjectId)),
    createTopic: (input) => unwrap(window.api.syllabus.createTopic(input)),
    bulkCreateTopics: (input) => unwrap(window.api.syllabus.bulkCreateTopics(input)),
    updateTopic: (topicId, patch) => unwrap(window.api.syllabus.updateTopic(topicId, patch)),
    toggleTopicCompleted: (topicId, isCompleted) =>
      unwrap(window.api.syllabus.toggleTopicCompleted(topicId, isCompleted)),
    deleteTopic: (topicId) => unwrap(window.api.syllabus.deleteTopic(topicId)),
    getProgress: (planId) => unwrap(window.api.syllabus.getProgress(planId))
  },
  timer: {
    get: () => unwrap(window.api.timer.get()),
    start: (input) => unwrap(window.api.timer.start(input)),
    pause: () => unwrap(window.api.timer.pause()),
    resume: () => unwrap(window.api.timer.resume()),
    updateTarget: (patch) => unwrap(window.api.timer.updateTarget(patch)),
    advancePhase: () => unwrap(window.api.timer.advancePhase()),
    discard: () => unwrap(window.api.timer.discard())
  },
  cycles: {
    getActive: (planId) => unwrap(window.api.cycles.getActive(planId)),
    saveItems: (planId, items) => unwrap(window.api.cycles.saveItems(planId, items)),
    completeAndNext: (planId) => unwrap(window.api.cycles.completeAndNext(planId)),
    listHistory: (planId) => unwrap(window.api.cycles.listHistory(planId))
  },
  reviews: {
    list: (planId) => unwrap(window.api.reviews.list(planId)),
    scheduleForTopic: (input) => unwrap(window.api.reviews.scheduleForTopic(input)),
    countPendingForTopic: (topicId) => unwrap(window.api.reviews.countPendingForTopic(topicId)),
    complete: (reviewId, completedSessionId) =>
      unwrap(window.api.reviews.complete(reviewId, completedSessionId)),
    reschedule: (reviewId, newDate) => unwrap(window.api.reviews.reschedule(reviewId, newDate)),
    skip: (reviewId) => unwrap(window.api.reviews.skip(reviewId))
  },
  sessions: {
    create: (input) => unwrap(window.api.sessions.create(input)),
    list: (planId, filter) => unwrap(window.api.sessions.list(planId, filter)),
    update: (sessionId, patch) => unwrap(window.api.sessions.update(sessionId, patch)),
    delete: (sessionId) => unwrap(window.api.sessions.delete(sessionId))
  },
  mockExams: {
    create: (input) => unwrap(window.api.mockExams.create(input)),
    list: (planId) => unwrap(window.api.mockExams.list(planId)),
    update: (mockExamId, input) => unwrap(window.api.mockExams.update(mockExamId, input)),
    delete: (mockExamId) => unwrap(window.api.mockExams.delete(mockExamId))
  },
  analytics: {
    getTodaySummary: (planId) => unwrap(window.api.analytics.getTodaySummary(planId)),
    getStats: (planId, filter) => unwrap(window.api.analytics.getStats(planId, filter))
  },
  flashcards: {
    listDecks: () => unwrap(window.api.flashcards.listDecks()),
    createDeck: (input) => unwrap(window.api.flashcards.createDeck(input)),
    updateDeck: (deckId, patch) => unwrap(window.api.flashcards.updateDeck(deckId, patch)),
    deleteDeck: (deckId) => unwrap(window.api.flashcards.deleteDeck(deckId)),
    listCards: (deckId) => unwrap(window.api.flashcards.listCards(deckId)),
    createCard: (input) => unwrap(window.api.flashcards.createCard(input)),
    updateCard: (cardId, patch) => unwrap(window.api.flashcards.updateCard(cardId, patch)),
    deleteCard: (cardId) => unwrap(window.api.flashcards.deleteCard(cardId))
  },
  updater: {
    getState: () => unwrap(window.api.updater.getState()),
    check: () => unwrap(window.api.updater.check()),
    install: () => unwrap(window.api.updater.install()),
    openRelease: () => unwrap(window.api.updater.openRelease()),
    showDownload: () => unwrap(window.api.updater.showDownload()),
    onStateChange: (listener) => window.api.updater.onStateChange(listener)
  }
};
