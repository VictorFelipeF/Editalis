import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { Flashcard, UpdateFlashcardInput } from '@shared/types';
import {
  AlertBanner,
  Button,
  Modal,
  labelClassName,
  textareaClassName
} from '@renderer/components/ui';
import { getErrorMessage } from '@renderer/utils/format';

const MAX_CARD_TEXT_LENGTH = 2000;

export interface CardEditModalProps {
  open: boolean;
  card: Flashcard | null;
  onClose: () => void;
  onSubmit: (cardId: number, patch: UpdateFlashcardInput) => Promise<void>;
}

/**
 * Modal dialog for editing an existing flashcard's front and back plain text.
 */
export function CardEditModal({ open, card, onClose, onSubmit }: CardEditModalProps) {
  const formId = useId();
  const frontId = useId();
  const backId = useId();
  const frontInputRef = useRef<HTMLTextAreaElement>(null);

  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !card) {
      return;
    }
    setFront(card.front);
    setBack(card.back);
    setError(null);
    setSubmitting(false);

    const frame = window.requestAnimationFrame(() => {
      frontInputRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [open, card]);

  async function saveCard() {
    if (!card || submitting) {
      return;
    }

    const trimmedFront = front.trim();
    const trimmedBack = back.trim();

    if (trimmedFront.length === 0) {
      setError('Preencha a frente do cartão.');
      return;
    }
    if (trimmedBack.length === 0) {
      setError('Preencha o verso do cartão.');
      return;
    }
    if (trimmedFront.length > MAX_CARD_TEXT_LENGTH || trimmedBack.length > MAX_CARD_TEXT_LENGTH) {
      setError(`Frente e verso devem ter no máximo ${MAX_CARD_TEXT_LENGTH} caracteres.`);
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      await onSubmit(card.id, { front: trimmedFront, back: trimmedBack });
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, 'Não foi possível salvar o cartão.'));
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void saveCard();
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void saveCard();
    }
  }

  return (
    <Modal
      open={open && card !== null}
      onClose={() => {
        if (!submitting) {
          onClose();
        }
      }}
      closeOnBackdrop={!submitting}
      size="lg"
      title="Editar cartão"
      subtitle="Use Ctrl+Enter (ou Cmd+Enter) para salvar rapidamente."
      footer={
        <>
          <Button
            variant="secondary"
            disabled={submitting}
            onClick={onClose}
            className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            loading={submitting}
            className="hover:bg-accent-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
          >
            Salvar cartão
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={frontId} className={labelClassName}>
              Frente
            </label>
            <span className="text-xs text-text-muted tabular-nums">
              {front.trim().length}/{MAX_CARD_TEXT_LENGTH}
            </span>
          </div>
          <textarea
            ref={frontInputRef}
            id={frontId}
            rows={4}
            maxLength={MAX_CARD_TEXT_LENGTH}
            value={front}
            disabled={submitting}
            onChange={(event) => setFront(event.target.value)}
            onKeyDown={handleTextareaKeyDown}
            className={textareaClassName}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={backId} className={labelClassName}>
              Verso
            </label>
            <span className="text-xs text-text-muted tabular-nums">
              {back.trim().length}/{MAX_CARD_TEXT_LENGTH}
            </span>
          </div>
          <textarea
            id={backId}
            rows={4}
            maxLength={MAX_CARD_TEXT_LENGTH}
            value={back}
            disabled={submitting}
            onChange={(event) => setBack(event.target.value)}
            onKeyDown={handleTextareaKeyDown}
            className={textareaClassName}
          />
        </div>
      </form>
    </Modal>
  );
}
