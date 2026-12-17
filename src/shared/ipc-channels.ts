export const IPC_CHANNELS = {
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',

  PLANS_LIST: 'plans:list',
  PLANS_GET: 'plans:get',
  PLANS_CREATE: 'plans:create',
  PLANS_UPDATE: 'plans:update',
  PLANS_ARCHIVE: 'plans:archive',
  PLANS_UNARCHIVE: 'plans:unarchive',

  SYLLABUS_LIST_SUBJECTS: 'syllabus:listSubjects',
  SYLLABUS_CREATE_SUBJECT: 'syllabus:createSubject',
  SYLLABUS_UPDATE_SUBJECT: 'syllabus:updateSubject',
  SYLLABUS_ARCHIVE_SUBJECT: 'syllabus:archiveSubject',
  SYLLABUS_UNARCHIVE_SUBJECT: 'syllabus:unarchiveSubject',
  SYLLABUS_DELETE_SUBJECT: 'syllabus:deleteSubject',
  SYLLABUS_LIST_TOPICS: 'syllabus:listTopics',
  SYLLABUS_CREATE_TOPIC: 'syllabus:createTopic',
  SYLLABUS_BULK_CREATE_TOPICS: 'syllabus:bulkCreateTopics',
  SYLLABUS_UPDATE_TOPIC: 'syllabus:updateTopic',
  SYLLABUS_TOGGLE_TOPIC_COMPLETED: 'syllabus:toggleTopicCompleted',
  SYLLABUS_DELETE_TOPIC: 'syllabus:deleteTopic',
  SYLLABUS_GET_PROGRESS: 'syllabus:getProgress',

  TIMER_GET: 'timer:get',
  TIMER_START: 'timer:start',
  TIMER_PAUSE: 'timer:pause',
  TIMER_RESUME: 'timer:resume',
  TIMER_UPDATE_TARGET: 'timer:updateTarget',
  TIMER_ADVANCE_PHASE: 'timer:advancePhase',
  TIMER_DISCARD: 'timer:discard',

  CYCLES_GET_ACTIVE: 'cycles:getActive',
  CYCLES_SAVE_ITEMS: 'cycles:saveItems',
  CYCLES_COMPLETE_AND_NEXT: 'cycles:completeAndNext',
  CYCLES_LIST_HISTORY: 'cycles:listHistory',

  REVIEWS_LIST: 'reviews:list',
  REVIEWS_SCHEDULE_FOR_TOPIC: 'reviews:scheduleForTopic',
  REVIEWS_COUNT_PENDING_FOR_TOPIC: 'reviews:countPendingForTopic',
  REVIEWS_COMPLETE: 'reviews:complete',
  REVIEWS_RESCHEDULE: 'reviews:reschedule',
  REVIEWS_SKIP: 'reviews:skip',

  SESSIONS_CREATE: 'sessions:create',
  SESSIONS_LIST: 'sessions:list',
  SESSIONS_UPDATE: 'sessions:update',
  SESSIONS_DELETE: 'sessions:delete',

  MOCK_EXAMS_CREATE: 'mockExams:create',
  MOCK_EXAMS_LIST: 'mockExams:list',
  MOCK_EXAMS_UPDATE: 'mockExams:update',
  MOCK_EXAMS_DELETE: 'mockExams:delete',

  ANALYTICS_GET_TODAY_SUMMARY: 'analytics:getTodaySummary',
  ANALYTICS_GET_STATS: 'analytics:getStats',

  FLASHCARDS_LIST_DECKS: 'flashcards:listDecks',
  FLASHCARDS_CREATE_DECK: 'flashcards:createDeck',
  FLASHCARDS_UPDATE_DECK: 'flashcards:updateDeck',
  FLASHCARDS_DELETE_DECK: 'flashcards:deleteDeck',
  FLASHCARDS_LIST_CARDS: 'flashcards:listCards',
  FLASHCARDS_CREATE_CARD: 'flashcards:createCard',
  FLASHCARDS_UPDATE_CARD: 'flashcards:updateCard',
  FLASHCARDS_DELETE_CARD: 'flashcards:deleteCard',

  UPDATER_GET_STATE: 'updater:getState',
  UPDATER_CHECK: 'updater:check',
  UPDATER_INSTALL: 'updater:install',
  UPDATER_OPEN_RELEASE: 'updater:openRelease',
  UPDATER_SHOW_DOWNLOAD: 'updater:showDownload'
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

export const IPC_EVENTS = {
  UPDATER_STATE_CHANGED: 'updater:stateChanged'
} as const;

export type IpcEvent = (typeof IPC_EVENTS)[keyof typeof IPC_EVENTS];
