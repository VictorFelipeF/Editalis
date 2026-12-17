export type DomainErrorCode = 'NOT_FOUND' | 'VALIDATION' | 'SUBJECT_HAS_HISTORY' | 'CONFLICT';

export type ApiErrorCode = DomainErrorCode | 'INTERNAL';

export interface IpcError {
  code: ApiErrorCode;
  message: string;
}

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: IpcError };

export type ThemeMode = 'light' | 'dark' | 'system';

export interface AppSettings {
  theme: ThemeMode;
  activePlanId: number | null;
  pomodoroFocusMinutes: number;
  pomodoroShortBreakMinutes: number;
  pomodoroLongBreakMinutes: number;
  pomodoroCyclesBeforeLongBreak: number;
}

export type UpdateAppSettingsInput = Partial<AppSettings>;

export interface StudyPlan {
  id: number;
  name: string;
  description: string | null;
  dailyGoalMinutes: number;
  weeklyGoalMinutes: number;
  reviewIntervals: number[];
  examDate: string | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePlanInput {
  name: string;
  description?: string | null;
  dailyGoalMinutes?: number;
  weeklyGoalMinutes?: number;
  reviewIntervals?: number[];
  examDate?: string | null;
}

export interface ListPlansOptions {
  includeArchived?: boolean;
}

export interface UpdatePlanInput {
  name?: string;
  description?: string | null;
  dailyGoalMinutes?: number;
  weeklyGoalMinutes?: number;
  reviewIntervals?: number[];
  examDate?: string | null;
}

export interface Subject {
  id: number;
  planId: number;
  name: string;
  color: string;
  sortOrder: number;
  isArchived: boolean;
  createdAt: string;
}

export interface SubjectWithStats extends Subject {
  totalTopics: number;
  completedTopics: number;
  completionPercent: number | null;
  sessionCount: number;
  mockExamScoreCount: number;
  canDelete: boolean;
}

export interface CreateSubjectInput {
  planId: number;
  name: string;
  color?: string;
}

export interface ListSubjectsOptions {
  includeArchived?: boolean;
}

export interface UpdateSubjectInput {
  name?: string;
  color?: string;
}

export interface Topic {
  id: number;
  subjectId: number;
  title: string;
  sortOrder: number;
  isCompleted: boolean;
  completedAt: string | null;
  createdAt: string;
}

export interface TopicWithStats extends Topic {
  sessionCount: number;
  questionsCorrect: number;
  questionsWrong: number;
  accuracyPercent: number | null;
  avgDifficulty: number | null;
  lastReviewDate: string | null;
  pendingReviewsCount: number;
}

export interface CreateTopicInput {
  subjectId: number;
  title: string;
}

export interface BulkCreateTopicsInput {
  subjectId: number;
  rawText: string;
}

export interface UpdateTopicInput {
  title?: string;
}

export interface PlanSyllabusProgress {
  totalTopics: number;
  completedTopics: number;
  completionPercent: number | null;
}

export type TimerTargetType = 'session' | 'mock_exam';
export type TimerMode = 'stopwatch' | 'pomodoro';
export type StudyMode = TimerMode | 'manual';
export type TimerStatus = 'running' | 'paused';
export type PomodoroPhase = 'focus' | 'short_break' | 'long_break';

export interface ActiveTimerSnapshot {
  id: 1;
  planId: number;
  targetType: TimerTargetType;
  subjectId: number | null;
  topicId: number | null;
  reviewId: number | null;
  mode: TimerMode;
  status: TimerStatus;
  accumulatedSeconds: number;
  startedAt: string | null;
  pomodoroPhase: PomodoroPhase;
  pomodoroPhaseElapsedSeconds: number;
  pomodoroCompletedBlocks: number;
  updatedAt: string;
  currentAccumulatedSeconds: number;
  currentPhaseElapsedSeconds: number;
  wasRecoveredRunning: boolean;
}

export interface StartTimerInput {
  planId: number;
  targetType: TimerTargetType;
  subjectId?: number | null;
  topicId?: number | null;
  reviewId?: number | null;
  mode: TimerMode;
}

export interface UpdateTimerTargetInput {
  targetType?: TimerTargetType;
  subjectId?: number | null;
  topicId?: number | null;
  mode?: TimerMode;
}

export type CycleStatus = 'active' | 'completed';

export interface CycleItemInput {
  subjectId: number;
  targetMinutes: number;
}

export interface CycleItemProgress {
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  targetMinutes: number;
  studiedSeconds: number;
  progressPercent: number;
  surplusSeconds: number;
  isMet: boolean;
}

export interface ActiveCycleSummary {
  id: number;
  planId: number;
  cycleNumber: number;
  startedDate: string;
  startedAt: string;
  items: CycleItemProgress[];
  totalTargetMinutes: number;
  totalStudiedSeconds: number;
  overallPercent: number;
  isComplete: boolean;
}

export interface CompletedCycleItemSummary {
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  isArchived: boolean;
  targetMinutes: number;
  studiedSeconds: number;
  progressPercent: number;
  surplusSeconds: number;
}

export interface CompletedCycleSummary {
  id: number;
  planId: number;
  cycleNumber: number;
  startedDate: string;
  startedAt: string;
  completedAt: string;
  totalTargetMinutes: number;
  totalStudiedSeconds: number;
  items: CompletedCycleItemSummary[];
}

export type ReviewStatus = 'pending' | 'completed' | 'skipped';

export interface ReviewItem {
  id: number;
  planId: number;
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  topicId: number;
  topicTitle: string;
  sourceSessionId: number | null;
  intervalDays: number;
  scheduledFor: string;
  status: ReviewStatus;
  completedAt: string | null;
  completedSessionId: number | null;
  createdAt: string;
  daysOverdue: number;
}

export interface ScheduleReviewsInput {
  planId: number;
  subjectId: number;
  topicId: number;
  baseDate: string;
  sourceSessionId?: number | null;
}

export interface ReviewsBuckets {
  overdue: ReviewItem[];
  today: ReviewItem[];
  upcoming: ReviewItem[];
  completed: ReviewItem[];
}

export interface StudySession {
  id: number;
  planId: number;
  subjectId: number;
  topicId: number | null;
  cycleId: number | null;
  studyDate: string;
  durationSeconds: number;
  mode: StudyMode;
  questionsCorrect: number | null;
  questionsWrong: number | null;
  focusRating: number | null;
  difficultyRating: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StudySessionWithMeta extends StudySession {
  subjectName: string;
  subjectColor: string;
  topicTitle: string | null;
  accuracyPercent: number | null;
}

export interface CreateSessionInput {
  planId: number;
  subjectId: number;
  topicId?: number | null;
  studyDate?: string;
  durationSeconds: number;
  mode: StudyMode;
  questionsCorrect?: number | null;
  questionsWrong?: number | null;
  focusRating?: number | null;
  difficultyRating?: number | null;
  notes?: string | null;
  fromTimer?: boolean;
  reviewId?: number | null;
  scheduleReviews?: boolean;
  linkToActiveCycle?: boolean;
}

export interface UpdateSessionInput {
  subjectId?: number;
  topicId?: number | null;
  studyDate?: string;
  durationSeconds?: number;
  questionsCorrect?: number | null;
  questionsWrong?: number | null;
  focusRating?: number | null;
  difficultyRating?: number | null;
  notes?: string | null;
  linkToActiveCycle?: boolean;
}

export interface SessionListFilter {
  startDate?: string;
  endDate?: string;
  subjectId?: number;
  topicId?: number;
  onlyWithNotes?: boolean;
  limit?: number;
}

export interface MockExamScoreInput {
  subjectId: number;
  correctCount: number;
  wrongCount: number;
}

export interface MockExamScoreItem {
  id: number;
  mockExamId: number;
  subjectId: number;
  subjectName: string;
  subjectColor: string;
  correctCount: number;
  wrongCount: number;
  totalQuestions: number;
  accuracyPercent: number | null;
}

export interface MockExamWithScores {
  id: number;
  planId: number;
  title: string;
  examDate: string;
  durationSeconds: number;
  mode: StudyMode;
  createdAt: string;
  updatedAt: string;
  totalCorrect: number;
  totalWrong: number;
  totalQuestions: number;
  overallAccuracyPercent: number;
  scores: MockExamScoreItem[];
}

export interface CreateMockExamInput {
  planId: number;
  title: string;
  examDate?: string;
  durationSeconds: number;
  mode: StudyMode;
  scores: MockExamScoreInput[];
  fromTimer?: boolean;
}

export interface UpdateMockExamInput {
  title?: string;
  examDate?: string;
  durationSeconds?: number;
  scores?: MockExamScoreInput[];
}

export interface HeatmapCell {
  date: string;
  totalSeconds: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export type ExamCountdownStatus = 'upcoming' | 'today' | 'past';
export type PaceStatus = 'on_target' | 'on_track' | 'behind' | 'no_data';

export interface ExamPaceSummary {
  examDate: string;
  daysRemaining: number;
  examStatus: ExamCountdownStatus;
  windowDays: 14;
  studiedSeconds14d: number;
  avgWeeklySeconds14d: number;
  weeklyGoalMinutes: number;
  pacePercent: number;
  paceStatus: PaceStatus;
}

export interface TodaySummary {
  daily: {
    studiedSeconds: number;
    sessionSeconds: number;
    mockExamSeconds: number;
    goalMinutes: number;
    percent: number;
  };
  weekly: {
    startDate: string;
    endDate: string;
    studiedSeconds: number;
    sessionSeconds: number;
    mockExamSeconds: number;
    goalMinutes: number;
    percent: number;
  };
  streak: {
    currentDays: number;
    bestDays: number;
  };
  examPace: ExamPaceSummary | null;
  heatmap: HeatmapCell[];
}

export type StatsPeriod = '7d' | '30d' | '90d' | 'all';
export type QuestionSourceFilter = 'all' | 'sessions' | 'mock_exams';

export interface StatsFilter {
  period: StatsPeriod;
  subjectId?: number | null;
  questionSource?: QuestionSourceFilter;
}

export interface StatsPayload {
  filter: {
    period: StatsPeriod;
    subjectId: number | null;
    questionSource: QuestionSourceFilter;
  };
  totals: {
    totalSeconds: number;
    sessionSeconds: number;
    mockExamSeconds: number;
    totalSessions: number;
    totalMockExams: number;
    totalQuestions: number;
    totalCorrect: number;
    accuracyPercent: number | null;
    avgFocus: number | null;
    avgDifficulty: number | null;
  };
  dailyHours: {
    date: string;
    sessionSeconds: number;
    mockExamSeconds: number;
    totalSeconds: number;
  }[];
  hoursBySubject: {
    subjectId: number | null;
    name: string;
    color: string;
    seconds: number;
    isMockExamBucket: boolean;
  }[];
  questionAccuracyBySubject: {
    subjectId: number;
    name: string;
    color: string;
    correct: number;
    wrong: number;
    total: number;
    accuracyPercent: number | null;
  }[];
  weakestTopics: {
    topicId: number;
    topicTitle: string;
    subjectId: number;
    subjectName: string;
    subjectColor: string;
    correct: number;
    wrong: number;
    total: number;
    accuracyPercent: number;
    avgDifficulty: number | null;
  }[];
  focusAndDifficultyBySubject: {
    subjectId: number;
    name: string;
    color: string;
    avgFocus: number | null;
    avgDifficulty: number | null;
    ratedSessions: number;
  }[];
  focusAndDifficultyTrend: {
    date: string;
    avgFocus: number | null;
    avgDifficulty: number | null;
  }[];
  mockExamEvolution: {
    mockExamId: number;
    title: string;
    examDate: string;
    overallPercent: number;
    subjectPercent: number | null;
  }[];
}

export interface FlashcardDeck {
  id: number;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FlashcardDeckWithCount extends FlashcardDeck {
  cardCount: number;
}

export interface Flashcard {
  id: number;
  deckId: number;
  front: string;
  back: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFlashcardDeckInput {
  name: string;
  description?: string | null;
}

export interface UpdateFlashcardDeckInput {
  name?: string;
  description?: string | null;
}

export interface CreateFlashcardInput {
  deckId: number;
  front: string;
  back: string;
}

export interface UpdateFlashcardInput {
  front?: string;
  back?: string;
}

export type UpdateStatus =
  | 'unsupported'
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'error';

export type UpdateErrorStage = 'check' | 'download' | 'install';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  availableVersion: string | null;
  progressPercent: number | null;
  downloadedBytes: number | null;
  totalBytes: number | null;
  releaseUrl: string | null;
  downloadedFilePath: string | null;
  lastCheckedAt: string | null;
  noticeMessage: string | null;
  errorMessage: string | null;
  errorStage: UpdateErrorStage | null;
  checkOrigin: 'auto' | 'manual' | null;
}
