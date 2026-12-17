import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
  type Ref
} from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { cn } from '@renderer/utils/cn';
import { formatDurationShort, formatMinutesShort } from '@renderer/utils/format';

export { cn, formatDurationShort, formatMinutesShort };

/**
 * Shared form control styles mapped strictly to semantic tokens.
 */
export const inputClassName =
  'h-9 w-full rounded-md border border-border-subtle bg-surface-0 px-3 text-sm text-text-primary placeholder:text-text-muted transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:border-[var(--border-strong)] active:border-accent focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40 disabled:cursor-not-allowed disabled:opacity-50';

export const textareaClassName =
  'w-full rounded-md border border-border-subtle bg-surface-0 px-3 py-2 text-sm leading-relaxed text-text-primary placeholder:text-text-muted transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:border-[var(--border-strong)] active:border-accent focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus/40 disabled:cursor-not-allowed disabled:opacity-50';

export const checkboxClassName =
  'h-4 w-4 shrink-0 cursor-pointer rounded-sm border border-[var(--border-strong)] bg-surface-0 accent-[var(--accent)] transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:border-accent active:scale-95 motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1 disabled:cursor-not-allowed disabled:opacity-50';

export const labelClassName = 'block text-xs font-medium text-text-primary';

/**
 * Splits a minute total into `{ hours, minutes }` string values for numeric inputs.
 */
export function splitMinutesToHm(totalMinutes: number): { hours: string; minutes: string } {
  const safe = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0;
  return {
    hours: String(Math.floor(safe / 60)),
    minutes: String(safe % 60)
  };
}

/**
 * Parses and validates hours and minutes strings into total positive minutes within `maxMinutes`.
 */
export function parseHmToMinutes(
  hoursText: string,
  minutesText: string,
  maxMinutes: number,
  fieldLabel: string
): { ok: true; minutes: number } | { ok: false; error: string } {
  const trimmedHours = hoursText.trim();
  const trimmedMinutes = minutesText.trim();
  const hours = trimmedHours === '' ? 0 : Number(trimmedHours);
  const minutes = trimmedMinutes === '' ? 0 : Number(trimmedMinutes);

  if (
    !Number.isInteger(hours) ||
    hours < 0 ||
    !Number.isInteger(minutes) ||
    minutes < 0 ||
    minutes > 59
  ) {
    return {
      ok: false,
      error: `${fieldLabel}: informe horas inteiras (≥ 0) e minutos entre 0 e 59.`
    };
  }

  const total = hours * 60 + minutes;
  if (total <= 0) {
    return { ok: false, error: `${fieldLabel} deve ser maior que zero.` };
  }
  if (total > maxMinutes) {
    return {
      ok: false,
      error: `${fieldLabel} não pode ultrapassar ${formatMinutesShort(maxMinutes)}.`
    };
  }

  return { ok: true, minutes: total };
}

export interface HoursMinutesInputProps {
  label: string;
  hours: string;
  minutes: string;
  onHoursChange: (value: string) => void;
  onMinutesChange: (value: string) => void;
  maxHours?: number;
  hint?: string;
  disabled?: boolean;
}

/**
 * Paired hours and minutes numeric inputs with aligned unit suffixes.
 */
export function HoursMinutesInput({
  label,
  hours,
  minutes,
  onHoursChange,
  onMinutesChange,
  maxHours = 168,
  hint,
  disabled = false
}: HoursMinutesInputProps) {
  const baseId = useId();

  return (
    <div className="space-y-1.5">
      <label htmlFor={`${baseId}-h`} className={labelClassName}>
        {label}
      </label>
      <div className="grid grid-cols-2 gap-2">
        <div className="relative">
          <input
            id={`${baseId}-h`}
            type="number"
            min={0}
            max={maxHours}
            step={1}
            value={hours}
            disabled={disabled}
            aria-label={`${label} (horas)`}
            onChange={(event) => onHoursChange(event.target.value)}
            className={cn(inputClassName, 'pr-8 tabular-nums')}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-text-muted"
          >
            h
          </span>
        </div>
        <div className="relative">
          <input
            id={`${baseId}-m`}
            type="number"
            min={0}
            max={59}
            step={1}
            value={minutes}
            disabled={disabled}
            aria-label={`${label} (minutos)`}
            onChange={(event) => onMinutesChange(event.target.value)}
            className={cn(inputClassName, 'pr-10 tabular-nums')}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-text-muted"
          >
            min
          </span>
        </div>
      </div>
      {hint !== undefined && <p className="text-xs leading-relaxed text-text-muted">{hint}</p>}
    </div>
  );
}

/**
 * Formats a duration in seconds as a fixed-width `HH:MM:SS` clock string.
 */
export function formatClock(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const secs = safeSeconds % 60;

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export type ButtonVariant =
  | 'primary'
  | 'highlight'
  | 'secondary'
  | 'ghost'
  | 'danger'
  | 'success';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'border border-accent bg-accent text-accent-foreground shadow-[var(--shadow-sm)] hover:border-accent-hover hover:bg-accent-hover active:translate-y-px motion-reduce:transform-none',
  highlight:
    'border border-[var(--highlight)] bg-[var(--highlight)] text-[var(--highlight-foreground)] shadow-[var(--shadow-sm)] hover:border-[var(--highlight-hover)] hover:bg-[var(--highlight-hover)] active:translate-y-px motion-reduce:transform-none',
  secondary:
    'border border-border-subtle bg-surface-elevated text-text-primary shadow-[var(--shadow-sm)] hover:border-[var(--border-strong)] hover:bg-interactive active:translate-y-px active:bg-interactive-hover motion-reduce:transform-none',
  ghost:
    'border border-transparent bg-transparent text-text-muted hover:bg-interactive hover:text-text-primary active:translate-y-px active:bg-interactive-hover motion-reduce:transform-none',
  danger:
    'border border-danger bg-danger text-danger-foreground shadow-[var(--shadow-sm)] hover:border-danger-hover hover:bg-danger-hover active:translate-y-px motion-reduce:transform-none',
  success:
    'border border-success bg-success text-success-foreground shadow-[var(--shadow-sm)] hover:border-success-hover hover:bg-success-hover active:translate-y-px motion-reduce:transform-none'
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3.5 text-sm',
  lg: 'h-10 px-4 text-sm'
};

/**
 * Button primitive supporting semantic variants, 32–40px heights,
 * full keyboard focus, pressed feedback, reduced motion, and loading state.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  type = 'button',
  className,
  children,
  ref,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1 disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className
      )}
      {...rest}
    >
      {loading && (
        <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      )}
      {children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'ghost' | 'danger';
  size?: 'sm' | 'md';
}

/**
 * Compact square icon-only button with consistent focus, hover, active, and disabled states.
 */
export function IconButton({
  variant = 'ghost',
  size = 'md',
  type = 'button',
  className,
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1 disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-7 w-7' : 'h-8 w-8',
        variant === 'danger'
          ? 'text-text-muted hover:bg-[var(--danger-surface)] hover:text-[var(--danger-text)] active:bg-[var(--danger-surface)]'
          : 'text-text-muted hover:bg-interactive hover:text-text-primary active:bg-interactive-hover',
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export type AlertVariant = 'danger' | 'warning' | 'success' | 'accent' | 'highlight' | 'info';

export interface AlertBannerProps {
  variant?: AlertVariant;
  role?: 'alert' | 'status';
  icon?: ReactNode;
  action?: ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  className?: string;
  children: ReactNode;
}

const ALERT_VARIANTS: Record<AlertVariant, string> = {
  danger: 'border-[var(--danger-border)] bg-[var(--danger-surface)] text-[var(--danger-text)]',
  warning: 'border-[var(--warning-border)] bg-[var(--warning-surface)] text-[var(--warning-text)]',
  success: 'border-[var(--success-border)] bg-[var(--success-surface)] text-[var(--success-text)]',
  accent: 'border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)]',
  highlight:
    'border-[var(--highlight-border)] bg-[var(--highlight-surface)] text-[var(--highlight-text)]',
  info: 'border-[var(--info-border)] bg-[var(--info-surface)] text-[var(--info-text)]'
};

/**
 * Semantic inline alert/status banner using verified WCAG AA+ surface/text token pairs.
 */
export function AlertBanner({
  variant = 'danger',
  role = variant === 'danger' || variant === 'warning' ? 'alert' : 'status',
  icon,
  action,
  onDismiss,
  dismissLabel = 'Dispensar',
  className,
  children
}: AlertBannerProps) {
  const defaultIcon =
    variant === 'success' ? (
      <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
    ) : variant === 'info' || variant === 'accent' || variant === 'highlight' ? (
      <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
    ) : (
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
    );

  return (
    <div
      role={role}
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed',
        ALERT_VARIANTS[variant],
        className
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {icon !== undefined ? icon : defaultIcon}
        <div className="min-w-0">{children}</div>
      </div>
      {(action !== undefined || onDismiss !== undefined) && (
        <div className="flex shrink-0 items-center gap-2">
          {action}
          {onDismiss !== undefined && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={dismissLabel}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-current transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive/60 active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Standardized loading surface for asynchronous views.
 */
export function LoadingPanel({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center rounded-lg border border-border-subtle bg-surface-1 py-16"
    >
      <div className="flex items-center gap-2.5 text-sm text-text-muted">
        <Loader2
          className="h-4 w-4 animate-spin text-accent motion-reduce:animate-none"
          aria-hidden="true"
        />
        <span>{label}</span>
      </div>
    </div>
  );
}

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  padding?: 'none' | 'sm' | 'md';
  bodyClassName?: string;
}

const CARD_BODY_PADDING: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5'
};

/**
 * Adjacent neutral surface container anchored by a 1px luminance hairline border.
 */
export function Card({
  title,
  subtitle,
  action,
  padding = 'md',
  className,
  bodyClassName,
  children,
  ...rest
}: CardProps) {
  const hasHeader = title !== undefined || subtitle !== undefined || action !== undefined;

  return (
    <section
      className={cn(
        'rounded-lg border border-border-subtle bg-surface-1 shadow-[var(--shadow-sm)]',
        className
      )}
      {...rest}
    >
      {hasHeader && (
        <header className="flex items-start justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
          <div className="min-w-0">
            {title !== undefined && (
              <h2 className="text-sm font-semibold tracking-tight text-text-primary">{title}</h2>
            )}
            {subtitle !== undefined && (
              <p className="mt-0.5 max-w-prose text-xs leading-relaxed text-text-muted">
                {subtitle}
              </p>
            )}
          </div>
          {action !== undefined && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={cn(CARD_BODY_PADDING[padding], bodyClassName)}>{children}</div>
    </section>
  );
}

export type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  footer?: ReactNode;
  size?: ModalSize;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  children: ReactNode;
}

const MODAL_SIZES: Record<ModalSize, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl'
};

/**
 * Accessible modal dialog with backdrop dismissal, Escape key handling, header, body, and footer.
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  footer,
  size = 'md',
  closeOnBackdrop = true,
  closeOnEscape = closeOnBackdrop,
  children
}: ModalProps) {
  const titleId = useId();
  const mouseDownOnBackdropRef = useRef(false);

  useEffect(() => {
    if (!open || !closeOnEscape) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, closeOnEscape, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--backdrop-scrim)] p-4"
      onMouseDown={(event) => {
        mouseDownOnBackdropRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (
          closeOnBackdrop &&
          mouseDownOnBackdropRef.current &&
          event.target === event.currentTarget
        ) {
          onClose();
        }
        mouseDownOnBackdropRef.current = false;
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn(
          'flex max-h-[90vh] w-full flex-col rounded-lg border border-border-subtle bg-surface-elevated shadow-[var(--shadow-lg)]',
          MODAL_SIZES[size]
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-base font-semibold tracking-tight text-text-primary"
            >
              {title}
            </h2>
            {subtitle !== undefined && (
              <p className="mt-1 max-w-prose text-xs leading-relaxed text-text-muted">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-text-muted transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:bg-interactive hover:text-text-primary active:translate-y-px active:bg-interactive-hover motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-4">{children}</div>

        {footer !== undefined && (
          <div className="flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export type BadgeVariant = 'neutral' | 'accent' | 'highlight' | 'success' | 'warning' | 'danger';

export interface BadgeProps {
  variant?: BadgeVariant;
  size?: 'sm' | 'md';
  children: ReactNode;
  className?: string;
}

const BADGE_VARIANTS: Record<BadgeVariant, string> = {
  neutral: 'border-border-subtle bg-surface-elevated text-text-muted',
  accent: 'border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)]',
  highlight:
    'border-[var(--highlight-border)] bg-[var(--highlight-surface)] text-[var(--highlight-text)]',
  success: 'border-[var(--success-border)] bg-[var(--success-surface)] text-[var(--success-text)]',
  warning: 'border-[var(--warning-border)] bg-[var(--warning-surface)] text-[var(--warning-text)]',
  danger: 'border-[var(--danger-border)] bg-[var(--danger-surface)] text-[var(--danger-text)]'
};

const BADGE_SIZES: Record<NonNullable<BadgeProps['size']>, string> = {
  sm: 'px-2 py-0.5 text-xs',
  md: 'px-2.5 py-1 text-xs'
};

/**
 * Compact status pill using verified semantic surface/border/text pairs.
 */
export function Badge({
  variant = 'neutral',
  size = 'sm',
  children,
  className
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border font-medium whitespace-nowrap',
        BADGE_VARIANTS[variant],
        BADGE_SIZES[size],
        className
      )}
    >
      {children}
    </span>
  );
}

export { SubjectDot } from './SubjectDot';

export interface ProgressBarProps {
  value: number;
  max?: number;
  color?: string;
  size?: 'sm' | 'md';
  label?: string;
  className?: string;
}

/**
 * Clean thin horizontal progress bar with optional custom subject color.
 */
export function ProgressBar({
  value,
  max = 100,
  color,
  size = 'sm',
  label,
  className
}: ProgressBarProps) {
  const safeMax = Number.isFinite(max) && max > 0 ? max : 100;
  const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0;
  const percent = Math.min(100, Math.max(0, (safeValue / safeMax) * 100));

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={Math.min(safeMax, Math.round(safeValue))}
      className={cn(
        'w-full overflow-hidden rounded-full bg-interactive',
        size === 'sm' ? 'h-1.5' : 'h-2',
        className
      )}
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-300 ease-[var(--ease-default)] motion-reduce:transition-none',
          !color && 'bg-accent'
        )}
        style={{
          width: `${percent}%`,
          ...(color ? { backgroundColor: color } : {})
        }}
      />
    </div>
  );
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

/**
 * Restrained empty state block with clear typography, optional icon, and CTA.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-surface-0/50 px-6 py-10 text-center',
        className
      )}
    >
      {icon !== undefined && <div className="mb-2.5 text-text-muted">{icon}</div>}
      <h3 className="text-sm font-medium text-text-primary">{title}</h3>
      {description !== undefined && (
        <p className="mt-1.5 max-w-prose text-xs leading-relaxed text-text-muted">{description}</p>
      )}
      {action !== undefined && <div className="mt-4">{action}</div>}
    </div>
  );
}

export interface RatingPickerProps {
  value: number | null;
  onChange: (value: number | null) => void;
  label: string;
  lowLabel?: string;
  highLabel?: string;
  disabled?: boolean;
  className?: string;
}

const RATING_VALUES = [1, 2, 3, 4, 5] as const;

/**
 * Interactive 1-5 rating scale where clicking the currently selected value deselects it to `null`.
 */
export function RatingPicker({
  value,
  onChange,
  label,
  lowLabel,
  highLabel,
  disabled = false,
  className
}: RatingPickerProps) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className={labelClassName}>{label}</span>
        {value !== null && (
          <span className="text-xs font-medium text-[var(--accent-text)] tabular-nums">
            {value}/5
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5" role="group" aria-label={label}>
        {RATING_VALUES.map((rating) => {
          const isSelected = value === rating;
          return (
            <button
              key={rating}
              type="button"
              disabled={disabled}
              aria-pressed={isSelected}
              onClick={() => onChange(isSelected ? null : rating)}
              className={cn(
                'h-8 flex-1 cursor-pointer rounded-md border text-xs font-medium tabular-nums transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-1 focus-visible:ring-offset-surface-elevated disabled:cursor-not-allowed disabled:opacity-50',
                isSelected
                  ? 'border-accent bg-accent text-accent-foreground shadow-[var(--shadow-sm)] hover:border-accent-hover hover:bg-accent-hover'
                  : 'border-border-subtle bg-surface-0 text-text-muted hover:border-[var(--border-strong)] hover:bg-interactive hover:text-text-primary'
              )}
            >
              {rating}
            </button>
          );
        })}
      </div>

      {(lowLabel !== undefined || highLabel !== undefined) && (
        <div className="flex items-center justify-between text-xs text-text-muted">
          <span>{lowLabel ?? ''}</span>
          <span>{highLabel ?? ''}</span>
        </div>
      )}
    </div>
  );
}
