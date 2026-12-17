import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateFlashcardDeckInput,
  CreateFlashcardInput,
  Flashcard,
  FlashcardDeckWithCount,
  UpdateFlashcardDeckInput,
  UpdateFlashcardInput
} from '@shared/types';
import { withTransaction } from '../db/connection';
import { DomainError } from './errors';
import { isPositiveInt, requireRequiredText } from './service-helpers';

const DECK_NAME_MAX_LENGTH = 120;
const DECK_DESCRIPTION_MAX_LENGTH = 300;
const CARD_TEXT_MAX_LENGTH = 2000;

interface FlashcardDeckRow {
  id: number;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
  card_count: number;
}

interface FlashcardRow {
  id: number;
  deck_id: number;
  front: string;
  back: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

const DECK_WITH_COUNT_SELECT = `
  SELECT
    d.id,
    d.name,
    d.description,
    d.created_at,
    d.updated_at,
    COALESCE(c.card_count, 0) AS card_count
  FROM flashcard_decks d
  LEFT JOIN (
    SELECT deck_id, COUNT(*) AS card_count
    FROM flashcards
    GROUP BY deck_id
  ) c ON c.deck_id = d.id
`;

function mapDeckRow(row: FlashcardDeckRow): FlashcardDeckWithCount {
  return {
    id: Number(row.id),
    name: String(row.name),
    description: row.description === null ? null : String(row.description),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    cardCount: Number(row.card_count)
  };
}

function mapCardRow(row: FlashcardRow): Flashcard {
  return {
    id: Number(row.id),
    deckId: Number(row.deck_id),
    front: String(row.front),
    back: String(row.back),
    sortOrder: Number(row.sort_order),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at)
  };
}

function normalizeDeckName(value: unknown): string {
  const trimmed = requireRequiredText(value, 'Nome do tema');
  if (trimmed.length > DECK_NAME_MAX_LENGTH) {
    throw new DomainError(
      'VALIDATION',
      `Nome do tema deve ter no máximo ${DECK_NAME_MAX_LENGTH} caracteres.`
    );
  }
  return trimmed;
}

function normalizeDeckDescription(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new DomainError('VALIDATION', 'Descrição do tema deve ser texto.');
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > DECK_DESCRIPTION_MAX_LENGTH) {
    throw new DomainError(
      'VALIDATION',
      `Descrição do tema deve ter no máximo ${DECK_DESCRIPTION_MAX_LENGTH} caracteres.`
    );
  }
  return trimmed;
}

function normalizeCardText(value: unknown, label: string): string {
  const trimmed = requireRequiredText(value, label);
  if (trimmed.length > CARD_TEXT_MAX_LENGTH) {
    throw new DomainError(
      'VALIDATION',
      `${label} deve ter no máximo ${CARD_TEXT_MAX_LENGTH} caracteres.`
    );
  }
  return trimmed;
}

function requireDeckById(db: DatabaseSync, deckId: number): FlashcardDeckWithCount {
  if (!isPositiveInt(deckId)) {
    throw new DomainError('NOT_FOUND', `Tema de flashcards ${String(deckId)} não encontrado.`);
  }
  const row = db
    .prepare(`${DECK_WITH_COUNT_SELECT} WHERE d.id = ?`)
    .get(deckId) as unknown as FlashcardDeckRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Tema de flashcards ${deckId} não encontrado.`);
  }
  return mapDeckRow(row);
}

function requireCardById(db: DatabaseSync, cardId: number): Flashcard {
  if (!isPositiveInt(cardId)) {
    throw new DomainError('NOT_FOUND', `Flashcard ${String(cardId)} não encontrado.`);
  }
  const row = db
    .prepare(
      'SELECT id, deck_id, front, back, sort_order, created_at, updated_at FROM flashcards WHERE id = ?'
    )
    .get(cardId) as unknown as FlashcardRow | undefined;

  if (!row) {
    throw new DomainError('NOT_FOUND', `Flashcard ${cardId} não encontrado.`);
  }
  return mapCardRow(row);
}

export function listFlashcardDecks(db: DatabaseSync): FlashcardDeckWithCount[] {
  const rows = db
    .prepare(`${DECK_WITH_COUNT_SELECT} ORDER BY d.updated_at DESC, d.id DESC`)
    .all() as unknown as FlashcardDeckRow[];

  return rows.map(mapDeckRow);
}

export function createFlashcardDeck(
  db: DatabaseSync,
  input: CreateFlashcardDeckInput
): FlashcardDeckWithCount {
  const name = normalizeDeckName(input.name);
  const description = normalizeDeckDescription(input.description);
  const now = new Date().toISOString();

  const result = db
    .prepare(
      'INSERT INTO flashcard_decks (name, description, created_at, updated_at) VALUES (?, ?, ?, ?)'
    )
    .run(name, description, now, now);

  return requireDeckById(db, Number(result.lastInsertRowid));
}

export function updateFlashcardDeck(
  db: DatabaseSync,
  deckId: number,
  patch: UpdateFlashcardDeckInput
): FlashcardDeckWithCount {
  const existing = requireDeckById(db, deckId);

  const hasName = patch.name !== undefined;
  const hasDescription = patch.description !== undefined;
  if (!hasName && !hasDescription) {
    return existing;
  }

  const nextName = hasName ? normalizeDeckName(patch.name) : existing.name;
  const nextDescription = hasDescription
    ? normalizeDeckDescription(patch.description)
    : existing.description;
  const now = new Date().toISOString();

  db.prepare(
    'UPDATE flashcard_decks SET name = ?, description = ?, updated_at = ? WHERE id = ?'
  ).run(nextName, nextDescription, now, deckId);

  return requireDeckById(db, deckId);
}

export function deleteFlashcardDeck(db: DatabaseSync, deckId: number): void {
  requireDeckById(db, deckId);
  db.prepare('DELETE FROM flashcard_decks WHERE id = ?').run(deckId);
}

export function listFlashcards(db: DatabaseSync, deckId: number): Flashcard[] {
  requireDeckById(db, deckId);
  const rows = db
    .prepare(
      `SELECT id, deck_id, front, back, sort_order, created_at, updated_at
       FROM flashcards
       WHERE deck_id = ?
       ORDER BY sort_order ASC, id ASC`
    )
    .all(deckId) as unknown as FlashcardRow[];

  return rows.map(mapCardRow);
}

export function createFlashcard(db: DatabaseSync, input: CreateFlashcardInput): Flashcard {
  const deck = requireDeckById(db, input.deckId);
  const front = normalizeCardText(input.front, 'Frente do cartão');
  const back = normalizeCardText(input.back, 'Verso do cartão');
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    const orderRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM flashcards WHERE deck_id = ?')
      .get(deck.id) as { next_order: number };
    const nextOrder = Number(orderRow.next_order);

    const result = db
      .prepare(
        `INSERT INTO flashcards (deck_id, front, back, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(deck.id, front, back, nextOrder, now, now);

    db.prepare('UPDATE flashcard_decks SET updated_at = ? WHERE id = ?').run(now, deck.id);

    return requireCardById(db, Number(result.lastInsertRowid));
  });
}

export function updateFlashcard(
  db: DatabaseSync,
  cardId: number,
  patch: UpdateFlashcardInput
): Flashcard {
  const existing = requireCardById(db, cardId);

  const hasFront = patch.front !== undefined;
  const hasBack = patch.back !== undefined;
  if (!hasFront && !hasBack) {
    return existing;
  }

  const nextFront = hasFront ? normalizeCardText(patch.front, 'Frente do cartão') : existing.front;
  const nextBack = hasBack ? normalizeCardText(patch.back, 'Verso do cartão') : existing.back;
  const now = new Date().toISOString();

  return withTransaction(db, () => {
    db.prepare('UPDATE flashcards SET front = ?, back = ?, updated_at = ? WHERE id = ?').run(
      nextFront,
      nextBack,
      now,
      cardId
    );
    db.prepare('UPDATE flashcard_decks SET updated_at = ? WHERE id = ?').run(now, existing.deckId);
    return requireCardById(db, cardId);
  });
}

export function deleteFlashcard(db: DatabaseSync, cardId: number): void {
  const existing = requireCardById(db, cardId);
  const now = new Date().toISOString();

  withTransaction(db, () => {
    db.prepare('DELETE FROM flashcards WHERE id = ?').run(cardId);
    db.prepare('UPDATE flashcard_decks SET updated_at = ? WHERE id = ?').run(now, existing.deckId);
  });
}
