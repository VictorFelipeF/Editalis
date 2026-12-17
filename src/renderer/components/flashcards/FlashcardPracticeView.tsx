import { useEffect } from 'react';
import {
  ArrowLeft,
  Check,
  ListOrdered,
  RotateCcw,
  RotateCw,
  Shuffle,
  X
} from 'lucide-react';
import { Badge, Button, Card, ProgressBar, cn } from '@renderer/components/ui';
import {
  formatCardCountLabel,
  getPracticeSummary,
  resolvePracticeKeyAction,
  type PracticeAnswer,
  type PracticeOrderMode,
  type PracticeSessionState
} from '@renderer/utils/flashcards-practice';

export interface FlashcardPracticeViewProps {
  session: PracticeSessionState;
  onFlip: () => void;
  onAnswer: (answer: PracticeAnswer) => void;
  onRestartMissed: () => void;
  onRestartAll: (orderMode: PracticeOrderMode) => void;
  onExit: () => void;
  onGoToCards: () => void;
  onGoToDecks: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

function isNonStageInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.closest('button:not([data-flashcard-stage]), a[href]') !== null;
}

/**
 * Focused free-practice stage for a flashcard theme with keyboard shortcuts
 * (Space/Enter to flip, 1 for Errei, 2 for Acertei, Esc to exit) and end-of-session summary.
 */
export function FlashcardPracticeView({
  session,
  onFlip,
  onAnswer,
  onRestartMissed,
  onRestartAll,
  onExit,
  onGoToCards,
  onGoToDecks
}: FlashcardPracticeViewProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const hasModalOpen =
        typeof document !== 'undefined' &&
        document.querySelector('[role="dialog"][aria-modal="true"]') !== null;

      const action = resolvePracticeKeyAction(
        {
          key: event.key,
          code: event.code,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          altKey: event.altKey,
          defaultPrevented: event.defaultPrevented
        },
        {
          isFinished: session.isFinished,
          isFlipped: session.isFlipped,
          isEditableTarget: isEditableElement(event.target),
          hasModalOpen
        }
      );

      if (!action) {
        return;
      }

      if (action === 'flip' && isNonStageInteractiveControl(event.target)) {
        return;
      }

      event.preventDefault();
      if (action === 'flip') {
        onFlip();
      } else if (action === 'answer_wrong') {
        onAnswer('wrong');
      } else if (action === 'answer_correct') {
        onAnswer('correct');
      } else if (action === 'exit') {
        onExit();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [session.isFinished, session.isFlipped, onFlip, onAnswer, onExit]);

  const totalInQueue = session.queue.length;
  const completedCount = session.correctCount + session.wrongCount;
  const currentPosition = Math.min(session.currentIndex + 1, totalInQueue);
  const currentCard = session.isFinished ? null : (session.queue[session.currentIndex] ?? null);
  const summary = getPracticeSummary(session);
  const nextOrderMode: PracticeOrderMode =
    session.orderMode === 'ordered' ? 'shuffled' : 'ordered';

  const modeBadgeLabel =
    session.roundKind === 'missed'
      ? 'Apenas erros'
      : session.orderMode === 'shuffled'
        ? 'Embaralhado'
        : 'Na ordem';

  if (session.isFinished) {
    const hasMissed = summary.missedCount > 0;
    return (
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
                {session.deckName}
              </h1>
              <Badge variant="accent" size="sm">
                Sessão concluída
              </Badge>
            </div>
            <p className="max-w-prose text-xs leading-relaxed text-text-muted">
              {hasMissed
                ? `Você revisou ${formatCardCountLabel(summary.total)} e marcou ${formatCardCountLabel(summary.missedCount)} para reforçar.`
                : `Você acertou todos os ${formatCardCountLabel(summary.total)} desta rodada.`}
            </p>
          </div>

          <Button
            variant="ghost"
            size="sm"
            onClick={onExit}
            className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Sair</span>
          </Button>
        </div>

        <Card padding="md">
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-border-subtle bg-surface-0 p-4">
                <p className="text-xs font-medium text-text-muted">Aproveitamento</p>
                <p className="mt-1 text-2xl font-semibold text-text-primary tabular-nums">
                  {summary.accuracyPercent}%
                </p>
                <p className="mt-1 text-xs text-text-muted tabular-nums">
                  {summary.correctCount} de {summary.total}
                </p>
              </div>

              <div className="rounded-lg border border-[var(--success-border)] bg-[var(--success-surface)] p-4">
                <p className="text-xs font-medium text-[var(--success-text)]">Acertos</p>
                <p className="mt-1 text-2xl font-semibold text-[var(--success-text)] tabular-nums">
                  {summary.correctCount}
                </p>
              </div>

              <div
                className={cn(
                  'rounded-lg border p-4',
                  hasMissed
                    ? 'border-[var(--danger-border)] bg-[var(--danger-surface)]'
                    : 'border-border-subtle bg-surface-0'
                )}
              >
                <p
                  className={cn(
                    'text-xs font-medium',
                    hasMissed ? 'text-[var(--danger-text)]' : 'text-text-muted'
                  )}
                >
                  Erros
                </p>
                <p
                  className={cn(
                    'mt-1 text-2xl font-semibold tabular-nums',
                    hasMissed ? 'text-[var(--danger-text)]' : 'text-text-primary'
                  )}
                >
                  {summary.wrongCount}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-4">
              {hasMissed && (
                <Button
                  variant="highlight"
                  size="md"
                  onClick={onRestartMissed}
                  className="hover:bg-[var(--highlight-hover)] active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span className="tabular-nums">
                    Refazer só os que errou ({summary.missedCount})
                  </span>
                </Button>
              )}

              <Button
                variant={hasMissed ? 'secondary' : 'primary'}
                size="md"
                onClick={() => onRestartAll('ordered')}
                className="active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              >
                <ListOrdered className="h-4 w-4" aria-hidden="true" />
                <span>Praticar tudo novamente</span>
              </Button>

              <Button
                variant="secondary"
                size="md"
                onClick={() => onRestartAll('shuffled')}
                className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              >
                <Shuffle className="h-4 w-4" aria-hidden="true" />
                <span>Embaralhar e praticar tudo</span>
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle pt-4">
              <Button
                variant="ghost"
                size="sm"
                onClick={onGoToCards}
                className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              >
                Voltar para os cartões
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={onGoToDecks}
                className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              >
                Voltar aos temas
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {/* Practice top bar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={onExit}
              className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Sair</span>
            </Button>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-semibold leading-tight tracking-[var(--tracking-display)] text-text-primary">
                {session.deckName}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={session.roundKind === 'missed' ? 'highlight' : 'accent'}
              size="sm"
            >
              {modeBadgeLabel}
            </Badge>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => onRestartAll(nextOrderMode)}
              className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              title={
                nextOrderMode === 'shuffled'
                  ? 'Reiniciar todos os cartões embaralhados'
                  : 'Reiniciar todos os cartões na ordem'
              }
            >
              {nextOrderMode === 'shuffled' ? (
                <>
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Embaralhar</span>
                </>
              ) : (
                <>
                  <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Na ordem</span>
                </>
              )}
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3 text-xs text-text-muted">
            <span className="font-medium text-text-primary tabular-nums">
              Cartão {currentPosition} / {totalInQueue}
            </span>
            <span className="tabular-nums">
              Acertos: {session.correctCount} · Erros: {session.wrongCount}
            </span>
          </div>
          <ProgressBar
            value={completedCount}
            max={totalInQueue}
            size="sm"
            label={`Progresso da prática: ${completedCount} de ${totalInQueue} cartões avaliados`}
          />
        </div>
      </div>

      {/* Central flashcard stage */}
      {currentCard && (
        <section
          aria-label="Cartão atual"
          onClick={onFlip}
          className="flex min-h-64 w-full cursor-pointer flex-col justify-between rounded-lg border border-border-subtle bg-surface-1 p-6 text-left shadow-[var(--shadow-sm)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:border-[var(--border-strong)] hover:bg-interactive"
        >
          <div className="flex items-center justify-between gap-2">
            <Badge variant={session.isFlipped ? 'accent' : 'neutral'} size="sm">
              {session.isFlipped ? 'Verso' : 'Frente'}
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              data-flashcard-stage="true"
              aria-pressed={session.isFlipped}
              onClick={(event) => {
                event.stopPropagation();
                onFlip();
              }}
              className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{session.isFlipped ? 'Ver só frente' : 'Virar'}</span>
            </Button>
          </div>

          <div aria-live="polite" className="my-6">
            {!session.isFlipped ? (
              <p className="max-w-prose text-base leading-relaxed font-medium text-text-primary whitespace-pre-wrap break-words">
                {currentCard.front}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1">
                  <span className="text-xs font-medium text-text-muted">Frente</span>
                  <p className="max-w-prose text-sm leading-relaxed text-text-muted whitespace-pre-wrap break-words">
                    {currentCard.front}
                  </p>
                </div>

                <div className="space-y-2 border-t border-border-subtle pt-4">
                  <span className="text-xs font-medium text-[var(--accent-text)]">Verso</span>
                  <p className="max-w-prose text-base leading-relaxed font-medium text-text-primary whitespace-pre-wrap break-words">
                    {currentCard.back}
                  </p>
                </div>
              </div>
            )}
          </div>

          <p className="text-xs text-text-muted">
            {!session.isFlipped
              ? 'Clique no cartão ou pressione Espaço para ver o verso.'
              : 'Avalie abaixo (1 para Errei, 2 para Acertei) ou clique para ver apenas a frente.'}
          </p>
        </section>
      )}

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {!session.isFlipped ? (
          <Button
            variant="primary"
            size="lg"
            className="min-w-48 hover:bg-accent-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
            onClick={onFlip}
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            <span>Mostrar verso</span>
            <span className="ml-1 text-xs">(Espaço)</span>
          </Button>
        ) : (
          <>
            <Button
              variant="danger"
              size="lg"
              className="min-w-40 hover:bg-danger-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              onClick={() => onAnswer('wrong')}
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>Errei</span>
              <span className="ml-1 text-xs">(1)</span>
            </Button>
            <Button
              variant="success"
              size="lg"
              className="min-w-40 hover:bg-success-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
              onClick={() => onAnswer('correct')}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>Acertei</span>
              <span className="ml-1 text-xs">(2)</span>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
