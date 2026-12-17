import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Result, UpdateErrorStage, UpdateState, UpdateStatus } from '@shared/types';
import type { WindowApi } from '@shared/window-api';
import {
  shouldShowGlobalUpdateError,
  useUpdaterStore
} from '../../src/renderer/stores/updater.store';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const PLAN_HEADER_ACTIONS_PATH = resolve(
  REPO_ROOT,
  'src/renderer/components/layout/PlanHeaderActions.tsx'
);
const SIDEBAR_PATH = resolve(REPO_ROOT, 'src/renderer/components/layout/Sidebar.tsx');
const APP_PATH = resolve(REPO_ROOT, 'src/renderer/App.tsx');
const FLASHCARDS_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/FlashcardsPage.tsx');
const SETTINGS_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/SettingsPage.tsx');
const PLAN_PAGE_FILES = [
  'TodayPage.tsx',
  'SyllabusPage.tsx',
  'CyclePage.tsx',
  'ReviewsPage.tsx',
  'MockExamsPage.tsx',
  'StatsPage.tsx'
] as const;

function makeUpdateState(overrides: Partial<UpdateState> = {}): UpdateState {
  return {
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
    checkOrigin: null,
    ...overrides
  };
}

function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

function fail(message: string): Result<never> {
  return { ok: false, error: { code: 'INTERNAL', message } };
}

describe('shouldShowGlobalUpdateError', () => {
  it('returns false for all non-error statuses', () => {
    const nonErrorStatuses: Exclude<UpdateStatus, 'error'>[] = [
      'idle',
      'checking',
      'up_to_date',
      'available',
      'downloading',
      'installing',
      'unsupported'
    ];

    for (const status of nonErrorStatuses) {
      expect(shouldShowGlobalUpdateError(makeUpdateState({ status }), 'today', false)).toBe(false);
    }
  });

  it('returns false on settings route to avoid duplicate error banners', () => {
    const stages: UpdateErrorStage[] = ['check', 'download', 'install'];
    for (const errorStage of stages) {
      expect(
        shouldShowGlobalUpdateError(
          makeUpdateState({
            status: 'error',
            errorStage,
            errorMessage: 'Falha ao atualizar.'
          }),
          'settings',
          false
        )
      ).toBe(false);
    }
  });

  it('returns false when errorStage is check on any route', () => {
    expect(
      shouldShowGlobalUpdateError(
        makeUpdateState({
          status: 'error',
          errorStage: 'check',
          errorMessage: 'Falha ao verificar atualizações.'
        }),
        'today',
        false
      )
    ).toBe(false);
  });

  it('returns true for download or install errors outside settings and false once dismissed', () => {
    for (const errorStage of ['download', 'install'] as const) {
      const errorState = makeUpdateState({
        status: 'error',
        errorStage,
        availableVersion: '1.0.1',
        releaseUrl: 'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1',
        errorMessage: 'Falha na etapa de atualização.'
      });

      expect(shouldShowGlobalUpdateError(errorState, 'today', false)).toBe(true);
      expect(shouldShowGlobalUpdateError(errorState, 'flashcards', false)).toBe(true);
      expect(shouldShowGlobalUpdateError(errorState, 'today', true)).toBe(false);
    }
  });
});

describe('useUpdaterStore', () => {
  let originalWindow: unknown;
  let stateChangeListener: ((state: UpdateState) => void) | null;
  let unsubscribeSpy: ReturnType<typeof vi.fn<() => void>>;
  let mockUpdaterApi: WindowApi['updater'];

  beforeEach(() => {
    originalWindow = (globalThis as { window?: unknown }).window;
    stateChangeListener = null;
    unsubscribeSpy = vi.fn();

    mockUpdaterApi = {
      getState: vi.fn(async () =>
        ok(
          makeUpdateState({
            status: 'available',
            availableVersion: '1.0.1',
            releaseUrl: 'https://github.com/VictorFelipeF/Editalis/releases/tag/v1.0.1'
          })
        )
      ),
      check: vi.fn(async () =>
        ok(
          makeUpdateState({
            status: 'up_to_date',
            lastCheckedAt: '2026-12-17T18:00:00.000Z'
          })
        )
      ),
      install: vi.fn(async () =>
        ok(
          makeUpdateState({
            status: 'installing',
            availableVersion: '1.0.1'
          })
        )
      ),
      openRelease: vi.fn(async () => ok(undefined)),
      showDownload: vi.fn(async () => ok(undefined)),
      onStateChange: vi.fn((listener: (state: UpdateState) => void) => {
        stateChangeListener = listener;
        return unsubscribeSpy;
      })
    };

    (globalThis as { window?: unknown }).window = {
      api: {
        updater: mockUpdaterApi
      }
    };
  });

  afterEach(() => {
    useUpdaterStore.getState().reset();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it('loads initial state via getState(), reacts to push updates, and unsubscribes cleanly', async () => {
    const unsubscribe = useUpdaterStore.getState().initialize();

    await vi.waitFor(() => {
      expect(useUpdaterStore.getState().state.status).toBe('available');
    });
    expect(useUpdaterStore.getState().state.availableVersion).toBe('1.0.1');
    expect(mockUpdaterApi.onStateChange).toHaveBeenCalledTimes(1);

    const downloadingState = makeUpdateState({
      status: 'downloading',
      availableVersion: '1.0.1',
      progressPercent: 48,
      downloadedBytes: 480,
      totalBytes: 1000
    });
    stateChangeListener?.(downloadingState);

    expect(useUpdaterStore.getState().state).toEqual(downloadingState);

    unsubscribe();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);
  });

  it('does not let a late getState() response overwrite a newer onStateChange push', async () => {
    let resolveInitial!: (value: Result<UpdateState>) => void;
    mockUpdaterApi.getState = vi.fn(
      () =>
        new Promise<Result<UpdateState>>((resolvePromise) => {
          resolveInitial = resolvePromise;
        })
    );

    useUpdaterStore.getState().initialize();

    const newerState = makeUpdateState({
      status: 'available',
      availableVersion: '1.2.0'
    });
    stateChangeListener?.(newerState);
    expect(useUpdaterStore.getState().state).toEqual(newerState);

    resolveInitial(ok(makeUpdateState({ status: 'idle' })));
    await Promise.resolve();
    await Promise.resolve();

    expect(useUpdaterStore.getState().state).toEqual(newerState);
  });

  it('resets errorDismissed when a new error arrives after dismissal', () => {
    useUpdaterStore.getState().initialize();

    stateChangeListener?.(
      makeUpdateState({
        status: 'error',
        errorStage: 'download',
        errorMessage: 'Falha ao baixar.'
      })
    );
    expect(useUpdaterStore.getState().errorDismissed).toBe(false);

    useUpdaterStore.getState().dismissError();
    expect(useUpdaterStore.getState().errorDismissed).toBe(true);

    // A fresh error push clears errorDismissed so the user sees the new failure
    stateChangeListener?.(
      makeUpdateState({
        status: 'error',
        errorStage: 'install',
        errorMessage: 'Falha ao instalar.'
      })
    );
    expect(useUpdaterStore.getState().errorDismissed).toBe(false);
  });

  it('forwards checkForUpdates, installAndRestart, openRelease, and showDownload to window.api.updater', async () => {
    const checked = await useUpdaterStore.getState().checkForUpdates();
    expect(mockUpdaterApi.check).toHaveBeenCalledTimes(1);
    expect(checked.status).toBe('up_to_date');
    expect(useUpdaterStore.getState().state.status).toBe('up_to_date');

    const installing = await useUpdaterStore.getState().installAndRestart();
    expect(mockUpdaterApi.install).toHaveBeenCalledTimes(1);
    expect(installing.status).toBe('installing');
    expect(useUpdaterStore.getState().state.status).toBe('installing');

    await useUpdaterStore.getState().openRelease();
    expect(mockUpdaterApi.openRelease).toHaveBeenCalledTimes(1);

    await useUpdaterStore.getState().showDownload();
    expect(mockUpdaterApi.showDownload).toHaveBeenCalledTimes(1);
  });

  it('captures IPC errors gracefully when check() or install() fails', async () => {
    mockUpdaterApi.check = vi.fn(async () => fail('Falha IPC ao verificar'));
    const checkResult = await useUpdaterStore.getState().checkForUpdates();
    expect(checkResult.status).toBe('error');
    expect(checkResult.errorStage).toBe('check');
    expect(checkResult.errorMessage).toBe('Falha IPC ao verificar');

    useUpdaterStore.getState().dismissError();
    mockUpdaterApi.install = vi.fn(async () => fail('Falha IPC ao instalar'));
    const installResult = await useUpdaterStore.getState().installAndRestart();
    expect(installResult.status).toBe('error');
    expect(installResult.errorStage).toBe('install');
    expect(installResult.errorMessage).toBe('Falha IPC ao instalar');
    expect(useUpdaterStore.getState().errorDismissed).toBe(false);
  });

  it('exposes busyAction while in flight, deduplicates concurrent calls, and clears busyAction on completion or error', async () => {
    let resolveInstall!: (value: Result<UpdateState>) => void;
    mockUpdaterApi.install = vi.fn(
      () =>
        new Promise<Result<UpdateState>>((resolvePromise) => {
          resolveInstall = resolvePromise;
        })
    );

    expect(useUpdaterStore.getState().busyAction).toBeNull();

    const firstInstall = useUpdaterStore.getState().installAndRestart();
    expect(useUpdaterStore.getState().busyAction).toBe('install');

    const duplicateInstall = await useUpdaterStore.getState().installAndRestart();
    const checkDuringInstall = await useUpdaterStore.getState().checkForUpdates();

    expect(mockUpdaterApi.install).toHaveBeenCalledTimes(1);
    expect(mockUpdaterApi.check).not.toHaveBeenCalled();
    expect(duplicateInstall).toEqual(useUpdaterStore.getState().state);
    expect(checkDuringInstall).toEqual(useUpdaterStore.getState().state);

    resolveInstall(
      ok(
        makeUpdateState({
          status: 'installing',
          availableVersion: '1.0.1'
        })
      )
    );
    await firstInstall;
    expect(useUpdaterStore.getState().busyAction).toBeNull();

    // Also verifies busyAction === 'check' guard and cleanup on rejection
    let rejectCheck!: (reason?: unknown) => void;
    mockUpdaterApi.check = vi.fn(
      () =>
        new Promise<Result<UpdateState>>((_resolvePromise, rejectPromise) => {
          rejectCheck = rejectPromise;
        })
    );
    // Reset status away from 'installing' so checkForUpdates can execute
    useUpdaterStore.getState().reset();
    const firstCheck = useUpdaterStore.getState().checkForUpdates();
    expect(useUpdaterStore.getState().busyAction).toBe('check');
    await useUpdaterStore.getState().checkForUpdates();
    await useUpdaterStore.getState().installAndRestart();
    expect(mockUpdaterApi.check).toHaveBeenCalledTimes(1);
    expect(mockUpdaterApi.install).toHaveBeenCalledTimes(1);

    rejectCheck(new Error('IPC check failure'));
    const failedCheck = await firstCheck;
    expect(failedCheck.status).toBe('error');
    expect(failedCheck.errorStage).toBe('check');
    expect(useUpdaterStore.getState().busyAction).toBeNull();

    // Even when busyAction is null, pushed busy statuses ('checking'/'downloading'/'installing') skip duplicate IPC
    useUpdaterStore.getState().initialize();
    for (const busyStatus of ['checking', 'downloading', 'installing'] as const) {
      const checkCallsBefore = vi.mocked(mockUpdaterApi.check).mock.calls.length;
      const installCallsBefore = vi.mocked(mockUpdaterApi.install).mock.calls.length;
      const pushedBusyState = makeUpdateState({ status: busyStatus, availableVersion: '1.0.1' });
      stateChangeListener?.(pushedBusyState);

      expect(await useUpdaterStore.getState().checkForUpdates()).toEqual(pushedBusyState);
      expect(await useUpdaterStore.getState().installAndRestart()).toEqual(pushedBusyState);
      expect(mockUpdaterApi.check).toHaveBeenCalledTimes(checkCallsBefore);
      expect(mockUpdaterApi.install).toHaveBeenCalledTimes(installCallsBefore);
    }
  });

  it('never lets a stale IPC return overwrite a newer onStateChange push', async () => {
    let resolveInstall!: (value: Result<UpdateState>) => void;
    mockUpdaterApi.install = vi.fn(
      () =>
        new Promise<Result<UpdateState>>((resolvePromise) => {
          resolveInstall = resolvePromise;
        })
    );

    useUpdaterStore.getState().initialize();
    await vi.waitFor(() => {
      expect(useUpdaterStore.getState().state.status).toBe('available');
    });

    const installPromise = useUpdaterStore.getState().installAndRestart();
    expect(useUpdaterStore.getState().busyAction).toBe('install');

    const newerPush = makeUpdateState({
      status: 'error',
      errorStage: 'install',
      availableVersion: '1.0.1',
      errorMessage: 'Falha mais recente vinda do push.'
    });
    stateChangeListener?.(newerPush);
    expect(useUpdaterStore.getState().state).toEqual(newerPush);

    // Stale IPC return resolves with an older intermediate state
    resolveInstall(
      ok(
        makeUpdateState({
          status: 'installing',
          availableVersion: '1.0.1'
        })
      )
    );
    const resolvedState = await installPromise;
    expect(useUpdaterStore.getState().state).toEqual(newerPush);
    expect(resolvedState).toEqual(newerPush);
    expect(useUpdaterStore.getState().busyAction).toBeNull();

    // Same guarantee for checkForUpdates when a push arrives before check() resolves
    let resolveCheck!: (value: Result<UpdateState>) => void;
    mockUpdaterApi.check = vi.fn(
      () =>
        new Promise<Result<UpdateState>>((resolvePromise) => {
          resolveCheck = resolvePromise;
        })
    );
    const checkPromise = useUpdaterStore.getState().checkForUpdates();
    const newerCheckPush = makeUpdateState({
      status: 'available',
      availableVersion: '1.2.0'
    });
    stateChangeListener?.(newerCheckPush);

    resolveCheck(
      ok(
        makeUpdateState({
          status: 'up_to_date'
        })
      )
    );
    const resolvedCheck = await checkPromise;
    expect(useUpdaterStore.getState().state).toEqual(newerCheckPush);
    expect(resolvedCheck).toEqual(newerCheckPush);
    expect(useUpdaterStore.getState().busyAction).toBeNull();

    // Even if an in-flight IPC call rejects after a newer push, it must not overwrite the newer push
    let rejectInstall!: (reason?: unknown) => void;
    mockUpdaterApi.install = vi.fn(
      () =>
        new Promise<Result<UpdateState>>((_resolvePromise, rejectPromise) => {
          rejectInstall = rejectPromise;
        })
    );
    const failingInstallPromise = useUpdaterStore.getState().installAndRestart();
    const postErrorPush = makeUpdateState({
      status: 'up_to_date',
      lastCheckedAt: '2026-12-17T18:30:00.000Z'
    });
    stateChangeListener?.(postErrorPush);

    rejectInstall(new Error('Stale IPC reject'));
    const settledAfterReject = await failingInstallPromise;
    expect(useUpdaterStore.getState().state).toEqual(postErrorPush);
    expect(settledAfterReject).toEqual(postErrorPush);
    expect(useUpdaterStore.getState().busyAction).toBeNull();
  });
});

describe('updater UI static integration contracts', () => {
  it('implements UpdateHeaderAction and PlanHeaderActions with exact state labels, timer tooltip, and 60-30-10 primitives', () => {
    const src = readFileSync(PLAN_HEADER_ACTIONS_PATH, 'utf-8');

    expect(src).toContain('export function UpdateHeaderAction');
    expect(src).toContain('export function PlanHeaderActions');
    expect(src).toContain("status === 'idle'");
    expect(src).toContain("status === 'checking'");
    expect(src).toContain("status === 'up_to_date'");
    expect(src).toContain("status === 'unsupported'");
    expect(src).toContain("errorStage !== 'check'");
    expect(src).toContain('variant="highlight"');
    expect(src).toContain('variant="danger"');
    expect(src).toContain('tabular-nums');
    expect(src).toContain('Instalar');
    expect(src).toContain('e reiniciar');
    expect(src).toContain('Baixando');
    expect(src).toContain('Instalando');
    expect(src).toContain('Erro ao atualizar');
    expect(src).toContain("setRoute('settings')");
    expect(src).toContain(
      'Cronômetro ativo — seu tempo já está salvo e será retomado ao reabrir.'
    );
    expect(src).toContain('noticeMessage');
    expect(src).toContain('busyAction');
    expect(src).toContain("busyAction === 'install'");
    expect(src).toContain('<UpdateHeaderAction />');
    expect(src).toContain('<Badge variant="accent">{planName}</Badge>');
  });

  it('replaces standalone active plan badge with PlanHeaderActions across all 6 plan pages', () => {
    for (const fileName of PLAN_PAGE_FILES) {
      const pageSrc = readFileSync(resolve(REPO_ROOT, 'src/renderer/pages', fileName), 'utf-8');
      expect(pageSrc, fileName).toContain(
        "from '@renderer/components/layout/PlanHeaderActions'"
      );
      expect(pageSrc, fileName).toContain('<PlanHeaderActions planName={activePlan.name} />');
      expect(pageSrc, fileName).not.toContain('<Badge variant="accent">{activePlan.name}</Badge>');
    }
  });

  it('renders UpdateHeaderAction in FlashcardsPage Theme Grid header without any activePlan reference', () => {
    const flashcardsSrc = readFileSync(FLASHCARDS_PAGE_PATH, 'utf-8');
    expect(flashcardsSrc).toContain(
      "from '@renderer/components/layout/PlanHeaderActions'"
    );
    expect(flashcardsSrc).toContain('<UpdateHeaderAction />');
    expect(flashcardsSrc).not.toContain('activePlan');
  });

  it('renders a high-contrast Solar Orange dot with halo ring in Sidebar Settings only outside settings route while keeping sidebar contrast rules', () => {
    const sidebarSrc = readFileSync(SIDEBAR_PATH, 'utf-8');
    const settingsButtonStart = sidebarSrc.indexOf("onClick={() => setRoute('settings')}");
    const settingsButtonEnd = sidebarSrc.indexOf('</button>', settingsButtonStart);
    const settingsButtonBlock = sidebarSrc.slice(settingsButtonStart, settingsButtonEnd);

    expect(sidebarSrc).toContain('useUpdaterStore');
    expect(sidebarSrc).toContain("=== 'available'");
    expect(sidebarSrc).toContain("hasAvailableUpdate && route !== 'settings'");
    expect(settingsButtonBlock).toContain('h-2 w-2');
    expect(settingsButtonBlock).toContain('rounded-full');
    expect(settingsButtonBlock).toContain('bg-[var(--highlight-vivid)]');
    expect(settingsButtonBlock).toContain('ring-2 ring-[var(--sidebar-active-bg)]');
    const dotMatches = settingsButtonBlock.match(/rounded-full bg-\[var\(--highlight-vivid\)\] ring-2 ring-\[var\(--sidebar-active-bg\)\]/g);
    expect(dotMatches).toHaveLength(2);
    expect(sidebarSrc).not.toContain('focus-visible:ring-focus');
    expect(sidebarSrc).not.toContain('text-warning');
  });

  it('initializes useUpdaterStore with cleanup and binds busyAction to Tentar novamente in App.tsx', () => {
    const appSrc = readFileSync(APP_PATH, 'utf-8');
    expect(appSrc).toContain('useUpdaterStore');
    expect(appSrc).toContain('shouldShowGlobalUpdateError');
    expect(appSrc).toContain('AlertBanner');
    expect(appSrc).toContain('variant="danger"');
    expect(appSrc).toContain('onDismiss={');
    expect(appSrc).toContain('Tentar novamente');
    expect(appSrc).toContain('Abrir pasta do instalador');
    expect(appSrc).toContain('Ver no GitHub');
    expect(appSrc).toContain('downloadedFilePath');
    expect(appSrc).toContain('releaseUrl');
    expect(appSrc).toContain('state.busyAction');
    expect(appSrc).toContain("loading={busyAction === 'install'}");
    expect(appSrc).toContain('disabled={busyAction !== null}');
  });

  it('compiles all Tailwind utility classes used by PlanHeaderActions and Sidebar update indicator', async () => {
    const tailwindThemeCss = readFileSync(
      resolve(REPO_ROOT, 'node_modules/tailwindcss/theme.css'),
      'utf-8'
    );
    const tokensCss = readFileSync(resolve(REPO_ROOT, 'src/renderer/styles/tokens.css'), 'utf-8');
    const compiler = await compile(`${tailwindThemeCss}\n${tokensCss}\n@tailwind utilities;`);
    const css = compiler.build([
      'flex',
      'flex-wrap',
      'items-center',
      'justify-end',
      'gap-2',
      'tabular-nums',
      'h-3.5',
      'w-3.5',
      'h-2',
      'w-2',
      'shrink-0',
      'rounded-full',
      'bg-[var(--highlight-vivid)]',
      'ring-2',
      'ring-[var(--sidebar-active-bg)]',
      'top-1.5',
      'right-1.5',
      'mb-5'
    ]);

    expect(css).toContain('--tw-numeric-spacing: tabular-nums');
    expect(css).toContain('background-color: var(--highlight-vivid)');
    expect(css).toContain('border-radius: var(--radius-full)');
    expect(css).toContain('var(--sidebar-active-bg)');
  });

  it('renders the Atualizações do aplicativo card in SettingsPage.tsx after Planos de estudo covering all UpdateStatus states', () => {
    const settingsSrc = readFileSync(SETTINGS_PAGE_PATH, 'utf-8');

    expect(settingsSrc).toContain("from '@renderer/stores/updater.store'");
    expect(settingsSrc).toContain("from '@renderer/stores/timer.store'");
    expect(settingsSrc).toContain('useUpdaterStore');
    expect(settingsSrc).toContain('useTimerStore');
    expect(settingsSrc).toContain('ProgressBar');
    expect(settingsSrc).toContain('checkForUpdates');
    expect(settingsSrc).toContain('installAndRestart');
    expect(settingsSrc).toContain('openRelease');
    expect(settingsSrc).toContain('showDownload');

    expect(settingsSrc).toContain('title="Atualizações do aplicativo"');
    const plansCardIdx = settingsSrc.indexOf('title="Planos de estudo"');
    const updatesCardUsageIdx = settingsSrc.indexOf('<AppUpdatesCard />');
    const planModalIdx = settingsSrc.indexOf('<PlanModal');
    expect(plansCardIdx).toBeGreaterThan(-1);
    expect(updatesCardUsageIdx).toBeGreaterThan(plansCardIdx);
    expect(planModalIdx).toBeGreaterThan(updatesCardUsageIdx);

    expect(settingsSrc).toContain(
      'subtitle="Verifica automaticamente novas versões no GitHub ao abrir o Editalis."'
    );
    expect(settingsSrc).toContain('<Badge variant="neutral" className="font-mono tabular-nums">');
    expect(settingsSrc).toContain('v{updaterState.currentVersion}');

    // All UpdateStatus messages and controls
    expect(settingsSrc).toContain(
      'Atualizações automáticas ficam ativas no aplicativo instalado (.deb).'
    );
    expect(settingsSrc).toContain('Nenhuma verificação realizada ainda.');
    expect(settingsSrc).toContain('Verificando atualizações...');
    expect(settingsSrc).toContain('Você está na versão mais recente.');
    expect(settingsSrc).toContain('disponível para instalação.');
    expect(settingsSrc).toContain('Baixando');
    expect(settingsSrc).toContain('<ProgressBar');
    expect(settingsSrc).toContain('Aguardando autorização do sistema e instalando');
    expect(settingsSrc).toContain(
      'Cronômetro ativo — seu tempo já está salvo e será retomado ao reabrir.'
    );
    expect(settingsSrc).toContain('noticeMessage');
    expect(settingsSrc).toContain("Intl.DateTimeFormat('pt-BR'");
    expect(settingsSrc).toContain('lastCheckedAt');

    // Actions across idle/checking/available/downloading/installing/error
    expect(settingsSrc).toContain('Verificar atualizações');
    expect(settingsSrc).toContain('variant="highlight"');
    expect(settingsSrc).toContain('Instalar');
    expect(settingsSrc).toContain('e reiniciar');
    expect(settingsSrc).toContain('Ver notas da versão');
    expect(settingsSrc).toContain('variant="ghost"');
    expect(settingsSrc).toContain('<AlertBanner variant="danger">');
    expect(settingsSrc).toContain('Tentar novamente');
    expect(settingsSrc).toContain("errorStage !== 'check'");
    expect(settingsSrc).toContain('availableVersion !== null');
    expect(settingsSrc).toContain('Abrir pasta do instalador');
    expect(settingsSrc).toContain('Ver no GitHub');
    expect(settingsSrc).toContain('downloadedFilePath');
    expect(settingsSrc).toContain('releaseUrl');

    // 60-30-10 discipline: zero raw hex colors, busyAction in-flight guards, and tabular-nums alignment
    const checkBtnIdx = settingsSrc.indexOf('<span>Verificar atualizações</span>');
    const checkBtnStart = settingsSrc.lastIndexOf('<Button', checkBtnIdx);
    const checkBtnBlock = settingsSrc.slice(checkBtnStart, checkBtnIdx);
    expect(settingsSrc).toContain('state.busyAction');
    expect(settingsSrc).toContain('loading={busyAction !== null}');
    expect(settingsSrc).toContain('disabled={busyAction !== null}');
    expect(settingsSrc).toContain("loading={isInstallingOrDownloading || busyAction === 'install'}");
    expect(settingsSrc).toMatch(/const isBusy =[\s\S]*?busyAction !== null/);
    expect(checkBtnBlock).toContain("disabled={status === 'unsupported' || isBusy || busyAction !== null}");
    expect(settingsSrc).not.toMatch(/#[0-9a-f]{3,8}/i);
    expect(settingsSrc).toContain('tabular-nums');
  });

  it('compiles all Tailwind utility classes used by the SettingsPage updates card', async () => {
    const tailwindThemeCss = readFileSync(
      resolve(REPO_ROOT, 'node_modules/tailwindcss/theme.css'),
      'utf-8'
    );
    const tokensCss = readFileSync(resolve(REPO_ROOT, 'src/renderer/styles/tokens.css'), 'utf-8');
    const compiler = await compile(`${tailwindThemeCss}\n${tokensCss}\n@tailwind utilities;`);
    const css = compiler.build([
      'font-mono',
      'tabular-nums',
      'space-y-4',
      'space-y-2',
      'space-y-1',
      'border-t',
      'border-border-subtle',
      'pt-4',
      'flex',
      'flex-wrap',
      'items-center',
      'justify-between',
      'gap-2',
      'gap-3',
      'max-w-prose',
      'text-sm',
      'text-xs',
      'font-medium',
      'leading-relaxed',
      'text-text-primary',
      'text-text-muted'
    ]);

    expect(css).toContain('font-family: var(--font-mono)');
    expect(css).toContain('--tw-numeric-spacing: tabular-nums');
    expect(css).toContain('border-color: var(--color-border-subtle)');
    expect(css).toContain('color: var(--color-text-muted)');
  });
});
