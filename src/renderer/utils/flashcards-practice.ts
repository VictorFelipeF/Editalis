import type { Flashcard, FlashcardDeckWithCount } from '@shared/types';

export type PracticeOrderMode = 'ordered' | 'shuffled';
export type PracticeRoundKind = 'all' | 'missed';
export type PracticeAnswer = 'correct' | 'wrong';
export type PracticeKeyAction = 'flip' | 'answer_wrong' | 'answer_correct' | 'exit' | null;

export interface PracticeSessionState {
  deckId: number;
  deckName: string;
  allCards: Flashcard[];
  queue: Flashcard[];
  currentIndex: number;
  isFlipped: boolean;
  orderMode: PracticeOrderMode;
  roundKind: PracticeRoundKind;
  correctCount: number;
  wrongCount: number;
  missedCards: Flashcard[];
  isFinished: boolean;
}

export interface PracticeSummary {
  total: number;
  correctCount: number;
  wrongCount: number;
  accuracyPercent: number;
  missedCount: number;
}

export interface PracticeKeyEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
}

export interface PracticeKeyContext {
  isFinished: boolean;
  isFlipped: boolean;
  isEditableTarget: boolean;
  hasModalOpen: boolean;
}

/**
 * Pure Fisher-Yates shuffle returning a new array without mutating the input.
 */
export function shuffleCards<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.9999999999) : 0;
    const j = Math.floor(clamped * (i + 1));
    const temp = copy[i];
    copy[i] = copy[j];
    copy[j] = temp;
  }
  return copy;
}

/**
 * Builds a new free-practice session for a deck. Returns null if the deck has no cards.
 */
export function createPracticeSession(
  deck: { id: number; name: string },
  cards: readonly Flashcard[],
  orderMode: PracticeOrderMode,
  rng: () => number = Math.random
): PracticeSessionState | null {
  if (cards.length === 0) {
    return null;
  }
  const allCards = [...cards];
  const queue = orderMode === 'shuffled' ? shuffleCards(allCards, rng) : [...allCards];

  return {
    deckId: deck.id,
    deckName: deck.name,
    allCards,
    queue,
    currentIndex: 0,
    isFlipped: false,
    orderMode,
    roundKind: 'all',
    correctCount: 0,
    wrongCount: 0,
    missedCards: [],
    isFinished: false
  };
}

/**
 * Toggles front/back visibility on the current card. No-op once finished.
 */
export function toggleCardFlipped(session: PracticeSessionState): PracticeSessionState {
  if (session.isFinished) {
    return session;
  }
  return {
    ...session,
    isFlipped: !session.isFlipped
  };
}

/**
 * Records a hit or miss for the current flipped card and advances the queue.
 * Strictly ignored while the front is still showing or after the session has finished.
 */
export function recordPracticeAnswer(
  session: PracticeSessionState,
  answer: PracticeAnswer
): PracticeSessionState {
  if (session.isFinished || !session.isFlipped) {
    return session;
  }
  const currentCard = session.queue[session.currentIndex];
  if (!currentCard) {
    return session;
  }

  const nextCorrect = session.correctCount + (answer === 'correct' ? 1 : 0);
  const nextWrong = session.wrongCount + (answer === 'wrong' ? 1 : 0);
  const nextMissed =
    answer === 'wrong' ? [...session.missedCards, currentCard] : session.missedCards;
  const nextIndex = session.currentIndex + 1;
  const isFinished = nextIndex >= session.queue.length;

  return {
    ...session,
    currentIndex: isFinished ? session.queue.length : nextIndex,
    isFlipped: false,
    correctCount: nextCorrect,
    wrongCount: nextWrong,
    missedCards: nextMissed,
    isFinished
  };
}

/**
 * Starts a new practice round containing only the cards missed in the current round,
 * preserving `allCards` so the user can still practice the entire deck afterward.
 */
export function restartPracticeWithMissed(
  session: PracticeSessionState,
  rng: () => number = Math.random
): PracticeSessionState {
  if (session.missedCards.length === 0) {
    return session;
  }
  const queue =
    session.orderMode === 'shuffled'
      ? shuffleCards(session.missedCards, rng)
      : [...session.missedCards];

  return {
    ...session,
    queue,
    currentIndex: 0,
    isFlipped: false,
    roundKind: 'missed',
    correctCount: 0,
    wrongCount: 0,
    missedCards: [],
    isFinished: false
  };
}

/**
 * Starts a fresh round over all cards in the deck using the requested order mode.
 */
export function restartPracticeAll(
  session: PracticeSessionState,
  orderMode: PracticeOrderMode,
  rng: () => number = Math.random
): PracticeSessionState {
  const queue =
    orderMode === 'shuffled' ? shuffleCards(session.allCards, rng) : [...session.allCards];

  return {
    ...session,
    queue,
    currentIndex: 0,
    isFlipped: false,
    orderMode,
    roundKind: 'all',
    correctCount: 0,
    wrongCount: 0,
    missedCards: [],
    isFinished: false
  };
}

/**
 * Computes round summary metrics with safe 0-total guard.
 */
export function getPracticeSummary(session: PracticeSessionState): PracticeSummary {
  const total = session.correctCount + session.wrongCount;
  const accuracyPercent = total === 0 ? 0 : Math.round((session.correctCount / total) * 100);

  return {
    total,
    correctCount: session.correctCount,
    wrongCount: session.wrongCount,
    accuracyPercent,
    missedCount: session.missedCards.length
  };
}

/**
 * Maps a keyboard event during practice to a high-level action, blocking shortcuts
 * inside editable inputs, when a modal is open, with modifier keys, or before flipping.
 */
export function resolvePracticeKeyAction(
  event: PracticeKeyEventLike,
  ctx: PracticeKeyContext
): PracticeKeyAction {
  if (
    event.defaultPrevented ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    ctx.isEditableTarget ||
    ctx.hasModalOpen
  ) {
    return null;
  }

  if (event.key === 'Escape') {
    return 'exit';
  }

  if (ctx.isFinished) {
    return null;
  }

  if (event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space' || event.key === 'Enter') {
    return 'flip';
  }

  if (ctx.isFlipped && event.key === '1') {
    return 'answer_wrong';
  }

  if (ctx.isFlipped && event.key === '2') {
    return 'answer_correct';
  }

  return null;
}

/**
 * Normalizes search text to lowercase ASCII-folded form (Portuguese diacritic-insensitive).
 */
export function normalizeSearchQuery(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function filterDecksByQuery(
  decks: readonly FlashcardDeckWithCount[],
  query: string
): FlashcardDeckWithCount[] {
  const normalized = normalizeSearchQuery(query);
  if (normalized.length === 0) {
    return [...decks];
  }
  return decks.filter((deck) => {
    const nameMatch = normalizeSearchQuery(deck.name).includes(normalized);
    const descMatch =
      deck.description !== null && normalizeSearchQuery(deck.description).includes(normalized);
    return nameMatch || descMatch;
  });
}

export function filterCardsByQuery(cards: readonly Flashcard[], query: string): Flashcard[] {
  const normalized = normalizeSearchQuery(query);
  if (normalized.length === 0) {
    return [...cards];
  }
  return cards.filter(
    (card) =>
      normalizeSearchQuery(card.front).includes(normalized) ||
      normalizeSearchQuery(card.back).includes(normalized)
  );
}

export function formatCardCountLabel(count: number): string {
  const safe = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return safe === 1 ? '1 cartão' : `${safe} cartões`;
}
