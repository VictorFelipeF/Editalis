import { Download } from 'lucide-react';
import { useAppStore } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import { useUpdaterStore } from '@renderer/stores/updater.store';
import { Badge, Button } from '@renderer/components/ui';

const TIMER_SAVED_TOOLTIP =
  'Cronômetro ativo — seu tempo já está salvo e será retomado ao reabrir.';

/**
 * Compact header update control placed next to the active plan badge (or Flashcards actions).
 * Renders nothing while idle, checking, up to date, unsupported, or on passive check failures.
 */
export function UpdateHeaderAction() {
  const updaterState = useUpdaterStore((state) => state.state);
  const busyAction = useUpdaterStore((state) => state.busyAction);
  const installAndRestart = useUpdaterStore((state) => state.installAndRestart);
  const setRoute = useAppStore((state) => state.setRoute);
  const timer = useTimerStore((state) => state.timer);

  const {
    status,
    availableVersion,
    progressPercent,
    noticeMessage,
    errorStage,
    errorMessage
  } = updaterState;

  if (
    status === 'idle' ||
    status === 'checking' ||
    status === 'up_to_date' ||
    status === 'unsupported'
  ) {
    return null;
  }

  if (status === 'error') {
    if (errorStage !== 'check') {
      return (
        <Button
          variant="danger"
          size="sm"
          title={errorMessage ?? 'Erro ao atualizar — abrir Configurações'}
          onClick={() => setRoute('settings')}
        >
          Erro ao atualizar
        </Button>
      );
    }
    return null;
  }

  const versionTag = availableVersion ? `v${availableVersion}` : 'atualização';
  const isBusy =
    status === 'downloading' || status === 'installing' || busyAction === 'install';

  const label =
    status === 'downloading'
      ? progressPercent !== null
        ? `Baixando ${versionTag} · ${Math.round(progressPercent)}%`
        : `Baixando ${versionTag}...`
      : status === 'installing'
        ? `Instalando ${versionTag}...`
        : `Instalar ${versionTag} e reiniciar`;

  const tooltipParts = [
    noticeMessage,
    timer !== null ? TIMER_SAVED_TOOLTIP : null
  ].filter((part): part is string => Boolean(part));

  const title =
    tooltipParts.length > 0
      ? tooltipParts.join(' ')
      : status === 'available'
        ? `Baixar e instalar ${versionTag} e reiniciar`
        : undefined;

  return (
    <Button
      variant="highlight"
      size="sm"
      loading={isBusy}
      disabled={busyAction !== null}
      title={title}
      className="tabular-nums"
      onClick={() => void installAndRestart()}
    >
      {status === 'available' && !isBusy && (
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{label}</span>
    </Button>
  );
}

export interface PlanHeaderActionsProps {
  planName: string;
}

/**
 * Right-aligned header cluster pairing any ready app update action with the active plan badge.
 */
export function PlanHeaderActions({ planName }: PlanHeaderActionsProps) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <UpdateHeaderAction />
      <Badge variant="accent">{planName}</Badge>
    </div>
  );
}
