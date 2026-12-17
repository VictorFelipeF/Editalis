import { AlertBanner, Button, Modal } from '@renderer/components/ui';

export interface DeleteConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  busy?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: () => void;
}

/**
 * Explicit destructive confirmation modal for removing a flashcard theme or single card.
 */
export function DeleteConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Excluir',
  busy = false,
  error = null,
  onClose,
  onConfirm
}: DeleteConfirmModalProps) {
  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) {
          onClose();
        }
      }}
      closeOnBackdrop={!busy}
      size="sm"
      title={title}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={onClose}
            className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
          >
            Cancelar
          </Button>
          <Button
            variant="danger"
            loading={busy}
            onClick={onConfirm}
            className="hover:bg-danger-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}
        <p className="max-w-prose text-sm leading-relaxed text-text-muted">{message}</p>
      </div>
    </Modal>
  );
}
