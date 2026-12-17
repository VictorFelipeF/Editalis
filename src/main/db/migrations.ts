import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from './connection';

interface Migration {
  version: number;
  up(db: DatabaseSync): void;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up(db: DatabaseSync): void {
      db.exec(`
        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        INSERT OR IGNORE INTO app_settings (key, value) VALUES
          ('theme', 'system'),
          ('pomodoro_focus_minutes', '25'),
          ('pomodoro_short_break_minutes', '5'),
          ('pomodoro_long_break_minutes', '15'),
          ('pomodoro_cycles_before_long_break', '4');

        CREATE TABLE IF NOT EXISTS study_plans (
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

        CREATE TABLE IF NOT EXISTS subjects (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          color TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS topics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
          completed_at TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS study_cycles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
          cycle_number INTEGER NOT NULL CHECK (cycle_number > 0),
          status TEXT NOT NULL CHECK (status IN ('active', 'completed')),
          started_date TEXT NOT NULL,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          UNIQUE (plan_id, cycle_number)
        );

        CREATE TABLE IF NOT EXISTS cycle_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cycle_id INTEGER NOT NULL REFERENCES study_cycles(id) ON DELETE CASCADE,
          subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
          target_minutes INTEGER NOT NULL CHECK (target_minutes > 0),
          sort_order INTEGER NOT NULL DEFAULT 0,
          UNIQUE (cycle_id, subject_id)
        );

        CREATE TABLE IF NOT EXISTS study_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
          subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
          topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
          cycle_id INTEGER REFERENCES study_cycles(id) ON DELETE SET NULL,
          study_date TEXT NOT NULL,
          duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
          mode TEXT NOT NULL CHECK (mode IN ('stopwatch', 'pomodoro', 'manual')),
          questions_correct INTEGER CHECK (questions_correct IS NULL OR questions_correct >= 0),
          questions_wrong INTEGER CHECK (questions_wrong IS NULL OR questions_wrong >= 0),
          focus_rating INTEGER CHECK (focus_rating IS NULL OR focus_rating BETWEEN 1 AND 5),
          difficulty_rating INTEGER CHECK (difficulty_rating IS NULL OR difficulty_rating BETWEEN 1 AND 5),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS reviews (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
          subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
          topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
          source_session_id INTEGER REFERENCES study_sessions(id) ON DELETE SET NULL,
          interval_days INTEGER NOT NULL CHECK (interval_days > 0),
          scheduled_for TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'skipped')),
          completed_at TEXT,
          completed_session_id INTEGER REFERENCES study_sessions(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mock_exams (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          exam_date TEXT NOT NULL,
          duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0),
          mode TEXT NOT NULL CHECK (mode IN ('stopwatch', 'pomodoro', 'manual')),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS mock_exam_scores (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          mock_exam_id INTEGER NOT NULL REFERENCES mock_exams(id) ON DELETE CASCADE,
          subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
          correct_count INTEGER NOT NULL CHECK (correct_count >= 0),
          wrong_count INTEGER NOT NULL CHECK (wrong_count >= 0),
          UNIQUE (mock_exam_id, subject_id)
        );

        CREATE TABLE IF NOT EXISTS active_timer (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          plan_id INTEGER NOT NULL REFERENCES study_plans(id) ON DELETE CASCADE,
          target_type TEXT NOT NULL CHECK (target_type IN ('session', 'mock_exam')),
          subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
          topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
          review_id INTEGER REFERENCES reviews(id) ON DELETE SET NULL,
          mode TEXT NOT NULL CHECK (mode IN ('stopwatch', 'pomodoro')),
          status TEXT NOT NULL CHECK (status IN ('running', 'paused')),
          accumulated_seconds INTEGER NOT NULL DEFAULT 0 CHECK (accumulated_seconds >= 0),
          started_at TEXT,
          pomodoro_phase TEXT NOT NULL DEFAULT 'focus' CHECK (pomodoro_phase IN ('focus', 'short_break', 'long_break')),
          pomodoro_phase_elapsed_seconds INTEGER NOT NULL DEFAULT 0 CHECK (pomodoro_phase_elapsed_seconds >= 0),
          pomodoro_completed_blocks INTEGER NOT NULL DEFAULT 0 CHECK (pomodoro_completed_blocks >= 0),
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_study_sessions_plan_date
          ON study_sessions (plan_id, study_date);

        CREATE INDEX IF NOT EXISTS idx_study_sessions_cycle_subject
          ON study_sessions (cycle_id, subject_id);

        CREATE INDEX IF NOT EXISTS idx_reviews_plan_status_scheduled
          ON reviews (plan_id, status, scheduled_for);

        CREATE INDEX IF NOT EXISTS idx_mock_exams_plan_date
          ON mock_exams (plan_id, exam_date);
      `);
    }
  },
  {
    version: 2,
    up(db: DatabaseSync): void {
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_study_sessions_date
          ON study_sessions (study_date);

        CREATE INDEX IF NOT EXISTS idx_mock_exams_date
          ON mock_exams (exam_date);
      `);
    }
  },
  {
    version: 3,
    up(db: DatabaseSync): void {
      const columns = db.prepare('PRAGMA table_info(study_sessions)').all() as { name: string }[];
      const hasNotesColumn = columns.some((col) => col.name === 'notes');
      if (!hasNotesColumn) {
        db.exec('ALTER TABLE study_sessions ADD COLUMN notes TEXT;');
      }

      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_study_sessions_plan_subject_topic_date
          ON study_sessions (plan_id, subject_id, topic_id, study_date DESC, id DESC);
      `);
    }
  },
  {
    version: 4,
    up(db: DatabaseSync): void {
      const columns = db.prepare('PRAGMA table_info(study_plans)').all() as { name: string }[];
      const hasExamDateColumn = columns.some((col) => col.name === 'exam_date');
      if (!hasExamDateColumn) {
        db.exec('ALTER TABLE study_plans ADD COLUMN exam_date TEXT;');
      }
    }
  },
  {
    version: 5,
    up(db: DatabaseSync): void {
      db.exec(`
        CREATE TABLE IF NOT EXISTS flashcard_decks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          description TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS flashcards (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          deck_id INTEGER NOT NULL REFERENCES flashcard_decks(id) ON DELETE CASCADE,
          front TEXT NOT NULL,
          back TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_flashcards_deck_order
          ON flashcards (deck_id, sort_order ASC, id ASC);
      `);
    }
  }
];

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as {
    version: number;
  }[];
  const appliedVersions = new Set(appliedRows.map((row) => Number(row.version)));

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    withTransaction(db, () => {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        new Date().toISOString()
      );
    });
  }
}
