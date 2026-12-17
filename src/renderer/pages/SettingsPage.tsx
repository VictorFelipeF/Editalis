import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Monitor,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Sun,
  X
} from 'lucide-react';
import type { StudyPlan, ThemeMode, UpdateState } from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import { useUpdaterStore } from '@renderer/stores/updater.store';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  HoursMinutesInput,
  ProgressBar,
  cn,
  formatMinutesShort,
  inputClassName,
  labelClassName,
  parseHmToMinutes,
  splitMinutesToHm
} from '@renderer/components/ui';
import { PlanModal } from '@renderer/components/layout/PlanModal';
import { parseOptionalExamDateInput } from '@renderer/utils/exam-pace';
import { formatDatePtBr } from '@renderer/utils/format';

const MAX_DAILY_MINUTES = 1440;
const MAX_WEEKLY_MINUTES = 10080;
const MAX_REVIEW_INTERVAL_DAYS = 3650;
const MAX_REVIEW_INTERVAL_COUNT = 20;
const DEFAULT_REVIEW_INTERVALS = [1, 7, 30];

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemeMode;
  label: string;
  icon: typeof Sun;
}> = [
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Escuro', icon: Moon },
  { value: 'system', label: 'Sistema', icon: Monitor }
];

function parsePositiveIntInRange(
  raw: string,
  min: number,
  max: number,
  label: string
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, error: `${label} é obrigatório.` };
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return {
      ok: false,
      error: `${label} deve ser um inteiro entre ${min} e ${max}.`
    };
  }
  return { ok: true, value: parsed };
}

function sameNumberArray(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((val, idx) => val === b[idx]);
}

const LAST_CHECKED_FORMATTER = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
});

const TIMER_UPDATE_NOTE =
  'Cronômetro ativo — seu tempo já está salvo e será retomado ao reabrir.';

function formatLastCheckedAt(lastCheckedAt: string | null): string | null {
  if (!lastCheckedAt) {
    return null;
  }
  const parsed = new Date(lastCheckedAt);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return LAST_CHECKED_FORMATTER.format(parsed);
}

function formatUpdateBytes(bytes: number | null): string | null {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return null;
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function formatDownloadProgressBytes(
  downloadedBytes: number | null,
  totalBytes: number | null
): string | null {
  const downloadedLabel = formatUpdateBytes(downloadedBytes);
  if (!downloadedLabel) {
    return null;
  }
  const totalLabel = formatUpdateBytes(totalBytes);
  return totalLabel ? `${downloadedLabel} / ${totalLabel}` : downloadedLabel;
}

function getUpdateStatusDescription(state: UpdateState): string {
  const versionTag = state.availableVersion !== null ? `v${state.availableVersion}` : null;

  switch (state.status) {
    case 'unsupported':
      return 'Atualizações automáticas ficam ativas no aplicativo instalado (.deb).';
    case 'idle':
      return 'Nenhuma verificação realizada ainda.';
    case 'checking':
      return 'Verificando atualizações...';
    case 'up_to_date':
      return 'Você está na versão mais recente.';
    case 'available':
      return versionTag
        ? `Nova versão ${versionTag} disponível para instalação.`
        : 'Nova versão disponível para instalação.';
    case 'downloading':
      return versionTag ? `Baixando ${versionTag}...` : 'Baixando atualização...';
    case 'installing':
      return versionTag
        ? `Aguardando autorização do sistema e instalando ${versionTag}...`
        : 'Aguardando autorização do sistema e instalando...';
    case 'error':
      return state.errorMessage && state.errorMessage.trim().length > 0
        ? state.errorMessage
        : 'Não foi possível concluir a atualização do aplicativo.';
  }
}

/**
 * Application update status card rendered in Settings with manual check,
 * download progress, one-click installation, and error recovery actions.
 */
function AppUpdatesCard() {
  const updaterState = useUpdaterStore((state) => state.state);
  const busyAction = useUpdaterStore((state) => state.busyAction);
  const checkForUpdates = useUpdaterStore((state) => state.checkForUpdates);
  const installAndRestart = useUpdaterStore((state) => state.installAndRestart);
  const openRelease = useUpdaterStore((state) => state.openRelease);
  const showDownload = useUpdaterStore((state) => state.showDownload);
  const timer = useTimerStore((state) => state.timer);

  const {
    status,
    availableVersion,
    progressPercent,
    downloadedBytes,
    totalBytes,
    releaseUrl,
    downloadedFilePath,
    lastCheckedAt,
    noticeMessage,
    errorStage
  } = updaterState;

  const isInstallingOrDownloading = status === 'downloading' || status === 'installing';
  const isBusy = status === 'checking' || isInstallingOrDownloading || busyAction !== null;
  const isActionableUpdate =
    status === 'available' || status === 'downloading' || status === 'installing';
  const canRetryInstall = errorStage !== 'check' && availableVersion !== null;

  const statusText = getUpdateStatusDescription(updaterState);
  const formattedLastChecked =
    status !== 'unsupported' ? formatLastCheckedAt(lastCheckedAt) : null;
  const formattedDownloadBytes =
    status === 'downloading' ? formatDownloadProgressBytes(downloadedBytes, totalBytes) : null;
  const roundedProgress =
    progressPercent !== null ? Math.min(100, Math.max(0, Math.round(progressPercent))) : null;
  const installLabel =
    availableVersion !== null ? `Instalar v${availableVersion} e reiniciar` : 'Instalar e reiniciar';
  const showTimerReassurance =
    timer !== null && (isActionableUpdate || (status === 'error' && canRetryInstall));

  return (
    <Card
      title="Atualizações do aplicativo"
      subtitle="Verifica automaticamente novas versões no GitHub ao abrir o Editalis."
      action={
        <Badge variant="neutral" className="font-mono tabular-nums">
          v{updaterState.currentVersion}
        </Badge>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          {status === 'error' ? (
            <AlertBanner variant="danger">{statusText}</AlertBanner>
          ) : (
            <div role="status" aria-live={status === 'downloading' ? 'off' : 'polite'}>
              {status === 'downloading' ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="max-w-prose text-sm leading-relaxed text-text-primary tabular-nums">
                      {statusText}
                    </p>
                    <div className="flex items-center gap-2 text-xs font-medium text-text-muted tabular-nums">
                      {formattedDownloadBytes !== null && <span>{formattedDownloadBytes}</span>}
                      <span className="text-text-primary">
                        {roundedProgress !== null ? `${roundedProgress}%` : '...'}
                      </span>
                    </div>
                  </div>
                  <ProgressBar value={progressPercent ?? 0} size="md" label={statusText} />
                </div>
              ) : (
                <p
                  className={cn(
                    'max-w-prose text-sm leading-relaxed tabular-nums',
                    status === 'unsupported' ? 'text-text-muted' : 'text-text-primary'
                  )}
                >
                  {statusText}
                </p>
              )}
            </div>
          )}

          {formattedLastChecked !== null && (
            <p className="text-xs leading-relaxed text-text-muted tabular-nums">
              Última verificação: {formattedLastChecked}
            </p>
          )}
        </div>

        {noticeMessage !== null && status !== 'error' && (
          <AlertBanner variant="warning" role="status">
            {noticeMessage}
          </AlertBanner>
        )}

        {showTimerReassurance && (
          <AlertBanner variant="info" role="status">
            {TIMER_UPDATE_NOTE}
          </AlertBanner>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {releaseUrl !== null && (
              <Button variant="ghost" onClick={() => void openRelease()}>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{status === 'error' ? 'Ver no GitHub' : 'Ver notas da versão'}</span>
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status === 'error' ? (
              <>
                {downloadedFilePath !== null && (
                  <Button variant="secondary" onClick={() => void showDownload()}>
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Abrir pasta do instalador</span>
                  </Button>
                )}
                <Button
                  variant="secondary"
                  loading={busyAction !== null}
                  disabled={busyAction !== null}
                  onClick={() =>
                    void (canRetryInstall ? installAndRestart() : checkForUpdates())
                  }
                >
                  {busyAction === null && (
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Tentar novamente</span>
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  loading={status === 'checking' || busyAction === 'check'}
                  disabled={status === 'unsupported' || isBusy || busyAction !== null}
                  onClick={() => void checkForUpdates()}
                >
                  {status !== 'checking' && busyAction !== 'check' && (
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Verificar atualizações</span>
                </Button>

                {isActionableUpdate && (
                  <Button
                    variant="highlight"
                    loading={isInstallingOrDownloading || busyAction === 'install'}
                    disabled={busyAction !== null}
                    className="tabular-nums"
                    onClick={() => void installAndRestart()}
                  >
                    {status === 'available' && busyAction !== 'install' && (
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{installLabel}</span>
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}

/**
 * Application and active study plan settings page (goals, review intervals, Pomodoro,
 * theme preference, and plan management).
 */
export function SettingsPage() {
  const settings = useAppStore((state) => state.settings);
  const activePlan = useAppStore((state) => state.activePlan);
  const plans = useAppStore((state) => state.plans);
  const revision = useAppStore((state) => state.revision);
  const refreshPlans = useAppStore((state) => state.refreshPlans);
  const setActivePlan = useAppStore((state) => state.setActivePlan);
  const setTheme = useAppStore((state) => state.setTheme);
  const updateSettings = useAppStore((state) => state.updateSettings);
  const bumpRevision = useAppStore((state) => state.bumpRevision);

  // Active plan form state
  const [dailyHours, setDailyHours] = useState('2');
  const [dailyMinutes, setDailyMinutes] = useState('0');
  const [weeklyHours, setWeeklyHours] = useState('14');
  const [weeklyMinutes, setWeeklyMinutes] = useState('0');
  const [examDate, setExamDate] = useState('');
  const [hasBadExamDate, setHasBadExamDate] = useState(false);
  const examDateInputRef = useRef<HTMLInputElement | null>(null);
  const [reviewIntervals, setReviewIntervals] = useState<number[]>(DEFAULT_REVIEW_INTERVALS);
  const [newIntervalInput, setNewIntervalInput] = useState('');
  const [intervalError, setIntervalError] = useState<string | null>(null);
  const [planSaving, setPlanSaving] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planSuccess, setPlanSuccess] = useState<string | null>(null);

  // Pomodoro form state
  const [focusMinutes, setFocusMinutes] = useState('25');
  const [shortBreakMinutes, setShortBreakMinutes] = useState('5');
  const [longBreakMinutes, setLongBreakMinutes] = useState('15');
  const [cyclesBeforeLongBreak, setCyclesBeforeLongBreak] = useState('4');
  const [pomodoroSaving, setPomodoroSaving] = useState(false);
  const [pomodoroError, setPomodoroError] = useState<string | null>(null);
  const [pomodoroSuccess, setPomodoroSuccess] = useState<string | null>(null);

  // Plans management state
  const [allPlans, setAllPlans] = useState<StudyPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<StudyPlan | null>(null);
  const [confirmArchiveId, setConfirmArchiveId] = useState<number | null>(null);
  const [busyPlanId, setBusyPlanId] = useState<number | null>(null);
  const prevActivePlanIdRef = useRef<number | null>(null);

  useEffect(() => {
    if (!activePlan) {
      prevActivePlanIdRef.current = null;
      return;
    }

    const dailyHm = splitMinutesToHm(activePlan.dailyGoalMinutes);
    const weeklyHm = splitMinutesToHm(activePlan.weeklyGoalMinutes);

    setDailyHours(dailyHm.hours);
    setDailyMinutes(dailyHm.minutes);
    setWeeklyHours(weeklyHm.hours);
    setWeeklyMinutes(weeklyHm.minutes);
    setExamDate(activePlan.examDate ?? '');
    setHasBadExamDate(false);
    if (examDateInputRef.current) {
      examDateInputRef.current.value = activePlan.examDate ?? '';
    }
    setReviewIntervals([...activePlan.reviewIntervals]);
    setNewIntervalInput('');

    if (prevActivePlanIdRef.current !== activePlan.id) {
      setIntervalError(null);
      setPlanError(null);
      setPlanSuccess(null);
      prevActivePlanIdRef.current = activePlan.id;
    }
  }, [
    activePlan?.id,
    activePlan?.updatedAt,
    activePlan?.dailyGoalMinutes,
    activePlan?.weeklyGoalMinutes,
    activePlan?.examDate,
    activePlan?.reviewIntervals
  ]);

  useEffect(() => {
    if (!settings) {
      return;
    }
    setFocusMinutes(String(settings.pomodoroFocusMinutes));
    setShortBreakMinutes(String(settings.pomodoroShortBreakMinutes));
    setLongBreakMinutes(String(settings.pomodoroLongBreakMinutes));
    setCyclesBeforeLongBreak(String(settings.pomodoroCyclesBeforeLongBreak));
  }, [
    settings?.pomodoroFocusMinutes,
    settings?.pomodoroShortBreakMinutes,
    settings?.pomodoroLongBreakMinutes,
    settings?.pomodoroCyclesBeforeLongBreak
  ]);

  const loadAllPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError(null);
    try {
      const list = await api.plans.list({ includeArchived: true });
      setAllPlans(list);
    } catch (err) {
      setPlansError(err instanceof Error ? err.message : 'Erro ao carregar planos.');
    } finally {
      setPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAllPlans();
  }, [loadAllPlans, plans.length, revision]);

  function handleAddInterval() {
    setIntervalError(null);
    setPlanSuccess(null);

    if (reviewIntervals.length >= MAX_REVIEW_INTERVAL_COUNT) {
      setIntervalError(`Máximo de ${MAX_REVIEW_INTERVAL_COUNT} intervalos permitido.`);
      return;
    }

    const parsed = parsePositiveIntInRange(
      newIntervalInput,
      1,
      MAX_REVIEW_INTERVAL_DAYS,
      'Intervalo'
    );
    if (!parsed.ok) {
      setIntervalError(parsed.error);
      return;
    }

    if (reviewIntervals.includes(parsed.value)) {
      setIntervalError(`O intervalo de ${parsed.value}d já está na lista.`);
      return;
    }

    const next = [...reviewIntervals, parsed.value].sort((a, b) => a - b);
    setReviewIntervals(next);
    setNewIntervalInput('');
  }

  function handleRemoveInterval(days: number) {
    setIntervalError(null);
    setPlanSuccess(null);

    if (reviewIntervals.length <= 1) {
      setIntervalError('Mantenha ao menos 1 intervalo de revisão.');
      return;
    }

    setReviewIntervals((prev) => prev.filter((item) => item !== days));
  }

  async function handleSaveActivePlanSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePlan || planSaving) {
      return;
    }

    setPlanError(null);
    setPlanSuccess(null);

    const dailyParsed = parseHmToMinutes(dailyHours, dailyMinutes, MAX_DAILY_MINUTES, 'Meta diária');
    if (!dailyParsed.ok) {
      setPlanError(dailyParsed.error);
      return;
    }

    const weeklyParsed = parseHmToMinutes(
      weeklyHours,
      weeklyMinutes,
      MAX_WEEKLY_MINUTES,
      'Meta semanal'
    );
    if (!weeklyParsed.ok) {
      setPlanError(weeklyParsed.error);
      return;
    }

    if (reviewIntervals.length === 0) {
      setPlanError('Informe ao menos 1 intervalo de revisão.');
      return;
    }

    const examDateParsed = parseOptionalExamDateInput(
      examDate,
      hasBadExamDate || Boolean(examDateInputRef.current?.validity.badInput)
    );
    if (!examDateParsed.ok) {
      setPlanError(examDateParsed.error);
      return;
    }

    setPlanSaving(true);
    try {
      await api.plans.update(activePlan.id, {
        dailyGoalMinutes: dailyParsed.minutes,
        weeklyGoalMinutes: weeklyParsed.minutes,
        reviewIntervals,
        examDate: examDateParsed.value
      });
      await refreshPlans();
      bumpRevision();
      setPlanSuccess('Configurações do plano salvas.');
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : 'Não foi possível salvar o plano.');
    } finally {
      setPlanSaving(false);
    }
  }

  async function handleSavePomodoro(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pomodoroSaving) {
      return;
    }

    setPomodoroError(null);
    setPomodoroSuccess(null);

    const focusParsed = parsePositiveIntInRange(focusMinutes, 1, 180, 'Foco');
    if (!focusParsed.ok) {
      setPomodoroError(focusParsed.error);
      return;
    }
    const shortParsed = parsePositiveIntInRange(shortBreakMinutes, 1, 60, 'Pausa curta');
    if (!shortParsed.ok) {
      setPomodoroError(shortParsed.error);
      return;
    }
    const longParsed = parsePositiveIntInRange(longBreakMinutes, 1, 120, 'Pausa longa');
    if (!longParsed.ok) {
      setPomodoroError(longParsed.error);
      return;
    }
    const cyclesParsed = parsePositiveIntInRange(
      cyclesBeforeLongBreak,
      1,
      12,
      'Ciclos antes da pausa longa'
    );
    if (!cyclesParsed.ok) {
      setPomodoroError(cyclesParsed.error);
      return;
    }

    setPomodoroSaving(true);
    try {
      await updateSettings({
        pomodoroFocusMinutes: focusParsed.value,
        pomodoroShortBreakMinutes: shortParsed.value,
        pomodoroLongBreakMinutes: longParsed.value,
        pomodoroCyclesBeforeLongBreak: cyclesParsed.value
      });
      setPomodoroSuccess('Configurações do Pomodoro salvas.');
    } catch (err) {
      setPomodoroError(err instanceof Error ? err.message : 'Não foi possível salvar o Pomodoro.');
    } finally {
      setPomodoroSaving(false);
    }
  }

  async function handleSelectPlan(planId: number) {
    if (busyPlanId !== null) {
      return;
    }
    setBusyPlanId(planId);
    setPlansError(null);
    try {
      await setActivePlan(planId);
      setConfirmArchiveId(null);
    } catch (err) {
      setPlansError(err instanceof Error ? err.message : 'Não foi possível selecionar o plano.');
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handleArchivePlan(planId: number) {
    if (busyPlanId !== null) {
      return;
    }
    setBusyPlanId(planId);
    setPlansError(null);
    try {
      await api.plans.archive(planId);
      setConfirmArchiveId(null);
      await refreshPlans();
      bumpRevision();
    } catch (err) {
      setPlansError(err instanceof Error ? err.message : 'Não foi possível arquivar o plano.');
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handleUnarchivePlan(planId: number) {
    if (busyPlanId !== null) {
      return;
    }
    setBusyPlanId(planId);
    setPlansError(null);
    try {
      await api.plans.unarchive(planId);
      await refreshPlans();
      bumpRevision();
    } catch (err) {
      setPlansError(err instanceof Error ? err.message : 'Não foi possível reativar o plano.');
    } finally {
      setBusyPlanId(null);
    }
  }

  async function handlePlanModalSaved(savedPlan: StudyPlan, mode: 'create' | 'edit') {
    if (mode === 'create') {
      await setActivePlan(savedPlan.id);
    } else {
      await refreshPlans();
    }
    bumpRevision();
  }

  const activeCount = allPlans.filter((plan) => !plan.isArchived).length;
  const currentTheme: ThemeMode = settings?.theme ?? 'system';

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
          Configurações
        </h1>
        <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">
          Gerencie metas do plano ativo, intervalos de revisão, Pomodoro e planos de estudo.
        </p>
      </header>

      {/* Active plan goals & review intervals */}
      {activePlan && (
        <Card
          title="Metas e revisões do plano ativo"
          subtitle={`Ajustes aplicados a "${activePlan.name}"`}
          action={<Badge variant="accent">Plano ativo</Badge>}
        >
          <form onSubmit={handleSaveActivePlanSettings} className="space-y-5">
            {planError !== null && <AlertBanner variant="danger">{planError}</AlertBanner>}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <HoursMinutesInput
                label="Meta diária"
                hours={dailyHours}
                minutes={dailyMinutes}
                onHoursChange={(val) => {
                  setDailyHours(val);
                  setPlanSuccess(null);
                }}
                onMinutesChange={(val) => {
                  setDailyMinutes(val);
                  setPlanSuccess(null);
                }}
                maxHours={24}
                disabled={planSaving}
              />
              <HoursMinutesInput
                label="Meta semanal"
                hours={weeklyHours}
                minutes={weeklyMinutes}
                onHoursChange={(val) => {
                  setWeeklyHours(val);
                  setPlanSuccess(null);
                }}
                onMinutesChange={(val) => {
                  setWeeklyMinutes(val);
                  setPlanSuccess(null);
                }}
                maxHours={168}
                disabled={planSaving}
              />
            </div>

            <div className="space-y-1.5 border-t border-border-subtle pt-4">
              <label htmlFor="settings-plan-exam-date" className={labelClassName}>
                Data da prova (opcional)
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={examDateInputRef}
                  id="settings-plan-exam-date"
                  type="date"
                  aria-label="Data da prova (opcional)"
                  value={examDate}
                  disabled={planSaving}
                  onChange={(event) => {
                    setExamDate(event.target.value);
                    setHasBadExamDate(event.target.validity.badInput);
                    setPlanError(null);
                    setPlanSuccess(null);
                  }}
                  className={cn(inputClassName, 'w-48 tabular-nums')}
                />
                {(examDate !== '' || hasBadExamDate) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={planSaving}
                    onClick={() => {
                      setExamDate('');
                      setHasBadExamDate(false);
                      if (examDateInputRef.current) {
                        examDateInputRef.current.value = '';
                      }
                      setPlanError(null);
                      setPlanSuccess(null);
                    }}
                    className="shrink-0"
                  >
                    Limpar
                  </Button>
                )}
              </div>
              <p className="text-xs text-text-muted">
                Quando definida, exibe contagem regressiva e ritmo dos últimos 14 dias na tela Hoje.
              </p>
            </div>

            <div className="space-y-2.5 border-t border-border-subtle pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className={labelClassName}>Intervalos de revisão (em dias)</span>
                  <p className="mt-0.5 text-xs text-text-muted">
                    Alterar os intervalos afeta apenas novos agendamentos futuros.
                  </p>
                </div>
                {!sameNumberArray(reviewIntervals, DEFAULT_REVIEW_INTERVALS) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={planSaving}
                    onClick={() => {
                      setReviewIntervals([...DEFAULT_REVIEW_INTERVALS]);
                      setIntervalError(null);
                      setPlanSuccess(null);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Restaurar padrão (1d, 7d, 30d)</span>
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {reviewIntervals.map((days) => (
                  <span
                    key={days}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-surface)] py-0.5 pr-1 pl-2.5 text-xs font-medium text-[var(--accent-text)] tabular-nums"
                  >
                    <span>{days}d</span>
                    <button
                      type="button"
                      disabled={planSaving || reviewIntervals.length <= 1}
                      aria-label={`Remover intervalo de ${days} dias`}
                      title={
                        reviewIntervals.length <= 1
                          ? 'Mantenha ao menos 1 intervalo'
                          : `Remover ${days}d`
                      }
                      onClick={() => handleRemoveInterval(days)}
                      className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-[var(--accent-text)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive active:scale-95 motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>

              <div
                className="flex flex-wrap items-center gap-2 pt-1"
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    handleAddInterval();
                  }
                }}
              >
                <input
                  type="number"
                  min={1}
                  max={MAX_REVIEW_INTERVAL_DAYS}
                  step={1}
                  aria-label="Novo intervalo em dias"
                  value={newIntervalInput}
                  disabled={planSaving}
                  onChange={(event) => {
                    setNewIntervalInput(event.target.value);
                    setIntervalError(null);
                  }}
                  placeholder="Ex: 15"
                  className={cn(inputClassName, 'w-28 tabular-nums')}
                />
                <Button
                  variant="secondary"
                  size="md"
                  disabled={planSaving}
                  onClick={handleAddInterval}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Adicionar dia</span>
                </Button>
                {intervalError !== null && (
                  <span className="text-xs text-[var(--danger-text)]">{intervalError}</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
              <div className="min-h-5 text-xs">
                {planSuccess !== null && (
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--success-text)]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{planSuccess}</span>
                  </span>
                )}
              </div>
              <Button type="submit" loading={planSaving}>
                Salvar metas e revisões
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* Pomodoro & Appearance */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card
          className="lg:col-span-8"
          title="Pomodoro"
          subtitle="Apenas os blocos de foco somam nas horas líquidas. Pausas não são contabilizadas."
        >
          <form onSubmit={handleSavePomodoro} className="space-y-4">
            {pomodoroError !== null && <AlertBanner variant="danger">{pomodoroError}</AlertBanner>}

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="space-y-1.5">
                <label htmlFor="pomo-focus" className={labelClassName}>
                  Foco (min)
                </label>
                <input
                  id="pomo-focus"
                  type="number"
                  min={1}
                  max={180}
                  step={1}
                  aria-label="Foco em minutos"
                  value={focusMinutes}
                  disabled={pomodoroSaving}
                  onChange={(event) => {
                    setFocusMinutes(event.target.value);
                    setPomodoroSuccess(null);
                  }}
                  className={cn(inputClassName, 'tabular-nums')}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="pomo-short" className={labelClassName}>
                  Pausa curta (min)
                </label>
                <input
                  id="pomo-short"
                  type="number"
                  min={1}
                  max={60}
                  step={1}
                  aria-label="Pausa curta em minutos"
                  value={shortBreakMinutes}
                  disabled={pomodoroSaving}
                  onChange={(event) => {
                    setShortBreakMinutes(event.target.value);
                    setPomodoroSuccess(null);
                  }}
                  className={cn(inputClassName, 'tabular-nums')}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="pomo-long" className={labelClassName}>
                  Pausa longa (min)
                </label>
                <input
                  id="pomo-long"
                  type="number"
                  min={1}
                  max={120}
                  step={1}
                  aria-label="Pausa longa em minutos"
                  value={longBreakMinutes}
                  disabled={pomodoroSaving}
                  onChange={(event) => {
                    setLongBreakMinutes(event.target.value);
                    setPomodoroSuccess(null);
                  }}
                  className={cn(inputClassName, 'tabular-nums')}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="pomo-cycles" className={labelClassName}>
                  Ciclos p/ pausa longa
                </label>
                <input
                  id="pomo-cycles"
                  type="number"
                  min={1}
                  max={12}
                  step={1}
                  aria-label="Ciclos antes da pausa longa"
                  value={cyclesBeforeLongBreak}
                  disabled={pomodoroSaving}
                  onChange={(event) => {
                    setCyclesBeforeLongBreak(event.target.value);
                    setPomodoroSuccess(null);
                  }}
                  className={cn(inputClassName, 'tabular-nums')}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
              <div className="min-h-5 text-xs">
                {pomodoroSuccess !== null && (
                  <span className="inline-flex items-center gap-1 font-medium text-[var(--success-text)]">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{pomodoroSuccess}</span>
                  </span>
                )}
              </div>
              <Button type="submit" loading={pomodoroSaving}>
                Salvar Pomodoro
              </Button>
            </div>
          </form>
        </Card>

        <Card className="lg:col-span-4" title="Aparência" subtitle="Escolha o tema da interface.">
          <div className="space-y-2" role="radiogroup" aria-label="Tema da interface">
            {THEME_OPTIONS.map((option) => {
              const Icon = option.icon;
              const isSelected = currentTheme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => void setTheme(option.value).catch(() => {})}
                  className={cn(
                    'flex h-9 w-full cursor-pointer items-center justify-between rounded-md border px-3 text-sm transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
                    isSelected
                      ? 'border-[var(--accent-border)] bg-[var(--accent-surface)] font-medium text-[var(--accent-text)]'
                      : 'border-border-subtle bg-surface-0 text-text-muted hover:border-[var(--border-strong)] hover:bg-interactive hover:text-text-primary'
                  )}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{option.label}</span>
                  </span>
                  {isSelected && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      {/* Study Plans management */}
      <Card
        title="Planos de estudo"
        subtitle="Crie, edite, selecione, arquive ou reative planos sem perder histórico."
        action={
          <Button
            size="sm"
            onClick={() => {
              setEditingPlan(null);
              setPlanModalOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Novo plano</span>
          </Button>
        }
      >
        {plansError !== null && (
          <AlertBanner variant="danger" className="mb-4">
            {plansError}
          </AlertBanner>
        )}

        {plansLoading && allPlans.length === 0 ? (
          <p className="py-4 text-sm text-text-muted">Carregando planos...</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {allPlans.map((plan) => {
              const isCurrent = plan.id === activePlan?.id;
              const isBusy = busyPlanId === plan.id;
              const isConfirmingArchive = confirmArchiveId === plan.id;

              return (
                <li
                  key={plan.id}
                  className="flex flex-col gap-3 py-3.5 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'truncate text-sm font-medium',
                          plan.isArchived ? 'text-text-muted' : 'text-text-primary'
                        )}
                      >
                        {plan.name}
                      </span>
                      {isCurrent && !plan.isArchived && <Badge variant="accent">Ativo</Badge>}
                      {plan.isArchived && <Badge variant="neutral">Arquivado</Badge>}
                    </div>

                    {plan.description && (
                      <p className="max-w-prose text-xs leading-relaxed text-text-muted">
                        {plan.description}
                      </p>
                    )}

                    <p className="max-w-prose text-xs text-text-muted tabular-nums">
                      Meta: {formatMinutesShort(plan.dailyGoalMinutes)}/dia ·{' '}
                      {formatMinutesShort(plan.weeklyGoalMinutes)}/semana · Revisões:{' '}
                      {plan.reviewIntervals.map((d) => `${d}d`).join(', ')}
                      {plan.examDate !== null ? ` · Prova: ${formatDatePtBr(plan.examDate)}` : ''}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {!plan.isArchived && !isCurrent && (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={isBusy}
                        disabled={busyPlanId !== null && !isBusy}
                        onClick={() => void handleSelectPlan(plan.id)}
                      >
                        Selecionar
                      </Button>
                    )}

                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busyPlanId !== null}
                      onClick={() => {
                        setEditingPlan(plan);
                        setPlanModalOpen(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Editar</span>
                    </Button>

                    {!plan.isArchived ? (
                      isConfirmingArchive ? (
                        <div className="flex items-center gap-1.5 rounded-md border border-[var(--warning-border)] bg-[var(--warning-surface)] px-2.5 py-1">
                          <span className="text-xs font-medium text-[var(--warning-text)]">
                            {activeCount <= 1 ? 'Único plano ativo. Arquivar?' : 'Arquivar?'}
                          </span>
                          <Button
                            variant="danger"
                            size="sm"
                            loading={isBusy}
                            disabled={busyPlanId !== null && !isBusy}
                            onClick={() => void handleArchivePlan(plan.id)}
                          >
                            Confirmar
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => setConfirmArchiveId(null)}
                          >
                            Cancelar
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyPlanId !== null}
                          onClick={() => setConfirmArchiveId(plan.id)}
                        >
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Arquivar</span>
                        </Button>
                      )
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={isBusy}
                        disabled={busyPlanId !== null && !isBusy}
                        onClick={() => void handleUnarchivePlan(plan.id)}
                      >
                        <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reativar</span>
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {/* Application auto-updates */}
      <AppUpdatesCard />

      <PlanModal
        open={planModalOpen}
        onClose={() => {
          setPlanModalOpen(false);
          setEditingPlan(null);
        }}
        plan={editingPlan}
        onSaved={handlePlanModalSaved}
      />
    </div>
  );
}
