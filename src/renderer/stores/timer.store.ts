import { create } from 'zustand';
import type {
  ActiveTimerSnapshot,
  AppSettings,
  PomodoroPhase,
  StartTimerInput,
  TimerMode,
  TimerTargetType,
  UpdateTimerTargetInput
} from '@shared/types';
import { ApiClientError, api } from '@renderer/api/client';
import { getErrorMessage } from '@renderer/utils/format';
import { useAppStore } from './app.store';

export interface PomodoroAlert {
  phase: PomodoroPhase;
  completedBlocks: number;
}

export interface PendingTimerPrefill {
  targetType: TimerTargetType;
  subjectId: number | null;
  topicId: number | null;
  reviewId: number | null;
}

export interface PrefillStartResult {
  started: boolean;
  conflict: boolean;
}

export interface TimerState {
  timer: ActiveTimerSnapshot | null;
  displaySeconds: number;
  phaseRemainingSeconds: number | null;
  pomodoroAlert: PomodoroAlert | null;
  recoveryBannerVisible: boolean;
  pendingPrefill: PendingTimerPrefill | null;
  loading: boolean;
  error: string | null;
  syncFromDb: () => Promise<void>;
  start: (input: StartTimerInput) => Promise<ActiveTimerSnapshot>;
  pause: () => Promise<ActiveTimerSnapshot>;
  resume: () => Promise<ActiveTimerSnapshot>;
  updateTarget: (patch: UpdateTimerTargetInput) => Promise<ActiveTimerSnapshot>;
  advancePhase: () => Promise<ActiveTimerSnapshot>;
  discard: () => Promise<void>;
  clearAfterSave: () => void;
  dismissRecoveryBanner: () => void;
  dismissPomodoroAlert: () => void;
  prefillSubject: (subjectId: number) => void;
  clearPendingPrefill: () => void;
  prefillAndStartSubject: (
    planId: number,
    subjectId: number,
    mode?: TimerMode
  ) => Promise<PrefillStartResult>;
  prefillAndStartReview: (
    planId: number,
    subjectId: number,
    topicId: number,
    reviewId: number,
    mode?: TimerMode
  ) => Promise<PrefillStartResult>;
  prefillAndStartMockExam: (planId: number, mode?: TimerMode) => Promise<PrefillStartResult>;
}

let tickInterval: ReturnType<typeof setInterval> | null = null;
let lastAlertedPhaseKey: string | null = null;

const DEFAULT_TIMER_ERROR = 'Erro inesperado no cronômetro.';

function getPhaseDurationSeconds(phase: PomodoroPhase, settings: AppSettings | null): number {
  switch (phase) {
    case 'focus':
      return (settings?.pomodoroFocusMinutes ?? 25) * 60;
    case 'short_break':
      return (settings?.pomodoroShortBreakMinutes ?? 5) * 60;
    case 'long_break':
      return (settings?.pomodoroLongBreakMinutes ?? 15) * 60;
  }
}

function computeElapsedSinceStart(timer: ActiveTimerSnapshot, nowMs: number): number {
  if (timer.status !== 'running' || timer.startedAt === null) {
    return 0;
  }
  const parsedStart = Date.parse(timer.startedAt);
  if (!Number.isFinite(parsedStart)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - parsedStart) / 1000));
}

function computeDisplayCounters(
  timer: ActiveTimerSnapshot | null,
  nowMs: number = Date.now()
): { displaySeconds: number; phaseRemainingSeconds: number | null } {
  if (!timer) {
    return { displaySeconds: 0, phaseRemainingSeconds: null };
  }

  const elapsedSinceStart = computeElapsedSinceStart(timer, nowMs);
  const addsToNetStudy = timer.mode === 'stopwatch' || timer.pomodoroPhase === 'focus';
  const displaySeconds =
    timer.status === 'running'
      ? addsToNetStudy
        ? timer.accumulatedSeconds + elapsedSinceStart
        : timer.accumulatedSeconds
      : timer.currentAccumulatedSeconds;

  if (timer.mode !== 'pomodoro') {
    return { displaySeconds, phaseRemainingSeconds: null };
  }

  const settings = useAppStore.getState().settings;
  const phaseDuration = getPhaseDurationSeconds(timer.pomodoroPhase, settings);
  const phaseElapsed =
    timer.status === 'running'
      ? timer.pomodoroPhaseElapsedSeconds + elapsedSinceStart
      : timer.currentPhaseElapsedSeconds;

  return {
    displaySeconds,
    phaseRemainingSeconds: Math.max(0, phaseDuration - phaseElapsed)
  };
}

function stopTickInterval(): void {
  if (tickInterval !== null) {
    clearInterval(tickInterval);
    tickInterval = null;
  }
}

function resolvePomodoroAlert(
  timer: ActiveTimerSnapshot,
  phaseRemainingSeconds: number | null,
  currentAlert: PomodoroAlert | null
): PomodoroAlert | null {
  if (timer.mode !== 'pomodoro') {
    lastAlertedPhaseKey = null;
    return null;
  }

  if (timer.status === 'running' && phaseRemainingSeconds === 0) {
    const phaseKey = `${timer.pomodoroPhase}:${timer.pomodoroCompletedBlocks}`;
    if (lastAlertedPhaseKey !== phaseKey) {
      lastAlertedPhaseKey = phaseKey;
      return {
        phase: timer.pomodoroPhase,
        completedBlocks: timer.pomodoroCompletedBlocks
      };
    }
  }

  return currentAlert;
}

export const useTimerStore = create<TimerState>((set, get) => {
  function syncTickLoop(status: ActiveTimerSnapshot['status'] | null): void {
    if (status !== 'running') {
      stopTickInterval();
      return;
    }
    if (tickInterval !== null) {
      return;
    }

    tickInterval = setInterval(() => {
      const current = get().timer;
      if (!current || current.status !== 'running') {
        stopTickInterval();
        return;
      }

      const counters = computeDisplayCounters(current, Date.now());
      const nextAlert = resolvePomodoroAlert(
        current,
        counters.phaseRemainingSeconds,
        get().pomodoroAlert
      );

      set({
        displaySeconds: counters.displaySeconds,
        phaseRemainingSeconds: counters.phaseRemainingSeconds,
        pomodoroAlert: nextAlert
      });
    }, 1000);
  }

  function applySnapshot(
    snapshot: ActiveTimerSnapshot | null,
    opts?: {
      clearAlert?: boolean;
      recoveryBannerVisible?: boolean;
      clearPendingPrefill?: boolean;
    }
  ): void {
    if (!snapshot) {
      stopTickInterval();
      lastAlertedPhaseKey = null;
      set({
        timer: null,
        displaySeconds: 0,
        phaseRemainingSeconds: null,
        pomodoroAlert: null,
        recoveryBannerVisible: false,
        pendingPrefill: opts?.clearPendingPrefill ? null : get().pendingPrefill,
        loading: false,
        error: null
      });
      return;
    }

    if (opts?.clearAlert) {
      lastAlertedPhaseKey = null;
    }

    const counters = computeDisplayCounters(snapshot, Date.now());
    const baseAlert = opts?.clearAlert ? null : get().pomodoroAlert;
    const nextAlert = resolvePomodoroAlert(snapshot, counters.phaseRemainingSeconds, baseAlert);

    set({
      timer: snapshot,
      displaySeconds: counters.displaySeconds,
      phaseRemainingSeconds: counters.phaseRemainingSeconds,
      pomodoroAlert: nextAlert,
      recoveryBannerVisible:
        opts?.recoveryBannerVisible !== undefined
          ? opts.recoveryBannerVisible
          : get().recoveryBannerVisible,
      pendingPrefill: opts?.clearPendingPrefill ? null : get().pendingPrefill,
      loading: false,
      error: null
    });

    syncTickLoop(snapshot.status);
  }

  async function runMutation(
    action: () => Promise<ActiveTimerSnapshot>,
    opts?: {
      clearAlert?: boolean;
      recoveryBannerVisible?: boolean;
      clearPendingPrefill?: boolean;
    }
  ): Promise<ActiveTimerSnapshot> {
    set({ loading: true, error: null });
    try {
      const snapshot = await action();
      applySnapshot(snapshot, opts);
      return snapshot;
    } catch (error) {
      set({ loading: false, error: getErrorMessage(error, DEFAULT_TIMER_ERROR) });
      throw error;
    }
  }

  async function prefillAndStart(
    planId: number,
    prefill: PendingTimerPrefill,
    mode: TimerMode = 'stopwatch'
  ): Promise<PrefillStartResult> {
    if (get().timer !== null) {
      set({ pendingPrefill: prefill });
      return { started: false, conflict: true };
    }

    try {
      await get().start({
        planId,
        targetType: prefill.targetType,
        subjectId: prefill.subjectId,
        topicId: prefill.topicId,
        reviewId: prefill.reviewId,
        mode
      });
      return { started: true, conflict: false };
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'CONFLICT') {
        await get().syncFromDb();
        set({ pendingPrefill: prefill, error: null });
        return { started: false, conflict: true };
      }
      throw error;
    }
  }

  return {
    timer: null,
    displaySeconds: 0,
    phaseRemainingSeconds: null,
    pomodoroAlert: null,
    recoveryBannerVisible: false,
    pendingPrefill: null,
    loading: false,
    error: null,

    syncFromDb: async () => {
      set({ loading: true, error: null });
      try {
        const snapshot = await api.timer.get();
        applySnapshot(snapshot, {
          clearAlert: true,
          recoveryBannerVisible: snapshot?.wasRecoveredRunning ?? false
        });
      } catch (error) {
        stopTickInterval();
        set({ loading: false, error: getErrorMessage(error, DEFAULT_TIMER_ERROR) });
      }
    },

    start: async (input) =>
      runMutation(() => api.timer.start(input), {
        clearAlert: true,
        recoveryBannerVisible: false,
        clearPendingPrefill: true
      }),

    pause: async () => runMutation(() => api.timer.pause()),

    resume: async () => runMutation(() => api.timer.resume()),

    updateTarget: async (patch) =>
      runMutation(() => api.timer.updateTarget(patch), {
        clearAlert: patch.mode === 'stopwatch'
      }),

    advancePhase: async () =>
      runMutation(() => api.timer.advancePhase(), {
        clearAlert: true
      }),

    discard: async () => {
      set({ loading: true, error: null });
      try {
        await api.timer.discard();
        applySnapshot(null, { clearPendingPrefill: true });
      } catch (error) {
        set({ loading: false, error: getErrorMessage(error, DEFAULT_TIMER_ERROR) });
        throw error;
      }
    },

    clearAfterSave: () => {
      applySnapshot(null, { clearPendingPrefill: true });
    },

    dismissRecoveryBanner: () => {
      set({ recoveryBannerVisible: false });
    },

    dismissPomodoroAlert: () => {
      set({ pomodoroAlert: null });
    },

    prefillSubject: (subjectId) => {
      set({
        pendingPrefill: {
          targetType: 'session',
          subjectId,
          topicId: null,
          reviewId: null
        }
      });
    },

    clearPendingPrefill: () => {
      set({ pendingPrefill: null });
    },

    prefillAndStartSubject: (planId, subjectId, mode = 'stopwatch') =>
      prefillAndStart(
        planId,
        { targetType: 'session', subjectId, topicId: null, reviewId: null },
        mode
      ),

    prefillAndStartReview: (planId, subjectId, topicId, reviewId, mode = 'stopwatch') =>
      prefillAndStart(
        planId,
        { targetType: 'session', subjectId, topicId, reviewId },
        mode
      ),

    prefillAndStartMockExam: (planId, mode = 'stopwatch') =>
      prefillAndStart(
        planId,
        { targetType: 'mock_exam', subjectId: null, topicId: null, reviewId: null },
        mode
      )
  };
});

/**
 * Re-syncs the timer store from SQLite while preserving an already-dismissed recovery banner.
 */
export async function syncTimerPreservingBanner(): Promise<void> {
  const timerStore = useTimerStore.getState();
  const wasRecoveryVisible = timerStore.recoveryBannerVisible;
  await timerStore.syncFromDb();
  if (!wasRecoveryVisible) {
    useTimerStore.getState().dismissRecoveryBanner();
  }
}
