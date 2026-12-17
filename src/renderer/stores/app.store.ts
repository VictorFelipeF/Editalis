import { create } from 'zustand';
import type {
  AppSettings,
  StudyPlan,
  ThemeMode,
  UpdateAppSettingsInput
} from '@shared/types';
import { api } from '@renderer/api/client';
import { getErrorMessage } from '@renderer/utils/format';
import { readSidebarCollapsed, writeSidebarCollapsed } from '@renderer/utils/sidebar';

export type AppRoute =
  | 'today'
  | 'syllabus'
  | 'cycle'
  | 'reviews'
  | 'flashcards'
  | 'mock_exams'
  | 'stats'
  | 'settings';

export interface AppState {
  settings: AppSettings | null;
  plans: StudyPlan[];
  activePlan: StudyPlan | null;
  route: AppRoute;
  revision: number;
  initialized: boolean;
  loading: boolean;
  error: string | null;
  resolvedTheme: 'light' | 'dark';
  sidebarCollapsed: boolean;
  initialize: () => Promise<void>;
  refreshPlans: () => Promise<void>;
  setRoute: (route: AppRoute) => void;
  setActivePlan: (planId: number) => Promise<void>;
  setTheme: (theme: ThemeMode) => Promise<void>;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  updateSettings: (patch: UpdateAppSettingsInput) => Promise<AppSettings>;
  bumpRevision: () => void;
}

let mediaQueryList: MediaQueryList | null = null;
let mediaChangeListener: ((event: MediaQueryListEvent) => void) | null = null;

const DEFAULT_APP_ERROR = 'Erro inesperado ao carregar dados.';

function resolveThemeMode(theme: ThemeMode): 'light' | 'dark' {
  if (theme === 'dark') {
    return 'dark';
  }
  if (theme === 'light') {
    return 'light';
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

function applyThemeToDocument(theme: ThemeMode): 'light' | 'dark' {
  const resolved = resolveThemeMode(theme);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.classList.toggle('light', resolved === 'light');
  }
  return resolved;
}

function ensureSystemThemeSubscription(onSystemChange: (isDark: boolean) => void): void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return;
  }
  if (!mediaQueryList) {
    mediaQueryList = window.matchMedia('(prefers-color-scheme: dark)');
  }
  if (!mediaChangeListener) {
    mediaChangeListener = (event: MediaQueryListEvent) => {
      onSystemChange(event.matches);
    };
    mediaQueryList.addEventListener('change', mediaChangeListener);
  }
}

async function loadPlansAndSettings(): Promise<{
  settings: AppSettings;
  plans: StudyPlan[];
  activePlan: StudyPlan | null;
}> {
  const [initialSettings, plans] = await Promise.all([api.settings.get(), api.plans.list()]);
  let settings = initialSettings;
  let activePlan =
    settings.activePlanId !== null
      ? plans.find((plan) => plan.id === settings.activePlanId) ?? null
      : null;

  if (!activePlan && plans.length > 0) {
    activePlan = plans[0];
    settings = await api.settings.update({ activePlanId: activePlan.id });
  } else if (!activePlan && settings.activePlanId !== null) {
    settings = await api.settings.update({ activePlanId: null });
  }

  return { settings, plans, activePlan };
}

export const useAppStore = create<AppState>((set, get) => ({
  settings: null,
  plans: [],
  activePlan: null,
  route: 'today',
  revision: 0,
  initialized: false,
  loading: false,
  error: null,
  resolvedTheme: resolveThemeMode('system'),
  sidebarCollapsed: readSidebarCollapsed(),

  initialize: async () => {
    ensureSystemThemeSubscription((isDark) => {
      const currentTheme = get().settings?.theme ?? 'system';
      if (currentTheme !== 'system') {
        return;
      }
      const nextResolved: 'light' | 'dark' = isDark ? 'dark' : 'light';
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('dark', isDark);
        document.documentElement.classList.toggle('light', !isDark);
      }
      set({ resolvedTheme: nextResolved });
    });

    set({ loading: true, error: null });
    try {
      const { settings, plans, activePlan } = await loadPlansAndSettings();
      const resolvedTheme = applyThemeToDocument(settings.theme);
      set({
        settings,
        plans,
        activePlan,
        resolvedTheme,
        initialized: true,
        loading: false,
        error: null
      });
    } catch (error) {
      set({ loading: false, error: getErrorMessage(error, DEFAULT_APP_ERROR) });
    }
  },

  refreshPlans: async () => {
    set({ loading: true, error: null });
    try {
      const { settings, plans, activePlan } = await loadPlansAndSettings();
      set({
        settings,
        plans,
        activePlan,
        loading: false,
        error: null
      });
    } catch (error) {
      set({ loading: false, error: getErrorMessage(error, DEFAULT_APP_ERROR) });
      throw error;
    }
  },

  setRoute: (route) => {
    set({ route });
  },

  setSidebarCollapsed: (collapsed) => {
    writeSidebarCollapsed(collapsed);
    set({ sidebarCollapsed: collapsed });
  },

  toggleSidebar: () => {
    const next = !get().sidebarCollapsed;
    writeSidebarCollapsed(next);
    set({ sidebarCollapsed: next });
  },

  setActivePlan: async (planId) => {
    set({ loading: true, error: null });
    try {
      const updatedSettings = await api.settings.update({ activePlanId: planId });
      const plans = await api.plans.list();
      const activePlan =
        plans.find((plan) => plan.id === planId) ?? (await api.plans.get(planId));
      set((state) => ({
        settings: updatedSettings,
        plans,
        activePlan,
        revision: state.revision + 1,
        loading: false,
        error: null
      }));
    } catch (error) {
      set({ loading: false, error: getErrorMessage(error, DEFAULT_APP_ERROR) });
      throw error;
    }
  },

  setTheme: async (theme) => {
    const previousTheme = get().settings?.theme ?? 'system';
    const optimisticResolved = applyThemeToDocument(theme);
    set((state) => ({
      resolvedTheme: optimisticResolved,
      settings: state.settings ? { ...state.settings, theme } : state.settings,
      error: null
    }));

    try {
      const updated = await api.settings.update({ theme });
      const syncedResolved = applyThemeToDocument(updated.theme);
      set({ settings: updated, resolvedTheme: syncedResolved });
    } catch (error) {
      const revertedResolved = applyThemeToDocument(previousTheme);
      set((state) => ({
        resolvedTheme: revertedResolved,
        settings: state.settings ? { ...state.settings, theme: previousTheme } : state.settings,
        error: getErrorMessage(error, DEFAULT_APP_ERROR)
      }));
      throw error;
    }
  },

  updateSettings: async (patch) => {
    set({ error: null });
    try {
      const updated = await api.settings.update(patch);
      const resolvedTheme = applyThemeToDocument(updated.theme);

      if (patch.activePlanId !== undefined && patch.activePlanId !== get().activePlan?.id) {
        const plans = await api.plans.list();
        const activePlan =
          updated.activePlanId !== null
            ? plans.find((plan) => plan.id === updated.activePlanId) ?? null
            : null;
        set((state) => ({
          settings: updated,
          plans,
          activePlan,
          resolvedTheme,
          revision: state.revision + 1
        }));
      } else {
        set({ settings: updated, resolvedTheme });
      }

      return updated;
    } catch (error) {
      set({ error: getErrorMessage(error, DEFAULT_APP_ERROR) });
      throw error;
    }
  },

  bumpRevision: () => {
    set((state) => ({ revision: state.revision + 1 }));
  }
}));
