import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const TIMER_PANEL_PATH = resolve(REPO_ROOT, 'src/renderer/components/timer/TimerPanel.tsx');
const TOKENS_CSS_PATH = resolve(REPO_ROOT, 'src/renderer/styles/tokens.css');

describe('TimerPanel two-band vertical layout contract', () => {
  it('uses a single edge-to-edge Card with upper configuration band and lower centered timer stage separated by a hairline divider', () => {
    const src = readFileSync(TIMER_PANEL_PATH, 'utf-8');

    expect(src).toContain('<Card padding="none">');
    expect(src).not.toContain('lg:flex-row lg:items-center lg:justify-between');

    const dividerIdx = src.indexOf('border-t border-border-subtle px-5 py-6');
    const selectorsIdx = src.indexOf('grid grid-cols-1 gap-4 sm:grid-cols-2');
    const latestNoteIdx = src.indexOf('Última anotação');
    const clockIdx = src.indexOf('{mainClockText}');

    expect(selectorsIdx).toBeGreaterThan(-1);
    expect(latestNoteIdx).toBeGreaterThan(selectorsIdx);
    expect(dividerIdx).toBeGreaterThan(latestNoteIdx);
    expect(clockIdx).toBeGreaterThan(dividerIdx);
  });

  it('places the fullscreen expand trigger in the top bar right slot (not in the bottom controls row) with size="sm" and disabled={finishing}', () => {
    const src = readFileSync(TIMER_PANEL_PATH, 'utf-8');

    const manualIdx = src.indexOf('onClick={handleOpenManualModal}');
    const expandIdx = src.indexOf('aria-label="Expandir cronômetro"');
    const dividerIdx = src.indexOf('border-t border-border-subtle px-5 py-6');

    expect(manualIdx).toBeGreaterThan(-1);
    expect(expandIdx).toBeGreaterThan(manualIdx);
    expect(expandIdx).toBeLessThan(dividerIdx);

    const expandButtonMatch = src.match(
      /ref=\{expandButtonRef\}[\s\S]*?aria-label="Expandir cronômetro"/
    );
    expect(expandButtonMatch).not.toBeNull();
    expect(expandButtonMatch![0]).toContain('size="sm"');
    expect(expandButtonMatch![0]).toContain('disabled={finishing}');
    expect(expandButtonMatch![0]).not.toContain('disabled={busy}');
  });

  it('renders centered status pill, text-4xl tabular-nums clock, Pomodoro accumulated line, and strictly Iniciar or Pausar/Retomar + Concluir + Trash2 below the clock', () => {
    const src = readFileSync(TIMER_PANEL_PATH, 'utf-8');
    const dividerIdx = src.indexOf('border-t border-border-subtle px-5 py-6');
    const timerStage = src.slice(dividerIdx);

    expect(timerStage).toContain(
      'rounded-full border border-border-subtle bg-surface-elevated px-3 py-1'
    );
    expect(timerStage).toContain('Pronto para iniciar');
    expect(timerStage).toContain(
      'font-mono text-4xl font-semibold leading-none tracking-[var(--tracking-display)] text-text-primary tabular-nums'
    );
    expect(timerStage).toContain('Líquido acumulado:');
    expect(timerStage).toContain('flex flex-wrap items-center justify-center gap-2');
    expect(timerStage).toContain('<span>Iniciar</span>');
    expect(timerStage).toContain('<span>Pausar</span>');
    expect(timerStage).toContain('<span>Retomar</span>');
    expect(timerStage).toContain('<span>Concluir</span>');
    expect(timerStage).toContain('aria-label="Descartar cronômetro"');
    expect(timerStage).not.toContain('Expandir cronômetro');
    expect(src).not.toContain('Finalizar');
  });

  it('styles the optional topic suffix in muted text while keeping accessible label text and compiles clock/stage Tailwind utilities cleanly', async () => {
    const src = readFileSync(TIMER_PANEL_PATH, 'utf-8');
    expect(src).toContain('Tópico <span className="font-normal text-text-muted">(opcional)</span>');
    expect(src).toContain('aria-label="Tópico (opcional)"');

    const tokensCss = readFileSync(TOKENS_CSS_PATH, 'utf-8');
    const compiler = await compile(`@theme { --spacing: 0.25rem; }\n${tokensCss}\n@tailwind utilities;`);
    const css = compiler.build([
      'border-t',
      'border-border-subtle',
      'px-5',
      'py-6',
      'rounded-full',
      'bg-surface-elevated',
      'text-4xl',
      'leading-none',
      'tabular-nums'
    ]);

    expect(css).toContain('font-size: var(--text-4xl)');
    expect(css).toContain('--tw-numeric-spacing: tabular-nums');
    expect(css).toContain('border-radius: var(--radius-full)');
    expect(css).toContain('border-color: var(--color-border-subtle)');
    expect(css).toContain('background-color: var(--color-surface-elevated)');
  });
});
