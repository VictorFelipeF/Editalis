import { app, BrowserWindow, ipcMain, Menu, session, shell } from 'electron';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { IPC_EVENTS } from '@shared/ipc-channels';
import {
  APP_INTERNAL_NAME,
  buildMainWindowOptions,
  disableApplicationMenu,
  getDatabasePath,
  migrateLegacyDatabaseIfNeeded,
  removeWindowMenuBar,
  resolveAppIconPath
} from './app-config';
import { openDatabase } from './db/connection';
import { runMigrations } from './db/migrations';
import { registerIpcHandlers } from './ipc/register';
import { createUpdaterService, type UpdaterController } from './services/updater.service';

app.setName(APP_INTERNAL_NAME);

const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'";
const STARTUP_UPDATE_CHECK_DELAY_MS = 3_000;

let db: DatabaseSync | null = null;
let mainWindow: BrowserWindow | null = null;
let updater: UpdaterController | null = null;
let unsubscribeUpdater: (() => void) | null = null;
let startupUpdateCheckTimer: ReturnType<typeof setTimeout> | null = null;
let startupUpdateCheckScheduled = false;
let cspRegistered = false;

function getDevRendererUrl(): string | undefined {
  return !app.isPackaged ? process.env['ELECTRON_RENDERER_URL'] : undefined;
}

function isAllowedNavigationUrl(targetUrl: string): boolean {
  const devRendererUrl = getDevRendererUrl();
  if (devRendererUrl) {
    try {
      return new URL(targetUrl).origin === new URL(devRendererUrl).origin;
    } catch {
      return false;
    }
  }
  return targetUrl.startsWith('file://');
}

function registerProductionCsp(): void {
  if (cspRegistered || getDevRendererUrl()) {
    return;
  }
  cspRegistered = true;

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...details.responseHeaders };
    for (const headerName of Object.keys(responseHeaders)) {
      if (headerName.toLowerCase() === 'content-security-policy') {
        delete responseHeaders[headerName];
      }
    }
    responseHeaders['Content-Security-Policy'] = [PRODUCTION_CSP];
    callback({ responseHeaders });
  });
}

function initDatabase(): DatabaseSync {
  const userDataDir = app.getPath('userData');
  migrateLegacyDatabaseIfNeeded(userDataDir);
  const dbPath = getDatabasePath(userDataDir);
  const database = openDatabase(dbPath);
  runMigrations(database);
  return database;
}

function closeDatabase(): void {
  if (!db) {
    return;
  }
  try {
    db.close();
  } finally {
    db = null;
  }
}

function scheduleStartupUpdateCheck(win: BrowserWindow): void {
  if (startupUpdateCheckScheduled) {
    return;
  }
  win.webContents.once('did-finish-load', () => {
    if (startupUpdateCheckScheduled) {
      return;
    }
    startupUpdateCheckScheduled = true;
    startupUpdateCheckTimer = setTimeout(() => {
      startupUpdateCheckTimer = null;
      void updater?.checkForUpdates('auto');
    }, STARTUP_UPDATE_CHECK_DELAY_MS);
  });
}

function cleanupUpdater(): void {
  if (startupUpdateCheckTimer !== null) {
    clearTimeout(startupUpdateCheckTimer);
    startupUpdateCheckTimer = null;
  }
  if (unsubscribeUpdater) {
    unsubscribeUpdater();
    unsubscribeUpdater = null;
  }
  if (updater) {
    updater.dispose();
    updater = null;
  }
}

function createMainWindow(): BrowserWindow {
  const icon = resolveAppIconPath({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    mainDir: import.meta.dirname
  });

  const win = new BrowserWindow(
    buildMainWindowOptions({
      preloadPath: join(import.meta.dirname, '../preload/index.cjs'),
      icon
    })
  );

  removeWindowMenuBar(win);

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedNavigationUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  scheduleStartupUpdateCheck(win);

  const devRendererUrl = getDevRendererUrl();
  if (devRendererUrl) {
    void win.loadURL(devRendererUrl);
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }

  return win;
}

app.whenReady().then(() => {
  disableApplicationMenu(Menu);
  registerProductionCsp();
  db = initDatabase();
  updater = createUpdaterService({
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    userDataDir: app.getPath('userData'),
    execPath: process.execPath,
    openExternal: (url) => shell.openExternal(url),
    showItemInFolder: (filePath) => shell.showItemInFolder(filePath),
    onBeforeRelaunch: closeDatabase,
    quitApp: () => app.exit(0)
  });
  unsubscribeUpdater = updater.subscribe((state) => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send(IPC_EVENTS.UPDATER_STATE_CHANGED, state);
    }
  });
  void updater.cleanupStaleUpdates();
  registerIpcHandlers(ipcMain, db, updater);
  mainWindow = createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && !mainWindow) {
      mainWindow = createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  cleanupUpdater();
  closeDatabase();
});
