import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { BrowserWindowConstructorOptions } from 'electron';

export const APP_INTERNAL_NAME = 'editalis';
export const LEGACY_APP_INTERNAL_NAME = 'monitor-de-estudos';
export const APP_DISPLAY_NAME = 'Editalis';

const DATABASE_FILENAME = 'editalis.db';
const LEGACY_DATABASE_FILENAME = 'monitor-de-estudos.db';
const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm'] as const;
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

export interface MigrateLegacyDatabaseOptions {
  copyFile?: (src: string, dest: string) => void;
}

/**
 * Copies the legacy `monitor-de-estudos.db` (and any SQLite WAL/SHM sidecars) into the new
 * `editalis` userData directory on first launch after the rename, preserving the legacy
 * directory untouched as a backup and never overwriting an existing `editalis.db`.
 */
export function migrateLegacyDatabaseIfNeeded(
  userDataDir: string,
  options: MigrateLegacyDatabaseOptions = {}
): boolean {
  const targetDbPath = getDatabasePath(userDataDir);
  if (existsSync(targetDbPath)) {
    return false;
  }

  const legacyDir = join(dirname(userDataDir), LEGACY_APP_INTERNAL_NAME);
  if (resolve(legacyDir) === resolve(userDataDir)) {
    return false;
  }

  const legacyDbPath = join(legacyDir, LEGACY_DATABASE_FILENAME);
  if (!existsSync(legacyDbPath)) {
    return false;
  }

  mkdirSync(userDataDir, { recursive: true });

  const copyFile = options.copyFile ?? ((src: string, dest: string) => copyFileSync(src, dest));
  const tempTargetPath = `${targetDbPath}.migrating`;
  const removeTargetArtifacts = (): void => {
    rmSync(tempTargetPath, { force: true });
    for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
      rmSync(`${targetDbPath}${suffix}`, { force: true });
    }
  };

  try {
    removeTargetArtifacts();
    copyFile(legacyDbPath, tempTargetPath);

    for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
      const legacySidecar = `${legacyDbPath}${suffix}`;
      if (existsSync(legacySidecar)) {
        copyFile(legacySidecar, `${targetDbPath}${suffix}`);
      }
    }

    renameSync(tempTargetPath, targetDbPath);
    return true;
  } catch (error) {
    removeTargetArtifacts();
    throw error;
  }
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
