export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'editalis:sidebar-collapsed';
export const LEGACY_SIDEBAR_COLLAPSED_STORAGE_KEY = 'monitor-de-estudos:sidebar-collapsed';

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

interface GlobalWithStorage {
  localStorage?: StorageLike;
}

function getBrowserStorage(): StorageLike | null {
  try {
    const candidate = (globalThis as GlobalWithStorage).localStorage;
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function'
    ) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Reads the persisted sidebar collapsed preference safely, falling back to the legacy key
 * when the new key has not been written yet and defaulting to expanded (`false`).
 */
export function readSidebarCollapsed(storage: StorageLike | null = getBrowserStorage()): boolean {
  if (!storage) {
    return false;
  }
  try {
    const current = storage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
    if (current !== null) {
      return current === 'true';
    }
    return storage.getItem(LEGACY_SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Persists the sidebar collapsed preference safely without throwing if storage is unavailable.
 */
export function writeSidebarCollapsed(
  collapsed: boolean,
  storage: StorageLike | null = getBrowserStorage()
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? 'true' : 'false');
  } catch {
    // Ignore storage quota/availability errors so UI toggling always succeeds
  }
}
