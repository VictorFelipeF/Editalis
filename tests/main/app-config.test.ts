import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  APP_DISPLAY_NAME,
  APP_INTERNAL_NAME,
  buildMainWindowOptions,
  disableApplicationMenu,
  getDatabasePath,
  removeWindowMenuBar,
  resolveAppIconPath
} from '../../src/main/app-config';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

describe('app-config', () => {
  it('pins internal app identity and display name', () => {
    expect(APP_INTERNAL_NAME).toBe('monitor-de-estudos');
    expect(APP_DISPLAY_NAME).toBe('Editalis');
  });

  it('resolves the SQLite database path inside userData', () => {
    expect(getDatabasePath('/home/user/.config/monitor-de-estudos')).toBe(
      '/home/user/.config/monitor-de-estudos/monitor-de-estudos.db'
    );
  });

  it('resolves packaged icon from process resourcesPath', () => {
    const expected = '/opt/monitor-de-estudos/resources/icon.png';
    const resolved = resolveAppIconPath({
      isPackaged: true,
      resourcesPath: '/opt/monitor-de-estudos/resources',
      mainDir: '/opt/monitor-de-estudos/resources/app.asar/out/main',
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
        resourcesPath: '/opt/monitor-de-estudos/resources',
        mainDir: '/opt/monitor-de-estudos/resources/app.asar/out/main',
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
      icon: '/opt/monitor-de-estudos/resources/icon.png'
    });

    expect(options.icon).toBe('/opt/monitor-de-estudos/resources/icon.png');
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
