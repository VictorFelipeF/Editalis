import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArchiveRestore, ArrowRight, Moon, Sun } from 'lucide-react';
import appLogo from '../../../build/icons/128x128.png';
import type { StudyPlan } from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  HoursMinutesInput,
  cn,
  formatMinutesShort,
  inputClassName,
  labelClassName,
  parseHmToMinutes
} from '@renderer/components/ui';
import { parseOptionalExamDateInput } from '@renderer/utils/exam-pace';

const MAX_DAILY_MINUTES = 1440;
const MAX_WEEKLY_MINUTES = 10080;

/**
 * First-run centered onboarding view for creating the first study plan or restoring an archived plan.
 */
export function OnboardingPage() {
  const resolvedTheme = useAppStore((state) => state.resolvedTheme);
  const setTheme = useAppStore((state) => state.setTheme);
  const setActivePlan = useAppStore((state) => state.setActivePlan);
  const setRoute = useAppStore((state) => state.setRoute);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [dailyHours, setDailyHours] = useState('2');
  const [dailyMinutes, setDailyMinutes] = useState('0');
  const [weeklyHours, setWeeklyHours] = useState('14');
  const [weeklyMinutes, setWeeklyMinutes] = useState('0');
  const [examDate, setExamDate] = useState('');
  const [hasBadExamDate, setHasBadExamDate] = useState(false);
  const examDateInputRef = useRef<HTMLInputElement | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [archivedPlans, setArchivedPlans] = useState<StudyPlan[]>([]);
  const [restoringPlanId, setRestoringPlanId] = useState<number | null>(null);

  const isDark = resolvedTheme === 'dark';

  useEffect(() => {
    let cancelled = false;

    async function loadArchivedPlans() {
      try {
        const allPlans = await api.plans.list({ includeArchived: true });
        if (!cancelled) {
          setArchivedPlans(allPlans.filter((plan) => plan.isArchived));
        }
      } catch {
        // Ignore archived lookup failures during onboarding; user can still create a new plan
      }
    }

    void loadArchivedPlans();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || restoringPlanId !== null) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setError('Informe um nome para o seu plano de estudos.');
      return;
    }

    const dailyParsed = parseHmToMinutes(dailyHours, dailyMinutes, MAX_DAILY_MINUTES, 'Meta diária');
    if (!dailyParsed.ok) {
      setError(dailyParsed.error);
      return;
    }

    const weeklyParsed = parseHmToMinutes(
      weeklyHours,
      weeklyMinutes,
      MAX_WEEKLY_MINUTES,
      'Meta semanal'
    );
    if (!weeklyParsed.ok) {
      setError(weeklyParsed.error);
      return;
    }

    const trimmedDescription = description.trim();
    const examDateParsed = parseOptionalExamDateInput(
      examDate,
      hasBadExamDate || Boolean(examDateInputRef.current?.validity.badInput)
    );
    if (!examDateParsed.ok) {
      setError(examDateParsed.error);
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const created = await api.plans.create({
        name: trimmedName,
        description: trimmedDescription.length > 0 ? trimmedDescription : null,
        dailyGoalMinutes: dailyParsed.minutes,
        weeklyGoalMinutes: weeklyParsed.minutes,
        examDate: examDateParsed.value
      });
      await setActivePlan(created.id);
      setRoute('today');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar o plano.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRestorePlan(planId: number) {
    if (submitting || restoringPlanId !== null) {
      return;
    }
    setRestoringPlanId(planId);
    setError(null);

    try {
      await api.plans.unarchive(planId);
      await setActivePlan(planId);
      setRoute('today');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível reativar o plano.');
      setRestoringPlanId(null);
    }
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-surface-0 px-6 py-10 text-text-primary">
      <div className="absolute top-4 right-4">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void setTheme(isDark ? 'light' : 'dark').catch(() => {})}
          aria-label={isDark ? 'Alternar para tema claro' : 'Alternar para tema escuro'}
        >
          {isDark ? (
            <>
              <Sun className="h-4 w-4 text-warning" aria-hidden="true" />
              <span>Claro</span>
            </>
          ) : (
            <>
              <Moon className="h-4 w-4 text-text-muted" aria-hidden="true" />
              <span>Escuro</span>
            </>
          )}
        </Button>
      </div>

      <main className="mx-auto w-full max-w-lg space-y-6">
        <div className="space-y-2 text-left">
          <div className="flex items-center gap-3">
            <img
              src={appLogo}
              alt=""
              aria-hidden="true"
              draggable={false}
              className="h-10 w-10 shrink-0 object-contain"
            />
            <div>
              <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
                Bem-vindo ao Editalis
              </h1>
              <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">
                {archivedPlans.length > 0
                  ? 'Crie um novo plano ou reative um plano arquivado para continuar.'
                  : 'Crie seu primeiro plano de estudos e defina suas metas diária e semanal.'}
              </p>
            </div>
          </div>
        </div>

        <Card>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}

            <div className="space-y-1.5">
              <label htmlFor="onboarding-plan-name" className={labelClassName}>
                Nome do plano
              </label>
              <input
                id="onboarding-plan-name"
                type="text"
                autoFocus
                maxLength={120}
                aria-label="Nome do plano"
                value={name}
                disabled={submitting || restoringPlanId !== null}
                onChange={(event) => setName(event.target.value)}
                placeholder="Ex: Concurso Auditor / Vestibular / OAB"
                className={cn(
                  inputClassName,
                  'hover:border-[var(--border-strong)] active:border-accent focus-visible:ring-2 disabled:opacity-50'
                )}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onboarding-plan-description" className={labelClassName}>
                Descrição curta (opcional)
              </label>
              <input
                id="onboarding-plan-description"
                type="text"
                maxLength={500}
                aria-label="Descrição curta (opcional)"
                value={description}
                disabled={submitting || restoringPlanId !== null}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Ex: Edital verticalizado e revisões 1/7/30 dias"
                className={inputClassName}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <HoursMinutesInput
                label="Meta diária"
                hours={dailyHours}
                minutes={dailyMinutes}
                onHoursChange={setDailyHours}
                onMinutesChange={setDailyMinutes}
                maxHours={24}
                hint="Padrão sugerido: 2h"
                disabled={submitting || restoringPlanId !== null}
              />
              <HoursMinutesInput
                label="Meta semanal"
                hours={weeklyHours}
                minutes={weeklyMinutes}
                onHoursChange={setWeeklyHours}
                onMinutesChange={setWeeklyMinutes}
                maxHours={168}
                hint="Padrão sugerido: 14h"
                disabled={submitting || restoringPlanId !== null}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="onboarding-plan-exam-date" className={labelClassName}>
                Data da prova (opcional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  ref={examDateInputRef}
                  id="onboarding-plan-exam-date"
                  type="date"
                  aria-label="Data da prova (opcional)"
                  value={examDate}
                  disabled={submitting || restoringPlanId !== null}
                  onChange={(event) => {
                    setExamDate(event.target.value);
                    setHasBadExamDate(event.target.validity.badInput);
                  }}
                  className={cn(inputClassName, 'tabular-nums')}
                />
                {(examDate !== '' || hasBadExamDate) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={submitting || restoringPlanId !== null}
                    onClick={() => {
                      setExamDate('');
                      setHasBadExamDate(false);
                      if (examDateInputRef.current) {
                        examDateInputRef.current.value = '';
                      }
                    }}
                    className="shrink-0"
                  >
                    Limpar
                  </Button>
                )}
              </div>
              <p className="text-xs text-text-muted">
                Deixe em branco para estudo pré-edital ou informe a data prevista da prova.
              </p>
            </div>

            <div className="pt-1">
              <Button
                type="submit"
                variant="highlight"
                size="lg"
                loading={submitting}
                disabled={restoringPlanId !== null}
                className="w-full"
              >
                <span>Criar plano e começar</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </form>
        </Card>

        {archivedPlans.length > 0 && (
          <Card
            title="Planos arquivados"
            subtitle="Você pode reativar um plano existente com todo o histórico preservado."
          >
            <ul className="divide-y divide-border-subtle">
              {archivedPlans.map((plan) => (
                <li
                  key={plan.id}
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-text-primary">
                        {plan.name}
                      </span>
                      <Badge variant="neutral">Arquivado</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-text-muted tabular-nums">
                      Meta: {formatMinutesShort(plan.dailyGoalMinutes)}/dia ·{' '}
                      {formatMinutesShort(plan.weeklyGoalMinutes)}/semana
                    </p>
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    loading={restoringPlanId === plan.id}
                    disabled={
                      submitting || (restoringPlanId !== null && restoringPlanId !== plan.id)
                    }
                    onClick={() => void handleRestorePlan(plan.id)}
                  >
                    <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reativar</span>
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </main>
    </div>
  );
}
