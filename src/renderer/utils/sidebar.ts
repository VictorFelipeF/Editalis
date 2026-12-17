export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'monitor-de-estudos:sidebar-collapsed';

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
 * Reads the persisted sidebar collapsed preference safely, defaulting to expanded (`false`).
 */
export function readSidebarCollapsed(storage: StorageLike | null = getBrowserStorage()): boolean {
  if (!storage) {
    return false;
  }
  try {
    return storage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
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
