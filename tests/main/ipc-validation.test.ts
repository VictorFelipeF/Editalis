import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { registerIpcHandlers, type IpcMainLike } from '../../src/main/ipc/register';
import { IPC_CHANNELS, IPC_EVENTS } from '../../src/shared/ipc-channels';
import type { UpdaterController } from '../../src/main/services/updater.service';
import type { WindowApi } from '../../src/shared/window-api';
import type {
  ActiveCycleSummary,
  ActiveTimerSnapshot,
  AppSettings,
  Flashcard,
  FlashcardDeckWithCount,
  MockExamWithScores,
  PlanSyllabusProgress,
  Result,
  ReviewItem,
  ReviewsBuckets,
  StatsPayload,
  StudyPlan,
  StudySessionWithMeta,
  SubjectWithStats,
  TodaySummary,
  TopicWithStats,
  UpdateState
} from '../../src/shared/types';

type IpcHandler = (_event: unknown, ...args: unknown[]) => unknown;
type IpcRendererListener = (_event: unknown, ...args: unknown[]) => void;

let activeInvoke: (<T>(channel: string, ...args: unknown[]) => Promise<Result<T>>) | null = null;
const exposedGlobals = new Map<string, unknown>();
const ipcRendererListeners = new Map<string, Set<IpcRendererListener>>();

function emitIpcEvent(channel: string, ...args: unknown[]): void {
  const listeners = ipcRendererListeners.get(channel);
  if (!listeners) {
    return;
  }
  for (const listener of [...listeners]) {
    listener({}, ...args);
  }
}

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: unknown) => {
      exposedGlobals.set(key, value);
    }
  },
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => {
      if (!activeInvoke) {
        throw new Error('activeInvoke is not initialized');
      }
      return activeInvoke(channel, ...args);
    },
    on: (channel: string, listener: IpcRendererListener) => {
      let listeners = ipcRendererListeners.get(channel);
      if (!listeners) {
        listeners = new Set();
        ipcRendererListeners.set(channel, listeners);
      }
      listeners.add(listener);
    },
    removeListener: (channel: string, listener: IpcRendererListener) => {
      ipcRendererListeners.get(channel)?.delete(listener);
    }
  }
}));

function createFakeIpcMain(): {
  ipcMain: IpcMainLike;
  handlers: Map<string, IpcHandler>;
  invoke: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>;
} {
  const handlers = new Map<string, IpcHandler>();
  const ipcMain: IpcMainLike = {
    handle(channel, listener) {
      handlers.set(channel, listener);
    }
  };

  async function invoke<T>(channel: string, ...args: unknown[]): Promise<Result<T>> {
    const handler = handlers.get(channel);
    if (!handler) {
      throw new Error(`No IPC handler registered for channel: ${channel}`);
    }
    return (await handler({}, ...args)) as Result<T>;
  }

  return { ipcMain, handlers, invoke };
}

describe('IPC registration and validation', () => {
  const openDbs: DatabaseSync[] = [];

  function setup(updater?: UpdaterController): {
    db: DatabaseSync;
    handlers: Map<string, IpcHandler>;
    invoke: <T>(channel: string, ...args: unknown[]) => Promise<Result<T>>;
  } {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    const { ipcMain, handlers, invoke } = createFakeIpcMain();
    if (updater) {
      registerIpcHandlers(ipcMain, db, updater);
    } else {
      registerIpcHandlers(ipcMain, db);
    }
    return { db, handlers, invoke };
  }

  afterEach(() => {
    activeInvoke = null;
    ipcRendererListeners.clear();
    while (openDbs.length > 0) {
      try {
        openDbs.pop()?.close();
      } catch {
        // Ignore already-closed test databases.
      }
    }
    vi.restoreAllMocks();
  });

  it('registers every channel defined in IPC_CHANNELS', () => {
    const { handlers } = setup();
    const expectedChannels = Object.values(IPC_CHANNELS);

    expect(handlers.size).toBe(expectedChannels.length);
    for (const channel of expectedChannels) {
      expect(handlers.has(channel)).toBe(true);
    }
  });

  it('executes a full valid IPC round-trip across settings, plans, syllabus, cycles, timer, sessions, reviews, mock exams, and analytics', async () => {
    const { invoke } = setup();

    const initialSettings = await invoke<AppSettings>(IPC_CHANNELS.SETTINGS_GET);
    expect(initialSettings.ok).toBe(true);
    if (!initialSettings.ok) return;
    expect(initialSettings.data.theme).toBe('system');

    const updatedSettings = await invoke<AppSettings>(IPC_CHANNELS.SETTINGS_UPDATE, {
      theme: 'dark',
      pomodoroFocusMinutes: 50
    });
    expect(updatedSettings.ok).toBe(true);
    if (!updatedSettings.ok) return;
    expect(updatedSettings.data.theme).toBe('dark');
    expect(updatedSettings.data.pomodoroFocusMinutes).toBe(50);

    const createdPlan = await invoke<StudyPlan>(IPC_CHANNELS.PLANS_CREATE, {
      name: 'Concurso TCU',
      dailyGoalMinutes: 180,
      weeklyGoalMinutes: 900,
      reviewIntervals: [1, 7, 30],
      examDate: '2027-05-25'
    });
    expect(createdPlan.ok).toBe(true);
    if (!createdPlan.ok) return;
    expect(createdPlan.data.examDate).toBe('2027-05-25');
    const planId = createdPlan.data.id;

    const listedPlans = await invoke<StudyPlan[]>(IPC_CHANNELS.PLANS_LIST);
    expect(listedPlans.ok).toBe(true);
    if (!listedPlans.ok) return;
    expect(listedPlans.data.map((p) => p.id)).toContain(planId);

    const fetchedPlan = await invoke<StudyPlan>(IPC_CHANNELS.PLANS_GET, planId);
    expect(fetchedPlan.ok).toBe(true);
    if (!fetchedPlan.ok) return;
    expect(fetchedPlan.data.name).toBe('Concurso TCU');

    const createdSubject = await invoke<SubjectWithStats>(IPC_CHANNELS.SYLLABUS_CREATE_SUBJECT, {
      planId,
      name: 'Direito Constitucional'
    });
    expect(createdSubject.ok).toBe(true);
    if (!createdSubject.ok) return;
    const subjectId = createdSubject.data.id;

    const createdTopics = await invoke<TopicWithStats[]>(IPC_CHANNELS.SYLLABUS_BULK_CREATE_TOPICS, {
      subjectId,
      rawText: 'Direitos Fundamentais\nControle de Constitucionalidade'
    });
    expect(createdTopics.ok).toBe(true);
    if (!createdTopics.ok) return;
    expect(createdTopics.data).toHaveLength(2);
    const topicId = createdTopics.data[0].id;

    const toggledTopic = await invoke<TopicWithStats>(
      IPC_CHANNELS.SYLLABUS_TOGGLE_TOPIC_COMPLETED,
      topicId,
      true
    );
    expect(toggledTopic.ok).toBe(true);
    if (!toggledTopic.ok) return;
    expect(toggledTopic.data.isCompleted).toBe(true);

    const progress = await invoke<PlanSyllabusProgress>(IPC_CHANNELS.SYLLABUS_GET_PROGRESS, planId);
    expect(progress.ok).toBe(true);
    if (!progress.ok) return;
    expect(progress.data.completedTopics).toBe(1);
    expect(progress.data.totalTopics).toBe(2);

    const activeCycle = await invoke<ActiveCycleSummary>(IPC_CHANNELS.CYCLES_SAVE_ITEMS, planId, [
      { subjectId, targetMinutes: 120 }
    ]);
    expect(activeCycle.ok).toBe(true);
    if (!activeCycle.ok) return;
    expect(activeCycle.data.items).toHaveLength(1);

    const startedTimer = await invoke<ActiveTimerSnapshot>(IPC_CHANNELS.TIMER_START, {
      planId,
      targetType: 'session',
      subjectId,
      topicId,
      mode: 'pomodoro'
    });
    expect(startedTimer.ok).toBe(true);
    if (!startedTimer.ok) return;
    expect(startedTimer.data.status).toBe('running');

    const pausedTimer = await invoke<ActiveTimerSnapshot>(IPC_CHANNELS.TIMER_PAUSE);
    expect(pausedTimer.ok).toBe(true);
    if (!pausedTimer.ok) return;
    expect(pausedTimer.data.status).toBe('paused');

    const resumedTimer = await invoke<ActiveTimerSnapshot>(IPC_CHANNELS.TIMER_RESUME);
    expect(resumedTimer.ok).toBe(true);
    if (!resumedTimer.ok) return;
    expect(resumedTimer.data.status).toBe('running');

    const advancedTimer = await invoke<ActiveTimerSnapshot>(IPC_CHANNELS.TIMER_ADVANCE_PHASE);
    expect(advancedTimer.ok).toBe(true);
    if (!advancedTimer.ok) return;
    expect(advancedTimer.data.pomodoroPhase).toBe('short_break');

    const createdSession = await invoke<StudySessionWithMeta>(IPC_CHANNELS.SESSIONS_CREATE, {
      planId,
      subjectId,
      topicId,
      durationSeconds: 3600,
      mode: 'pomodoro',
      questionsCorrect: 18,
      questionsWrong: 2,
      focusRating: 5,
      difficultyRating: 3,
      notes: 'Parei na pág. 12\nFazer questões',
      fromTimer: true,
      scheduleReviews: true
    });
    expect(createdSession.ok).toBe(true);
    if (!createdSession.ok) return;
    expect(createdSession.data.cycleId).toBe(activeCycle.data.id);
    expect(createdSession.data.notes).toBe('Parei na pág. 12\nFazer questões');

    const latestAnnotated = await invoke<StudySessionWithMeta[]>(
      IPC_CHANNELS.SESSIONS_LIST,
      planId,
      {
        subjectId,
        topicId,
        onlyWithNotes: true,
        limit: 1
      }
    );
    expect(latestAnnotated.ok).toBe(true);
    if (!latestAnnotated.ok) return;
    expect(latestAnnotated.data).toHaveLength(1);
    expect(latestAnnotated.data[0].id).toBe(createdSession.data.id);
    expect(latestAnnotated.data[0].notes).toBe('Parei na pág. 12\nFazer questões');

    const timerAfterSave = await invoke<ActiveTimerSnapshot | null>(IPC_CHANNELS.TIMER_GET);
    expect(timerAfterSave.ok).toBe(true);
    if (!timerAfterSave.ok) return;
    expect(timerAfterSave.data).toBeNull();

    const pendingReviewsCount = await invoke<number>(
      IPC_CHANNELS.REVIEWS_COUNT_PENDING_FOR_TOPIC,
      topicId
    );
    expect(pendingReviewsCount.ok).toBe(true);
    if (!pendingReviewsCount.ok) return;
    expect(pendingReviewsCount.data).toBe(3);

    const reviews = await invoke<ReviewsBuckets>(IPC_CHANNELS.REVIEWS_LIST, planId);
    expect(reviews.ok).toBe(true);
    if (!reviews.ok) return;
    expect(reviews.data.upcoming).toHaveLength(3);

    const createdMock = await invoke<MockExamWithScores>(IPC_CHANNELS.MOCK_EXAMS_CREATE, {
      planId,
      title: 'Simulado #1',
      durationSeconds: 7200,
      mode: 'manual',
      scores: [{ subjectId, correctCount: 15, wrongCount: 5 }]
    });
    expect(createdMock.ok).toBe(true);
    if (!createdMock.ok) return;
    expect(createdMock.data.overallAccuracyPercent).toBe(75);

    const todaySummary = await invoke<TodaySummary>(
      IPC_CHANNELS.ANALYTICS_GET_TODAY_SUMMARY,
      planId
    );
    expect(todaySummary.ok).toBe(true);
    if (!todaySummary.ok) return;
    expect(todaySummary.data.daily.studiedSeconds).toBe(10800);
    expect(todaySummary.data.daily.sessionSeconds).toBe(3600);
    expect(todaySummary.data.daily.mockExamSeconds).toBe(7200);
    expect(todaySummary.data.examPace?.examDate).toBe('2027-05-25');
    expect(todaySummary.data.examPace?.studiedSeconds14d).toBe(10800);

    const stats = await invoke<StatsPayload>(IPC_CHANNELS.ANALYTICS_GET_STATS, planId, {
      period: '30d',
      questionSource: 'all'
    });
    expect(stats.ok).toBe(true);
    if (!stats.ok) return;
    expect(stats.data.totals.totalQuestions).toBe(40);
    expect(stats.data.totals.totalCorrect).toBe(33);
  });

  it('rejects invalid payloads with VALIDATION errors without throwing', async () => {
    const { invoke } = setup();
    const plan = await invoke<StudyPlan>(IPC_CHANNELS.PLANS_CREATE, { name: 'Plano Teste' });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    const subject = await invoke<SubjectWithStats>(IPC_CHANNELS.SYLLABUS_CREATE_SUBJECT, {
      planId: plan.data.id,
      name: 'Português'
    });
    expect(subject.ok).toBe(true);
    if (!subject.ok) return;

    const negativeDuration = await invoke<StudySessionWithMeta>(IPC_CHANNELS.SESSIONS_CREATE, {
      planId: plan.data.id,
      subjectId: subject.data.id,
      durationSeconds: -10,
      mode: 'manual'
    });
    expect(negativeDuration.ok).toBe(false);
    if (!negativeDuration.ok) {
      expect(negativeDuration.error.code).toBe('VALIDATION');
    }

    const invalidFocus = await invoke<StudySessionWithMeta>(IPC_CHANNELS.SESSIONS_CREATE, {
      planId: plan.data.id,
      subjectId: subject.data.id,
      durationSeconds: 600,
      mode: 'manual',
      focusRating: 7
    });
    expect(invalidFocus.ok).toBe(false);
    if (!invalidFocus.ok) {
      expect(invalidFocus.error.code).toBe('VALIDATION');
    }

    const oversizedNotes = await invoke<StudySessionWithMeta>(IPC_CHANNELS.SESSIONS_CREATE, {
      planId: plan.data.id,
      subjectId: subject.data.id,
      durationSeconds: 600,
      mode: 'manual',
      notes: 'a'.repeat(2001)
    });
    expect(oversizedNotes.ok).toBe(false);
    if (!oversizedNotes.ok) {
      expect(oversizedNotes.error.code).toBe('VALIDATION');
    }

    const invalidId = await invoke<StudyPlan>(IPC_CHANNELS.PLANS_GET, -1);
    expect(invalidId.ok).toBe(false);
    if (!invalidId.ok) {
      expect(invalidId.error.code).toBe('VALIDATION');
    }

    const invalidDate = await invoke<ReviewItem>(IPC_CHANNELS.REVIEWS_RESCHEDULE, 1, '2026-02-30');
    expect(invalidDate.ok).toBe(false);
    if (!invalidDate.ok) {
      expect(invalidDate.error.code).toBe('VALIDATION');
    }

    const invalidToggle = await invoke<TopicWithStats>(
      IPC_CHANNELS.SYLLABUS_TOGGLE_TOPIC_COMPLETED,
      1,
      'sim'
    );
    expect(invalidToggle.ok).toBe(false);
    if (!invalidToggle.ok) {
      expect(invalidToggle.error.code).toBe('VALIDATION');
    }

    const emptyCycle = await invoke<ActiveCycleSummary>(
      IPC_CHANNELS.CYCLES_SAVE_ITEMS,
      plan.data.id,
      []
    );
    expect(emptyCycle.ok).toBe(false);
    if (!emptyCycle.ok) {
      expect(emptyCycle.error.code).toBe('VALIDATION');
    }

    const invalidStatsFilter = await invoke<StatsPayload>(
      IPC_CHANNELS.ANALYTICS_GET_STATS,
      plan.data.id,
      { period: '15d' }
    );
    expect(invalidStatsFilter.ok).toBe(false);
    if (!invalidStatsFilter.ok) {
      expect(invalidStatsFilter.error.code).toBe('VALIDATION');
    }

    const invalidTheme = await invoke<AppSettings>(IPC_CHANNELS.SETTINGS_UPDATE, {
      theme: 'neon'
    });
    expect(invalidTheme.ok).toBe(false);
    if (!invalidTheme.ok) {
      expect(invalidTheme.error.code).toBe('VALIDATION');
    }

    const invalidPlanExamDate = await invoke<StudyPlan>(IPC_CHANNELS.PLANS_UPDATE, plan.data.id, {
      examDate: '2026-02-30'
    });
    expect(invalidPlanExamDate.ok).toBe(false);
    if (!invalidPlanExamDate.ok) {
      expect(invalidPlanExamDate.error.code).toBe('VALIDATION');
    }
  });

  it('maps DomainError codes cleanly (SUBJECT_HAS_HISTORY, NOT_FOUND, CONFLICT)', async () => {
    const { invoke } = setup();
    const plan = await invoke<StudyPlan>(IPC_CHANNELS.PLANS_CREATE, { name: 'Plano Domínio' });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    const subject = await invoke<SubjectWithStats>(IPC_CHANNELS.SYLLABUS_CREATE_SUBJECT, {
      planId: plan.data.id,
      name: 'Matemática'
    });
    expect(subject.ok).toBe(true);
    if (!subject.ok) return;

    const session = await invoke<StudySessionWithMeta>(IPC_CHANNELS.SESSIONS_CREATE, {
      planId: plan.data.id,
      subjectId: subject.data.id,
      durationSeconds: 1800,
      mode: 'manual'
    });
    expect(session.ok).toBe(true);

    const deletedSubject = await invoke<void>(
      IPC_CHANNELS.SYLLABUS_DELETE_SUBJECT,
      subject.data.id
    );
    expect(deletedSubject.ok).toBe(false);
    if (!deletedSubject.ok) {
      expect(deletedSubject.error.code).toBe('SUBJECT_HAS_HISTORY');
    }

    const missingPlan = await invoke<StudyPlan>(IPC_CHANNELS.PLANS_GET, 9999);
    expect(missingPlan.ok).toBe(false);
    if (!missingPlan.ok) {
      expect(missingPlan.error.code).toBe('NOT_FOUND');
    }

    const firstStart = await invoke<ActiveTimerSnapshot>(IPC_CHANNELS.TIMER_START, {
      planId: plan.data.id,
      targetType: 'session',
      subjectId: subject.data.id,
      mode: 'stopwatch'
    });
    expect(firstStart.ok).toBe(true);

    const conflictStart = await invoke<ActiveTimerSnapshot>(IPC_CHANNELS.TIMER_START, {
      planId: plan.data.id,
      targetType: 'session',
      subjectId: subject.data.id,
      mode: 'stopwatch'
    });
    expect(conflictStart.ok).toBe(false);
    if (!conflictStart.ok) {
      expect(conflictStart.error.code).toBe('CONFLICT');
    }
  });

  it('maps unexpected errors to INTERNAL and logs only unexpected failures', async () => {
    const { db, invoke } = setup();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    db.close();

    const result = await invoke<AppSettings>(IPC_CHANNELS.SETTINGS_GET);
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'INTERNAL',
        message: 'Erro interno inesperado'
      }
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it('wires every preload window.api method 1-to-1 with IPC handlers', async () => {
    const { invoke } = setup();
    activeInvoke = invoke;
    await import('../../src/preload/index');
    const windowApi = exposedGlobals.get('api') as WindowApi;
    expect(windowApi).toBeDefined();

    const planRes = await windowApi.plans.create({ name: 'Preload Plan' });
    expect(planRes.ok).toBe(true);
    if (!planRes.ok) return;
    const planId = planRes.data.id;

    const updatedPlan = await windowApi.plans.update(planId, { name: 'Preload Plan v2' });
    expect(updatedPlan.ok).toBe(true);
    const archivedPlan = await windowApi.plans.archive(planId);
    expect(archivedPlan.ok).toBe(true);
    const unarchivedPlan = await windowApi.plans.unarchive(planId);
    expect(unarchivedPlan.ok).toBe(true);

    const subj1Res = await windowApi.syllabus.createSubject({ planId, name: 'Direito Civil' });
    const subj2Res = await windowApi.syllabus.createSubject({ planId, name: 'Arquivável' });
    expect(subj1Res.ok && subj2Res.ok).toBe(true);
    if (!subj1Res.ok || !subj2Res.ok) return;

    expect((await windowApi.syllabus.listSubjects(planId, { includeArchived: true })).ok).toBe(true);
    expect((await windowApi.syllabus.updateSubject(subj2Res.data.id, { name: 'Temporária' })).ok).toBe(true);
    expect((await windowApi.syllabus.archiveSubject(subj2Res.data.id)).ok).toBe(true);
    expect((await windowApi.syllabus.unarchiveSubject(subj2Res.data.id)).ok).toBe(true);
    expect((await windowApi.syllabus.deleteSubject(subj2Res.data.id)).ok).toBe(true);

    const topicRes = await windowApi.syllabus.createTopic({
      subjectId: subj1Res.data.id,
      title: 'Contratos'
    });
    expect(topicRes.ok).toBe(true);
    if (!topicRes.ok) return;
    const topicId = topicRes.data.id;

    expect((await windowApi.syllabus.listTopics(subj1Res.data.id)).ok).toBe(true);
    expect((await windowApi.syllabus.updateTopic(topicId, { title: 'Contratos Civis' })).ok).toBe(true);

    // Timer target update & discard
    expect(
      (
        await windowApi.timer.start({
          planId,
          targetType: 'session',
          subjectId: subj1Res.data.id,
          topicId,
          mode: 'stopwatch'
        })
      ).ok
    ).toBe(true);
    expect((await windowApi.timer.updateTarget({ mode: 'pomodoro' })).ok).toBe(true);
    expect((await windowApi.timer.discard()).ok).toBe(true);

    // Cycles complete & history
    expect(
      (await windowApi.cycles.saveItems(planId, [{ subjectId: subj1Res.data.id, targetMinutes: 60 }]))
        .ok
    ).toBe(true);
    expect((await windowApi.cycles.getActive(planId)).ok).toBe(true);
    expect((await windowApi.cycles.completeAndNext(planId)).ok).toBe(true);
    const historyRes = await windowApi.cycles.listHistory(planId);
    expect(historyRes.ok).toBe(true);
    if (historyRes.ok) {
      expect(historyRes.data).toHaveLength(1);
    }

    // Sessions list/update/delete & Reviews schedule/complete/reschedule/skip
    const sessRes = await windowApi.sessions.create({
      planId,
      subjectId: subj1Res.data.id,
      topicId,
      studyDate: '2026-11-28',
      durationSeconds: 1200,
      mode: 'manual'
    });
    expect(sessRes.ok).toBe(true);
    if (!sessRes.ok) return;
    expect((await windowApi.sessions.list(planId, { subjectId: subj1Res.data.id })).ok).toBe(true);
    expect((await windowApi.sessions.update(sessRes.data.id, { focusRating: 4 })).ok).toBe(true);

    const schedRes = await windowApi.reviews.scheduleForTopic({
      planId,
      subjectId: subj1Res.data.id,
      topicId,
      baseDate: '2026-11-28',
      sourceSessionId: sessRes.data.id
    });
    expect(schedRes.ok).toBe(true);
    if (!schedRes.ok) return;
    expect(schedRes.data).toHaveLength(3);

    expect((await windowApi.reviews.reschedule(schedRes.data[0].id, '2026-11-30')).ok).toBe(true);
    expect((await windowApi.reviews.complete(schedRes.data[0].id, sessRes.data.id)).ok).toBe(true);
    expect((await windowApi.reviews.skip(schedRes.data[1].id)).ok).toBe(true);

    expect((await windowApi.sessions.delete(sessRes.data.id)).ok).toBe(true);
    expect((await windowApi.syllabus.deleteTopic(topicId)).ok).toBe(true);

    // Mock exams list/update/delete
    const mockRes = await windowApi.mockExams.create({
      planId,
      title: 'Simulado Preload',
      examDate: '2026-11-28',
      durationSeconds: 3600,
      mode: 'manual',
      scores: [{ subjectId: subj1Res.data.id, correctCount: 10, wrongCount: 2 }]
    });
    expect(mockRes.ok).toBe(true);
    if (!mockRes.ok) return;
    expect((await windowApi.mockExams.list(planId)).ok).toBe(true);
    expect((await windowApi.mockExams.update(mockRes.data.id, { title: 'Simulado Editado' })).ok).toBe(
      true
    );
    expect((await windowApi.mockExams.delete(mockRes.data.id)).ok).toBe(true);

    // Flashcards preload bridge round-trip (global, independent of plans)
    const deckRes = await windowApi.flashcards.createDeck({
      name: 'Crase',
      description: 'Casos gerais'
    });
    expect(deckRes.ok).toBe(true);
    if (!deckRes.ok) return;
    expect((await windowApi.flashcards.listDecks()).ok).toBe(true);
    expect(
      (await windowApi.flashcards.updateDeck(deckRes.data.id, { name: 'Crase Atualizada' })).ok
    ).toBe(true);

    const cardRes = await windowApi.flashcards.createCard({
      deckId: deckRes.data.id,
      front: 'Crase antes de verbo?',
      back: 'Nunca.'
    });
    expect(cardRes.ok).toBe(true);
    if (!cardRes.ok) return;
    expect((await windowApi.flashcards.listCards(deckRes.data.id)).ok).toBe(true);
    expect(
      (await windowApi.flashcards.updateCard(cardRes.data.id, { back: 'Nunca se usa crase antes de verbo.' })).ok
    ).toBe(true);
    expect((await windowApi.flashcards.deleteCard(cardRes.data.id)).ok).toBe(true);
    expect((await windowApi.flashcards.deleteDeck(deckRes.data.id)).ok).toBe(true);
  });

  it('executes flashcards IPC round-trip with zero study plans and validates boundaries', async () => {
    const { db, invoke } = setup();

    const plansCount = db.prepare('SELECT COUNT(*) AS count FROM study_plans').get() as {
      count: number;
    };
    expect(plansCount.count).toBe(0);

    // Create, list, update deck
    const createdDeck = await invoke<FlashcardDeckWithCount>(IPC_CHANNELS.FLASHCARDS_CREATE_DECK, {
      name: 'Crase',
      description: 'Regras gerais'
    });
    expect(createdDeck.ok).toBe(true);
    if (!createdDeck.ok) return;
    expect(createdDeck.data.cardCount).toBe(0);
    const deckId = createdDeck.data.id;

    const listedDecks = await invoke<FlashcardDeckWithCount[]>(IPC_CHANNELS.FLASHCARDS_LIST_DECKS);
    expect(listedDecks.ok).toBe(true);
    if (!listedDecks.ok) return;
    expect(listedDecks.data.map((d) => d.id)).toEqual([deckId]);

    const updatedDeck = await invoke<FlashcardDeckWithCount>(
      IPC_CHANNELS.FLASHCARDS_UPDATE_DECK,
      deckId,
      { name: 'Crase — Completo', description: null }
    );
    expect(updatedDeck.ok).toBe(true);
    if (!updatedDeck.ok) return;
    expect(updatedDeck.data.name).toBe('Crase — Completo');
    expect(updatedDeck.data.description).toBeNull();

    // Create, list, update, delete card (with multiline text)
    const createdCard = await invoke<Flashcard>(IPC_CHANNELS.FLASHCARDS_CREATE_CARD, {
      deckId,
      front: 'Quando usar crase?\n\nExemplo:',
      back: 'Preposição "a" + artigo "a".\nVou à escola.'
    });
    expect(createdCard.ok).toBe(true);
    if (!createdCard.ok) return;
    expect(createdCard.data.front).toBe('Quando usar crase?\n\nExemplo:');
    const cardId = createdCard.data.id;

    const listedCards = await invoke<Flashcard[]>(IPC_CHANNELS.FLASHCARDS_LIST_CARDS, deckId);
    expect(listedCards.ok).toBe(true);
    if (!listedCards.ok) return;
    expect(listedCards.data).toHaveLength(1);

    const updatedCard = await invoke<Flashcard>(IPC_CHANNELS.FLASHCARDS_UPDATE_CARD, cardId, {
      back: 'Preposição "a" + artigo definido feminino "a".'
    });
    expect(updatedCard.ok).toBe(true);
    if (!updatedCard.ok) return;
    expect(updatedCard.data.back).toBe('Preposição "a" + artigo definido feminino "a".');

    // Validation errors (Zod boundaries)
    const blankName = await invoke(IPC_CHANNELS.FLASHCARDS_CREATE_DECK, { name: '   ' });
    expect(blankName.ok).toBe(false);
    if (!blankName.ok) expect(blankName.error.code).toBe('VALIDATION');

    const longName = await invoke(IPC_CHANNELS.FLASHCARDS_CREATE_DECK, { name: 'A'.repeat(121) });
    expect(longName.ok).toBe(false);
    if (!longName.ok) expect(longName.error.code).toBe('VALIDATION');

    const longDesc = await invoke(IPC_CHANNELS.FLASHCARDS_CREATE_DECK, {
      name: 'Ok',
      description: 'D'.repeat(301)
    });
    expect(longDesc.ok).toBe(false);
    if (!longDesc.ok) expect(longDesc.error.code).toBe('VALIDATION');

    const blankFront = await invoke(IPC_CHANNELS.FLASHCARDS_CREATE_CARD, {
      deckId,
      front: '   ',
      back: 'Verso'
    });
    expect(blankFront.ok).toBe(false);
    if (!blankFront.ok) expect(blankFront.error.code).toBe('VALIDATION');

    const longBack = await invoke(IPC_CHANNELS.FLASHCARDS_CREATE_CARD, {
      deckId,
      front: 'Frente',
      back: 'B'.repeat(2001)
    });
    expect(longBack.ok).toBe(false);
    if (!longBack.ok) expect(longBack.error.code).toBe('VALIDATION');

    const badId = await invoke(IPC_CHANNELS.FLASHCARDS_LIST_CARDS, 0);
    expect(badId.ok).toBe(false);
    if (!badId.ok) expect(badId.error.code).toBe('VALIDATION');

    // NOT_FOUND errors
    const missingDeck = await invoke(IPC_CHANNELS.FLASHCARDS_LIST_CARDS, 9999);
    expect(missingDeck.ok).toBe(false);
    if (!missingDeck.ok) expect(missingDeck.error.code).toBe('NOT_FOUND');

    const missingCard = await invoke(IPC_CHANNELS.FLASHCARDS_UPDATE_CARD, 9999, { front: 'X' });
    expect(missingCard.ok).toBe(false);
    if (!missingCard.ok) expect(missingCard.error.code).toBe('NOT_FOUND');

    // Delete card & deck
    const deletedCard = await invoke<void>(IPC_CHANNELS.FLASHCARDS_DELETE_CARD, cardId);
    expect(deletedCard.ok).toBe(true);

    const deletedDeck = await invoke<void>(IPC_CHANNELS.FLASHCARDS_DELETE_DECK, deckId);
    expect(deletedDeck.ok).toBe(true);
  });

  it('defaults updater handlers to unsupported when registerIpcHandlers receives 2 arguments', async () => {
    const { invoke } = setup();

    const stateRes = await invoke<UpdateState>(IPC_CHANNELS.UPDATER_GET_STATE);
    expect(stateRes.ok).toBe(true);
    if (!stateRes.ok) return;
    expect(stateRes.data.status).toBe('unsupported');

    const checkRes = await invoke<UpdateState>(IPC_CHANNELS.UPDATER_CHECK);
    expect(checkRes.ok).toBe(true);
    if (!checkRes.ok) return;
    expect(checkRes.data.status).toBe('unsupported');
  });

  it('executes updater IPC round-trip via window.api.updater and handles onStateChange subscribe/unsubscribe', async () => {
    const baseState: UpdateState = {
      status: 'idle',
      currentVersion: '1.0.0',
      availableVersion: null,
      progressPercent: null,
      downloadedBytes: null,
      totalBytes: null,
      releaseUrl: null,
      downloadedFilePath: null,
      lastCheckedAt: null,
      noticeMessage: null,
      errorMessage: null,
      errorStage: null,
      checkOrigin: null
    };
    const availableState: UpdateState = {
      ...baseState,
      status: 'available',
      availableVersion: '1.0.1',
      releaseUrl: 'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1',
      lastCheckedAt: '2026-12-17T18:00:00.000Z',
      checkOrigin: 'manual'
    };
    const installingState: UpdateState = {
      ...availableState,
      status: 'installing',
      downloadedFilePath: '/home/user/.config/monitor-de-estudos/updates/monitor-de-estudos_1.0.1_amd64.deb'
    };

    let currentState = baseState;
    const fakeUpdater: UpdaterController = {
      getState: vi.fn(() => currentState),
      checkForUpdates: vi.fn(async () => {
        currentState = availableState;
        return currentState;
      }),
      installAndRestart: vi.fn(async () => {
        currentState = installingState;
        return currentState;
      }),
      openReleasePage: vi.fn(async () => {}),
      showDownloadedFile: vi.fn(async () => {}),
      subscribe: vi.fn(() => () => {}),
      cleanupStaleUpdates: vi.fn(async () => {}),
      dispose: vi.fn()
    };

    const { invoke } = setup(fakeUpdater);
    activeInvoke = invoke;
    await import('../../src/preload/index');
    const windowApi = exposedGlobals.get('api') as WindowApi;
    expect(windowApi).toBeDefined();

    const getRes = await windowApi.updater.getState();
    expect(getRes).toEqual({ ok: true, data: baseState });
    expect(fakeUpdater.getState).toHaveBeenCalledTimes(1);

    const checkRes = await windowApi.updater.check();
    expect(checkRes).toEqual({ ok: true, data: availableState });
    expect(fakeUpdater.checkForUpdates).toHaveBeenCalledWith('manual');

    const installRes = await windowApi.updater.install();
    expect(installRes).toEqual({ ok: true, data: installingState });
    expect(fakeUpdater.installAndRestart).toHaveBeenCalledTimes(1);

    const openReleaseRes = await windowApi.updater.openRelease();
    expect(openReleaseRes).toEqual({ ok: true, data: undefined });
    expect(fakeUpdater.openReleasePage).toHaveBeenCalledTimes(1);

    const showDownloadRes = await windowApi.updater.showDownload();
    expect(showDownloadRes).toEqual({ ok: true, data: undefined });
    expect(fakeUpdater.showDownloadedFile).toHaveBeenCalledTimes(1);

    const receivedStates: UpdateState[] = [];
    const unsubscribe = windowApi.updater.onStateChange((state) => {
      receivedStates.push(state);
    });

    emitIpcEvent(IPC_EVENTS.UPDATER_STATE_CHANGED, availableState);
    expect(receivedStates).toEqual([availableState]);

    unsubscribe();
    emitIpcEvent(IPC_EVENTS.UPDATER_STATE_CHANGED, installingState);
    expect(receivedStates).toEqual([availableState]);
  });

  it('awaits async handlers and maps rejected promises from updater to INTERNAL errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rejectingUpdater: UpdaterController = {
      getState: () => ({
        status: 'idle',
        currentVersion: '1.0.0',
        availableVersion: null,
        progressPercent: null,
        downloadedBytes: null,
        totalBytes: null,
        releaseUrl: null,
        downloadedFilePath: null,
        lastCheckedAt: null,
        noticeMessage: null,
        errorMessage: null,
        errorStage: null,
        checkOrigin: null
      }),
      checkForUpdates: async () => {
        throw new Error('Unexpected async updater failure');
      },
      installAndRestart: async () => {
        throw new Error('Unexpected install failure');
      },
      openReleasePage: async () => {},
      showDownloadedFile: async () => {},
      subscribe: () => () => {},
      cleanupStaleUpdates: async () => {},
      dispose: () => {}
    };

    const { invoke } = setup(rejectingUpdater);

    const result = await invoke<UpdateState>(IPC_CHANNELS.UPDATER_CHECK);
    expect(result).toEqual({
      ok: false,
      error: {
        code: 'INTERNAL',
        message: 'Erro interno inesperado'
      }
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
