import { create } from 'zustand';
import type { Result, UpdateState } from '@shared/types';
import type { WindowApi } from '@shared/window-api';
import { getErrorMessage } from '../utils/format';

export type UpdaterRoute =
  | 'today'
  | 'syllabus'
  | 'cycle'
  | 'reviews'
  | 'flashcards'
  | 'mock_exams'
  | 'stats'
  | 'settings';

export interface UpdaterStoreState {
  state: UpdateState;
  errorDismissed: boolean;
  initialize: () => () => void;
  checkForUpdates: () => Promise<UpdateState>;
  installAndRestart: () => Promise<UpdateState>;
  openRelease: () => Promise<void>;
  showDownload: () => Promise<void>;
  dismissError: () => void;
  reset: () => void;
}

interface GlobalWithUpdaterWindow {
  window?: {
    api?: Pick<WindowApi, 'updater'>;
  };
}

const INITIAL_UPDATE_STATE: UpdateState = {
  status: 'idle',
  currentVersion: '0.0.0',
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

let initToken = 0;
let cleanupActiveSubscription: (() => void) | null = null;

function getUpdaterBridge(): WindowApi['updater'] {
  const updater = (globalThis as GlobalWithUpdaterWindow).window?.api?.updater;
  if (!updater) {
    throw new Error('Bridge de atualização indisponível.');
  }
  return updater;
}

async function unwrapUpdaterResult<T>(call: Promise<Result<T>>): Promise<T> {
  const result = await call;
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.data;
}

/**
 * Determines whether the global update error AlertBanner should be rendered above `<main>`
 * routes, suppressing non-error states, check errors, Settings (which shows inline status),
 * and already-dismissed errors.
 */
export function shouldShowGlobalUpdateError(
  state: UpdateState,
  route: UpdaterRoute,
  errorDismissed: boolean
): boolean {
  if (errorDismissed || route === 'settings') {
    return false;
  }
  return state.status === 'error' && state.errorStage !== 'check';
}

function resolveErrorDismissed(
  previousState: UpdateState,
  nextState: UpdateState,
  currentDismissed: boolean,
  isPushEvent: boolean
): boolean {
  if (nextState.status !== 'error') {
    return false;
  }
  if (isPushEvent || previousState.status !== 'error') {
    return false;
  }
  return currentDismissed;
}

/**
 * Reactive Zustand store synchronizing native `.deb` auto-updater state from main-process IPC.
 */
export const useUpdaterStore = create<UpdaterStoreState>((set, get) => ({
  state: { ...INITIAL_UPDATE_STATE },
  errorDismissed: false,

  initialize: () => {
    cleanupActiveSubscription?.();
    const myToken = ++initToken;
    let sawPush = false;

    let bridge: WindowApi['updater'];
    try {
      bridge = getUpdaterBridge();
    } catch {
      return () => {};
    }

    const unsubscribe = bridge.onStateChange((nextState) => {
      if (initToken !== myToken) {
        return;
      }
      sawPush = true;
      set((current) => ({
        state: nextState,
        errorDismissed: resolveErrorDismissed(
          current.state,
          nextState,
          current.errorDismissed,
          true
        )
      }));
    });

    const cleanup = () => {
      if (initToken === myToken) {
        initToken += 1;
        cleanupActiveSubscription = null;
      }
      unsubscribe();
    };
    cleanupActiveSubscription = cleanup;

    void unwrapUpdaterResult(bridge.getState())
      .then((initialState) => {
        if (initToken !== myToken || sawPush) {
          return;
        }
        set((current) => ({
          state: initialState,
          errorDismissed: resolveErrorDismissed(
            current.state,
            initialState,
            current.errorDismissed,
            false
          )
        }));
      })
      .catch(() => {
        // Keep passive initial state when updater IPC is unavailable
      });

    return cleanup;
  },

  checkForUpdates: async () => {
    try {
      const nextState = await unwrapUpdaterResult(getUpdaterBridge().check());
      set({ state: nextState, errorDismissed: false });
      return nextState;
    } catch (error) {
      const fallbackState: UpdateState = {
        ...get().state,
        status: 'error',
        errorStage: 'check',
        errorMessage: getErrorMessage(
          error,
          'Não foi possível verificar atualizações no momento.'
        ),
        checkOrigin: 'manual'
      };
      set({ state: fallbackState, errorDismissed: false });
      return fallbackState;
    }
  },

  installAndRestart: async () => {
    try {
      const nextState = await unwrapUpdaterResult(getUpdaterBridge().install());
      set({ state: nextState, errorDismissed: false });
      return nextState;
    } catch (error) {
      const fallbackState: UpdateState = {
        ...get().state,
        status: 'error',
        errorStage: 'install',
        errorMessage: getErrorMessage(
          error,
          'Não foi possível iniciar a instalação da atualização.'
        )
      };
      set({ state: fallbackState, errorDismissed: false });
      return fallbackState;
    }
  },

  openRelease: async () => {
    try {
      await unwrapUpdaterResult(getUpdaterBridge().openRelease());
    } catch {
      // Best-effort external link opening handled in main process
    }
  },

  showDownload: async () => {
    try {
      await unwrapUpdaterResult(getUpdaterBridge().showDownload());
    } catch {
      // Best-effort file reveal handled in main process
    }
  },

  dismissError: () => {
    set({ errorDismissed: true });
  },

  reset: () => {
    cleanupActiveSubscription?.();
    cleanupActiveSubscription = null;
    initToken += 1;
    set({ state: { ...INITIAL_UPDATE_STATE }, errorDismissed: false });
  }
}));
