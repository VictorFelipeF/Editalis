import { describe, expect, it } from 'vitest';
import {
  hasVerticalOverflow,
  observeVerticalOverflow,
  shouldShowExpandToggle,
  type OverflowElementLike,
  type ResizeObserverLike
} from '../../src/renderer/utils/overflow';

describe('vertical overflow detection for clamped note reminders', () => {
  it('detects overflow when clamped scrollHeight exceeds clientHeight by more than 1px', () => {
    expect(hasVerticalOverflow({ scrollHeight: 72, clientHeight: 54 })).toBe(true);
    expect(hasVerticalOverflow({ scrollHeight: 54, clientHeight: 54 })).toBe(false);
    // Ignore 1px sub-pixel rounding jitter
    expect(hasVerticalOverflow({ scrollHeight: 55, clientHeight: 54 })).toBe(false);
    expect(hasVerticalOverflow({ scrollHeight: 56, clientHeight: 54 })).toBe(true);
    expect(hasVerticalOverflow({ scrollHeight: 40, clientHeight: 0 })).toBe(false);
    expect(hasVerticalOverflow(null)).toBe(false);
  });

  it('keeps the toggle visible while expanded even after unclamped scrollHeight equals clientHeight', () => {
    expect(shouldShowExpandToggle(false, false)).toBe(false);
    expect(shouldShowExpandToggle(true, false)).toBe(true);
    expect(shouldShowExpandToggle(false, true)).toBe(true);
    expect(shouldShowExpandToggle(true, true)).toBe(true);
  });

  it('re-measures overflow when ResizeObserver fires and disconnects on cleanup', () => {
    const element: { scrollHeight: number; clientHeight: number } = {
      scrollHeight: 72,
      clientHeight: 54
    };
    const observations: boolean[] = [];
    const resizeCallbacks: (() => void)[] = [];
    let observedTarget: OverflowElementLike | null = null;
    let disconnected = false;

    const cleanup = observeVerticalOverflow(
      element,
      (overflowing) => observations.push(overflowing),
      (cb): ResizeObserverLike => {
        resizeCallbacks.push(cb);
        return {
          observe(target) {
            observedTarget = target;
          },
          disconnect() {
            disconnected = true;
          }
        };
      }
    );

    expect(observedTarget).toBe(element);
    expect(resizeCallbacks).toHaveLength(1);
    expect(observations).toEqual([true]);

    // Simulate widening the container so the 160-char note now fits in 2 lines
    element.scrollHeight = 36;
    element.clientHeight = 36;
    resizeCallbacks[0]();
    expect(observations).toEqual([true, false]);

    // Simulate narrowing again so line-clamp-3 clips the note
    element.scrollHeight = 72;
    element.clientHeight = 54;
    resizeCallbacks[0]();
    expect(observations).toEqual([true, false, true]);

    cleanup();
    expect(disconnected).toBe(true);
  });

  it('reports false and returns a no-op cleanup when element is null', () => {
    const observations: boolean[] = [];
    const cleanup = observeVerticalOverflow(null, (overflowing) => observations.push(overflowing));
    expect(observations).toEqual([false]);
    expect(() => cleanup()).not.toThrow();
  });
});
