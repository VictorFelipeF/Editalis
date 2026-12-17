import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { IPC_CHANNELS, IPC_EVENTS } from '@shared/ipc-channels';
import type { UpdateState } from '@shared/types';
import type { WindowApi } from '@shared/window-api';

const api: WindowApi = {
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch)
  },
  plans: {
    list: (opts) => ipcRenderer.invoke(IPC_CHANNELS.PLANS_LIST, opts),
    get: (planId) => ipcRenderer.invoke(IPC_CHANNELS.PLANS_GET, planId),
    create: (input) => ipcRenderer.invoke(IPC_CHANNELS.PLANS_CREATE, input),
    update: (planId, patch) => ipcRenderer.invoke(IPC_CHANNELS.PLANS_UPDATE, planId, patch),
    archive: (planId) => ipcRenderer.invoke(IPC_CHANNELS.PLANS_ARCHIVE, planId),
    unarchive: (planId) => ipcRenderer.invoke(IPC_CHANNELS.PLANS_UNARCHIVE, planId)
  },
  syllabus: {
    listSubjects: (planId, opts) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_LIST_SUBJECTS, planId, opts),
    createSubject: (input) => ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_CREATE_SUBJECT, input),
    updateSubject: (subjectId, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_UPDATE_SUBJECT, subjectId, patch),
    archiveSubject: (subjectId) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_ARCHIVE_SUBJECT, subjectId),
    unarchiveSubject: (subjectId) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_UNARCHIVE_SUBJECT, subjectId),
    deleteSubject: (subjectId) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_DELETE_SUBJECT, subjectId),
    listTopics: (subjectId) => ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_LIST_TOPICS, subjectId),
    createTopic: (input) => ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_CREATE_TOPIC, input),
    bulkCreateTopics: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_BULK_CREATE_TOPICS, input),
    updateTopic: (topicId, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_UPDATE_TOPIC, topicId, patch),
    toggleTopicCompleted: (topicId, isCompleted) =>
      ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_TOGGLE_TOPIC_COMPLETED, topicId, isCompleted),
    deleteTopic: (topicId) => ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_DELETE_TOPIC, topicId),
    getProgress: (planId) => ipcRenderer.invoke(IPC_CHANNELS.SYLLABUS_GET_PROGRESS, planId)
  },
  timer: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_GET),
    start: (input) => ipcRenderer.invoke(IPC_CHANNELS.TIMER_START, input),
    pause: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_PAUSE),
    resume: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_RESUME),
    updateTarget: (patch) => ipcRenderer.invoke(IPC_CHANNELS.TIMER_UPDATE_TARGET, patch),
    advancePhase: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_ADVANCE_PHASE),
    discard: () => ipcRenderer.invoke(IPC_CHANNELS.TIMER_DISCARD)
  },
  cycles: {
    getActive: (planId) => ipcRenderer.invoke(IPC_CHANNELS.CYCLES_GET_ACTIVE, planId),
    saveItems: (planId, items) => ipcRenderer.invoke(IPC_CHANNELS.CYCLES_SAVE_ITEMS, planId, items),
    completeAndNext: (planId) =>
      ipcRenderer.invoke(IPC_CHANNELS.CYCLES_COMPLETE_AND_NEXT, planId),
    listHistory: (planId) => ipcRenderer.invoke(IPC_CHANNELS.CYCLES_LIST_HISTORY, planId)
  },
  reviews: {
    list: (planId) => ipcRenderer.invoke(IPC_CHANNELS.REVIEWS_LIST, planId),
    scheduleForTopic: (input) =>
      ipcRenderer.invoke(IPC_CHANNELS.REVIEWS_SCHEDULE_FOR_TOPIC, input),
    countPendingForTopic: (topicId) =>
      ipcRenderer.invoke(IPC_CHANNELS.REVIEWS_COUNT_PENDING_FOR_TOPIC, topicId),
    complete: (reviewId, completedSessionId) =>
      ipcRenderer.invoke(IPC_CHANNELS.REVIEWS_COMPLETE, reviewId, completedSessionId),
    reschedule: (reviewId, newDate) =>
      ipcRenderer.invoke(IPC_CHANNELS.REVIEWS_RESCHEDULE, reviewId, newDate),
    skip: (reviewId) => ipcRenderer.invoke(IPC_CHANNELS.REVIEWS_SKIP, reviewId)
  },
  sessions: {
    create: (input) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_CREATE, input),
    list: (planId, filter) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_LIST, planId, filter),
    update: (sessionId, patch) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_UPDATE, sessionId, patch),
    delete: (sessionId) => ipcRenderer.invoke(IPC_CHANNELS.SESSIONS_DELETE, sessionId)
  },
  mockExams: {
    create: (input) => ipcRenderer.invoke(IPC_CHANNELS.MOCK_EXAMS_CREATE, input),
    list: (planId) => ipcRenderer.invoke(IPC_CHANNELS.MOCK_EXAMS_LIST, planId),
    update: (mockExamId, input) =>
      ipcRenderer.invoke(IPC_CHANNELS.MOCK_EXAMS_UPDATE, mockExamId, input),
    delete: (mockExamId) => ipcRenderer.invoke(IPC_CHANNELS.MOCK_EXAMS_DELETE, mockExamId)
  },
  analytics: {
    getTodaySummary: (planId) =>
      ipcRenderer.invoke(IPC_CHANNELS.ANALYTICS_GET_TODAY_SUMMARY, planId),
    getStats: (planId, filter) =>
      ipcRenderer.invoke(IPC_CHANNELS.ANALYTICS_GET_STATS, planId, filter)
  },
  flashcards: {
    listDecks: () => ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_LIST_DECKS),
    createDeck: (input) => ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_CREATE_DECK, input),
    updateDeck: (deckId, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_UPDATE_DECK, deckId, patch),
    deleteDeck: (deckId) => ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_DELETE_DECK, deckId),
    listCards: (deckId) => ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_LIST_CARDS, deckId),
    createCard: (input) => ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_CREATE_CARD, input),
    updateCard: (cardId, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_UPDATE_CARD, cardId, patch),
    deleteCard: (cardId) => ipcRenderer.invoke(IPC_CHANNELS.FLASHCARDS_DELETE_CARD, cardId)
  },
  updater: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_GET_STATE),
    check: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_CHECK),
    install: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_INSTALL),
    openRelease: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_OPEN_RELEASE),
    showDownload: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATER_SHOW_DOWNLOAD),
    onStateChange: (listener) => {
      const wrapped = (_event: IpcRendererEvent, state: UpdateState): void => {
        listener(state);
      };
      ipcRenderer.on(IPC_EVENTS.UPDATER_STATE_CHANGED, wrapped);
      return () => {
        ipcRenderer.removeListener(IPC_EVENTS.UPDATER_STATE_CHANGED, wrapped);
      };
    }
  }
};

contextBridge.exposeInMainWorld('api', api);
