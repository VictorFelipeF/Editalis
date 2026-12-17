import type { DatabaseSync } from 'node:sqlite';
import type { AppSettings, ThemeMode, UpdateAppSettingsInput } from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';

const SETTING_KEYS = {
  theme: 'theme',
  activePlanId: 'active_plan_id',
  pomodoroFocusMinutes: 'pomodoro_focus_minutes',
  pomodoroShortBreakMinutes: 'pomodoro_short_break_minutes',
  pomodoroLongBreakMinutes: 'pomodoro_long_break_minutes',
  pomodoroCyclesBeforeLongBreak: 'pomodoro_cycles_before_long_break'
} as const;

const VALID_THEMES = new Set<ThemeMode>(['light', 'dark', 'system']);

const POMODORO_FIELDS = [
  {
    patchKey: 'pomodoroFocusMinutes',
    dbKey: SETTING_KEYS.pomodoroFocusMinutes,
    defaultValue: 25,
    label: 'Duração do foco Pomodoro'
  },
  {
    patchKey: 'pomodoroShortBreakMinutes',
    dbKey: SETTING_KEYS.pomodoroShortBreakMinutes,
    defaultValue: 5,
    label: 'Duração da pausa curta Pomodoro'
  },
  {
    patchKey: 'pomodoroLongBreakMinutes',
    dbKey: SETTING_KEYS.pomodoroLongBreakMinutes,
    defaultValue: 15,
    label: 'Duração da pausa longa Pomodoro'
  },
  {
    patchKey: 'pomodoroCyclesBeforeLongBreak',
    dbKey: SETTING_KEYS.pomodoroCyclesBeforeLongBreak,
    defaultValue: 4,
    label: 'Ciclos antes da pausa longa Pomodoro'
  }
] as const;

interface AppSettingRow {
  key: string;
  value: string;
}

interface PlanStatusRow {
  id: number;
  is_archived: number;
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (raw === undefined || raw === '' || raw === 'null') {
    return null;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function assertPositiveInt(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new DomainError('VALIDATION', `${label} deve ser um número inteiro positivo.`);
  }
  return value;
}

/**
 * Persists or clears the `active_plan_id` entry inside an existing transaction or standalone call.
 */
export function writeActivePlanIdSetting(db: DatabaseSync, planId: number | null): void {
  if (planId === null) {
    db.prepare('DELETE FROM app_settings WHERE key = ?').run(SETTING_KEYS.activePlanId);
    return;
  }

  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(SETTING_KEYS.activePlanId, String(planId));
}

function upsertSetting(db: DatabaseSync, key: string, value: string): void {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}

/**
 * Reads all persisted application settings with schema defaults applied.
 */
export function getAppSettings(db: DatabaseSync): AppSettings {
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as unknown as AppSettingRow[];
  const valuesByKey = new Map<string, string>();
  for (const row of rows) {
    valuesByKey.set(String(row.key), String(row.value));
  }

  const rawTheme = valuesByKey.get(SETTING_KEYS.theme);
  const theme: ThemeMode =
    rawTheme !== undefined && VALID_THEMES.has(rawTheme as ThemeMode)
      ? (rawTheme as ThemeMode)
      : 'system';

  const activePlanId = parsePositiveInt(valuesByKey.get(SETTING_KEYS.activePlanId));

  const pomodoroValues = {} as Record<(typeof POMODORO_FIELDS)[number]['patchKey'], number>;
  for (const field of POMODORO_FIELDS) {
    pomodoroValues[field.patchKey] =
      parsePositiveInt(valuesByKey.get(field.dbKey)) ?? field.defaultValue;
  }

  return {
    theme,
    activePlanId,
    pomodoroFocusMinutes: pomodoroValues.pomodoroFocusMinutes,
    pomodoroShortBreakMinutes: pomodoroValues.pomodoroShortBreakMinutes,
    pomodoroLongBreakMinutes: pomodoroValues.pomodoroLongBreakMinutes,
    pomodoroCyclesBeforeLongBreak: pomodoroValues.pomodoroCyclesBeforeLongBreak
  };
}

/**
 * Validates and updates application settings atomically, verifying activePlanId references.
 */
export function updateAppSettings(db: DatabaseSync, patch: UpdateAppSettingsInput): AppSettings {
  const updates: Array<{ key: string; value: string }> = [];
  let shouldUpdateActivePlanId = false;
  let nextActivePlanId: number | null = null;

  if (patch.theme !== undefined) {
    if (typeof patch.theme !== 'string' || !VALID_THEMES.has(patch.theme)) {
      throw new DomainError(
        'VALIDATION',
        'Tema inválido. Valores permitidos: light, dark ou system.'
      );
    }
    updates.push({ key: SETTING_KEYS.theme, value: patch.theme });
  }

  if (patch.activePlanId !== undefined) {
    shouldUpdateActivePlanId = true;
    if (patch.activePlanId === null) {
      nextActivePlanId = null;
    } else {
      const validId = assertPositiveInt(patch.activePlanId, 'Plano ativo');
      const planRow = db
        .prepare('SELECT id, is_archived FROM study_plans WHERE id = ?')
        .get(validId) as unknown as PlanStatusRow | undefined;

      if (!planRow) {
        throw new DomainError('NOT_FOUND', `Plano de estudos ${validId} não encontrado.`);
      }
      if (Number(planRow.is_archived) === 1) {
        throw new DomainError(
          'VALIDATION',
          'Não é possível definir um plano arquivado como ativo.'
        );
      }
      nextActivePlanId = validId;
    }
  }

  for (const field of POMODORO_FIELDS) {
    const patchValue = patch[field.patchKey];
    if (patchValue !== undefined) {
      const validated = assertPositiveInt(patchValue, field.label);
      updates.push({ key: field.dbKey, value: String(validated) });
    }
  }

  withTransaction(db, () => {
    for (const entry of updates) {
      upsertSetting(db, entry.key, entry.value);
    }
    if (shouldUpdateActivePlanId) {
      writeActivePlanIdSetting(db, nextActivePlanId);
    }
  });

  return getAppSettings(db);
}
