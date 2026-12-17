import { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarCheck,
  ClipboardCheck,
  Layers,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sun,
  Timer,
  type LucideIcon
} from 'lucide-react';
import type { StudyPlan } from '@shared/types';
import { useAppStore, type AppRoute } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import { useUpdaterStore } from '@renderer/stores/updater.store';
import { cn, formatClock } from '@renderer/components/ui';
import appLogo from '../../../../build/icons/128x128.png';
import { PlanModal } from './PlanModal';

interface NavItem {
  route: Exclude<AppRoute, 'settings'>;
  label: string;
  icon: LucideIcon;
}

const NAV_ITEMS: readonly NavItem[] = [
  { route: 'today', label: 'Hoje', icon: CalendarCheck },
  { route: 'syllabus', label: 'Edital', icon: BookOpen },
  { route: 'cycle', label: 'Ciclo', icon: RefreshCw },
  { route: 'reviews', label: 'Revisões', icon: RotateCcw },
  { route: 'flashcards', label: 'Flashcards', icon: Layers },
  { route: 'mock_exams', label: 'Simulados', icon: ClipboardCheck },
  { route: 'stats', label: 'Estatísticas', icon: BarChart3 }
];

/**
 * Persistent left navigation sidebar with collapsible icon-only rail, plan switcher,
 * main routes, active timer pill, settings entry, and Light/Dark theme toggle.
 */
export function Sidebar() {
  const plans = useAppStore((state) => state.plans);
  const activePlan = useAppStore((state) => state.activePlan);
  const route = useAppStore((state) => state.route);
  const resolvedTheme = useAppStore((state) => state.resolvedTheme);
  const sidebarCollapsed = useAppStore((state) => state.sidebarCollapsed);
  const setRoute = useAppStore((state) => state.setRoute);
  const setActivePlan = useAppStore((state) => state.setActivePlan);
  const setTheme = useAppStore((state) => state.setTheme);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const bumpRevision = useAppStore((state) => state.bumpRevision);

  const timer = useTimerStore((state) => state.timer);
  const displaySeconds = useTimerStore((state) => state.displaySeconds);
  const updaterStatus = useUpdaterStore((state) => state.state.status);
  const availableVersion = useUpdaterStore((state) => state.state.availableVersion);

  const [planModalOpen, setPlanModalOpen] = useState(false);

  const isDark = resolvedTheme === 'dark';
  const showTimerPill = timer !== null && route !== 'today';
  const timerTargetLabel = timer?.targetType === 'mock_exam' ? 'Simulado' : 'Estudo ativo';
  const isTimerRunning = timer?.status === 'running';
  const hasAvailableUpdate = updaterStatus === 'available';
  const showUpdateDot = hasAvailableUpdate && route !== 'settings';
  const settingsActionLabel = hasAvailableUpdate
    ? availableVersion
      ? `Configurações (atualização v${availableVersion} disponível)`
      : 'Configurações (atualização disponível)'
    : 'Configurações';
  const themeActionLabel = isDark ? 'Alternar para tema claro' : 'Alternar para tema escuro';
  const collapseActionLabel = sidebarCollapsed ? 'Expandir barra lateral' : 'Recolher barra lateral';
  const brandTooltip = activePlan
    ? `Editalis — ${activePlan.name}`
    : 'Editalis';

  async function handlePlanChange(planId: number) {
    if (!Number.isFinite(planId) || planId === activePlan?.id) {
      return;
    }
    try {
      await setActivePlan(planId);
    } catch {
      // Store already captures and exposes the error state
    }
  }

  async function handlePlanCreated(created: StudyPlan) {
    try {
      await setActivePlan(created.id);
      bumpRevision();
    } catch {
      // Store already captures and exposes the error state
    }
  }

  function handleToggleTheme() {
    void setTheme(isDark ? 'light' : 'dark').catch(() => {
      // Store already captures and exposes the error state
    });
  }

  return (
    <>
      <aside
        className={cn(
          'flex h-full shrink-0 flex-col border-r border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] text-[var(--sidebar-foreground)] transition-[width] duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none',
          sidebarCollapsed ? 'w-16' : 'w-60'
        )}
      >
        {/* Top brand + collapse toggle + plan selector */}
        {sidebarCollapsed ? (
          <div className="flex flex-col items-center gap-2 border-b border-[var(--sidebar-divider)] px-2 py-3">
            <div
              title={brandTooltip}
              className="flex h-8 w-8 items-center justify-center"
            >
              <img
                src={appLogo}
                alt="Editalis"
                draggable={false}
                className="h-8 w-8 shrink-0 object-contain"
              />
            </div>

            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={collapseActionLabel}
              aria-expanded={false}
              title={collapseActionLabel}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-[var(--sidebar-muted)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-foreground)] active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setPlanModalOpen(true)}
              aria-label="Novo plano"
              title={activePlan ? `Novo plano (atual: ${activePlan.name})` : 'Novo plano'}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-[var(--sidebar-foreground)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-[var(--sidebar-hover)] active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="space-y-3 border-b border-[var(--sidebar-divider)] px-3 py-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 pl-1">
                <img
                  src={appLogo}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                  className="h-8 w-8 shrink-0 object-contain"
                />
                <span className="truncate text-sm font-semibold tracking-tight text-[var(--sidebar-foreground)]">
                  Editalis
                </span>
              </div>

              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={collapseActionLabel}
                aria-expanded={true}
                title={collapseActionLabel}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--sidebar-muted)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-foreground)] active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-2">
              <label htmlFor="sidebar-plan-select" className="sr-only">
                Plano ativo
              </label>
              <select
                id="sidebar-plan-select"
                aria-label="Plano ativo"
                value={activePlan?.id ?? ''}
                onChange={(event) => void handlePlanChange(Number(event.target.value))}
                className="h-8 w-full cursor-pointer rounded-md border border-transparent bg-surface-0 px-2 text-xs font-medium text-text-primary shadow-[var(--shadow-sm)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:border-[var(--sidebar-focus)] active:border-[var(--sidebar-focus)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {plans.map((plan) => (
                  <option key={plan.id} value={plan.id} className="bg-surface-0 text-text-primary">
                    {plan.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setPlanModalOpen(true)}
                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-xs font-medium text-[var(--sidebar-foreground)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-[var(--sidebar-hover)] active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Novo plano</span>
              </button>
            </div>
          </div>
        )}

        {/* Main navigation */}
        <nav
          aria-label="Navegação principal"
          className={cn(
            'flex-1 space-y-1 overflow-y-auto py-3',
            sidebarCollapsed ? 'px-2' : 'px-3'
          )}
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = route === item.route;
            return (
              <button
                key={item.route}
                type="button"
                onClick={() => setRoute(item.route)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={sidebarCollapsed ? item.label : undefined}
                title={sidebarCollapsed ? item.label : undefined}
                className={cn(
                  'flex h-9 cursor-pointer items-center rounded-md text-sm transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50',
                  sidebarCollapsed
                    ? 'mx-auto w-9 justify-center'
                    : 'w-full gap-2 px-2 text-left',
                  isActive
                    ? 'bg-[var(--sidebar-active-bg)] font-semibold text-[var(--sidebar-active-text)] shadow-[var(--shadow-sm)]'
                    : 'text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-foreground)]'
                )}
              >
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    isActive
                      ? 'text-[var(--sidebar-active-icon)]'
                      : 'text-[var(--sidebar-muted)]'
                  )}
                  aria-hidden="true"
                />
                {!sidebarCollapsed && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
                {!sidebarCollapsed && isActive && (
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-1 shrink-0 rounded-sm bg-[var(--highlight-vivid)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Active timer mini-indicator */}
        {showTimerPill && (
          <div className={cn('pb-2', sidebarCollapsed ? 'flex justify-center px-2' : 'px-3')}>
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => setRoute('today')}
                aria-label={`${timerTargetLabel} ${formatClock(displaySeconds)}. Ir para Hoje`}
                title={`${timerTargetLabel}: ${formatClock(displaySeconds)} — Ir para Hoje`}
                className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-[var(--highlight-vivid)] bg-[var(--sidebar-active-bg)] text-[var(--sidebar-active-text)] shadow-[var(--shadow-sm)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:border-[var(--highlight-hover)] active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Timer className="h-4 w-4" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute top-1 right-1 h-2 w-2 rounded-full',
                    isTimerRunning ? 'bg-[var(--highlight-vivid)]' : 'bg-warning'
                  )}
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setRoute('today')}
                title="Ir para Hoje e acompanhar o cronômetro"
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--highlight-vivid)] bg-[var(--sidebar-active-bg)] px-2 py-2 text-left shadow-[var(--shadow-sm)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:border-[var(--highlight-hover)] active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'h-2 w-2 shrink-0 rounded-full',
                      isTimerRunning ? 'bg-[var(--highlight-vivid)]' : 'bg-warning'
                    )}
                  />
                  <span className="truncate text-xs font-medium text-[var(--sidebar-active-text)]">
                    {timerTargetLabel}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-xs font-semibold text-[var(--highlight-text)] tabular-nums">
                  {formatClock(displaySeconds)}
                </span>
              </button>
            )}
          </div>
        )}

        {/* Footer: Settings + Theme Toggle */}
        <div
          className={cn(
            'space-y-1 border-t border-[var(--sidebar-divider)] py-3',
            sidebarCollapsed ? 'px-2' : 'px-3'
          )}
        >
          <button
            type="button"
            onClick={() => setRoute('settings')}
            aria-current={route === 'settings' ? 'page' : undefined}
            aria-label={sidebarCollapsed || hasAvailableUpdate ? settingsActionLabel : undefined}
            title={sidebarCollapsed || hasAvailableUpdate ? settingsActionLabel : undefined}
            className={cn(
              'relative flex h-9 cursor-pointer items-center rounded-md text-sm transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50',
              sidebarCollapsed
                ? 'mx-auto w-9 justify-center'
                : 'w-full gap-2 px-2 text-left',
              route === 'settings'
                ? 'bg-[var(--sidebar-active-bg)] font-semibold text-[var(--sidebar-active-text)] shadow-[var(--shadow-sm)]'
                : 'text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-foreground)]'
            )}
          >
            <Settings
              className={cn(
                'h-4 w-4 shrink-0',
                route === 'settings'
                  ? 'text-[var(--sidebar-active-icon)]'
                  : 'text-[var(--sidebar-muted)]'
              )}
              aria-hidden="true"
            />
            {sidebarCollapsed && showUpdateDot && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[var(--highlight-vivid)] ring-2 ring-[var(--sidebar-active-bg)]"
              />
            )}
            {!sidebarCollapsed && <span className="min-w-0 flex-1 truncate">Configurações</span>}
            {!sidebarCollapsed && showUpdateDot && (
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full bg-[var(--highlight-vivid)] ring-2 ring-[var(--sidebar-active-bg)]"
              />
            )}
            {!sidebarCollapsed && route === 'settings' && (
              <span
                aria-hidden="true"
                className="h-3.5 w-1 shrink-0 rounded-sm bg-[var(--highlight-vivid)]"
              />
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={themeActionLabel}
            title={sidebarCollapsed ? themeActionLabel : undefined}
            className={cn(
              'flex h-9 cursor-pointer items-center rounded-md text-sm text-[var(--sidebar-muted)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-foreground)] active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sidebar-focus)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)] disabled:cursor-not-allowed disabled:opacity-50',
              sidebarCollapsed
                ? 'mx-auto w-9 justify-center'
                : 'w-full gap-2 px-2 text-left'
            )}
          >
            {isDark ? (
              <Sun className="h-4 w-4 shrink-0 text-[var(--sidebar-foreground)]" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 shrink-0 text-[var(--sidebar-muted)]" aria-hidden="true" />
            )}
            {!sidebarCollapsed && (
              <span className="truncate">{isDark ? 'Tema claro' : 'Tema escuro'}</span>
            )}
          </button>
        </div>
      </aside>

      <PlanModal
        open={planModalOpen}
        onClose={() => setPlanModalOpen(false)}
        onSaved={handlePlanCreated}
      />
    </>
  );
}
