import { app, BrowserWindow, ipcMain, Menu, session } from 'electron';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  APP_INTERNAL_NAME,
  buildMainWindowOptions,
  disableApplicationMenu,
  getDatabasePath,
  removeWindowMenuBar,
  resolveAppIconPath
} from './app-config';
import { openDatabase } from './db/connection';
import { runMigrations } from './db/migrations';
import { registerIpcHandlers } from './ipc/register';

app.setName(APP_INTERNAL_NAME);

const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'";

let db: DatabaseSync | null = null;
let mainWindow: BrowserWindow | null = null;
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
  const dbPath = getDatabasePath(app.getPath('userData'));
  const database = openDatabase(dbPath);
  runMigrations(database);
  return database;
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
  registerIpcHandlers(ipcMain, db);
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
  if (db) {
    db.close();
    db = null;
  }
});
