import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BrowserWindowConstructorOptions } from 'electron';

export const APP_INTERNAL_NAME = 'monitor-de-estudos';
export const APP_DISPLAY_NAME = 'Editalis';

const DATABASE_FILENAME = 'monitor-de-estudos.db';
const PACKAGED_ICON_FILENAME = 'icon.png';
const DEV_ICON_RELATIVE_PATH = '../../build/icons/512x512.png';

export interface ResolveAppIconOptions {
  isPackaged: boolean;
  resourcesPath: string;
  mainDir: string;
  exists?: (candidatePath: string) => boolean;
}

export interface BuildMainWindowOptionsInput {
  preloadPath: string;
  icon?: string;
}

export interface ApplicationMenuController {
  setApplicationMenu(menu: null): void;
}

export interface WindowMenuController {
  removeMenu(): void;
}

export function getDatabasePath(userDataDir: string): string {
  return join(userDataDir, DATABASE_FILENAME);
}

export function resolveAppIconPath(options: ResolveAppIconOptions): string | undefined {
  const exists = options.exists ?? existsSync;
  const candidate = options.isPackaged
    ? join(options.resourcesPath, PACKAGED_ICON_FILENAME)
    : resolve(options.mainDir, DEV_ICON_RELATIVE_PATH);

  return exists(candidate) ? candidate : undefined;
}

export function buildMainWindowOptions(
  input: BuildMainWindowOptionsInput
): BrowserWindowConstructorOptions {
  return {
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: APP_DISPLAY_NAME,
    ...(input.icon ? { icon: input.icon } : {}),
    webPreferences: {
      preload: input.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  };
}

export function disableApplicationMenu(
  menu: ApplicationMenuController,
  platform: NodeJS.Platform = process.platform
): void {
  if (platform !== 'darwin') {
    menu.setApplicationMenu(null);
  }
}

export function removeWindowMenuBar(
  win: WindowMenuController,
  platform: NodeJS.Platform = process.platform
): void {
  if (platform !== 'darwin') {
    win.removeMenu();
  }
}
