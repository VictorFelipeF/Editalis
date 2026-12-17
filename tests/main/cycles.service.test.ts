import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import {
  completeAndStartNextCycle,
  getActiveCycle,
  listCycleHistory,
  saveCycleItems
} from '../../src/main/services/cycles.service';
import { DomainError } from '../../src/main/services/errors';
import { createPlan } from '../../src/main/services/plans.service';
import { archiveSubject, createSubject, unarchiveSubject } from '../../src/main/services/syllabus.service';

describe('cycles.service', () => {
  const openDbs: DatabaseSync[] = [];

  function createDb(): DatabaseSync {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    return db;
  }

  function insertSession(
    db: DatabaseSync,
    params: {
      planId: number;
      subjectId: number;
      cycleId: number | null;
      studyDate: string;
      durationSeconds: number;
    }
  ): void {
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO study_sessions (
        plan_id,
        subject_id,
        topic_id,
        cycle_id,
        study_date,
        duration_seconds,
        mode,
        questions_correct,
        questions_wrong,
        focus_rating,
        difficulty_rating,
        created_at,
        updated_at
      ) VALUES (?, ?, NULL, ?, ?, ?, 'stopwatch', NULL, NULL, NULL, NULL, ?, ?)`
    ).run(
      params.planId,
      params.subjectId,
      params.cycleId,
      params.studyDate,
      params.durationSeconds,
      now,
      now
    );
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('returns null when no active cycle exists and throws NOT_FOUND for missing plan', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso TRF' });

    expect(getActiveCycle(db, plan.id)).toBeNull();
    expect(listCycleHistory(db, plan.id)).toEqual([]);

    expect(() => getActiveCycle(db, 9999)).toThrowError(DomainError);
    try {
      getActiveCycle(db, 9999);
    } catch (error) {
      expect((error as DomainError).code).toBe('NOT_FOUND');
    }
  });

  it('creates Cycle #1 via saveCycleItems, aggregates cycle_id sessions, and computes surplus when studied > target', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'Concurso PF' });
    const math = createSubject(db, { planId: plan.id, name: 'Raciocínio Lógico', color: '#2563EB' });
    const law = createSubject(db, { planId: plan.id, name: 'Direito Penal', color: '#DC2626' });

    const created = saveCycleItems(
      db,
      plan.id,
      [
        { subjectId: math.id, targetMinutes: 180 },
        { subjectId: law.id, targetMinutes: 120 }
      ],
      '2026-11-29'
    );

    expect(Object.getPrototypeOf(created)).toBe(Object.prototype);
    expect(created).toMatchObject({
      planId: plan.id,
      cycleNumber: 1,
      startedDate: '2026-11-29',
      totalTargetMinutes: 300,
      totalStudiedSeconds: 0,
      overallPercent: 0,
      isComplete: false
    });
    expect(created.items).toHaveLength(2);
    expect(Object.getPrototypeOf(created.items[0])).toBe(Object.prototype);

    // Session not linked to cycle should be ignored
    insertSession(db, {
      planId: plan.id,
      subjectId: math.id,
      cycleId: null,
      studyDate: '2026-11-29',
      durationSeconds: 3600
    });

    // Overflow on math: 12000s vs 180m (10800s) -> surplus 1200s, capped 100%
    insertSession(db, {
      planId: plan.id,
      subjectId: math.id,
      cycleId: created.id,
      studyDate: '2026-11-29',
      durationSeconds: 7000
    });
    insertSession(db, {
      planId: plan.id,
      subjectId: math.id,
      cycleId: created.id,
      studyDate: '2026-11-29',
      durationSeconds: 5000
    });

    const partial = getActiveCycle(db, plan.id)!;
    expect(partial.items[0]).toEqual({
      subjectId: math.id,
      subjectName: 'Raciocínio Lógico',
      subjectColor: '#2563EB',
      targetMinutes: 180,
      studiedSeconds: 12000,
      progressPercent: 100,
      surplusSeconds: 1200,
      isMet: true
    });
    expect(partial.items[1]).toEqual({
      subjectId: law.id,
      subjectName: 'Direito Penal',
      subjectColor: '#DC2626',
      targetMinutes: 120,
      studiedSeconds: 0,
      progressPercent: 0,
      surplusSeconds: 0,
      isMet: false
    });
    // Capped overallPercent: 10800 / (300 * 60 = 18000) = 60% (not 12000/18000 = 66.7%)
    expect(partial.totalStudiedSeconds).toBe(12000);
    expect(partial.overallPercent).toBe(60);
    expect(partial.isComplete).toBe(false);

    // Meet law target (7200s) -> cycle becomes complete
    insertSession(db, {
      planId: plan.id,
      subjectId: law.id,
      cycleId: created.id,
      studyDate: '2026-11-29',
      durationSeconds: 7200
    });

    const completed = getActiveCycle(db, plan.id)!;
    expect(completed.items[1].isMet).toBe(true);
    expect(completed.items[1].progressPercent).toBe(100);
    expect(completed.items[1].surplusSeconds).toBe(0);
    expect(completed.overallPercent).toBe(100);
    expect(completed.isComplete).toBe(true);
  });

  it('excludes archived subjects from active cycle and preserves their cycle_item across saveCycleItems and unarchive', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'ENEM' });
    const bio = createSubject(db, { planId: plan.id, name: 'Biologia' });
    const chem = createSubject(db, { planId: plan.id, name: 'Química' });
    const phys = createSubject(db, { planId: plan.id, name: 'Física' });

    const cycle = saveCycleItems(
      db,
      plan.id,
      [
        { subjectId: bio.id, targetMinutes: 60 },
        { subjectId: chem.id, targetMinutes: 120 }
      ],
      '2026-11-29'
    );

    // Finish bio completely, partially study chem
    insertSession(db, {
      planId: plan.id,
      subjectId: bio.id,
      cycleId: cycle.id,
      studyDate: '2026-11-29',
      durationSeconds: 3600
    });
    insertSession(db, {
      planId: plan.id,
      subjectId: chem.id,
      cycleId: cycle.id,
      studyDate: '2026-11-29',
      durationSeconds: 1800
    });

    expect(getActiveCycle(db, plan.id)?.isComplete).toBe(false);

    // Archive unfinished chem -> excluded immediately and cycle becomes complete
    archiveSubject(db, chem.id);
    const afterArchive = getActiveCycle(db, plan.id)!;
    expect(afterArchive.items.map((item) => item.subjectId)).toEqual([bio.id]);
    expect(afterArchive.totalTargetMinutes).toBe(60);
    expect(afterArchive.totalStudiedSeconds).toBe(3600);
    expect(afterArchive.overallPercent).toBe(100);
    expect(afterArchive.isComplete).toBe(true);

    // Update active cycle items with bio + phys while chem is archived -> chem's cycle_item stays intact
    saveCycleItems(
      db,
      plan.id,
      [
        { subjectId: bio.id, targetMinutes: 90 },
        { subjectId: phys.id, targetMinutes: 60 }
      ],
      '2026-11-29'
    );

    // Unarchive chem -> restores its cycle_item (120m) and its 1800s progress
    unarchiveSubject(db, chem.id);
    const afterUnarchive = getActiveCycle(db, plan.id)!;
    expect(afterUnarchive.items.map((item) => item.subjectId)).toContain(chem.id);
    const chemItem = afterUnarchive.items.find((item) => item.subjectId === chem.id)!;
    expect(chemItem.targetMinutes).toBe(120);
    expect(chemItem.studiedSeconds).toBe(1800);
    expect(chemItem.progressPercent).toBe(25);
    expect(chemItem.isMet).toBe(false);
    expect(afterUnarchive.isComplete).toBe(false);

    // If all subjects in active cycle are archived, overallPercent = 0 and isComplete = false
    archiveSubject(db, bio.id);
    archiveSubject(db, phys.id);
    archiveSubject(db, chem.id);
    const allArchived = getActiveCycle(db, plan.id)!;
    expect(allArchived.items).toEqual([]);
    expect(allArchived.totalTargetMinutes).toBe(0);
    expect(allArchived.totalStudiedSeconds).toBe(0);
    expect(allArchived.overallPercent).toBe(0);
    expect(allArchived.isComplete).toBe(false);
  });

  it('rolls over cycles via completeAndStartNextCycle and preserves completed cycle history with archived flag', () => {
    const db = createDb();
    const plan = createPlan(db, { name: 'OAB' });
    const constLaw = createSubject(db, { planId: plan.id, name: 'Constitucional', color: '#2563EB' });
    const adminLaw = createSubject(db, { planId: plan.id, name: 'Administrativo', color: '#16A34A' });
    const taxLaw = createSubject(db, { planId: plan.id, name: 'Tributário', color: '#D97706' });

    const cycle1 = saveCycleItems(
      db,
      plan.id,
      [
        { subjectId: constLaw.id, targetMinutes: 120 },
        { subjectId: adminLaw.id, targetMinutes: 90 },
        { subjectId: taxLaw.id, targetMinutes: 60 }
      ],
      '2026-11-20'
    );

    insertSession(db, {
      planId: plan.id,
      subjectId: constLaw.id,
      cycleId: cycle1.id,
      studyDate: '2026-11-21',
      durationSeconds: 7800 // 130m (10m surplus)
    });
    insertSession(db, {
      planId: plan.id,
      subjectId: adminLaw.id,
      cycleId: cycle1.id,
      studyDate: '2026-11-22',
      durationSeconds: 5400 // 90m
    });
    insertSession(db, {
      planId: plan.id,
      subjectId: taxLaw.id,
      cycleId: cycle1.id,
      studyDate: '2026-11-22',
      durationSeconds: 1800 // 30m before archiving
    });

    // Archive taxLaw before rollover: should NOT be copied to Cycle #2, but SHOULD stay in Cycle #1 history
    archiveSubject(db, taxLaw.id);

    const cycle2 = completeAndStartNextCycle(db, plan.id, '2026-11-25');
    expect(cycle2.id).not.toBe(cycle1.id);
    expect(cycle2.cycleNumber).toBe(2);
    expect(cycle2.startedDate).toBe('2026-11-25');
    expect(cycle2.totalTargetMinutes).toBe(210);
    expect(cycle2.totalStudiedSeconds).toBe(0);
    expect(cycle2.overallPercent).toBe(0);
    expect(cycle2.isComplete).toBe(false);
    expect(cycle2.items).toEqual([
      {
        subjectId: constLaw.id,
        subjectName: 'Constitucional',
        subjectColor: '#2563EB',
        targetMinutes: 120,
        studiedSeconds: 0,
        progressPercent: 0,
        surplusSeconds: 0,
        isMet: false
      },
      {
        subjectId: adminLaw.id,
        subjectName: 'Administrativo',
        subjectColor: '#16A34A',
        targetMinutes: 90,
        studiedSeconds: 0,
        progressPercent: 0,
        surplusSeconds: 0,
        isMet: false
      }
    ]);

    // Log session in cycle 2 and complete it too to verify DESC ordering
    insertSession(db, {
      planId: plan.id,
      subjectId: constLaw.id,
      cycleId: cycle2.id,
      studyDate: '2026-11-26',
      durationSeconds: 7200
    });
    const cycle3 = completeAndStartNextCycle(db, plan.id, '2026-11-29');
    expect(cycle3.cycleNumber).toBe(3);

    const history = listCycleHistory(db, plan.id);
    expect(history).toHaveLength(2);
    expect(history.map((entry) => entry.cycleNumber)).toEqual([2, 1]);
    expect(Object.getPrototypeOf(history[0])).toBe(Object.prototype);
    expect(Object.getPrototypeOf(history[0].items[0])).toBe(Object.prototype);

    const hist1 = history[1];
    expect(hist1.startedDate).toBe('2026-11-20');
    expect(hist1.completedAt).toBeTruthy();
    expect(hist1.totalTargetMinutes).toBe(270);
    expect(hist1.totalStudiedSeconds).toBe(15000);
    expect(hist1.items).toEqual([
      {
        subjectId: constLaw.id,
        subjectName: 'Constitucional',
        subjectColor: '#2563EB',
        isArchived: false,
        targetMinutes: 120,
        studiedSeconds: 7800,
        progressPercent: 100,
        surplusSeconds: 600
      },
      {
        subjectId: adminLaw.id,
        subjectName: 'Administrativo',
        subjectColor: '#16A34A',
        isArchived: false,
        targetMinutes: 90,
        studiedSeconds: 5400,
        progressPercent: 100,
        surplusSeconds: 0
      },
      {
        subjectId: taxLaw.id,
        subjectName: 'Tributário',
        subjectColor: '#D97706',
        isArchived: true,
        targetMinutes: 60,
        studiedSeconds: 1800,
        progressPercent: 50,
        surplusSeconds: 0
      }
    ]);
  });

  it('validates saveCycleItems inputs and completeAndStartNextCycle edge cases', () => {
    const db = createDb();
    const planA = createPlan(db, { name: 'Plano A' });
    const planB = createPlan(db, { name: 'Plano B' });
    const subA = createSubject(db, { planId: planA.id, name: 'Matéria A' });
    const subB = createSubject(db, { planId: planB.id, name: 'Matéria B' });
    const archivedA = createSubject(db, { planId: planA.id, name: 'Arquivada A' });
    archiveSubject(db, archivedA.id);

    // completeAndStartNextCycle with no active cycle -> NOT_FOUND
    expect(() => completeAndStartNextCycle(db, planA.id)).toThrowError(DomainError);

    // Empty items -> VALIDATION
    expect(() => saveCycleItems(db, planA.id, [])).toThrowError(DomainError);

    // Duplicate subjectId -> VALIDATION
    expect(() =>
      saveCycleItems(db, planA.id, [
        { subjectId: subA.id, targetMinutes: 60 },
        { subjectId: subA.id, targetMinutes: 30 }
      ])
    ).toThrowError(DomainError);

    // Invalid targetMinutes -> VALIDATION
    expect(() =>
      saveCycleItems(db, planA.id, [{ subjectId: subA.id, targetMinutes: 0 }])
    ).toThrowError(DomainError);
    expect(() =>
      saveCycleItems(db, planA.id, [{ subjectId: subA.id, targetMinutes: 15.5 }])
    ).toThrowError(DomainError);

    // Missing subject -> NOT_FOUND
    expect(() =>
      saveCycleItems(db, planA.id, [{ subjectId: 99999, targetMinutes: 60 }])
    ).toThrowError(DomainError);

    // Foreign plan subject -> VALIDATION
    expect(() =>
      saveCycleItems(db, planA.id, [{ subjectId: subB.id, targetMinutes: 60 }])
    ).toThrowError(DomainError);

    // Archived subject -> VALIDATION
    expect(() =>
      saveCycleItems(db, planA.id, [{ subjectId: archivedA.id, targetMinutes: 60 }])
    ).toThrowError(DomainError);

    // Invalid todayDate -> VALIDATION
    expect(() =>
      saveCycleItems(db, planA.id, [{ subjectId: subA.id, targetMinutes: 60 }], '2026-02-30')
    ).toThrowError(DomainError);

    // completeAndStartNextCycle when all active cycle items were archived -> VALIDATION
    saveCycleItems(db, planA.id, [{ subjectId: subA.id, targetMinutes: 60 }], '2026-11-29');
    archiveSubject(db, subA.id);
    try {
      completeAndStartNextCycle(db, planA.id, '2026-11-29');
      expect.unreachable('Expected VALIDATION error when 0 active items remain');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as DomainError).code).toBe('VALIDATION');
    }
  });
});
