import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent
} from 'react';
import {
  ArrowLeft,
  Layers,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Trash2,
  X
} from 'lucide-react';
import type {
  CreateFlashcardDeckInput,
  Flashcard,
  FlashcardDeckWithCount,
  UpdateFlashcardDeckInput,
  UpdateFlashcardInput
} from '@shared/types';
import { ApiClientError, api } from '@renderer/api/client';
import { useFlashcardsStore } from '@renderer/stores/flashcards.store';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  LoadingPanel,
  cn,
  inputClassName,
  labelClassName,
  textareaClassName
} from '@renderer/components/ui';
import { PageBanners } from '@renderer/components/layout/PageBanners';
import { UpdateHeaderAction } from '@renderer/components/layout/PlanHeaderActions';
import { CardEditModal } from '@renderer/components/flashcards/CardEditModal';
import { DeckModal } from '@renderer/components/flashcards/DeckModal';
import { DeleteConfirmModal } from '@renderer/components/flashcards/DeleteConfirmModal';
import { FlashcardPracticeView } from '@renderer/components/flashcards/FlashcardPracticeView';
import {
  filterCardsByQuery,
  filterDecksByQuery,
  formatCardCountLabel,
  type PracticeOrderMode
} from '@renderer/utils/flashcards-practice';
import { getErrorMessage } from '@renderer/utils/format';

const MAX_CARD_TEXT_LENGTH = 2000;

type DeckModalState =
  | { open: false }
  | { open: true; mode: 'create' }
  | { open: true; mode: 'edit'; deck: FlashcardDeckWithCount };

type DeleteTarget =
  | { kind: 'deck'; deck: FlashcardDeckWithCount }
  | { kind: 'card'; card: Flashcard }
  | null;

/**
 * Global, plan-independent Flashcards workspace ("Flashcards") with three views:
 * 1. Theme Grid ("grid") — browse/search decks with 1-click Practice or Manage Cards.
 * 2. Manage Cards ("manage") — continuous inline front/back card creation, search, edit, delete.
 * 3. Focused Free Practice ("practice") — flip, mark hits/misses, summary with missed retry.
 */
export function FlashcardsPage() {
  const view = useFlashcardsStore((state) => state.view);
  const selectedDeckId = useFlashcardsStore((state) => state.selectedDeckId);
  const practiceSession = useFlashcardsStore((state) => state.practiceSession);
  const openGrid = useFlashcardsStore((state) => state.openGrid);
  const openManageDeck = useFlashcardsStore((state) => state.openManageDeck);
  const startPractice = useFlashcardsStore((state) => state.startPractice);
  const flipPracticeCard = useFlashcardsStore((state) => state.flipPracticeCard);
  const answerPracticeCard = useFlashcardsStore((state) => state.answerPracticeCard);
  const restartPracticeMissed = useFlashcardsStore((state) => state.restartPracticeMissed);
  const restartPractice = useFlashcardsStore((state) => state.restartPractice);
  const exitPractice = useFlashcardsStore((state) => state.exitPractice);
  const syncDeckName = useFlashcardsStore((state) => state.syncDeckName);
  const handleDeckDeleted = useFlashcardsStore((state) => state.handleDeckDeleted);

  const deckSearchId = useId();
  const cardSearchId = useId();
  const newFrontId = useId();
  const newBackId = useId();
  const frontInputRef = useRef<HTMLTextAreaElement>(null);

  const [decks, setDecks] = useState<FlashcardDeckWithCount[]>([]);
  const [decksLoading, setDecksLoading] = useState(true);
  const [decksLoadError, setDecksLoadError] = useState<string | null>(null);

  const [cards, setCards] = useState<Flashcard[]>([]);
  const [cardsDeckId, setCardsDeckId] = useState<number | null>(null);
  const [cardsLoading, setCardsLoading] = useState(false);
  const [cardsLoadError, setCardsLoadError] = useState<string | null>(null);

  const [deckSearch, setDeckSearch] = useState('');
  const [cardSearch, setCardSearch] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Quick-add inline card state
  const [newFront, setNewFront] = useState('');
  const [newBack, setNewBack] = useState('');
  const [cardFormError, setCardFormError] = useState<string | null>(null);
  const [creatingCard, setCreatingCard] = useState(false);

  // Modals & busy states
  const [deckModal, setDeckModal] = useState<DeckModalState>({ open: false });
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [startingPracticeKey, setStartingPracticeKey] = useState<string | null>(null);

  const decksRequestIdRef = useRef(0);
  const cardsRequestIdRef = useRef(0);
  const loadedCardsDeckIdRef = useRef<number | null>(null);
  const lastManageDeckIdRef = useRef<number | null>(null);
  const lastViewRef = useRef(view);

  const loadDecks = useCallback(async (showSpinner: boolean) => {
    const requestId = ++decksRequestIdRef.current;
    if (showSpinner) {
      setDecksLoading(true);
    }
    setDecksLoadError(null);

    try {
      const list = await api.flashcards.listDecks();
      if (decksRequestIdRef.current !== requestId) {
        return;
      }
      setDecks(list);
    } catch (err) {
      if (decksRequestIdRef.current === requestId) {
        setDecksLoadError(getErrorMessage(err, 'Não foi possível carregar os temas de flashcards.'));
      }
    } finally {
      if (decksRequestIdRef.current === requestId) {
        setDecksLoading(false);
      }
    }
  }, []);

  const loadDeckCards = useCallback(
    async (deckId: number, showSpinner: boolean) => {
      const requestId = ++cardsRequestIdRef.current;
      if (showSpinner) {
        setCardsLoading(true);
      }
      setCardsLoadError(null);

      try {
        const list = await api.flashcards.listCards(deckId);
        if (cardsRequestIdRef.current !== requestId) {
          return;
        }
        setCards(list);
        setCardsDeckId(deckId);
        loadedCardsDeckIdRef.current = deckId;
      } catch (err) {
        if (cardsRequestIdRef.current !== requestId) {
          return;
        }
        if (err instanceof ApiClientError && err.code === 'NOT_FOUND') {
          handleDeckDeleted(deckId);
          void loadDecks(false);
          return;
        }
        setCardsLoadError(getErrorMessage(err, 'Não foi possível carregar os cartões deste tema.'));
      } finally {
        if (cardsRequestIdRef.current === requestId) {
          setCardsLoading(false);
        }
      }
    },
    [handleDeckDeleted, loadDecks]
  );

  // Load global decks on mount (never tied to study plan changes)
  useEffect(() => {
    void loadDecks(true);
  }, [loadDecks]);

  // Clear transient banners on view transitions; load cards once per deck entry without refetch loops
  useEffect(() => {
    if (lastViewRef.current !== view) {
      lastViewRef.current = view;
      setActionError(null);
      setActionSuccess(null);
    }

    if (view === 'grid') {
      lastManageDeckIdRef.current = null;
      return;
    }

    if (view !== 'manage' || selectedDeckId === null) {
      return;
    }

    if (lastManageDeckIdRef.current !== selectedDeckId) {
      lastManageDeckIdRef.current = selectedDeckId;
      setNewFront('');
      setNewBack('');
      setCardSearch('');
      setCardFormError(null);
    }

    const isSameDeckLoaded = loadedCardsDeckIdRef.current === selectedDeckId;
    void loadDeckCards(selectedDeckId, !isSameDeckLoaded);
  }, [view, selectedDeckId, loadDeckCards]);

  const selectedDeck = useMemo(
    () => (selectedDeckId !== null ? decks.find((d) => d.id === selectedDeckId) ?? null : null),
    [decks, selectedDeckId]
  );

  const filteredDecks = useMemo(
    () => filterDecksByQuery(decks, deckSearch),
    [decks, deckSearch]
  );

  const currentDeckCards = useMemo(
    () => (selectedDeckId !== null && cardsDeckId === selectedDeckId ? cards : []),
    [cards, cardsDeckId, selectedDeckId]
  );

  const filteredCards = useMemo(
    () => filterCardsByQuery(currentDeckCards, cardSearch),
    [currentDeckCards, cardSearch]
  );

  const totalCardsAcrossDecks = useMemo(
    () => decks.reduce((acc, deck) => acc + deck.cardCount, 0),
    [decks]
  );

  async function handleSaveDeck(payload: CreateFlashcardDeckInput | UpdateFlashcardDeckInput) {
    setActionError(null);
    setActionSuccess(null);

    if (deckModal.open && deckModal.mode === 'edit') {
      const updated = await api.flashcards.updateDeck(
        deckModal.deck.id,
        payload as UpdateFlashcardDeckInput
      );
      syncDeckName(updated.id, updated.name);
      setActionSuccess(`Tema "${updated.name}" atualizado.`);
      await loadDecks(false);
      return;
    }

    const created = await api.flashcards.createDeck(payload as CreateFlashcardDeckInput);
    setActionSuccess(`Tema "${created.name}" criado.`);
    await loadDecks(false);
  }

  async function handleStartPracticeForDeck(
    deck: FlashcardDeckWithCount,
    orderMode: PracticeOrderMode,
    returnView: 'grid' | 'manage'
  ) {
    if (deck.cardCount === 0 || startingPracticeKey !== null) {
      return;
    }

    const key = `${deck.id}:${orderMode}`;
    setActionError(null);
    setActionSuccess(null);
    setStartingPracticeKey(key);

    try {
      const deckCards =
        returnView === 'manage' && cardsDeckId === deck.id && currentDeckCards.length > 0
          ? currentDeckCards
          : await api.flashcards.listCards(deck.id);

      const started = startPractice(
        { id: deck.id, name: deck.name },
        deckCards,
        orderMode,
        returnView
      );

      if (!started) {
        setActionError('Adicione pelo menos um cartão antes de praticar este tema.');
        await loadDecks(false);
      }
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível iniciar a prática deste tema.'));
    } finally {
      setStartingPracticeKey(null);
    }
  }

  async function submitNewCard() {
    if (selectedDeckId === null || creatingCard) {
      return;
    }

    const trimmedFront = newFront.trim();
    const trimmedBack = newBack.trim();

    if (trimmedFront.length === 0) {
      setCardFormError('Preencha a frente do cartão.');
      frontInputRef.current?.focus();
      return;
    }
    if (trimmedBack.length === 0) {
      setCardFormError('Preencha o verso do cartão.');
      return;
    }
    if (trimmedFront.length > MAX_CARD_TEXT_LENGTH || trimmedBack.length > MAX_CARD_TEXT_LENGTH) {
      setCardFormError(`Frente e verso devem ter no máximo ${MAX_CARD_TEXT_LENGTH} caracteres.`);
      return;
    }

    setCardFormError(null);
    setActionError(null);
    setActionSuccess(null);
    setCreatingCard(true);

    try {
      const created = await api.flashcards.createCard({
        deckId: selectedDeckId,
        front: trimmedFront,
        back: trimmedBack
      });
      setCards((prev) => (cardsDeckId === selectedDeckId ? [...prev, created] : [created]));
      setCardsDeckId(selectedDeckId);
      loadedCardsDeckIdRef.current = selectedDeckId;
      setNewFront('');
      setNewBack('');
      void loadDecks(false);
      window.requestAnimationFrame(() => {
        frontInputRef.current?.focus();
      });
    } catch (err) {
      setCardFormError(getErrorMessage(err, 'Não foi possível adicionar o cartão.'));
    } finally {
      setCreatingCard(false);
    }
  }

  function handleQuickAddSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitNewCard();
  }

  function handleQuickAddKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void submitNewCard();
    }
  }

  async function handleSaveEditedCard(cardId: number, patch: UpdateFlashcardInput) {
    setActionError(null);
    setActionSuccess(null);

    const updated = await api.flashcards.updateCard(cardId, patch);
    setCards((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setActionSuccess('Cartão atualizado.');
    void loadDecks(false);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleteBusy) {
      return;
    }

    setDeleteBusy(true);
    setDeleteError(null);
    setActionError(null);
    setActionSuccess(null);

    try {
      if (deleteTarget.kind === 'deck') {
        const targetDeck = deleteTarget.deck;
        await api.flashcards.deleteDeck(targetDeck.id);
        handleDeckDeleted(targetDeck.id);
        if (cardsDeckId === targetDeck.id) {
          setCards([]);
          setCardsDeckId(null);
        }
        if (loadedCardsDeckIdRef.current === targetDeck.id) {
          loadedCardsDeckIdRef.current = null;
        }
        if (lastManageDeckIdRef.current === targetDeck.id) {
          lastManageDeckIdRef.current = null;
        }
        setDeleteTarget(null);
        setActionSuccess(`Tema "${targetDeck.name}" excluído.`);
        await loadDecks(false);
      } else {
        const targetCard = deleteTarget.card;
        await api.flashcards.deleteCard(targetCard.id);
        setCards((prev) => prev.filter((item) => item.id !== targetCard.id));
        setDeleteTarget(null);
        setActionSuccess('Cartão excluído.');
        void loadDecks(false);
      }
    } catch (err) {
      setDeleteError(
        getErrorMessage(
          err,
          deleteTarget.kind === 'deck'
            ? 'Não foi possível excluir o tema.'
            : 'Não foi possível excluir o cartão.'
        )
      );
    } finally {
      setDeleteBusy(false);
    }
  }

  function renderModals() {
    const deleteTitle =
      deleteTarget?.kind === 'deck' ? 'Excluir tema de flashcards?' : 'Excluir cartão?';
    const deleteMessage =
      deleteTarget?.kind === 'deck'
        ? deleteTarget.deck.cardCount > 0
          ? `O tema "${deleteTarget.deck.name}" e ${formatCardCountLabel(deleteTarget.deck.cardCount)} dentro dele serão excluídos permanentemente. Esta ação não pode ser desfeita.`
          : `O tema "${deleteTarget.deck.name}" será excluído permanentemente. Esta ação não pode ser desfeita.`
        : 'Este cartão será removido permanentemente do tema. Esta ação não pode ser desfeita.';

    return (
      <>
        <DeckModal
          open={deckModal.open}
          mode={deckModal.open ? deckModal.mode : 'create'}
          deck={deckModal.open && deckModal.mode === 'edit' ? deckModal.deck : null}
          onClose={() => setDeckModal({ open: false })}
          onSubmit={handleSaveDeck}
        />

        <CardEditModal
          open={editingCard !== null}
          card={editingCard}
          onClose={() => setEditingCard(null)}
          onSubmit={handleSaveEditedCard}
        />

        <DeleteConfirmModal
          open={deleteTarget !== null}
          title={deleteTitle}
          message={deleteMessage}
          confirmLabel={deleteTarget?.kind === 'deck' ? 'Excluir tema' : 'Excluir cartão'}
          busy={deleteBusy}
          error={deleteError}
          onClose={() => {
            setDeleteTarget(null);
            setDeleteError(null);
          }}
          onConfirm={() => void handleConfirmDelete()}
        />
      </>
    );
  }

  // View 3: Focused Practice Mode
  if (view === 'practice' && practiceSession !== null) {
    return (
      <div className="space-y-6">
        <PageBanners
          actionError={actionError}
          onDismissActionError={() => setActionError(null)}
          actionSuccess={actionSuccess}
          onDismissActionSuccess={() => setActionSuccess(null)}
        />

        <FlashcardPracticeView
          session={practiceSession}
          onFlip={flipPracticeCard}
          onAnswer={answerPracticeCard}
          onRestartMissed={restartPracticeMissed}
          onRestartAll={restartPractice}
          onExit={exitPractice}
          onGoToCards={() => openManageDeck(practiceSession.deckId)}
          onGoToDecks={openGrid}
        />
      </div>
    );
  }

  // View 2: Manage Cards inside a selected theme
  if (view === 'manage' && selectedDeckId !== null) {
    const deckTitle = selectedDeck?.name ?? 'Tema';
    const deckCardCount =
      cardsDeckId === selectedDeckId ? currentDeckCards.length : (selectedDeck?.cardCount ?? 0);

    return (
      <div className="space-y-6">
        <header className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={openGrid}
              className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Flashcards</span>
            </Button>

            {selectedDeck && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setDeckModal({ open: true, mode: 'edit', deck: selectedDeck })}
                  className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Editar tema</span>
                </Button>

                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDeleteError(null);
                    setDeleteTarget({ kind: 'deck', deck: selectedDeck });
                  }}
                  className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[var(--danger-text)]" aria-hidden="true" />
                  <span className="text-[var(--danger-text)]">Excluir tema</span>
                </Button>

                <Button
                  variant="secondary"
                  size="sm"
                  disabled={deckCardCount === 0 || startingPracticeKey !== null}
                  loading={startingPracticeKey === `${selectedDeck.id}:shuffled`}
                  title={
                    deckCardCount === 0
                      ? 'Adicione cartões para praticar'
                      : 'Praticar este tema embaralhado'
                  }
                  onClick={() =>
                    void handleStartPracticeForDeck(
                      { ...selectedDeck, cardCount: deckCardCount },
                      'shuffled',
                      'manage'
                    )
                  }
                  className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Embaralhar</span>
                </Button>

                <Button
                  variant="highlight"
                  size="sm"
                  disabled={deckCardCount === 0 || startingPracticeKey !== null}
                  loading={startingPracticeKey === `${selectedDeck.id}:ordered`}
                  title={
                    deckCardCount === 0
                      ? 'Adicione cartões para praticar'
                      : 'Praticar este tema na ordem'
                  }
                  onClick={() =>
                    void handleStartPracticeForDeck(
                      { ...selectedDeck, cardCount: deckCardCount },
                      'ordered',
                      'manage'
                    )
                  }
                  className="hover:bg-[var(--highlight-hover)] active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Praticar</span>
                </Button>
              </div>
            )}
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
                {deckTitle}
              </h1>
              <Badge variant="accent" size="sm" className="tabular-nums">
                {formatCardCountLabel(deckCardCount)}
              </Badge>
            </div>
            {selectedDeck?.description && (
              <p className="max-w-prose text-sm leading-relaxed text-text-muted">
                {selectedDeck.description}
              </p>
            )}
          </div>
        </header>

        <PageBanners
          loadError={cardsLoadError}
          onRetryLoad={() => void loadDeckCards(selectedDeckId, true)}
          actionError={actionError}
          onDismissActionError={() => setActionError(null)}
          actionSuccess={actionSuccess}
          onDismissActionSuccess={() => setActionSuccess(null)}
        />

        {/* Continuous inline quick-add card form */}
        <Card
          title="Adicionar cartão"
          subtitle="Digite frente e verso em texto simples. Use Ctrl+Enter (ou Cmd+Enter) para salvar e já continuar no próximo."
        >
          <form onSubmit={handleQuickAddSubmit} className="space-y-4">
            {cardFormError !== null && (
              <AlertBanner
                variant="danger"
                onDismiss={() => setCardFormError(null)}
                dismissLabel="Dispensar aviso"
              >
                {cardFormError}
              </AlertBanner>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={newFrontId} className={labelClassName}>
                    Frente
                  </label>
                  <span className="text-xs text-text-muted tabular-nums">
                    {newFront.trim().length}/{MAX_CARD_TEXT_LENGTH}
                  </span>
                </div>
                <textarea
                  ref={frontInputRef}
                  id={newFrontId}
                  rows={3}
                  maxLength={MAX_CARD_TEXT_LENGTH}
                  placeholder="Pergunta, termo ou conceito..."
                  value={newFront}
                  disabled={creatingCard}
                  onChange={(event) => setNewFront(event.target.value)}
                  onKeyDown={handleQuickAddKeyDown}
                  className={textareaClassName}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={newBackId} className={labelClassName}>
                    Verso
                  </label>
                  <span className="text-xs text-text-muted tabular-nums">
                    {newBack.trim().length}/{MAX_CARD_TEXT_LENGTH}
                  </span>
                </div>
                <textarea
                  id={newBackId}
                  rows={3}
                  maxLength={MAX_CARD_TEXT_LENGTH}
                  placeholder="Resposta, regra ou exemplo..."
                  value={newBack}
                  disabled={creatingCard}
                  onChange={(event) => setNewBack(event.target.value)}
                  onKeyDown={handleQuickAddKeyDown}
                  className={textareaClassName}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <Button
                type="submit"
                variant="primary"
                size="md"
                loading={creatingCard}
                className="hover:bg-accent-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Adicionar cartão</span>
              </Button>
            </div>
          </form>
        </Card>

        {/* Card list */}
        <section aria-label="Cartões do tema" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-text-primary tabular-nums">
              Cartões ({filteredCards.length}
              {cardSearch.trim().length > 0 ? ` de ${currentDeckCards.length}` : ''})
            </h2>

            {currentDeckCards.length > 0 && (
              <div className="relative w-full sm:w-72">
                <label htmlFor={cardSearchId} className="sr-only">
                  Buscar nos cartões
                </label>
                <Search
                  className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-muted"
                  aria-hidden="true"
                />
                <input
                  id={cardSearchId}
                  type="text"
                  aria-label="Buscar nos cartões"
                  placeholder="Buscar nos cartões..."
                  value={cardSearch}
                  onChange={(event) => setCardSearch(event.target.value)}
                  className={cn(
                    inputClassName,
                    'pl-9 hover:border-[var(--border-strong)] active:border-accent focus-visible:ring-2 disabled:opacity-50',
                    cardSearch.length > 0 && 'pr-8'
                  )}
                />
                {cardSearch.length > 0 && (
                  <button
                    type="button"
                    aria-label="Limpar busca de cartões"
                    onClick={() => setCardSearch('')}
                    className="absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-text-muted transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive hover:text-text-primary active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
          </div>

          {cardsLoading ? (
            <LoadingPanel label="Carregando cartões..." />
          ) : currentDeckCards.length === 0 ? (
            <EmptyState
              icon={<Layers className="h-6 w-6" aria-hidden="true" />}
              title="Este tema ainda não tem cartões"
              description="Preencha Frente e Verso no formulário acima para criar seu primeiro flashcard."
            />
          ) : filteredCards.length === 0 ? (
            <EmptyState
              icon={<Search className="h-6 w-6" aria-hidden="true" />}
              title="Nenhum cartão encontrado"
              description="Nenhum cartão corresponde ao texto buscado."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setCardSearch('')}
                  className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                >
                  Limpar busca
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {filteredCards.map((card, index) => (
                <article
                  key={card.id}
                  className="rounded-lg border border-border-subtle bg-surface-1 p-4"
                >
                  <div className="mb-3 flex items-center justify-between gap-2 border-b border-border-subtle pb-2">
                    <span className="text-xs font-medium text-text-muted tabular-nums">
                      #{index + 1}
                    </span>
                    <div className="flex items-center gap-1">
                      <IconButton
                        size="sm"
                        aria-label={`Editar cartão #${index + 1}`}
                        title="Editar cartão"
                        onClick={() => setEditingCard(card)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="danger"
                        aria-label={`Excluir cartão #${index + 1}`}
                        title="Excluir cartão"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget({ kind: 'card', card });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="min-w-0 space-y-1">
                      <span className="text-xs font-medium text-text-muted">Frente</span>
                      <p className="max-w-prose text-sm leading-relaxed text-text-primary whitespace-pre-wrap break-words">
                        {card.front}
                      </p>
                    </div>

                    <div className="min-w-0 space-y-1 border-t border-border-subtle pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
                      <span className="text-xs font-medium text-text-muted">Verso</span>
                      <p className="max-w-prose text-sm leading-relaxed text-text-primary whitespace-pre-wrap break-words">
                        {card.back}
                      </p>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

        {renderModals()}
      </div>
    );
  }

  // View 1: Theme Grid ("grid")
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
              Flashcards
            </h1>
            {!decksLoading && decks.length > 0 && (
              <Badge variant="neutral" size="sm" className="tabular-nums">
                {decks.length === 1 ? '1 tema' : `${decks.length} temas`} ·{' '}
                {formatCardCountLabel(totalCardsAcrossDecks)}
              </Badge>
            )}
          </div>
          <p className="max-w-prose text-sm leading-relaxed text-text-muted">
            Temas livres e compartilhados entre todos os planos de estudo.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <UpdateHeaderAction />
          <Button
            variant="primary"
            size="md"
            onClick={() => setDeckModal({ open: true, mode: 'create' })}
            className="hover:bg-accent-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Novo tema</span>
          </Button>
        </div>
      </header>

      <PageBanners
        loadError={decksLoadError}
        onRetryLoad={() => void loadDecks(true)}
        actionError={actionError}
        onDismissActionError={() => setActionError(null)}
        actionSuccess={actionSuccess}
        onDismissActionSuccess={() => setActionSuccess(null)}
      />

      {!decksLoading && decks.length > 0 && (
        <div className="relative max-w-sm">
          <label htmlFor={deckSearchId} className="sr-only">
            Buscar tema
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-muted"
            aria-hidden="true"
          />
          <input
            id={deckSearchId}
            type="text"
            aria-label="Buscar tema"
            placeholder="Buscar tema..."
            value={deckSearch}
            onChange={(event) => setDeckSearch(event.target.value)}
            className={cn(
              inputClassName,
              'pl-9 hover:border-[var(--border-strong)] active:border-accent focus-visible:ring-2 disabled:opacity-50',
              deckSearch.length > 0 && 'pr-8'
            )}
          />
          {deckSearch.length > 0 && (
            <button
              type="button"
              aria-label="Limpar busca de temas"
              onClick={() => setDeckSearch('')}
              className="absolute top-1/2 right-2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-text-muted transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive hover:text-text-primary active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {decksLoading ? (
        <LoadingPanel label="Carregando temas de flashcards..." />
      ) : decks.length === 0 ? (
        <EmptyState
          icon={<Layers className="h-6 w-6" aria-hidden="true" />}
          title="Nenhum tema de flashcards criado"
          description="Crie um tema como Crase, Regência ou Fórmulas para praticar frente e verso livremente em qualquer plano."
          action={
            <Button
              variant="primary"
              size="md"
              onClick={() => setDeckModal({ open: true, mode: 'create' })}
              className="hover:bg-accent-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Criar primeiro tema</span>
            </Button>
          }
        />
      ) : filteredDecks.length === 0 ? (
        <EmptyState
          icon={<Search className="h-6 w-6" aria-hidden="true" />}
          title="Nenhum tema encontrado"
          description="Nenhum tema corresponde à sua busca."
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDeckSearch('')}
              className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
            >
              Limpar busca
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredDecks.map((deck) => {
            const hasCards = deck.cardCount > 0;
            const isStartingOrdered = startingPracticeKey === `${deck.id}:ordered`;
            const isStartingShuffled = startingPracticeKey === `${deck.id}:shuffled`;

            return (
              <article
                key={deck.id}
                className="flex flex-col justify-between rounded-lg border border-border-subtle bg-surface-1 p-5 text-left"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <h2 className="truncate text-sm font-semibold text-text-primary">
                        {deck.name}
                      </h2>
                      <Badge variant={hasCards ? 'accent' : 'neutral'} size="sm" className="tabular-nums">
                        {formatCardCountLabel(deck.cardCount)}
                      </Badge>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton
                        size="sm"
                        aria-label={`Editar tema ${deck.name}`}
                        title="Editar tema"
                        onClick={() => setDeckModal({ open: true, mode: 'edit', deck })}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="danger"
                        aria-label={`Excluir tema ${deck.name}`}
                        title="Excluir tema"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget({ kind: 'deck', deck });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </IconButton>
                    </div>
                  </div>

                  {deck.description && (
                    <p className="line-clamp-2 max-w-prose text-xs leading-relaxed text-text-muted">
                      {deck.description}
                    </p>
                  )}
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
                  <Button
                    variant="highlight"
                    size="sm"
                    disabled={!hasCards || startingPracticeKey !== null}
                    loading={isStartingOrdered}
                    title={hasCards ? 'Praticar na ordem' : 'Adicione cartões para praticar'}
                    onClick={() => void handleStartPracticeForDeck(deck, 'ordered', 'grid')}
                    className="hover:bg-[var(--highlight-hover)] active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Praticar</span>
                  </Button>

                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!hasCards || startingPracticeKey !== null}
                    loading={isStartingShuffled}
                    aria-label={`Praticar ${deck.name} embaralhado`}
                    title={hasCards ? 'Praticar embaralhado' : 'Adicione cartões para praticar'}
                    onClick={() => void handleStartPracticeForDeck(deck, 'shuffled', 'grid')}
                    className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                  >
                    <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>

                  <Button
                    variant="secondary"
                    size="sm"
                    className="ml-auto hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                    onClick={() => openManageDeck(deck.id)}
                  >
                    Cartões
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {renderModals()}
    </div>
  );
}
