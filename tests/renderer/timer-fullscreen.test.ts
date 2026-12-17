import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';
import {
  canShowFullscreenTrigger,
  getFullscreenActionState,
  getNextFocusTrapIndex,
  resolveFullscreenOpen,
  shouldDismissFullscreenOnKeyDown,
  shouldRestoreExpandTriggerFocus,
  shouldRestoreOverlayToggleFocus,
  shouldShowFullscreenPomodoroAlert
} from '../../src/renderer/utils/timer-fullscreen';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const TOKENS_CSS_PATH = resolve(REPO_ROOT, 'src/renderer/styles/tokens.css');
const OVERLAY_PATH = resolve(REPO_ROOT, 'src/renderer/components/timer/TimerFullscreenOverlay.tsx');
const TIMER_PANEL_PATH = resolve(REPO_ROOT, 'src/renderer/components/timer/TimerPanel.tsx');

describe('timer fullscreen focus state and keyboard guards', () => {
  it('shows trigger and keeps overlay open only while a timer is active', () => {
    expect(canShowFullscreenTrigger(false)).toBe(false);
    expect(canShowFullscreenTrigger(true)).toBe(true);
    expect(resolveFullscreenOpen(false, false)).toBe(false);
    expect(resolveFullscreenOpen(true, false)).toBe(false);
    expect(resolveFullscreenOpen(false, true)).toBe(false);
    expect(resolveFullscreenOpen(true, true)).toBe(true);
  });

  it('dismisses on Escape only when open, idle, unblocked by modals, and not already prevented', () => {
    expect(
      shouldDismissFullscreenOnKeyDown(
        { key: 'Escape' },
        { open: true, finishing: false, hasBlockingModalOpen: false }
      )
    ).toBe(true);
    expect(
      shouldDismissFullscreenOnKeyDown(
        { key: 'Escape', defaultPrevented: true },
        { open: true, finishing: false, hasBlockingModalOpen: false }
      )
    ).toBe(false);
    expect(
      shouldDismissFullscreenOnKeyDown(
        { key: 'Escape' },
        { open: false, finishing: false, hasBlockingModalOpen: false }
      )
    ).toBe(false);
    expect(
      shouldDismissFullscreenOnKeyDown(
        { key: 'Escape' },
        { open: true, finishing: true, hasBlockingModalOpen: false }
      )
    ).toBe(false);
    expect(
      shouldDismissFullscreenOnKeyDown(
        { key: 'Escape' },
        { open: true, finishing: false, hasBlockingModalOpen: true }
      )
    ).toBe(false);
    expect(
      shouldDismissFullscreenOnKeyDown(
        { key: 'Enter' },
        { open: true, finishing: false, hasBlockingModalOpen: false }
      )
    ).toBe(false);
  });

  it('cycles Tab and Shift+Tab focus indices strictly within the overlay focusables', () => {
    expect(getNextFocusTrapIndex(0, 0, false)).toBeNull();
    expect(getNextFocusTrapIndex(0, 1, false)).toBe(0);
    expect(getNextFocusTrapIndex(0, 1, true)).toBe(0);
    expect(getNextFocusTrapIndex(0, 3, false)).toBe(1);
    expect(getNextFocusTrapIndex(2, 3, false)).toBe(0);
    expect(getNextFocusTrapIndex(0, 3, true)).toBe(2);
    expect(getNextFocusTrapIndex(1, 3, true)).toBe(0);
    expect(getNextFocusTrapIndex(-1, 3, false)).toBe(0);
    expect(getNextFocusTrapIndex(-1, 3, true)).toBe(2);
  });

  it('restores overlay toggle focus after transient busy blur only when open, unblocked, and focus escaped', () => {
    expect(
      shouldRestoreOverlayToggleFocus({
        open: true,
        wasBusy: true,
        busy: false,
        hasBlockingModalOpen: false,
        focusOutsideOverlay: true
      })
    ).toBe(true);
    expect(
      shouldRestoreOverlayToggleFocus({
        open: true,
        wasBusy: true,
        busy: false,
        hasBlockingModalOpen: false,
        focusOutsideOverlay: false
      })
    ).toBe(false);
    expect(
      shouldRestoreOverlayToggleFocus({
        open: true,
        wasBusy: false,
        busy: false,
        hasBlockingModalOpen: false,
        focusOutsideOverlay: true
      })
    ).toBe(false);
    expect(
      shouldRestoreOverlayToggleFocus({
        open: true,
        wasBusy: true,
        busy: true,
        hasBlockingModalOpen: false,
        focusOutsideOverlay: true
      })
    ).toBe(false);
    expect(
      shouldRestoreOverlayToggleFocus({
        open: true,
        wasBusy: true,
        busy: false,
        hasBlockingModalOpen: true,
        focusOutsideOverlay: true
      })
    ).toBe(false);
    expect(
      shouldRestoreOverlayToggleFocus({
        open: false,
        wasBusy: true,
        busy: false,
        hasBlockingModalOpen: false,
        focusOutsideOverlay: true
      })
    ).toBe(false);
  });

  it('restores focus to expand trigger only on manual exit while timer remains active', () => {
    expect(shouldRestoreExpandTriggerFocus('exit', true)).toBe(true);
    expect(shouldRestoreExpandTriggerFocus('exit', false)).toBe(false);
    expect(shouldRestoreExpandTriggerFocus('finish', true)).toBe(false);
    expect(shouldRestoreExpandTriggerFocus('timer_cleared', false)).toBe(false);
  });

  it('maps running and paused statuses to expected button labels and 60-30-10 variants', () => {
    expect(getFullscreenActionState('running')).toEqual({
      toggleLabel: 'Pausar',
      toggleVariant: 'secondary',
      finishVariant: 'primary'
    });
    expect(getFullscreenActionState('paused')).toEqual({
      toggleLabel: 'Retomar',
      toggleVariant: 'highlight',
      finishVariant: 'secondary'
    });
  });

  it('gates Pomodoro completion alert strictly to Pomodoro mode with an active alert', () => {
    const alert = { phase: 'focus' as const, completedBlocks: 1 };
    expect(shouldShowFullscreenPomodoroAlert('pomodoro', alert)).toBe(true);
    expect(shouldShowFullscreenPomodoroAlert('pomodoro', null)).toBe(false);
    expect(shouldShowFullscreenPomodoroAlert('stopwatch', alert)).toBe(false);
    expect(shouldShowFullscreenPomodoroAlert('stopwatch', null)).toBe(false);
  });
});

describe('timer fullscreen token and overlay contract', () => {
  it('defines semantic --text-timer-fullscreen and compiles the clock utility as CSS font-size (not color)', async () => {
    const tokensCss = readFileSync(TOKENS_CSS_PATH, 'utf-8');
    expect(tokensCss).toContain('--text-timer-fullscreen: clamp(3.5rem, 12vw, 8.5rem);');

    const overlaySrc = readFileSync(OVERLAY_PATH, 'utf-8');
    const clockClassMatch = overlaySrc.match(
      /aria-live="off"\s+className="([^"]+)"/
    );
    expect(clockClassMatch).not.toBeNull();
    const clockClasses = clockClassMatch![1].split(/\s+/).filter(Boolean);

    const compiler = await compile(`${tokensCss}\n@tailwind utilities;`);
    const compiledCss = compiler.build(clockClasses);

    expect(compiledCss).toContain('font-size: var(--text-timer-fullscreen)');
    expect(compiledCss).not.toContain('color: var(--text-timer-fullscreen)');
  });

  it('renders TimerFullscreenOverlay via document.body portal so parent space-y margins cannot clip fixed inset-0', async () => {
    const src = readFileSync(OVERLAY_PATH, 'utf-8');
    expect(src).toContain("from 'react-dom'");
    expect(src).toContain('createPortal(');
    expect(src).toContain('document.body');
    expect(src).toContain('fixed inset-0 z-40 m-0');
    expect(src).toContain('bg-surface-0');
    expect(src).toContain('role="dialog"');
    expect(src).toContain('aria-modal="true"');
    expect(src).toContain('aria-label="Cronômetro em tela cheia"');
    expect(src).toContain('font-mono');
    expect(src).toContain('tabular-nums');
    expect(src).toContain('text-timer-fullscreen');
    expect(src).not.toContain('text-[var(--text-timer-fullscreen)]');
    expect(src).toContain('getNextFocusTrapIndex');
    expect(src).toContain('shouldRestoreOverlayToggleFocus');
    expect(src).toContain("event.key === 'Tab'");
    expect(src).toContain('Concluir');
    expect(src).toContain('Sair');
    expect(src).not.toContain('Descartar');
    expect(src).not.toContain('Líquido acumulado');

    const tokensCss = readFileSync(TOKENS_CSS_PATH, 'utf-8');
    const compiler = await compile(`@theme { --spacing: 0.25rem; }\n${tokensCss}\n@tailwind utilities;`);
    const compiledCss = compiler.build(['fixed', 'inset-0', 'm-0']);
    expect(compiledCss).toContain('position: fixed');
    expect(compiledCss).toContain('inset: 0px');
    expect(compiledCss).toContain('margin: 0px');
  });
});

describe('TimerPanel full-window wiring contract', () => {
  it('wires manual Maximize2 trigger, TimerFullscreenOverlay, finish close, and focus restore without busy-disabling expand', () => {
    const src = readFileSync(TIMER_PANEL_PATH, 'utf-8');
    expect(src).toContain('TimerFullscreenOverlay');
    expect(src).toContain('Maximize2');
    expect(src).toContain('aria-label="Expandir cronômetro"');
    expect(src).toContain('resolveFullscreenOpen');
    expect(src).toContain('shouldRestoreExpandTriggerFocus');
    expect(src).toContain('closeFullscreen(');

    const expandButtonMatch = src.match(
      /ref=\{expandButtonRef\}[\s\S]*?aria-label="Expandir cronômetro"/
    );
    expect(expandButtonMatch).not.toBeNull();
    expect(expandButtonMatch![0]).toContain('disabled={finishing}');
    expect(expandButtonMatch![0]).not.toContain('disabled={busy}');
  });
});
