import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Flashcard, FlashcardDeckWithCount } from '@shared/types';
import {
  createPracticeSession,
  filterCardsByQuery,
  filterDecksByQuery,
  formatCardCountLabel,
  getPracticeSummary,
  normalizeSearchQuery,
  recordPracticeAnswer,
  resolvePracticeKeyAction,
  restartPracticeAll,
  restartPracticeWithMissed,
  shuffleCards,
  toggleCardFlipped
} from '../../src/renderer/utils/flashcards-practice';
import { useFlashcardsStore } from '../../src/renderer/stores/flashcards.store';

function makeCard(id: number, front: string, back: string, deckId = 1): Flashcard {
  return {
    id,
    deckId,
    front,
    back,
    sortOrder: id - 1,
    createdAt: '2026-12-04T12:00:00.000Z',
    updatedAt: '2026-12-04T12:00:00.000Z'
  };
}

function makeDeck(
  id: number,
  name: string,
  description: string | null,
  cardCount: number
): FlashcardDeckWithCount {
  return {
    id,
    name,
    description,
    cardCount,
    createdAt: '2026-12-04T12:00:00.000Z',
    updatedAt: '2026-12-04T12:00:00.000Z'
  };
}

describe('flashcards practice engine and search helpers', () => {
  afterEach(() => {
    useFlashcardsStore.getState().reset();
  });

  it('shuffles cards via Fisher-Yates without mutating input or losing/duplicating items', () => {
    const original = [
      makeCard(1, 'Q1', 'A1'),
      makeCard(2, 'Q2', 'A2'),
      makeCard(3, 'Q3', 'A3'),
      makeCard(4, 'Q4', 'A4')
    ];
    const snapshotIds = original.map((c) => c.id);

    // Deterministic RNG forcing swaps (always picks index 0)
    const shuffled = shuffleCards(original, () => 0);

    expect(original.map((c) => c.id)).toEqual(snapshotIds);
    expect(shuffled).toHaveLength(4);
    expect([...shuffled.map((c) => c.id)].sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(shuffled.map((c) => c.id)).not.toEqual([1, 2, 3, 4]);
  });

  it('returns null for empty card list and creates ordered or shuffled sessions safely', () => {
    expect(createPracticeSession({ id: 1, name: 'Crase' }, [], 'ordered')).toBeNull();

    const cards = [makeCard(1, 'Q1', 'A1'), makeCard(2, 'Q2', 'A2'), makeCard(3, 'Q3', 'A3')];

    const ordered = createPracticeSession({ id: 1, name: 'Crase' }, cards, 'ordered');
    expect(ordered).not.toBeNull();
    expect(ordered?.queue.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(ordered?.orderMode).toBe('ordered');
    expect(ordered?.roundKind).toBe('all');
    expect(ordered?.currentIndex).toBe(0);
    expect(ordered?.isFlipped).toBe(false);
    expect(ordered?.isFinished).toBe(false);

    const shuffled = createPracticeSession({ id: 1, name: 'Crase' }, cards, 'shuffled', () => 0);
    expect(shuffled?.orderMode).toBe('shuffled');
    expect(shuffled?.queue.map((c) => c.id)).toEqual([2, 3, 1]);
  });

  it('blocks answering before flipping, tracks hits/misses, and supports missed-only retry while keeping allCards', () => {
    const cards = [makeCard(1, 'Q1', 'A1'), makeCard(2, 'Q2', 'A2'), makeCard(3, 'Q3', 'A3')];
    const initial = createPracticeSession({ id: 7, name: 'Crase' }, cards, 'ordered');
    expect(initial).not.toBeNull();
    if (!initial) return;

    // Review Focus #1: answering while front is showing is a strict no-op
    expect(recordPracticeAnswer(initial, 'correct')).toBe(initial);
    expect(recordPracticeAnswer(initial, 'wrong')).toBe(initial);

    // Card 1: flip -> wrong
    let s = toggleCardFlipped(initial);
    expect(s.isFlipped).toBe(true);
    // Can flip back to front before answering
    s = toggleCardFlipped(s);
    expect(s.isFlipped).toBe(false);
    s = toggleCardFlipped(s);
    s = recordPracticeAnswer(s, 'wrong');
    expect(s.currentIndex).toBe(1);
    expect(s.isFlipped).toBe(false);
    expect(s.wrongCount).toBe(1);
    expect(s.correctCount).toBe(0);
    expect(s.missedCards.map((c) => c.id)).toEqual([1]);

    // Card 2: flip -> correct
    s = recordPracticeAnswer(toggleCardFlipped(s), 'correct');
    expect(s.currentIndex).toBe(2);
    expect(s.correctCount).toBe(1);

    // Card 3: flip -> wrong -> finishes session
    s = recordPracticeAnswer(toggleCardFlipped(s), 'wrong');
    expect(s.isFinished).toBe(true);
    expect(s.correctCount).toBe(1);
    expect(s.wrongCount).toBe(2);
    expect(s.missedCards.map((c) => c.id)).toEqual([1, 3]);

    // Further flips or answers after finishing are no-ops
    expect(toggleCardFlipped(s)).toBe(s);
    expect(recordPracticeAnswer(s, 'correct')).toBe(s);

    expect(getPracticeSummary(s)).toEqual({
      total: 3,
      correctCount: 1,
      wrongCount: 2,
      accuracyPercent: 33,
      missedCount: 2
    });

    // Missed-only retry keeps allCards intact and resets round counters
    const missedRound = restartPracticeWithMissed(s);
    expect(missedRound.roundKind).toBe('missed');
    expect(missedRound.queue.map((c) => c.id)).toEqual([1, 3]);
    expect(missedRound.allCards.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(missedRound.correctCount).toBe(0);
    expect(missedRound.wrongCount).toBe(0);
    expect(missedRound.missedCards).toEqual([]);
    expect(missedRound.isFinished).toBe(false);

    // Complete missed round 100%
    let m = recordPracticeAnswer(toggleCardFlipped(missedRound), 'correct');
    m = recordPracticeAnswer(toggleCardFlipped(m), 'correct');
    expect(m.isFinished).toBe(true);
    expect(getPracticeSummary(m)).toEqual({
      total: 2,
      correctCount: 2,
      wrongCount: 0,
      accuracyPercent: 100,
      missedCount: 0
    });
    // Restarting missed when 0 missed is a no-op
    expect(restartPracticeWithMissed(m)).toBe(m);

    // Restarting all still uses all 3 cards
    const allAgain = restartPracticeAll(m, 'shuffled', () => 0);
    expect(allAgain.roundKind).toBe('all');
    expect(allAgain.orderMode).toBe('shuffled');
    expect(allAgain.queue).toHaveLength(3);
  });

  it('computes safe 0% summary when no cards have been answered yet', () => {
    const cards = [makeCard(1, 'Q1', 'A1')];
    const s = createPracticeSession({ id: 1, name: 'Crase' }, cards, 'ordered')!;
    expect(getPracticeSummary(s)).toEqual({
      total: 0,
      correctCount: 0,
      wrongCount: 0,
      accuracyPercent: 0,
      missedCount: 0
    });
  });

  it('guards keyboard shortcuts before flip, while finished, in editable targets, with modifiers, and when modal is open', () => {
    const baseCtx = {
      isFinished: false,
      isFlipped: false,
      isEditableTarget: false,
      hasModalOpen: false
    };

    // Before flip: Space / Enter flip, 1 / 2 blocked, Escape exits
    expect(resolvePracticeKeyAction({ key: ' ' }, baseCtx)).toBe('flip');
    expect(resolvePracticeKeyAction({ key: 'Spacebar', code: 'Space' }, baseCtx)).toBe('flip');
    expect(resolvePracticeKeyAction({ key: 'Enter' }, baseCtx)).toBe('flip');
    expect(resolvePracticeKeyAction({ key: '1' }, baseCtx)).toBeNull();
    expect(resolvePracticeKeyAction({ key: '2' }, baseCtx)).toBeNull();
    expect(resolvePracticeKeyAction({ key: 'Escape' }, baseCtx)).toBe('exit');

    // After flip: 1 -> wrong, 2 -> correct, Space still flips
    const flippedCtx = { ...baseCtx, isFlipped: true };
    expect(resolvePracticeKeyAction({ key: '1' }, flippedCtx)).toBe('answer_wrong');
    expect(resolvePracticeKeyAction({ key: '2' }, flippedCtx)).toBe('answer_correct');
    expect(resolvePracticeKeyAction({ key: ' ' }, flippedCtx)).toBe('flip');
    expect(resolvePracticeKeyAction({ key: 'Escape' }, flippedCtx)).toBe('exit');

    // Finished: only Escape exits
    const finishedCtx = { ...baseCtx, isFinished: true, isFlipped: true };
    expect(resolvePracticeKeyAction({ key: ' ' }, finishedCtx)).toBeNull();
    expect(resolvePracticeKeyAction({ key: '1' }, finishedCtx)).toBeNull();
    expect(resolvePracticeKeyAction({ key: '2' }, finishedCtx)).toBeNull();
    expect(resolvePracticeKeyAction({ key: 'Escape' }, finishedCtx)).toBe('exit');

    // Blocked when editing, modal open, defaultPrevented, or modifier held
    for (const key of [' ', 'Enter', '1', '2', 'Escape']) {
      expect(resolvePracticeKeyAction({ key }, { ...flippedCtx, isEditableTarget: true })).toBeNull();
      expect(resolvePracticeKeyAction({ key }, { ...flippedCtx, hasModalOpen: true })).toBeNull();
      expect(resolvePracticeKeyAction({ key, defaultPrevented: true }, flippedCtx)).toBeNull();
      expect(resolvePracticeKeyAction({ key, ctrlKey: true }, flippedCtx)).toBeNull();
      expect(resolvePracticeKeyAction({ key, metaKey: true }, flippedCtx)).toBeNull();
      expect(resolvePracticeKeyAction({ key, altKey: true }, flippedCtx)).toBeNull();
    }
  });

  it('matches Portuguese diacritics and mixed-case queries for decks and cards, and formats card counts', () => {
    expect(normalizeSearchQuery('  Acentuação Gráfica  ')).toBe('acentuacao grafica');

    const decks = [
      makeDeck(1, 'Crase', 'Casos obrigatórios e proibidos', 12),
      makeDeck(2, 'Acentuação Gráfica', 'Oxítonas e paroxítonas', 5),
      makeDeck(3, 'Direito Constitucional', null, 0)
    ];

    expect(filterDecksByQuery(decks, '').map((d) => d.id)).toEqual([1, 2, 3]);
    expect(filterDecksByQuery(decks, 'acentuacao').map((d) => d.id)).toEqual([2]);
    expect(filterDecksByQuery(decks, 'CRASE').map((d) => d.id)).toEqual([1]);
    expect(filterDecksByQuery(decks, 'obrigatorios').map((d) => d.id)).toEqual([1]);
    expect(filterDecksByQuery(decks, 'inexistente')).toEqual([]);

    const cards = [
      makeCard(1, 'Quando acentuar paroxítonas?', 'Terminadas em L, N, R, X, PS...'),
      makeCard(2, 'Crase antes de verbo?', 'Não se usa crase antes de ação verbal.')
    ];
    expect(filterCardsByQuery(cards, 'paroxitonas').map((c) => c.id)).toEqual([1]);
    expect(filterCardsByQuery(cards, 'acao verbal').map((c) => c.id)).toEqual([2]);
    expect(filterCardsByQuery(cards, '   ').map((c) => c.id)).toEqual([1, 2]);

    expect(formatCardCountLabel(0)).toBe('0 cartões');
    expect(formatCardCountLabel(1)).toBe('1 cartão');
    expect(formatCardCountLabel(2)).toBe('2 cartões');
    expect(formatCardCountLabel(18)).toBe('18 cartões');
  });

  it('preserves active practice state in useFlashcardsStore across route switches and cleans up on deck deletion', () => {
    const cards = [makeCard(1, 'Q1', 'A1', 10), makeCard(2, 'Q2', 'A2', 10)];

    // Starting with empty cards fails safely without changing view
    expect(
      useFlashcardsStore.getState().startPractice({ id: 10, name: 'Crase' }, [], 'ordered', 'grid')
    ).toBe(false);
    expect(useFlashcardsStore.getState().view).toBe('grid');

    // Start practice from manage view and advance to card 2
    useFlashcardsStore.getState().openManageDeck(10);
    expect(useFlashcardsStore.getState().view).toBe('manage');
    expect(useFlashcardsStore.getState().selectedDeckId).toBe(10);

    const started = useFlashcardsStore
      .getState()
      .startPractice({ id: 10, name: 'Crase' }, cards, 'ordered', 'manage');
    expect(started).toBe(true);

    useFlashcardsStore.getState().flipPracticeCard();
    useFlashcardsStore.getState().answerPracticeCard('wrong');

    // Re-reading store state (simulating route unmount/remount) preserves exact progress
    const afterReturn = useFlashcardsStore.getState();
    expect(afterReturn.view).toBe('practice');
    expect(afterReturn.returnView).toBe('manage');
    expect(afterReturn.practiceSession?.currentIndex).toBe(1);
    expect(afterReturn.practiceSession?.wrongCount).toBe(1);

    // Syncing deck name updates practice session title
    useFlashcardsStore.getState().syncDeckName(10, 'Crase — Revisado');
    expect(useFlashcardsStore.getState().practiceSession?.deckName).toBe('Crase — Revisado');

    // Switching order mode restarts session cleanly
    useFlashcardsStore.getState().restartPractice('shuffled');
    expect(useFlashcardsStore.getState().practiceSession?.orderMode).toBe('shuffled');
    expect(useFlashcardsStore.getState().practiceSession?.currentIndex).toBe(0);

    // Exiting practice returns to returnView ('manage')
    useFlashcardsStore.getState().exitPractice();
    expect(useFlashcardsStore.getState().view).toBe('manage');
    expect(useFlashcardsStore.getState().selectedDeckId).toBe(10);
    expect(useFlashcardsStore.getState().practiceSession).toBeNull();

    // Deleting an unrelated deck keeps manage view open
    useFlashcardsStore.getState().handleDeckDeleted(999);
    expect(useFlashcardsStore.getState().view).toBe('manage');
    expect(useFlashcardsStore.getState().selectedDeckId).toBe(10);

    // Review Focus #4: deleting the currently open deck resets cleanly to grid
    useFlashcardsStore.getState().handleDeckDeleted(10);
    expect(useFlashcardsStore.getState().view).toBe('grid');
    expect(useFlashcardsStore.getState().selectedDeckId).toBeNull();
    expect(useFlashcardsStore.getState().practiceSession).toBeNull();
  });
});

describe('FlashcardPracticeView UI & accessibility invariants', () => {
  const practiceViewPath = resolve(
    import.meta.dirname,
    '../../src/renderer/components/flashcards/FlashcardPracticeView.tsx'
  );
  const flashcardsPagePath = resolve(
    import.meta.dirname,
    '../../src/renderer/pages/FlashcardsPage.tsx'
  );

  it('enforces 60-30-10 tokens, safe plain-text rendering, tabular numerals, and guarded keyboard handler', () => {
    const src = readFileSync(practiceViewPath, 'utf-8');
    expect(src).toContain('whitespace-pre-wrap');
    expect(src).toContain('tabular-nums');
    expect(src).toContain('variant="highlight"');
    expect(src).toContain('variant="success"');
    expect(src).toContain('variant="danger"');
    expect(src).toContain('motion-reduce:transition-none');
    expect(src).toContain('resolvePracticeKeyAction');
    expect(src).not.toContain('dangerouslySetInnerHTML');
    expect(src).not.toContain('hover:bg-surface-elevated');
    expect(src.toLowerCase()).not.toContain('#5e6ad2');
    expect(src.toLowerCase()).not.toContain('#4c58c4');
  });

  it('exposes flashcard front and back text to screen readers instead of hiding it inside a labelled outer button', () => {
    const src = readFileSync(practiceViewPath, 'utf-8');
    // Card text must be inside a readable container with aria-live="polite", not swallowed by <button aria-label=...>
    expect(src).toContain('aria-live="polite"');
    expect(src).not.toMatch(/<button[\s\S]*?data-flashcard-stage="true"[\s\S]*?aria-label=/);
  });

  it('avoids duplicate card fetches from cardsDeckId effect dependency and resets quick-add draft on deck change', () => {
    const src = readFileSync(flashcardsPagePath, 'utf-8');
    // Card-loading effect must NOT depend on cardsDeckId (which loadDeckCards mutates)
    expect(src).not.toContain('[view, selectedDeckId, cardsDeckId, loadDeckCards]');
    expect(src).toContain('loadedCardsDeckIdRef');
    // Switching decks must clear quick-add draft fields so Deck A's draft cannot leak into Deck B
    expect(src).toMatch(/lastManageDeckIdRef\.current\s*!==\s*selectedDeckId[\s\S]*?setNewFront\(''\)[\s\S]*?setNewBack\(''\)/);
  });
});
