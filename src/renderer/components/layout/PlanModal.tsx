import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { StudyPlan } from '@shared/types';
import { api } from '@renderer/api/client';
import {
  AlertBanner,
  Button,
  HoursMinutesInput,
  Modal,
  cn,
  inputClassName,
  labelClassName,
  parseHmToMinutes,
  splitMinutesToHm,
  textareaClassName
} from '@renderer/components/ui';
import { parseOptionalExamDateInput } from '@renderer/utils/exam-pace';

export interface PlanModalProps {
  open: boolean;
  onClose: () => void;
  plan?: StudyPlan | null;
  onSaved?: (plan: StudyPlan, mode: 'create' | 'edit') => void | Promise<void>;
}

const DEFAULT_DAILY_MINUTES = 120;
const DEFAULT_WEEKLY_MINUTES = 840;
const MAX_DAILY_MINUTES = 1440;
const MAX_WEEKLY_MINUTES = 10080;

/**
 * Modal dialog to create a new study plan or edit an existing plan's details and goals.
 */
export function PlanModal({ open, onClose, plan = null, onSaved }: PlanModalProps) {
  const isEditing = plan !== null;
  const formId = useId();
  const nameId = useId();
  const descriptionId = useId();
  const examDateId = useId();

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

  useEffect(() => {
    if (!open) {
      return;
    }

    const dailyHm = splitMinutesToHm(plan ? plan.dailyGoalMinutes : DEFAULT_DAILY_MINUTES);
    const weeklyHm = splitMinutesToHm(plan ? plan.weeklyGoalMinutes : DEFAULT_WEEKLY_MINUTES);

    setName(plan?.name ?? '');
    setDescription(plan?.description ?? '');
    setDailyHours(dailyHm.hours);
    setDailyMinutes(dailyHm.minutes);
    setWeeklyHours(weeklyHm.hours);
    setWeeklyMinutes(weeklyHm.minutes);
    setExamDate(plan?.examDate ?? '');
    setHasBadExamDate(false);
    if (examDateInputRef.current) {
      examDateInputRef.current.value = plan?.examDate ?? '';
    }
    setError(null);
    setSubmitting(false);
  }, [open, plan]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName.length === 0) {
      setError('Informe o nome do plano.');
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
    const normalizedDescription = trimmedDescription.length > 0 ? trimmedDescription : null;
    const examDateParsed = parseOptionalExamDateInput(
      examDate,
      hasBadExamDate || Boolean(examDateInputRef.current?.validity.badInput)
    );
    if (!examDateParsed.ok) {
      setError(examDateParsed.error);
      return;
    }
    const normalizedExamDate = examDateParsed.value;

    setSubmitting(true);
    setError(null);

    try {
      const savedPlan =
        isEditing && plan
          ? await api.plans.update(plan.id, {
              name: trimmedName,
              description: normalizedDescription,
              dailyGoalMinutes: dailyParsed.minutes,
              weeklyGoalMinutes: weeklyParsed.minutes,
              examDate: normalizedExamDate
            })
          : await api.plans.create({
              name: trimmedName,
              description: normalizedDescription,
              dailyGoalMinutes: dailyParsed.minutes,
              weeklyGoalMinutes: weeklyParsed.minutes,
              examDate: normalizedExamDate
            });

      await onSaved?.(savedPlan, isEditing ? 'edit' : 'create');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o plano.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? 'Editar plano' : 'Novo plano de estudos'}
      subtitle={
        isEditing
          ? 'Atualize o nome, descrição e metas de horas líquidas deste plano.'
          : 'Cada plano mantém edital, ciclo, revisões e estatísticas independentes.'
      }
      size="md"
      closeOnBackdrop={!submitting}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} loading={submitting}>
            {isEditing ? 'Salvar alterações' : 'Criar plano'}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="space-y-4">
        {error !== null && <AlertBanner variant="danger">{error}</AlertBanner>}

        <div className="space-y-1.5">
          <label htmlFor={nameId} className={labelClassName}>
            Nome do plano
          </label>
          <input
            id={nameId}
            type="text"
            autoFocus
            maxLength={120}
            value={name}
            disabled={submitting}
            aria-label="Nome do plano"
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex: Concurso TRF / ENEM 2026 / OAB"
            className={`${inputClassName} hover:border-[var(--border-strong)] active:border-accent focus-visible:ring-2 disabled:opacity-50`}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={descriptionId} className={labelClassName}>
            Descrição (opcional)
          </label>
          <textarea
            id={descriptionId}
            rows={2}
            maxLength={500}
            value={description}
            disabled={submitting}
            aria-label="Descrição (opcional)"
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Observação curta sobre prova, banca ou objetivo"
            className={`${textareaClassName} resize-none`}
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
            disabled={submitting}
          />
          <HoursMinutesInput
            label="Meta semanal"
            hours={weeklyHours}
            minutes={weeklyMinutes}
            onHoursChange={setWeeklyHours}
            onMinutesChange={setWeeklyMinutes}
            maxHours={168}
            disabled={submitting}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={examDateId} className={labelClassName}>
            Data da prova (opcional)
          </label>
          <div className="flex items-center gap-2">
            <input
              ref={examDateInputRef}
              id={examDateId}
              type="date"
              aria-label="Data da prova (opcional)"
              value={examDate}
              disabled={submitting}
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
                disabled={submitting}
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
            Quando definida, exibe a contagem regressiva e o ritmo dos últimos 14 dias na tela Hoje.
          </p>
        </div>
      </form>
    </Modal>
  );
}
