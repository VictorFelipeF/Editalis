import { describe, expect, it } from 'vitest';
import {
  LEGACY_SIDEBAR_COLLAPSED_STORAGE_KEY,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  readSidebarCollapsed,
  writeSidebarCollapsed,
  type StorageLike
} from '../../src/renderer/utils/sidebar';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key) {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    setItem(key, value) {
      data.set(key, value);
    }
  };
}

describe('sidebar collapse preference persistence', () => {
  it('uses editalis storage key and preserves legacy fallback key', () => {
    expect(SIDEBAR_COLLAPSED_STORAGE_KEY).toBe('editalis:sidebar-collapsed');
    expect(LEGACY_SIDEBAR_COLLAPSED_STORAGE_KEY).toBe('monitor-de-estudos:sidebar-collapsed');
  });

  it('defaults to expanded when storage is unavailable or empty', () => {
    expect(readSidebarCollapsed(null)).toBe(false);
    expect(readSidebarCollapsed(createMemoryStorage())).toBe(false);
    expect(readSidebarCollapsed(createMemoryStorage({ [SIDEBAR_COLLAPSED_STORAGE_KEY]: 'false' }))).toBe(
      false
    );
    expect(readSidebarCollapsed(createMemoryStorage({ [SIDEBAR_COLLAPSED_STORAGE_KEY]: 'invalid' }))).toBe(
      false
    );
  });

  it('falls back to legacy key when new key is absent and prioritizes new key when both exist', () => {
    expect(
      readSidebarCollapsed(createMemoryStorage({ [LEGACY_SIDEBAR_COLLAPSED_STORAGE_KEY]: 'true' }))
    ).toBe(true);
    expect(
      readSidebarCollapsed(
        createMemoryStorage({
          [LEGACY_SIDEBAR_COLLAPSED_STORAGE_KEY]: 'true',
          [SIDEBAR_COLLAPSED_STORAGE_KEY]: 'false'
        })
      )
    ).toBe(false);
  });

  it('persists and reads back collapsed and expanded states', () => {
    const storage = createMemoryStorage();

    writeSidebarCollapsed(true, storage);
    expect(storage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('true');
    expect(readSidebarCollapsed(storage)).toBe(true);

    writeSidebarCollapsed(false, storage);
    expect(storage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');
    expect(readSidebarCollapsed(storage)).toBe(false);
  });

  it('handles throwing storage implementations gracefully without crashing', () => {
    const throwingStorage: StorageLike = {
      getItem() {
        throw new Error('storage blocked');
      },
      setItem() {
        throw new Error('quota exceeded');
      }
    };

    expect(readSidebarCollapsed(throwingStorage)).toBe(false);
    expect(() => writeSidebarCollapsed(true, throwingStorage)).not.toThrow();
    expect(() => writeSidebarCollapsed(true, null)).not.toThrow();
  });
});
