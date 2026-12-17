export interface OverflowElementLike {
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface ResizeObserverLike<T extends OverflowElementLike = OverflowElementLike> {
  observe(target: T): void;
  disconnect(): void;
}

/**
 * Returns true when an element's rendered vertical content exceeds its visible box
 * (using a 1px tolerance to ignore sub-pixel rounding jitter).
 */
export function hasVerticalOverflow(el: OverflowElementLike | null | undefined): boolean {
  if (!el || el.clientHeight <= 0) {
    return false;
  }
  return el.scrollHeight > el.clientHeight + 1;
}

/**
 * Keeps an expand/collapse toggle visible when clamped text overflows or while expanded
 * so the user can always collapse the reminder back.
 */
export function shouldShowExpandToggle(isOverflowing: boolean, isExpanded: boolean): boolean {
  return isExpanded || isOverflowing;
}

/**
 * Measures initial vertical overflow and re-measures whenever the observed element resizes,
 * returning a cleanup callback that disconnects the observer.
 */
export function observeVerticalOverflow<T extends OverflowElementLike>(
  el: T | null,
  onChange: (overflowing: boolean) => void,
  createResizeObserver?: (callback: () => void) => ResizeObserverLike<T>
): () => void {
  if (!el) {
    onChange(false);
    return () => {};
  }

  const measure = () => onChange(hasVerticalOverflow(el));
  measure();

  if (!createResizeObserver) {
    return () => {};
  }

  const observer = createResizeObserver(measure);
  observer.observe(el);
  return () => observer.disconnect();
}
