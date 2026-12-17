import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { BellRing, Check, Minimize2, Pause, Play } from 'lucide-react';
import type { TimerMode, TimerStatus } from '@shared/types';
import { AlertBanner, Button, cn } from '@renderer/components/ui';
import {
  getFullscreenActionState,
  getNextFocusTrapIndex,
  shouldDismissFullscreenOnKeyDown,
  shouldRestoreOverlayToggleFocus,
  shouldShowFullscreenPomodoroAlert,
  type FullscreenPomodoroAlert
} from '@renderer/utils/timer-fullscreen';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface TimerFullscreenOverlayProps {
  open: boolean;
  clockText: string;
  status: TimerStatus;
  mode: TimerMode;
  busy: boolean;
  finishing: boolean;
  hasBlockingModalOpen: boolean;
  error: string | null;
  pomodoroAlert: FullscreenPomodoroAlert | null;
  onPause: () => void;
  onResume: () => void;
  onFinish: () => void;
  onAdvancePhase: () => void;
  onDismissPomodoroAlert: () => void;
  onExit: () => void;
}

/**
 * Minimal full-window timer focus overlay covering only the Electron app viewport
 * with the live clock, Pause/Resume toggle, Finish trigger, and conditional Pomodoro/error alerts.
 */
export function TimerFullscreenOverlay({
  open,
  clockText,
  status,
  mode,
  busy,
  finishing,
  hasBlockingModalOpen,
  error,
  pomodoroAlert,
  onPause,
  onResume,
  onFinish,
  onAdvancePhase,
  onDismissPomodoroAlert,
  onExit
}: TimerFullscreenOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const toggleButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasBusyRef = useRef(busy);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldDismissFullscreenOnKeyDown(event, { open, finishing, hasBlockingModalOpen })) {
        event.preventDefault();
        onExit();
        return;
      }

      if (event.key === 'Tab' && !hasBlockingModalOpen) {
        const container = overlayRef.current;
        if (!container) {
          return;
        }
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        event.preventDefault();
        const activeIndex = focusables.indexOf(document.activeElement as HTMLElement);
        const nextIndex = getNextFocusTrapIndex(activeIndex, focusables.length, event.shiftKey);
        if (nextIndex !== null) {
          focusables[nextIndex]?.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, finishing, hasBlockingModalOpen, onExit]);

  useEffect(() => {
    if (open) {
      toggleButtonRef.current?.focus();
    }
  }, [open]);

  useEffect(() => {
    const container = overlayRef.current;
    const activeEl = document.activeElement;
    const focusOutsideOverlay =
      !container || !activeEl || activeEl === document.body || !container.contains(activeEl);

    if (
      shouldRestoreOverlayToggleFocus({
        open,
        wasBusy: wasBusyRef.current,
        busy,
        hasBlockingModalOpen,
        focusOutsideOverlay
      })
    ) {
      toggleButtonRef.current?.focus();
    }

    wasBusyRef.current = busy;
  }, [open, busy, hasBlockingModalOpen]);

  if (!open) {
    return null;
  }

  const actionState = getFullscreenActionState(status);
  const showPomodoroAlert = shouldShowFullscreenPomodoroAlert(mode, pomodoroAlert);

  const overlay = (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal="true"
      aria-label="Cronômetro em tela cheia"
      className="fixed inset-0 z-40 m-0 flex flex-col bg-surface-0 text-text-primary"
    >
      <div className="flex justify-end p-6">
        <Button
          variant="ghost"
          size="md"
          disabled={finishing}
          onClick={onExit}
          aria-label="Sair da tela cheia"
          title="Sair da tela cheia (Esc)"
          className="hover:bg-interactive active:translate-y-px focus-visible:ring-offset-surface-0 disabled:opacity-50"
        >
          <Minimize2 className="h-4 w-4" aria-hidden="true" />
          <span>Sair</span>
        </Button>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6 pb-12">
        <div
          aria-live="off"
          className="select-none font-mono text-timer-fullscreen font-semibold leading-none tracking-[var(--tracking-display)] text-text-primary tabular-nums"
        >
          {clockText}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button
            ref={toggleButtonRef}
            size="lg"
            variant={actionState.toggleVariant}
            disabled={busy}
            onClick={status === 'running' ? onPause : onResume}
            className={cn(
              'min-w-36 active:translate-y-px focus-visible:ring-offset-surface-0 disabled:opacity-50',
              status === 'running' ? 'hover:bg-interactive' : 'hover:bg-[var(--highlight-hover)]'
            )}
          >
            {status === 'running' ? (
              <Pause className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{actionState.toggleLabel}</span>
          </Button>

          <Button
            size="lg"
            variant={actionState.finishVariant}
            loading={finishing}
            disabled={busy && !finishing}
            onClick={onFinish}
            className={cn(
              'min-w-36 active:translate-y-px focus-visible:ring-offset-surface-0 disabled:opacity-50',
              status === 'running' ? 'hover:bg-accent-hover' : 'hover:bg-interactive'
            )}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>Concluir</span>
          </Button>
        </div>

        {(error !== null || showPomodoroAlert) && (
          <div className="w-full max-w-lg space-y-3">
            {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}

            {showPomodoroAlert && pomodoroAlert !== null && (
              <AlertBanner
                variant="accent"
                role="status"
                icon={<BellRing className="h-4 w-4 shrink-0" aria-hidden="true" />}
                dismissLabel="Dispensar alerta do Pomodoro"
                onDismiss={onDismissPomodoroAlert}
                action={
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={onAdvancePhase}
                    className="hover:bg-accent-hover active:translate-y-px disabled:opacity-50"
                  >
                    {pomodoroAlert.phase === 'focus' ? 'Iniciar pausa' : 'Próximo foco'}
                  </Button>
                }
              >
                <span className="font-medium">
                  {pomodoroAlert.phase === 'focus'
                    ? 'Bloco de foco concluído.'
                    : 'Pausa concluída.'}
                </span>
              </AlertBanner>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay;
}
