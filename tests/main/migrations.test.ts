import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, withTransaction } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { DomainError } from '../../src/main/services/errors';
import type { DatabaseSync } from 'node:sqlite';

const EXPECTED_TABLES = [
  'schema_migrations',
  'app_settings',
  'study_plans',
  'subjects',
  'topics',
  'study_cycles',
  'cycle_items',
  'study_sessions',
  'reviews',
  'mock_exams',
  'mock_exam_scores',
  'active_timer',
  'flashcard_decks',
  'flashcards'
];

describe('SQLite connection and migrations', () => {
  const openDbs: DatabaseSync[] = [];
  const tempDirs: string[] = [];

  function createMigratedDb(): DatabaseSync {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    return db;
  }

  afterEach(() => {
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('is idempotent and creates all 14 tables with foreign_keys enabled', () => {
    const db = openDatabase(':memory:');
    openDbs.push(db);

    runMigrations(db);
    runMigrations(db);

    const fkRow = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(fkRow.foreign_keys).toBe(1);

    const tableRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    const tableNames = tableRows.map((row) => row.name);

    for (const expectedTable of EXPECTED_TABLES) {
      expect(tableNames).toContain(expectedTable);
    }
    expect(tableNames).toHaveLength(14);
  });

  it('creates required performance indexes', () => {
    const db = createMigratedDb();
    const indexRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[];
    const indexNames = indexRows.map((row) => row.name);

    expect(indexNames).toContain('idx_study_sessions_plan_date');
    expect(indexNames).toContain('idx_study_sessions_cycle_subject');
    expect(indexNames).toContain('idx_reviews_plan_status_scheduled');
    expect(indexNames).toContain('idx_mock_exams_plan_date');
    expect(indexNames).toContain('idx_study_sessions_date');
    expect(indexNames).toContain('idx_mock_exams_date');
    expect(indexNames).toContain('idx_study_sessions_plan_subject_topic_date');
    expect(indexNames).toContain('idx_flashcards_deck_order');

    const sessionColumns = (
      db.prepare('PRAGMA table_info(study_sessions)').all() as { name: string }[]
    ).map((col) => col.name);
    expect(sessionColumns).toContain('notes');

    const planColumns = (
      db.prepare('PRAGMA table_info(study_plans)').all() as { name: string }[]
    ).map((col) => col.name);
    expect(planColumns).toContain('exam_date');

    const versions = (
      db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as {
        version: number;
      }[]
    ).map((row) => Number(row.version));
    expect(versions).toEqual([1, 2, 3, 4, 5]);
  });

  it('migrates an existing v2 database to v3 preserving sessions with notes = NULL', () => {
    const db = openDatabase(':memory:');
    openDbs.push(db);

    db.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      INSERT INTO schema_migrations (version, applied_at) VALUES
        (1, '2026-11-29T12:00:00.000Z'),
        (2, '2026-12-01T12:00:00.000Z');

      CREATE TABLE study_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE subjects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE study_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
        subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
        topic_id INTEGER,
        cycle_id INTEGER,
        study_date TEXT NOT NULL,
        duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
        mode TEXT NOT NULL CHECK (mode IN ('stopwatch', 'pomodoro', 'manual')),
        questions_correct INTEGER,
        questions_wrong INTEGER,
        focus_rating INTEGER,
        difficulty_rating INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    db.prepare(
      "INSERT INTO study_plans (name, created_at, updated_at) VALUES ('Concurso', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')"
    ).run();
    db.prepare(
      "INSERT INTO subjects (plan_id, name, color, created_at) VALUES (1, 'Português', '#2563EB', '2026-11-29T12:00:00.000Z')"
    ).run();
    db.prepare(
      `INSERT INTO study_sessions (plan_id, subject_id, study_date, duration_seconds, mode, created_at, updated_at)
       VALUES (1, 1, '2026-12-01', 1800, 'stopwatch', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z')`
    ).run();

    runMigrations(db);
    runMigrations(db);

    const existingRow = db
      .prepare('SELECT id, duration_seconds, notes FROM study_sessions WHERE id = 1')
      .get() as { id: number; duration_seconds: number; notes: string | null };
    expect(existingRow).toEqual({ id: 1, duration_seconds: 1800, notes: null });

    const versions = (
      db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as {
        version: number;
      }[]
    ).map((row) => Number(row.version));
    expect(versions).toEqual([1, 2, 3, 4, 5]);

    const indexNames = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexNames).toContain('idx_study_sessions_plan_subject_topic_date');
  });

  it('migrates an existing v3 database to v4 preserving plans with exam_date = NULL', () => {
    const db = openDatabase(':memory:');
    openDbs.push(db);

    db.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      INSERT INTO schema_migrations (version, applied_at) VALUES
        (1, '2026-11-29T12:00:00.000Z'),
        (2, '2026-12-01T12:00:00.000Z'),
        (3, '2026-12-02T12:00:00.000Z');

      CREATE TABLE study_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        daily_goal_minutes INTEGER NOT NULL DEFAULT 120 CHECK (daily_goal_minutes > 0),
        weekly_goal_minutes INTEGER NOT NULL DEFAULT 840 CHECK (weekly_goal_minutes > 0),
        review_intervals_json TEXT NOT NULL DEFAULT '[1,7,30]',
        is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    db.prepare(
      "INSERT INTO study_plans (name, created_at, updated_at) VALUES ('Concurso TCU', '2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00.000Z')"
    ).run();

    runMigrations(db);
    runMigrations(db);

    const existingPlan = db
      .prepare('SELECT id, name, exam_date FROM study_plans WHERE id = 1')
      .get() as { id: number; name: string; exam_date: string | null };
    expect(existingPlan).toEqual({ id: 1, name: 'Concurso TCU', exam_date: null });

    const versions = (
      db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as {
        version: number;
      }[]
    ).map((row) => Number(row.version));
    expect(versions).toEqual([1, 2, 3, 4, 5]);
  });

  it('migrates an existing v4 database to v5 creating global flashcard tables and index idempotently', () => {
    const db = openDatabase(':memory:');
    openDbs.push(db);

    db.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
      INSERT INTO schema_migrations (version, applied_at) VALUES
        (1, '2026-11-29T12:00:00.000Z'),
        (2, '2026-12-01T12:00:00.000Z'),
        (3, '2026-12-02T12:00:00.000Z'),
        (4, '2026-12-02T15:25:00.000Z');

      CREATE TABLE study_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        exam_date TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    db.prepare(
      "INSERT INTO study_plans (name, exam_date, created_at, updated_at) VALUES ('Concurso RFB', '2027-08-10', '2026-12-02T12:00:00.000Z', '2026-12-02T12:00:00.000Z')"
    ).run();

    runMigrations(db);
    runMigrations(db);

    const existingPlan = db
      .prepare('SELECT id, name, exam_date FROM study_plans WHERE id = 1')
      .get() as { id: number; name: string; exam_date: string | null };
    expect(existingPlan).toEqual({ id: 1, name: 'Concurso RFB', exam_date: '2027-08-10' });

    const versions = (
      db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as {
        version: number;
      }[]
    ).map((row) => Number(row.version));
    expect(versions).toEqual([1, 2, 3, 4, 5]);

    const tableNames = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(tableNames).toContain('flashcard_decks');
    expect(tableNames).toContain('flashcards');

    const indexNames = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
        .all() as { name: string }[]
    ).map((row) => row.name);
    expect(indexNames).toContain('idx_flashcards_deck_order');
  });

  it('enforces NOT NULL constraints and ON DELETE CASCADE from flashcard_decks to flashcards', () => {
    const db = createMigratedDb();

    db.prepare(
      "INSERT INTO flashcard_decks (name, description, created_at, updated_at) VALUES ('Crase', 'Casos obrigatórios e proibidos', '2026-12-04T20:00:00.000Z', '2026-12-04T20:00:00.000Z')"
    ).run();

    db.prepare(
      `INSERT INTO flashcards (deck_id, front, back, sort_order, created_at, updated_at)
       VALUES (1, 'Antes de verbo usa crase?', 'Não.', 0, '2026-12-04T20:00:00.000Z', '2026-12-04T20:00:00.000Z')`
    ).run();
    db.prepare(
      `INSERT INTO flashcards (deck_id, front, back, sort_order, created_at, updated_at)
       VALUES (1, 'Antes de masculino usa crase?', 'Em regra, não.', 1, '2026-12-04T20:01:00.000Z', '2026-12-04T20:01:00.000Z')`
    ).run();

    expect(() =>
      db
        .prepare(
          "INSERT INTO flashcard_decks (name, created_at, updated_at) VALUES (NULL, '2026-12-04T20:00:00.000Z', '2026-12-04T20:00:00.000Z')"
        )
        .run()
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO flashcards (deck_id, front, back, sort_order, created_at, updated_at)
           VALUES (1, NULL, 'Verso', 2, '2026-12-04T20:00:00.000Z', '2026-12-04T20:00:00.000Z')`
        )
        .run()
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO flashcards (deck_id, front, back, sort_order, created_at, updated_at)
           VALUES (999, 'Frente', 'Verso', 0, '2026-12-04T20:00:00.000Z', '2026-12-04T20:00:00.000Z')`
        )
        .run()
    ).toThrow();

    db.prepare('DELETE FROM flashcard_decks WHERE id = 1').run();

    const remaining = db.prepare('SELECT COUNT(*) AS count FROM flashcards').get() as {
      count: number;
    };
    expect(remaining.count).toBe(0);
  });

  it('seeds default app_settings values without overwriting existing settings', () => {
    const db = createMigratedDb();

    const rows = db.prepare('SELECT key, value FROM app_settings').all() as {
      key: string;
      value: string;
    }[];
    const settingsMap = Object.fromEntries(rows.map((r) => [r.key, r.value]));

    expect(settingsMap).toEqual({
      theme: 'system',
      pomodoro_focus_minutes: '25',
      pomodoro_short_break_minutes: '5',
      pomodoro_long_break_minutes: '15',
      pomodoro_cycles_before_long_break: '4'
    });

    db.prepare("UPDATE app_settings SET value = 'dark' WHERE key = 'theme'").run();
    runMigrations(db);

    const updatedTheme = db
      .prepare("SELECT value FROM app_settings WHERE key = 'theme'")
      .get() as { value: string };
    expect(updatedTheme.value).toBe('dark');
  });

  it('enforces CHECK (id = 1) and target_type constraints on active_timer', () => {
    const db = createMigratedDb();
    db.prepare(
      "INSERT INTO study_plans (name, created_at, updated_at) VALUES ('Concurso', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')"
    ).run();

    expect(() =>
      db
        .prepare(
          `INSERT INTO active_timer (id, plan_id, target_type, mode, status, updated_at)
           VALUES (2, 1, 'session', 'stopwatch', 'running', '2026-11-29T12:00:00.000Z')`
        )
        .run()
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO active_timer (id, plan_id, target_type, mode, status, updated_at)
           VALUES (1, 1, 'invalid_target', 'stopwatch', 'running', '2026-11-29T12:00:00.000Z')`
        )
        .run()
    ).toThrow();

    db.prepare(
      `INSERT INTO active_timer (id, plan_id, target_type, mode, status, updated_at)
       VALUES (1, 1, 'mock_exam', 'pomodoro', 'paused', '2026-11-29T12:00:00.000Z')`
    ).run();

    const row = db.prepare('SELECT id, target_type FROM active_timer WHERE id = 1').get() as {
      id: number;
      target_type: string;
    };
    expect(row.id).toBe(1);
    expect(row.target_type).toBe('mock_exam');
  });

  it('enforces CHECK and UNIQUE constraints across study_sessions, mock_exams, and join tables', () => {
    const db = createMigratedDb();
    db.prepare(
      "INSERT INTO study_plans (name, created_at, updated_at) VALUES ('Plano A', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')"
    ).run();
    db.prepare(
      "INSERT INTO subjects (plan_id, name, color, created_at) VALUES (1, 'Português', '#2563eb', '2026-11-29T12:00:00.000Z')"
    ).run();
    db.prepare(
      "INSERT INTO study_cycles (plan_id, cycle_number, status, started_date, started_at) VALUES (1, 1, 'active', '2026-11-29', '2026-11-29T12:00:00.000Z')"
    ).run();

    db.prepare(
      'INSERT INTO cycle_items (cycle_id, subject_id, target_minutes, sort_order) VALUES (1, 1, 120, 0)'
    ).run();
    expect(() =>
      db
        .prepare(
          'INSERT INTO cycle_items (cycle_id, subject_id, target_minutes, sort_order) VALUES (1, 1, 60, 1)'
        )
        .run()
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO study_sessions (plan_id, subject_id, study_date, duration_seconds, mode, focus_rating, created_at, updated_at)
           VALUES (1, 1, '2026-11-29', 1800, 'stopwatch', 6, '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')`
        )
        .run()
    ).toThrow();

    expect(() =>
      db
        .prepare(
          `INSERT INTO mock_exams (plan_id, title, exam_date, duration_seconds, mode, created_at, updated_at)
           VALUES (1, 'Simulado #1', '2026-11-29', 0, 'manual', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')`
        )
        .run()
    ).toThrow();

    db.prepare(
      `INSERT INTO mock_exams (plan_id, title, exam_date, duration_seconds, mode, created_at, updated_at)
       VALUES (1, 'Simulado #1', '2026-11-29', 3600, 'stopwatch', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')`
    ).run();
    db.prepare(
      'INSERT INTO mock_exam_scores (mock_exam_id, subject_id, correct_count, wrong_count) VALUES (1, 1, 10, 2)'
    ).run();
    expect(() =>
      db
        .prepare(
          'INSERT INTO mock_exam_scores (mock_exam_id, subject_id, correct_count, wrong_count) VALUES (1, 1, 5, 1)'
        )
        .run()
    ).toThrow();
  });

  it('applies ON DELETE SET NULL for optional session/topic references and supports transactions', () => {
    const db = createMigratedDb();
    db.prepare(
      "INSERT INTO study_plans (name, created_at, updated_at) VALUES ('Plano A', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')"
    ).run();
    db.prepare(
      "INSERT INTO subjects (plan_id, name, color, created_at) VALUES (1, 'Direito', '#16a34a', '2026-11-29T12:00:00.000Z')"
    ).run();
    db.prepare(
      "INSERT INTO topics (subject_id, title, created_at) VALUES (1, 'Princípios', '2026-11-29T12:00:00.000Z')"
    ).run();
    db.prepare(
      `INSERT INTO study_sessions (plan_id, subject_id, topic_id, study_date, duration_seconds, mode, created_at, updated_at)
       VALUES (1, 1, 1, '2026-11-29', 1800, 'stopwatch', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')`
    ).run();
    db.prepare(
      `INSERT INTO reviews (plan_id, subject_id, topic_id, source_session_id, interval_days, scheduled_for, status, completed_session_id, created_at)
       VALUES (1, 1, 1, 1, 1, '2026-11-30', 'completed', 1, '2026-11-29T12:00:00.000Z')`
    ).run();

    db.prepare('DELETE FROM study_sessions WHERE id = 1').run();
    const reviewAfterSessionDelete = db
      .prepare('SELECT source_session_id, completed_session_id FROM reviews WHERE id = 1')
      .get() as { source_session_id: number | null; completed_session_id: number | null };
    expect(reviewAfterSessionDelete.source_session_id).toBeNull();
    expect(reviewAfterSessionDelete.completed_session_id).toBeNull();

    db.prepare(
      `INSERT INTO study_sessions (plan_id, subject_id, topic_id, study_date, duration_seconds, mode, created_at, updated_at)
       VALUES (1, 1, 1, '2026-11-29', 1200, 'manual', '2026-11-29T12:00:00.000Z', '2026-11-29T12:00:00.000Z')`
    ).run();
    db.prepare('DELETE FROM reviews WHERE id = 1').run();
    db.prepare('DELETE FROM topics WHERE id = 1').run();
    const sessionAfterTopicDelete = db
      .prepare('SELECT topic_id FROM study_sessions WHERE id = 2')
      .get() as { topic_id: number | null };
    expect(sessionAfterTopicDelete.topic_id).toBeNull();

    expect(() =>
      withTransaction(db, () => {
        db.prepare(
          "INSERT INTO topics (subject_id, title, created_at) VALUES (1, 'Rollback Topic', '2026-11-29T12:00:00.000Z')"
        ).run();
        throw new Error('forced rollback');
      })
    ).toThrow('forced rollback');

    const topicsCount = db.prepare('SELECT COUNT(*) AS count FROM topics').get() as { count: number };
    expect(topicsCount.count).toBe(0);
  });

  it('enables WAL on file-backed databases, skips WAL on :memory:, and constructs DomainError', () => {
    const memDb = createMigratedDb();
    const memMode = memDb.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(memMode.journal_mode).toBe('memory');

    const dir = mkdtempSync(join(tmpdir(), 'monitor-de-estudos-test-'));
    tempDirs.push(dir);
    const fileDb = openDatabase(join(dir, 'nested', 'db-dir', 'test.db'));
    openDbs.push(fileDb);
    runMigrations(fileDb);
    const fileMode = fileDb.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(fileMode.journal_mode).toBe('wal');

    const err = new DomainError('SUBJECT_HAS_HISTORY', 'Matéria possui histórico');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('DomainError');
    expect(err.code).toBe('SUBJECT_HAS_HISTORY');
    expect(err.message).toBe('Matéria possui histórico');
  });
});
