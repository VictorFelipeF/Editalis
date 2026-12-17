import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type {
  CreateFlashcardDeckInput,
  FlashcardDeckWithCount,
  UpdateFlashcardDeckInput
} from '@shared/types';
import {
  AlertBanner,
  Button,
  Modal,
  inputClassName,
  labelClassName,
  textareaClassName
} from '@renderer/components/ui';
import { getErrorMessage } from '@renderer/utils/format';

const MAX_NAME_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 300;

export interface DeckModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  deck?: FlashcardDeckWithCount | null;
  onClose: () => void;
  onSubmit: (
    payload: CreateFlashcardDeckInput | UpdateFlashcardDeckInput
  ) => Promise<void>;
}

/**
 * Modal dialog for creating or editing a global flashcard theme ("tema").
 */
export function DeckModal({ open, mode, deck = null, onClose, onSubmit }: DeckModalProps) {
  const formId = useId();
  const nameId = useId();
  const descId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (mode === 'edit' && deck) {
      setName(deck.name);
      setDescription(deck.description ?? '');
    } else {
      setName('');
      setDescription('');
    }
    setError(null);
    setSubmitting(false);

    const frame = window.requestAnimationFrame(() => {
      nameInputRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [open, mode, deck]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const trimmedName = name.trim();
    const trimmedDesc = description.trim();

    if (trimmedName.length === 0) {
      setError('Informe o nome do tema.');
      return;
    }
    if (trimmedName.length > MAX_NAME_LENGTH) {
      setError(`O nome do tema deve ter no máximo ${MAX_NAME_LENGTH} caracteres.`);
      return;
    }
    if (trimmedDesc.length > MAX_DESCRIPTION_LENGTH) {
      setError(`A descrição deve ter no máximo ${MAX_DESCRIPTION_LENGTH} caracteres.`);
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      await onSubmit({
        name: trimmedName,
        description: trimmedDesc.length > 0 ? trimmedDesc : null
      });
      onClose();
    } catch (err) {
      setError(
        getErrorMessage(
          err,
          mode === 'create'
            ? 'Não foi possível criar o tema.'
            : 'Não foi possível salvar as alterações do tema.'
        )
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) {
          onClose();
        }
      }}
      closeOnBackdrop={!submitting}
      size="md"
      title={mode === 'create' ? 'Novo tema de flashcards' : 'Editar tema'}
      subtitle="Temas ficam disponíveis em todos os seus planos de estudo."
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
            {mode === 'create' ? 'Criar tema' : 'Salvar alterações'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
        {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={nameId} className={labelClassName}>
              Nome do tema
            </label>
            <span className="text-xs text-text-muted tabular-nums">
              {name.trim().length}/{MAX_NAME_LENGTH}
            </span>
          </div>
          <input
            ref={nameInputRef}
            id={nameId}
            type="text"
            aria-label="Nome do tema"
            maxLength={MAX_NAME_LENGTH}
            placeholder="Ex.: Crase, Regência Verbal, Art. 5º CF"
            value={name}
            disabled={submitting}
            onChange={(event) => setName(event.target.value)}
            className={`${inputClassName} hover:border-[var(--border-strong)] active:border-accent focus-visible:ring-2 disabled:opacity-50`}
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={descId} className={labelClassName}>
              Descrição curta <span className="font-normal text-text-muted">(opcional)</span>
            </label>
            <span className="text-xs text-text-muted tabular-nums">
              {description.trim().length}/{MAX_DESCRIPTION_LENGTH}
            </span>
          </div>
          <textarea
            id={descId}
            rows={3}
            maxLength={MAX_DESCRIPTION_LENGTH}
            placeholder="Ex.: Casos obrigatórios, proibidos e facultativos."
            value={description}
            disabled={submitting}
            onChange={(event) => setDescription(event.target.value)}
            className={textareaClassName}
          />
        </div>
      </form>
    </Modal>
  );
}
