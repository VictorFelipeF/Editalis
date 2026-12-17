import { create } from 'zustand';
import type { Flashcard } from '@shared/types';
import {
  createPracticeSession,
  recordPracticeAnswer,
  restartPracticeAll,
  restartPracticeWithMissed,
  toggleCardFlipped,
  type PracticeAnswer,
  type PracticeOrderMode,
  type PracticeSessionState
} from '../utils/flashcards-practice';

export type FlashcardsView = 'grid' | 'manage' | 'practice';
export type PracticeReturnView = 'grid' | 'manage';

export interface FlashcardsStoreState {
  view: FlashcardsView;
  selectedDeckId: number | null;
  returnView: PracticeReturnView;
  practiceSession: PracticeSessionState | null;
  openGrid: () => void;
  openManageDeck: (deckId: number) => void;
  startPractice: (
    deck: { id: number; name: string },
    cards: readonly Flashcard[],
    orderMode: PracticeOrderMode,
    returnView: PracticeReturnView
  ) => boolean;
  flipPracticeCard: () => void;
  answerPracticeCard: (answer: PracticeAnswer) => void;
  restartPracticeMissed: () => void;
  restartPractice: (orderMode: PracticeOrderMode) => void;
  exitPractice: () => void;
  syncDeckName: (deckId: number, name: string) => void;
  handleDeckDeleted: (deckId: number) => void;
  reset: () => void;
}

const INITIAL_STATE = {
  view: 'grid' as FlashcardsView,
  selectedDeckId: null as number | null,
  returnView: 'grid' as PracticeReturnView,
  practiceSession: null as PracticeSessionState | null
};

/**
 * Lightweight in-memory store preserving active deck selection and in-progress
 * practice session across Sidebar route switches and activePlan changes.
 */
export const useFlashcardsStore = create<FlashcardsStoreState>((set) => ({
  ...INITIAL_STATE,

  openGrid: () => {
    set({
      view: 'grid',
      selectedDeckId: null,
      practiceSession: null
    });
  },

  openManageDeck: (deckId) => {
    set({
      view: 'manage',
      selectedDeckId: deckId,
      practiceSession: null
    });
  },

  startPractice: (deck, cards, orderMode, returnView) => {
    const session = createPracticeSession(deck, cards, orderMode);
    if (!session) {
      return false;
    }
    set({
      view: 'practice',
      selectedDeckId: deck.id,
      returnView,
      practiceSession: session
    });
    return true;
  },

  flipPracticeCard: () => {
    set((state) => {
      if (!state.practiceSession) {
        return state;
      }
      const next = toggleCardFlipped(state.practiceSession);
      return next === state.practiceSession ? state : { practiceSession: next };
    });
  },

  answerPracticeCard: (answer) => {
    set((state) => {
      if (!state.practiceSession) {
        return state;
      }
      const next = recordPracticeAnswer(state.practiceSession, answer);
      return next === state.practiceSession ? state : { practiceSession: next };
    });
  },

  restartPracticeMissed: () => {
    set((state) => {
      if (!state.practiceSession) {
        return state;
      }
      const next = restartPracticeWithMissed(state.practiceSession);
      return next === state.practiceSession ? state : { practiceSession: next };
    });
  },

  restartPractice: (orderMode) => {
    set((state) => {
      if (!state.practiceSession) {
        return state;
      }
      return { practiceSession: restartPracticeAll(state.practiceSession, orderMode) };
    });
  },

  exitPractice: () => {
    set((state) => {
      const targetView: FlashcardsView =
        state.returnView === 'manage' && state.selectedDeckId !== null ? 'manage' : 'grid';
      return {
        view: targetView,
        selectedDeckId: targetView === 'manage' ? state.selectedDeckId : null,
        practiceSession: null
      };
    });
  },

  syncDeckName: (deckId, name) => {
    set((state) => {
      if (!state.practiceSession || state.practiceSession.deckId !== deckId) {
        return state;
      }
      return {
        practiceSession: {
          ...state.practiceSession,
          deckName: name
        }
      };
    });
  },

  handleDeckDeleted: (deckId) => {
    set((state) => {
      const affectsSelection = state.selectedDeckId === deckId;
      const affectsPractice = state.practiceSession?.deckId === deckId;
      if (!affectsSelection && !affectsPractice) {
        return state;
      }
      return { ...INITIAL_STATE };
    });
  },

  reset: () => {
    set({ ...INITIAL_STATE });
  }
}));
