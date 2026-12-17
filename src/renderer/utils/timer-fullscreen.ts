import type { PomodoroPhase, TimerMode, TimerStatus } from '@shared/types';

export type FullscreenCloseReason = 'exit' | 'finish' | 'timer_cleared';

export interface FullscreenPomodoroAlert {
  phase: PomodoroPhase;
  completedBlocks: number;
}

export interface FullscreenActionState {
  toggleLabel: 'Pausar' | 'Retomar';
  toggleVariant: 'secondary' | 'highlight';
  finishVariant: 'primary' | 'secondary';
}

export interface FullscreenKeyEventLike {
  key: string;
  defaultPrevented?: boolean;
}

export interface FullscreenDismissGuardState {
  open: boolean;
  finishing: boolean;
  hasBlockingModalOpen: boolean;
}

export interface OverlayToggleFocusRestoreState {
  open: boolean;
  wasBusy: boolean;
  busy: boolean;
  hasBlockingModalOpen: boolean;
  focusOutsideOverlay: boolean;
}

/**
 * Returns whether the manual full-window trigger should be visible for the timer controls.
 */
export function canShowFullscreenTrigger(hasActiveTimer: boolean): boolean {
  return hasActiveTimer;
}

/**
 * Resolves the effective overlay open state, forcing it closed whenever no timer is active.
 */
export function resolveFullscreenOpen(requestedOpen: boolean, hasActiveTimer: boolean): boolean {
  return requestedOpen && hasActiveTimer;
}

/**
 * Determines whether a window keydown event should close the full-window timer overlay.
 */
export function shouldDismissFullscreenOnKeyDown(
  event: FullscreenKeyEventLike,
  state: FullscreenDismissGuardState
): boolean {
  if (!state.open || state.finishing || state.hasBlockingModalOpen) {
    return false;
  }
  if (event.defaultPrevented) {
    return false;
  }
  return event.key === 'Escape';
}

/**
 * Computes the next focusable element index when trapping Tab/Shift+Tab inside the overlay.
 */
export function getNextFocusTrapIndex(
  activeIndex: number,
  count: number,
  shiftKey: boolean
): number | null {
  if (count <= 0) {
    return null;
  }
  if (activeIndex < 0 || activeIndex >= count) {
    return shiftKey ? count - 1 : 0;
  }
  return shiftKey ? (activeIndex - 1 + count) % count : (activeIndex + 1) % count;
}

/**
 * Determines whether keyboard focus should be returned to the overlay's primary toggle button
 * after a transient disabled/busy state caused the browser to blur focus to document.body.
 */
export function shouldRestoreOverlayToggleFocus(state: OverlayToggleFocusRestoreState): boolean {
  return (
    state.open &&
    !state.hasBlockingModalOpen &&
    state.wasBusy &&
    !state.busy &&
    state.focusOutsideOverlay
  );
}

/**
 * Restores keyboard focus to the expand button only after a manual exit with an active timer.
 */
export function shouldRestoreExpandTriggerFocus(
  reason: FullscreenCloseReason,
  hasActiveTimer: boolean
): boolean {
  return reason === 'exit' && hasActiveTimer;
}

/**
 * Maps active timer status to full-window action labels and 60-30-10 button variants.
 */
export function getFullscreenActionState(status: TimerStatus): FullscreenActionState {
  if (status === 'running') {
    return {
      toggleLabel: 'Pausar',
      toggleVariant: 'secondary',
      finishVariant: 'primary'
    };
  }
  return {
    toggleLabel: 'Retomar',
    toggleVariant: 'highlight',
    finishVariant: 'secondary'
  };
}

/**
 * Displays the Pomodoro phase completion prompt strictly in Pomodoro mode when an alert is active.
 */
export function shouldShowFullscreenPomodoroAlert(
  mode: TimerMode,
  alert: FullscreenPomodoroAlert | null
): boolean {
  return mode === 'pomodoro' && alert !== null;
}
