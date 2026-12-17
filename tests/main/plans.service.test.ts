import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { DomainError } from '../../src/main/services/errors';
import {
  archivePlan,
  createPlan,
  getPlanById,
  listPlans,
  unarchivePlan,
  updatePlan
} from '../../src/main/services/plans.service';
import { getAppSettings, updateAppSettings } from '../../src/main/services/settings.service';

describe('settings.service and plans.service', () => {
  const openDbs: DatabaseSync[] = [];

  function createDb(): DatabaseSync {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    return db;
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('returns default app settings before any plan or update exists', () => {
    const db = createDb();

    const settings = getAppSettings(db);

    expect(Object.getPrototypeOf(settings)).toBe(Object.prototype);
    expect(settings).toEqual({
      theme: 'system',
      activePlanId: null,
      pomodoroFocusMinutes: 25,
      pomodoroShortBreakMinutes: 5,
      pomodoroLongBreakMinutes: 15,
      pomodoroCyclesBeforeLongBreak: 4
    });
  });

  it('creates first plan with default goals, default review intervals, and sets activePlanId', () => {
    const db = createDb();

    const plan = createPlan(db, { name: '  Concurso TCU  ' });

    expect(Object.getPrototypeOf(plan)).toBe(Object.prototype);
    expect(plan.id).toBe(1);
    expect(plan.name).toBe('Concurso TCU');
    expect(plan.description).toBeNull();
    expect(plan.dailyGoalMinutes).toBe(120);
    expect(plan.weeklyGoalMinutes).toBe(840);
    expect(plan.reviewIntervals).toEqual([1, 7, 30]);
    expect(plan.examDate).toBeNull();
    expect(plan.isArchived).toBe(false);
    expect(plan.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(plan.updatedAt).toBe(plan.createdAt);

    expect(getAppSettings(db).activePlanId).toBe(plan.id);
    expect(getPlanById(db, plan.id)).toEqual(plan);
  });

  it('does not overwrite activePlanId when creating a second plan until explicitly switched', () => {
    const db = createDb();

    const first = createPlan(db, { name: 'Plano A' });
    const second = createPlan(db, {
      name: 'Plano B',
      description: 'Foco em exatas',
      dailyGoalMinutes: 180,
      weeklyGoalMinutes: 1200,
      reviewIntervals: [14, 1, 7, 14]
    });

    expect(second.description).toBe('Foco em exatas');
    expect(second.dailyGoalMinutes).toBe(180);
    expect(second.weeklyGoalMinutes).toBe(1200);
    expect(second.reviewIntervals).toEqual([1, 7, 14]);
    expect(getAppSettings(db).activePlanId).toBe(first.id);

    const updatedSettings = updateAppSettings(db, { activePlanId: second.id });
    expect(updatedSettings.activePlanId).toBe(second.id);
    expect(getAppSettings(db).activePlanId).toBe(second.id);
  });

  it('updates plan fields, sorts and deduplicates review intervals, and rejects invalid inputs', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'ENEM' });

    const updated = updatePlan(db, plan.id, {
      name: '  ENEM Medicina  ',
      description: 'Preparação completa',
      dailyGoalMinutes: 240,
      weeklyGoalMinutes: 1400,
      reviewIntervals: [30, 1, 7, 7]
    });

    expect(updated.name).toBe('ENEM Medicina');
    expect(updated.description).toBe('Preparação completa');
    expect(updated.dailyGoalMinutes).toBe(240);
    expect(updated.weeklyGoalMinutes).toBe(1400);
    expect(updated.reviewIntervals).toEqual([1, 7, 30]);

    const clearedDescription = updatePlan(db, plan.id, { description: null });
    expect(clearedDescription.description).toBeNull();

    expect(() => updatePlan(db, plan.id, { reviewIntervals: [] })).toThrow(DomainError);
    expect(() => updatePlan(db, plan.id, { reviewIntervals: [0, 7] })).toThrow(DomainError);
    expect(() => updatePlan(db, plan.id, { reviewIntervals: [-3, 7] })).toThrow(DomainError);
    expect(() => updatePlan(db, plan.id, { reviewIntervals: [1.5, 7] })).toThrow(DomainError);
    expect(() => updatePlan(db, plan.id, { name: '   ' })).toThrow(DomainError);
    expect(() => updatePlan(db, plan.id, { dailyGoalMinutes: 0 })).toThrow(DomainError);
    expect(() => updatePlan(db, plan.id, { weeklyGoalMinutes: -10 })).toThrow(DomainError);
    expect(() => updatePlan(db, 999, { name: 'Inexistente' })).toThrow(DomainError);

    try {
      updatePlan(db, plan.id, { reviewIntervals: [] });
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('VALIDATION');
    }

    try {
      getPlanById(db, 999);
    } catch (err) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('NOT_FOUND');
    }
  });

  it('archives plans, reassigns activePlanId to next active plan or null, and unarchives cleanly', () => {
    const db = createDb();
    const planA = createPlan(db, { name: 'Plano A' });
    const planB = createPlan(db, { name: 'Plano B' });
    const planC = createPlan(db, { name: 'Plano C' });

    expect(getAppSettings(db).activePlanId).toBe(planA.id);

    const archivedA = archivePlan(db, planA.id);
    expect(archivedA.isArchived).toBe(true);
    expect(getAppSettings(db).activePlanId).toBe(planB.id);

    expect(listPlans(db).map((p) => p.id)).toEqual([planB.id, planC.id]);
    expect(listPlans(db, { includeArchived: true }).map((p) => p.id)).toContain(planA.id);

    // Archiving a non-active plan keeps current activePlanId intact
    archivePlan(db, planC.id);
    expect(getAppSettings(db).activePlanId).toBe(planB.id);

    // Archiving the last active plan sets activePlanId to null
    archivePlan(db, planB.id);
    expect(getAppSettings(db).activePlanId).toBeNull();
    expect(listPlans(db)).toEqual([]);
    expect(listPlans(db, { includeArchived: true })).toHaveLength(3);

    const unarchivedB = unarchivePlan(db, planB.id);
    expect(unarchivedB.isArchived).toBe(false);
    expect(listPlans(db).map((p) => p.id)).toEqual([planB.id]);
  });

  it('persists theme and Pomodoro settings and validates activePlanId references', () => {
    const db = createDb();
    const activePlan = createPlan(db, { name: 'Ativo' });
    const archivedPlan = createPlan(db, { name: 'Arquivado' });
    archivePlan(db, archivedPlan.id);

    const updated = updateAppSettings(db, {
      theme: 'dark',
      pomodoroFocusMinutes: 50,
      pomodoroShortBreakMinutes: 10,
      pomodoroLongBreakMinutes: 20,
      pomodoroCyclesBeforeLongBreak: 3
    });

    expect(updated).toEqual({
      theme: 'dark',
      activePlanId: activePlan.id,
      pomodoroFocusMinutes: 50,
      pomodoroShortBreakMinutes: 10,
      pomodoroLongBreakMinutes: 20,
      pomodoroCyclesBeforeLongBreak: 3
    });
    expect(getAppSettings(db)).toEqual(updated);

    const clearedActive = updateAppSettings(db, { activePlanId: null });
    expect(clearedActive.activePlanId).toBeNull();

    expect(() => updateAppSettings(db, { activePlanId: 9999 })).toThrowError(DomainError);
    try {
      updateAppSettings(db, { activePlanId: 9999 });
    } catch (err) {
      expect((err as DomainError).code).toBe('NOT_FOUND');
    }

    expect(() => updateAppSettings(db, { activePlanId: archivedPlan.id })).toThrowError(DomainError);
    try {
      updateAppSettings(db, { activePlanId: archivedPlan.id });
    } catch (err) {
      expect((err as DomainError).code).toBe('VALIDATION');
    }

    expect(() => updateAppSettings(db, { pomodoroFocusMinutes: 0 })).toThrowError(DomainError);
    expect(() => updateAppSettings(db, { pomodoroShortBreakMinutes: -1 })).toThrowError(DomainError);
    expect(() => updateAppSettings(db, { pomodoroLongBreakMinutes: 1.5 })).toThrowError(DomainError);
    expect(() => updateAppSettings(db, { pomodoroCyclesBeforeLongBreak: 0 })).toThrowError(DomainError);
    expect(() =>
      updateAppSettings(db, { theme: 'sepia' as unknown as 'dark' })
    ).toThrowError(DomainError);
  });

  it('rejects invalid createPlan inputs', () => {
    const db = createDb();

    expect(() => createPlan(db, { name: '' })).toThrowError(DomainError);
    expect(() => createPlan(db, { name: '   ' })).toThrowError(DomainError);
    expect(() => createPlan(db, { name: 'Ok', dailyGoalMinutes: 0 })).toThrowError(DomainError);
    expect(() => createPlan(db, { name: 'Ok', weeklyGoalMinutes: -5 })).toThrowError(DomainError);
    expect(() => createPlan(db, { name: 'Ok', reviewIntervals: [] })).toThrowError(DomainError);
    expect(() => createPlan(db, { name: 'Ok', reviewIntervals: [0] })).toThrowError(DomainError);
  });

  it('persists, preserves, updates, clears, and validates optional examDate on plans', () => {
    const db = createDb();

    const futurePlan = createPlan(db, {
      name: 'Concurso TRF',
      examDate: '2027-05-25'
    });
    expect(futurePlan.examDate).toBe('2027-05-25');
    expect(getPlanById(db, futurePlan.id).examDate).toBe('2027-05-25');
    expect(listPlans(db).find((p) => p.id === futurePlan.id)?.examDate).toBe('2027-05-25');

    // Past exam date is accepted (e.g. historical plan)
    const pastPlan = createPlan(db, {
      name: 'Concurso Passado',
      examDate: '2025-01-15'
    });
    expect(pastPlan.examDate).toBe('2025-01-15');

    // Omitting examDate on updatePlan preserves existing examDate
    const renamed = updatePlan(db, futurePlan.id, { name: 'Concurso TRF 2027' });
    expect(renamed.examDate).toBe('2027-05-25');

    // Updating examDate to a new valid date
    const rescheduled = updatePlan(db, futurePlan.id, { examDate: '2027-06-10' });
    expect(rescheduled.examDate).toBe('2027-06-10');

    // Clearing examDate explicitly to null
    const cleared = updatePlan(db, futurePlan.id, { examDate: null });
    expect(cleared.examDate).toBeNull();

    // Invalid dates fail VALIDATION on both createPlan and updatePlan
    for (const badDate of ['2026-02-30', '2026-13-01', 'invalid', '']) {
      try {
        createPlan(db, { name: 'Inválido', examDate: badDate });
        expect.unreachable(`Expected VALIDATION for createPlan examDate=${badDate}`);
      } catch (err) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe('VALIDATION');
      }

      try {
        updatePlan(db, futurePlan.id, { examDate: badDate });
        expect.unreachable(`Expected VALIDATION for updatePlan examDate=${badDate}`);
      } catch (err) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe('VALIDATION');
      }
    }
  });
});
