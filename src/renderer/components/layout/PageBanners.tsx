import { AlertBanner, Button } from '@renderer/components/ui';

export interface PageBannersProps {
  conflictMessage?: string | null;
  onGoToToday?: () => void;
  onDismissConflict?: () => void;
  loadError?: string | null;
  onRetryLoad?: () => void;
  actionError?: string | null;
  onDismissActionError?: () => void;
  actionSuccess?: string | null;
  onDismissActionSuccess?: () => void;
}

/**
 * Standardized inline feedback banners for timer conflicts, load/action errors, and successes.
 */
export function PageBanners({
  conflictMessage = null,
  onGoToToday,
  onDismissConflict,
  loadError = null,
  onRetryLoad,
  actionError = null,
  onDismissActionError,
  actionSuccess = null,
  onDismissActionSuccess
}: PageBannersProps) {
  const errorText = actionError ?? loadError;

  return (
    <>
      {conflictMessage !== null && (
        <AlertBanner
          variant="warning"
          dismissLabel="Dispensar alerta"
          onDismiss={onDismissConflict}
          action={
            onGoToToday ? (
              <Button
                variant="secondary"
                size="sm"
                className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                onClick={onGoToToday}
              >
                Ir para Hoje
              </Button>
            ) : undefined
          }
        >
          <span className="font-medium">{conflictMessage}</span>
        </AlertBanner>
      )}

      {errorText !== null && (
        <AlertBanner
          variant="danger"
          dismissLabel="Dispensar erro"
          onDismiss={actionError !== null ? onDismissActionError : undefined}
          action={
            loadError !== null && onRetryLoad ? (
              <Button
                variant="secondary"
                size="sm"
                className="hover:bg-interactive active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                onClick={onRetryLoad}
              >
                Tentar novamente
              </Button>
            ) : undefined
          }
        >
          {errorText}
        </AlertBanner>
      )}

      {actionSuccess !== null && (
        <AlertBanner
          variant="success"
          dismissLabel="Dispensar mensagem"
          onDismiss={onDismissActionSuccess}
        >
          <span className="font-medium">{actionSuccess}</span>
        </AlertBanner>
      )}
    </>
  );
}
