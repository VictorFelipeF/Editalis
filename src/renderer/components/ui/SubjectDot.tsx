import { cn } from '@renderer/utils/cn';

/**
 * Semantic subject color dot indicator for lists, tooltips, and tables.
 */
export function SubjectDot({
  color,
  size = 'md',
  className
}: {
  color: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full',
        size === 'sm' ? 'h-2 w-2' : 'h-2.5 w-2.5',
        className
      )}
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
}
