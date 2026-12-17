import type {
  ActiveCycleSummary,
  ActiveTimerSnapshot,
  AppSettings,
  BulkCreateTopicsInput,
  CompletedCycleSummary,
  CreateFlashcardDeckInput,
  CreateFlashcardInput,
  CreateMockExamInput,
  CreatePlanInput,
  CreateSessionInput,
  CreateSubjectInput,
  CreateTopicInput,
  CycleItemInput,
  Flashcard,
  FlashcardDeckWithCount,
  ListPlansOptions,
  ListSubjectsOptions,
  MockExamWithScores,
  PlanSyllabusProgress,
  Result,
  ReviewItem,
  ReviewsBuckets,
  ScheduleReviewsInput,
  SessionListFilter,
  StartTimerInput,
  StatsFilter,
  StatsPayload,
  StudyPlan,
  StudySessionWithMeta,
  SubjectWithStats,
  TodaySummary,
  TopicWithStats,
  UpdateAppSettingsInput,
  UpdateFlashcardDeckInput,
  UpdateFlashcardInput,
  UpdateMockExamInput,
  UpdatePlanInput,
  UpdateSessionInput,
  UpdateState,
  UpdateSubjectInput,
  UpdateTimerTargetInput,
  UpdateTopicInput
} from './types';

export interface WindowApi {
  settings: {
    get(): Promise<Result<AppSettings>>;
    update(patch: UpdateAppSettingsInput): Promise<Result<AppSettings>>;
  };
  plans: {
    list(opts?: ListPlansOptions): Promise<Result<StudyPlan[]>>;
    get(planId: number): Promise<Result<StudyPlan>>;
    create(input: CreatePlanInput): Promise<Result<StudyPlan>>;
    update(planId: number, patch: UpdatePlanInput): Promise<Result<StudyPlan>>;
    archive(planId: number): Promise<Result<StudyPlan>>;
    unarchive(planId: number): Promise<Result<StudyPlan>>;
  };
  syllabus: {
    listSubjects(planId: number, opts?: ListSubjectsOptions): Promise<Result<SubjectWithStats[]>>;
    createSubject(input: CreateSubjectInput): Promise<Result<SubjectWithStats>>;
    updateSubject(subjectId: number, patch: UpdateSubjectInput): Promise<Result<SubjectWithStats>>;
    archiveSubject(subjectId: number): Promise<Result<SubjectWithStats>>;
    unarchiveSubject(subjectId: number): Promise<Result<SubjectWithStats>>;
    deleteSubject(subjectId: number): Promise<Result<void>>;
    listTopics(subjectId: number): Promise<Result<TopicWithStats[]>>;
    createTopic(input: CreateTopicInput): Promise<Result<TopicWithStats>>;
    bulkCreateTopics(input: BulkCreateTopicsInput): Promise<Result<TopicWithStats[]>>;
    updateTopic(topicId: number, patch: UpdateTopicInput): Promise<Result<TopicWithStats>>;
    toggleTopicCompleted(topicId: number, isCompleted: boolean): Promise<Result<TopicWithStats>>;
    deleteTopic(topicId: number): Promise<Result<void>>;
    getProgress(planId: number): Promise<Result<PlanSyllabusProgress>>;
  };
  timer: {
    get(): Promise<Result<ActiveTimerSnapshot | null>>;
    start(input: StartTimerInput): Promise<Result<ActiveTimerSnapshot>>;
    pause(): Promise<Result<ActiveTimerSnapshot>>;
    resume(): Promise<Result<ActiveTimerSnapshot>>;
    updateTarget(patch: UpdateTimerTargetInput): Promise<Result<ActiveTimerSnapshot>>;
    advancePhase(): Promise<Result<ActiveTimerSnapshot>>;
    discard(): Promise<Result<void>>;
  };
  cycles: {
    getActive(planId: number): Promise<Result<ActiveCycleSummary | null>>;
    saveItems(planId: number, items: CycleItemInput[]): Promise<Result<ActiveCycleSummary>>;
    completeAndNext(planId: number): Promise<Result<ActiveCycleSummary>>;
    listHistory(planId: number): Promise<Result<CompletedCycleSummary[]>>;
  };
  reviews: {
    list(planId: number): Promise<Result<ReviewsBuckets>>;
    scheduleForTopic(input: ScheduleReviewsInput): Promise<Result<ReviewItem[]>>;
    countPendingForTopic(topicId: number): Promise<Result<number>>;
    complete(reviewId: number, completedSessionId?: number | null): Promise<Result<ReviewItem>>;
    reschedule(reviewId: number, newDate: string): Promise<Result<ReviewItem>>;
    skip(reviewId: number): Promise<Result<ReviewItem>>;
  };
  sessions: {
    create(input: CreateSessionInput): Promise<Result<StudySessionWithMeta>>;
    list(planId: number, filter?: SessionListFilter): Promise<Result<StudySessionWithMeta[]>>;
    update(sessionId: number, patch: UpdateSessionInput): Promise<Result<StudySessionWithMeta>>;
    delete(sessionId: number): Promise<Result<void>>;
  };
  mockExams: {
    create(input: CreateMockExamInput): Promise<Result<MockExamWithScores>>;
    list(planId: number): Promise<Result<MockExamWithScores[]>>;
    update(mockExamId: number, input: UpdateMockExamInput): Promise<Result<MockExamWithScores>>;
    delete(mockExamId: number): Promise<Result<void>>;
  };
  analytics: {
    getTodaySummary(planId: number): Promise<Result<TodaySummary>>;
    getStats(planId: number, filter: StatsFilter): Promise<Result<StatsPayload>>;
  };
  flashcards: {
    listDecks(): Promise<Result<FlashcardDeckWithCount[]>>;
    createDeck(input: CreateFlashcardDeckInput): Promise<Result<FlashcardDeckWithCount>>;
    updateDeck(
      deckId: number,
      patch: UpdateFlashcardDeckInput
    ): Promise<Result<FlashcardDeckWithCount>>;
    deleteDeck(deckId: number): Promise<Result<void>>;
    listCards(deckId: number): Promise<Result<Flashcard[]>>;
    createCard(input: CreateFlashcardInput): Promise<Result<Flashcard>>;
    updateCard(cardId: number, patch: UpdateFlashcardInput): Promise<Result<Flashcard>>;
    deleteCard(cardId: number): Promise<Result<void>>;
  };
  updater: {
    getState(): Promise<Result<UpdateState>>;
    check(): Promise<Result<UpdateState>>;
    install(): Promise<Result<UpdateState>>;
    openRelease(): Promise<Result<void>>;
    showDownload(): Promise<Result<void>>;
    onStateChange(listener: (state: UpdateState) => void): () => void;
  };
}
