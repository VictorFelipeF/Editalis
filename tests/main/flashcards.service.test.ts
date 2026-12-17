import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/main/db/connection';
import { runMigrations } from '../../src/main/db/migrations';
import { DomainError } from '../../src/main/services/errors';
import {
  createFlashcard,
  createFlashcardDeck,
  deleteFlashcard,
  deleteFlashcardDeck,
  listFlashcardDecks,
  listFlashcards,
  updateFlashcard,
  updateFlashcardDeck
} from '../../src/main/services/flashcards.service';

describe('flashcards.service', () => {
  const openDbs: DatabaseSync[] = [];

  function createDb(): DatabaseSync {
    const db = openDatabase(':memory:');
    openDbs.push(db);
    runMigrations(db);
    return db;
  }

  afterEach(() => {
    vi.useRealTimers();
    while (openDbs.length > 0) {
      openDbs.pop()?.close();
    }
  });

  it('creates, lists with cardCount, updates, and deletes decks globally without any study plan', () => {
    vi.useFakeTimers();
    const db = createDb();

    const planCount = db.prepare('SELECT COUNT(*) AS count FROM study_plans').get() as {
      count: number;
    };
    expect(planCount.count).toBe(0);

    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
    const firstDeck = createFlashcardDeck(db, {
      name: '  Crase  ',
      description: '   '
    });
    expect(firstDeck).toMatchObject({
      name: 'Crase',
      description: null,
      cardCount: 0,
      createdAt: '2026-12-04T10:00:00.000Z',
      updatedAt: '2026-12-04T10:00:00.000Z'
    });

    vi.setSystemTime(new Date('2026-12-04T10:05:00.000Z'));
    // Duplicate deck names are explicitly allowed
    const secondDeck = createFlashcardDeck(db, {
      name: 'Crase',
      description: '  Casos facultativos e proibidos  '
    });
    expect(secondDeck.name).toBe('Crase');
    expect(secondDeck.description).toBe('Casos facultativos e proibidos');
    expect(secondDeck.cardCount).toBe(0);

    // Ordered by updated_at DESC, id DESC
    const listed = listFlashcardDecks(db);
    expect(listed.map((deck) => deck.id)).toEqual([secondDeck.id, firstDeck.id]);

    vi.setSystemTime(new Date('2026-12-04T10:10:00.000Z'));
    const updatedFirst = updateFlashcardDeck(db, firstDeck.id, {
      name: 'Crase — Revisão Geral',
      description: 'Regras essenciais'
    });
    expect(updatedFirst.name).toBe('Crase — Revisão Geral');
    expect(updatedFirst.description).toBe('Regras essenciais');
    expect(updatedFirst.updatedAt).toBe('2026-12-04T10:10:00.000Z');

    // Recently updated deck moves to top
    expect(listFlashcardDecks(db).map((deck) => deck.id)).toEqual([firstDeck.id, secondDeck.id]);

    // Clearing description with blank string normalizes back to null
    vi.setSystemTime(new Date('2026-12-04T10:12:00.000Z'));
    const clearedDesc = updateFlashcardDeck(db, firstDeck.id, { description: '   ' });
    expect(clearedDesc.description).toBeNull();

    // Add a card to firstDeck then delete deck — cascade removes cards
    createFlashcard(db, {
      deckId: firstDeck.id,
      front: 'Crase antes de verbo?',
      back: 'Nunca.'
    });
    expect(listFlashcardDecks(db).find((d) => d.id === firstDeck.id)?.cardCount).toBe(1);

    deleteFlashcardDeck(db, firstDeck.id);
    expect(listFlashcardDecks(db).map((deck) => deck.id)).toEqual([secondDeck.id]);

    const orphanCards = db.prepare('SELECT COUNT(*) AS count FROM flashcards').get() as {
      count: number;
    };
    expect(orphanCards.count).toBe(0);
  });

  it('creates, lists in deterministic sort_order, updates, and deletes cards while preserving multiline text and bumping deck updated_at', () => {
    vi.useFakeTimers();
    const db = createDb();

    vi.setSystemTime(new Date('2026-12-04T10:00:00.000Z'));
    const deckA = createFlashcardDeck(db, { name: 'Crase' });

    vi.setSystemTime(new Date('2026-12-04T10:01:00.000Z'));
    const deckB = createFlashcardDeck(db, { name: 'Regência Verbal' });

    // deckB is newer initially
    expect(listFlashcardDecks(db).map((d) => d.id)).toEqual([deckB.id, deckA.id]);

    // Create 3 cards in deckA — preserves internal blank lines, trims outer whitespace, bumps deckA.updatedAt
    vi.setSystemTime(new Date('2026-12-04T10:02:00.000Z'));
    const card1 = createFlashcard(db, {
      deckId: deckA.id,
      front: '  Linha 1\n\nLinha 2  ',
      back: '\nResposta A\n\nDetalhe B\n'
    });
    expect(card1.front).toBe('Linha 1\n\nLinha 2');
    expect(card1.back).toBe('Resposta A\n\nDetalhe B');
    expect(card1.sortOrder).toBe(0);

    // deckA now jumped ahead of deckB
    let decksNow = listFlashcardDecks(db);
    expect(decksNow[0].id).toBe(deckA.id);
    expect(decksNow[0].updatedAt).toBe('2026-12-04T10:02:00.000Z');
    expect(decksNow[0].cardCount).toBe(1);

    vi.setSystemTime(new Date('2026-12-04T10:03:00.000Z'));
    const card2 = createFlashcard(db, {
      deckId: deckA.id,
      front: 'Pergunta 2',
      back: 'Resposta 2'
    });
    const card3 = createFlashcard(db, {
      deckId: deckA.id,
      front: 'Pergunta 3',
      back: 'Resposta 3'
    });
    expect(card2.sortOrder).toBe(1);
    expect(card3.sortOrder).toBe(2);

    // Delete middle card (#2) and create card #4 -> sortOrder must be MAX(0, 2) + 1 = 3
    vi.setSystemTime(new Date('2026-12-04T10:04:00.000Z'));
    deleteFlashcard(db, card2.id);
    decksNow = listFlashcardDecks(db);
    expect(decksNow[0].id).toBe(deckA.id);
    expect(decksNow[0].updatedAt).toBe('2026-12-04T10:04:00.000Z');
    expect(decksNow[0].cardCount).toBe(2);

    vi.setSystemTime(new Date('2026-12-04T10:05:00.000Z'));
    const card4 = createFlashcard(db, {
      deckId: deckA.id,
      front: 'Pergunta 4',
      back: 'Resposta 4'
    });
    expect(card4.sortOrder).toBe(3);

    // Delete last card (#4) and create card #5 -> sortOrder strictly greater than remaining MAX (2)
    vi.setSystemTime(new Date('2026-12-04T10:06:00.000Z'));
    deleteFlashcard(db, card4.id);
    const card5 = createFlashcard(db, {
      deckId: deckA.id,
      front: 'Pergunta 5',
      back: 'Resposta 5'
    });
    expect(card5.sortOrder).toBe(3);

    const listedCards = listFlashcards(db, deckA.id);
    expect(listedCards.map((c) => c.id)).toEqual([card1.id, card3.id, card5.id]);
    expect(listedCards.map((c) => c.sortOrder)).toEqual([0, 2, 3]);

    // Updating a card updates its fields and bumps deck updated_at
    vi.setSystemTime(new Date('2026-12-04T10:07:00.000Z'));
    updateFlashcardDeck(db, deckB.id, { description: 'Mais recente por enquanto' });
    expect(listFlashcardDecks(db)[0].id).toBe(deckB.id);

    vi.setSystemTime(new Date('2026-12-04T10:08:00.000Z'));
    const updatedCard1 = updateFlashcard(db, card1.id, {
      front: '  Nova frente\ncom quebra  ',
      back: 'Novo verso'
    });
    expect(updatedCard1.front).toBe('Nova frente\ncom quebra');
    expect(updatedCard1.back).toBe('Novo verso');
    expect(updatedCard1.updatedAt).toBe('2026-12-04T10:08:00.000Z');

    decksNow = listFlashcardDecks(db);
    expect(decksNow[0].id).toBe(deckA.id);
    expect(decksNow[0].updatedAt).toBe('2026-12-04T10:08:00.000Z');
  });

  it('validates required fields, exact length boundaries (120 / 300 / 2000), and NOT_FOUND errors', () => {
    const db = createDb();

    // Exact maximum lengths accepted
    const maxName = 'A'.repeat(120);
    const maxDesc = 'D'.repeat(300);
    const maxText = 'X'.repeat(2000);

    const deck = createFlashcardDeck(db, { name: maxName, description: maxDesc });
    expect(deck.name).toHaveLength(120);
    expect(deck.description).toHaveLength(300);

    const card = createFlashcard(db, { deckId: deck.id, front: maxText, back: maxText });
    expect(card.front).toHaveLength(2000);
    expect(card.back).toHaveLength(2000);

    // Empty patch returns unchanged records without error
    const currentDeck = listFlashcardDecks(db)[0];
    expect(updateFlashcardDeck(db, deck.id, {})).toEqual(currentDeck);
    expect(updateFlashcard(db, card.id, {})).toEqual(card);

    // Validation failures
    const expectValidation = (fn: () => unknown) => {
      try {
        fn();
        expect.unreachable('Expected DomainError(VALIDATION)');
      } catch (err) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe('VALIDATION');
      }
    };

    expectValidation(() => createFlashcardDeck(db, { name: '' }));
    expectValidation(() => createFlashcardDeck(db, { name: '   \n  ' }));
    expectValidation(() => createFlashcardDeck(db, { name: 'A'.repeat(121) }));
    expectValidation(() => createFlashcardDeck(db, { name: 'Ok', description: 'D'.repeat(301) }));
    expectValidation(() => updateFlashcardDeck(db, deck.id, { name: '   ' }));
    expectValidation(() => updateFlashcardDeck(db, deck.id, { name: 'A'.repeat(121) }));
    expectValidation(() => updateFlashcardDeck(db, deck.id, { description: 'D'.repeat(301) }));
    expectValidation(() => createFlashcard(db, { deckId: deck.id, front: '   ', back: 'ok' }));
    expectValidation(() => createFlashcard(db, { deckId: deck.id, front: 'ok', back: '' }));
    expectValidation(() =>
      createFlashcard(db, { deckId: deck.id, front: 'X'.repeat(2001), back: 'ok' })
    );
    expectValidation(() =>
      createFlashcard(db, { deckId: deck.id, front: 'ok', back: 'X'.repeat(2001) })
    );
    expectValidation(() => updateFlashcard(db, card.id, { front: '  ' }));
    expectValidation(() => updateFlashcard(db, card.id, { back: 'X'.repeat(2001) }));

    // NOT_FOUND errors for nonexistent or invalid IDs
    const expectNotFound = (fn: () => unknown) => {
      try {
        fn();
        expect.unreachable('Expected DomainError(NOT_FOUND)');
      } catch (err) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe('NOT_FOUND');
      }
    };

    for (const badId of [9999, 0, -1]) {
      expectNotFound(() => listFlashcards(db, badId));
      expectNotFound(() => createFlashcard(db, { deckId: badId, front: 'F', back: 'B' }));
      expectNotFound(() => updateFlashcardDeck(db, badId, { name: 'Novo' }));
      expectNotFound(() => deleteFlashcardDeck(db, badId));
      expectNotFound(() => updateFlashcard(db, badId, { front: 'F' }));
      expectNotFound(() => deleteFlashcard(db, badId));
    }
  });
});
