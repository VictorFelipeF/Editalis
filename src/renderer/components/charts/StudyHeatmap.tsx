import { useMemo, useRef, useState } from 'react';
import { toLocalDateString } from '@shared/date';
import type { HeatmapCell } from '@shared/types';
import { cn, formatDurationShort } from '@renderer/components/ui';

export interface StudyHeatmapProps {
  cells: HeatmapCell[];
  todayDate?: string;
  className?: string;
}

interface TooltipState {
  cell: HeatmapCell;
  left: number;
  top: number;
  placeBelow: boolean;
}

const WEEKDAY_LABELS = [
  { row: 0, label: 'Seg' },
  { row: 1, label: '' },
  { row: 2, label: 'Qua' },
  { row: 3, label: '' },
  { row: 4, label: 'Sex' },
  { row: 5, label: '' },
  { row: 6, label: '' }
] as const;

const MONTH_SHORT_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez'
] as const;

const LEVEL_TITLES: Record<HeatmapCell['level'], string> = {
  0: 'Sem estudo',
  1: 'Menos de 1h',
  2: '1h a 2h',
  3: '2h a 4h',
  4: '4h ou mais'
};

const LEVEL_CLASSES: Record<HeatmapCell['level'], string> = {
  0: 'border-[var(--heat-0-border)] bg-[var(--heat-0-bg)]',
  1: 'border-[var(--heat-1-border)] bg-[var(--heat-1-bg)]',
  2: 'border-[var(--heat-2-border)] bg-[var(--heat-2-bg)]',
  3: 'border-[var(--heat-3-border)] bg-[var(--heat-3-bg)]',
  4: 'border-[var(--heat-4-border)] bg-[var(--heat-4-bg)]'
};

function formatDateDdMmYyyy(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) {
    return dateStr;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function getMonthShortLabel(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) {
    return '';
  }
  const monthIdx = Number(parts[1]) - 1;
  return MONTH_SHORT_PT[monthIdx] ?? '';
}

function formatTooltipDuration(seconds: number): string {
  if (seconds <= 0) {
    return 'Sem estudo';
  }
  if (seconds < 60) {
    return '< 1m';
  }
  return formatDurationShort(seconds);
}

/**
 * Global 20-week (Mon-Sun) study consistency heatmap across all study plans,
 * using fixed daily duration bands (< 1h, 1–2h, 2–4h, 4h+) and showing exact date + net duration on hover/focus.
 */
export function StudyHeatmap({ cells, todayDate, className }: StudyHeatmapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const resolvedToday = todayDate ?? toLocalDateString();

  const weeks = useMemo(() => {
    const grouped: HeatmapCell[][] = [];
    for (let i = 0; i < cells.length; i += 7) {
      grouped.push(cells.slice(i, i + 7));
    }
    return grouped;
  }, [cells]);

  const monthLabels = useMemo(() => {
    return weeks.map((week, colIndex) => {
      if (week.length === 0) {
        return '';
      }
      const firstOfMonth = week.find((cell) => cell.date.endsWith('-01'));
      if (firstOfMonth) {
        return getMonthShortLabel(firstOfMonth.date);
      }
      if (colIndex === 0) {
        const nextWeekHasFirst = weeks[1]?.some((cell) => cell.date.endsWith('-01')) ?? false;
        return nextWeekHasFirst ? '' : getMonthShortLabel(week[0].date);
      }
      return '';
    });
  }, [weeks]);

  function handleShowTooltip(cell: HeatmapCell, targetEl: HTMLElement) {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const containerRect = container.getBoundingClientRect();
    const cellRect = targetEl.getBoundingClientRect();

    const rawLeft = cellRect.left - containerRect.left + cellRect.width / 2;
    const clampedLeft = Math.max(84, Math.min(containerRect.width - 84, rawLeft));
    const top = cellRect.top - containerRect.top;
    const placeBelow = top < 64;

    setTooltip({
      cell,
      left: clampedLeft,
      top: placeBelow ? top + cellRect.height + 8 : top - 8,
      placeBelow
    });
  }

  return (
    <div ref={containerRef} className={cn('relative select-none', className)}>
      <div className="overflow-x-auto pb-1">
        <div className="inline-block min-w-full">
          {/* Month headers */}
          <div className="mb-1.5 flex items-center gap-1.5 pl-9">
            {weeks.map((_, colIdx) => (
              <div
                key={`m-${colIdx}`}
                className="h-4 w-4 shrink-0 whitespace-nowrap text-xs leading-none font-medium text-text-muted capitalize"
              >
                {monthLabels[colIdx]}
              </div>
            ))}
          </div>

          {/* Grid: Weekday labels + 20 week columns */}
          <div className="flex items-start gap-1.5">
            <div className="flex w-7.5 shrink-0 flex-col gap-1.5">
              {WEEKDAY_LABELS.map((item) => (
                <div
                  key={item.row}
                  className="flex h-4 items-center text-xs leading-none font-medium text-text-muted"
                >
                  {item.label}
                </div>
              ))}
            </div>

            <div
              className="flex gap-1.5"
              role="grid"
              aria-label="Mapa de consistência das últimas 20 semanas"
            >
              {weeks.map((week, colIdx) => (
                <div key={`w-${colIdx}`} className="flex flex-col gap-1.5" role="row">
                  {week.map((cell) => {
                    const isFuture = cell.date > resolvedToday;
                    const isToday = cell.date === resolvedToday;

                    return (
                      <button
                        key={cell.date}
                        type="button"
                        role="gridcell"
                        aria-label={`${formatDateDdMmYyyy(cell.date)}: ${isFuture ? 'dia futuro' : formatTooltipDuration(cell.totalSeconds)}`}
                        onMouseEnter={(event) => handleShowTooltip(cell, event.currentTarget)}
                        onFocus={(event) => handleShowTooltip(cell, event.currentTarget)}
                        onMouseLeave={() => setTooltip(null)}
                        onBlur={() => setTooltip(null)}
                        className={cn(
                          'h-4 w-4 shrink-0 cursor-pointer rounded-[3px] border transition-transform duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:scale-110 active:scale-95 motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-40',
                          isFuture
                            ? 'border-dashed border-border-subtle bg-surface-0 opacity-50'
                            : LEVEL_CLASSES[cell.level],
                          isToday &&
                            'ring-1 ring-[var(--border-strong)] ring-offset-1 ring-offset-surface-1'
                        )}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-text-muted">
        <div className="flex items-center gap-1.5">
          <span>Menos</span>
          {([0, 1, 2, 3, 4] as const).map((level) => (
            <span
              key={level}
              title={LEVEL_TITLES[level]}
              aria-hidden="true"
              className={cn('h-3 w-3 rounded-[3px] border', LEVEL_CLASSES[level])}
            />
          ))}
          <span>Mais</span>
        </div>

        <span className="tabular-nums">Faixas: &lt; 1h · 1–2h · 2–4h · 4h+</span>
      </div>

      {/* Floating Tooltip */}
      {tooltip !== null && (
        <div
          role="tooltip"
          style={{
            left: `${tooltip.left}px`,
            top: `${tooltip.top}px`
          }}
          className={cn(
            'pointer-events-none absolute z-20 -translate-x-1/2 rounded-md border border-border-subtle bg-surface-elevated px-2.5 py-1.5 text-xs shadow-[var(--shadow-md)]',
            tooltip.placeBelow ? '' : '-translate-y-full'
          )}
        >
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="font-medium text-text-primary tabular-nums">
              {formatDateDdMmYyyy(tooltip.cell.date)}
            </span>
            {tooltip.cell.date === resolvedToday && (
              <span className="text-xs font-medium text-[var(--accent-text)]">Hoje</span>
            )}
          </div>
          <div className="mt-0.5 whitespace-nowrap">
            <span className="text-text-muted tabular-nums">
              {tooltip.cell.date > resolvedToday
                ? 'Dia futuro'
                : formatTooltipDuration(tooltip.cell.totalSeconds)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
