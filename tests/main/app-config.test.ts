import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { createPlan } from '../../src/main/services/plans.service';
import {
  APP_DISPLAY_NAME,
  APP_INTERNAL_NAME,
  LEGACY_APP_INTERNAL_NAME,
  buildMainWindowOptions,
  disableApplicationMenu,
  getDatabasePath,
  migrateLegacyDatabaseIfNeeded,
  removeWindowMenuBar,
  resolveAppIconPath
} from '../../src/main/app-config';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

describe('app-config', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  function makeTempRoot(): string {
    const dir = mkdtempSync(join(tmpdir(), 'editalis-app-config-'));
    tempDirs.push(dir);
    return dir;
  }

  it('pins internal app identity and display name', () => {
    expect(APP_INTERNAL_NAME).toBe('editalis');
    expect(LEGACY_APP_INTERNAL_NAME).toBe('monitor-de-estudos');
    expect(APP_DISPLAY_NAME).toBe('Editalis');
  });

  it('resolves the SQLite database path inside userData', () => {
    expect(getDatabasePath('/home/user/.config/editalis')).toBe(
      '/home/user/.config/editalis/editalis.db'
    );
  });

  it('migrates legacy monitor-de-estudos SQLite database (including WAL/SHM) while keeping legacy backup intact', () => {
    const configRoot = makeTempRoot();
    const legacyDir = join(configRoot, 'monitor-de-estudos');
    const targetDir = join(configRoot, 'editalis');
    mkdirSync(legacyDir, { recursive: true });

    const legacyDbPath = join(legacyDir, 'monitor-de-estudos.db');
    const legacyDb = openDatabase(legacyDbPath);
    runMigrations(legacyDb);
    createPlan(legacyDb, {
      name: 'Concurso PF',
      dailyGoalMinutes: 180,
      weeklyGoalMinutes: 900
    });
    // Close cleanly, then place WAL/SHM sidecars to verify sidecar preservation alongside the DB
    legacyDb.close();
    writeFileSync(`${legacyDbPath}-wal`, Buffer.from(''));
    writeFileSync(`${legacyDbPath}-shm`, Buffer.from(''));

    const migrated = migrateLegacyDatabaseIfNeeded(targetDir);
    const targetDbPath = getDatabasePath(targetDir);

    expect(migrated).toBe(true);
    expect(existsSync(targetDbPath)).toBe(true);
    expect(existsSync(`${targetDbPath}-wal`)).toBe(true);
    expect(existsSync(`${targetDbPath}-shm`)).toBe(true);
    // Legacy backup must remain untouched
    expect(existsSync(legacyDbPath)).toBe(true);

    // Open copied database and confirm study data survived intact
    const migratedDb = openDatabase(targetDbPath);
    const row = migratedDb
      .prepare('SELECT name, daily_goal_minutes FROM study_plans WHERE name = ?')
      .get('Concurso PF') as { name: string; daily_goal_minutes: number } | undefined;
    migratedDb.close();

    expect(row).toEqual({ name: 'Concurso PF', daily_goal_minutes: 180 });
  });

  it('never overwrites an existing editalis.db when legacy database also exists', () => {
    const configRoot = makeTempRoot();
    const legacyDir = join(configRoot, 'monitor-de-estudos');
    const targetDir = join(configRoot, 'editalis');
    mkdirSync(legacyDir, { recursive: true });
    mkdirSync(targetDir, { recursive: true });

    writeFileSync(join(legacyDir, 'monitor-de-estudos.db'), 'legacy-bytes');
    writeFileSync(join(targetDir, 'editalis.db'), 'current-editalis-bytes');

    expect(migrateLegacyDatabaseIfNeeded(targetDir)).toBe(false);
    expect(readFileSync(join(targetDir, 'editalis.db'), 'utf8')).toBe('current-editalis-bytes');
  });

  it('returns false without creating files when no legacy database exists', () => {
    const configRoot = makeTempRoot();
    const targetDir = join(configRoot, 'editalis');

    expect(migrateLegacyDatabaseIfNeeded(targetDir)).toBe(false);
    expect(existsSync(getDatabasePath(targetDir))).toBe(false);
  });

  it('resolves packaged icon from process resourcesPath', () => {
    const expected = '/opt/editalis/resources/icon.png';
    const resolved = resolveAppIconPath({
      isPackaged: true,
      resourcesPath: '/opt/editalis/resources',
      mainDir: '/opt/editalis/resources/app.asar/out/main',
      exists: (candidate) => candidate === expected
    });

    expect(resolved).toBe(expected);
  });

  it('resolves unpackaged dev icon from build/icons/512x512.png', () => {
    const expected = '/repo/build/icons/512x512.png';
    const resolved = resolveAppIconPath({
      isPackaged: false,
      resourcesPath: '/ignored',
      mainDir: '/repo/out/main',
      exists: (candidate) => candidate === expected
    });

    expect(resolved).toBe(expected);
  });

  it('returns undefined gracefully when the icon file does not exist', () => {
    expect(
      resolveAppIconPath({
        isPackaged: true,
        resourcesPath: '/opt/editalis/resources',
        mainDir: '/opt/editalis/resources/app.asar/out/main',
        exists: () => false
      })
    ).toBeUndefined();

    expect(
      resolveAppIconPath({
        isPackaged: false,
        resourcesPath: '',
        mainDir: '/repo/out/main',
        exists: () => false
      })
    ).toBeUndefined();
  });

  it('resolves the real generated 512x512 icon on disk in dev mode', () => {
    const resolved = resolveAppIconPath({
      isPackaged: false,
      resourcesPath: '',
      mainDir: join(REPO_ROOT, 'out/main')
    });

    expect(resolved).toBe(join(REPO_ROOT, 'build/icons/512x512.png'));
  });

  it('builds main window options with hidden menu bar and hardened webPreferences', () => {
    const options = buildMainWindowOptions({
      preloadPath: '/app/out/preload/index.cjs'
    });

    expect(options).toEqual({
      width: 1280,
      height: 800,
      minWidth: 960,
      minHeight: 640,
      show: false,
      autoHideMenuBar: true,
      title: 'Editalis',
      webPreferences: {
        preload: '/app/out/preload/index.cjs',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    expect('icon' in options).toBe(false);
  });

  it('includes icon in main window options when provided', () => {
    const options = buildMainWindowOptions({
      preloadPath: '/app/out/preload/index.cjs',
      icon: '/opt/editalis/resources/icon.png'
    });

    expect(options.icon).toBe('/opt/editalis/resources/icon.png');
  });

  it.each(['linux', 'win32'] as const)(
    'disables default application menu and removes window menu bar on %s',
    (platform) => {
      const setApplicationMenu = vi.fn();
      const removeMenu = vi.fn();

      disableApplicationMenu({ setApplicationMenu }, platform);
      removeWindowMenuBar({ removeMenu }, platform);

      expect(setApplicationMenu).toHaveBeenCalledTimes(1);
      expect(setApplicationMenu).toHaveBeenCalledWith(null);
      expect(removeMenu).toHaveBeenCalledTimes(1);
    }
  );

  it('preserves native macOS menu bar on darwin', () => {
    const setApplicationMenu = vi.fn();
    const removeMenu = vi.fn();

    disableApplicationMenu({ setApplicationMenu }, 'darwin');
    removeWindowMenuBar({ removeMenu }, 'darwin');

    expect(setApplicationMenu).not.toHaveBeenCalled();
    expect(removeMenu).not.toHaveBeenCalled();
  });
});
