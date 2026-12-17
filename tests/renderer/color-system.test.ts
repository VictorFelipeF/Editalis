import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getChartTheme,
  resolveHoursBySubjectBarColor
} from '../../src/renderer/utils/chart-theme';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const RENDERER_DIR = resolve(REPO_ROOT, 'src/renderer');
const TOKENS_CSS_PATH = resolve(REPO_ROOT, 'src/renderer/styles/tokens.css');
const STATS_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/StatsPage.tsx');
const MOCK_EXAMS_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/MockExamsPage.tsx');
const UI_INDEX_PATH = resolve(REPO_ROOT, 'src/renderer/components/ui/index.tsx');
const SIDEBAR_PATH = resolve(REPO_ROOT, 'src/renderer/components/layout/Sidebar.tsx');
const PLAN_HEADER_ACTIONS_PATH = resolve(
  REPO_ROOT,
  'src/renderer/components/layout/PlanHeaderActions.tsx'
);
const TIMER_PANEL_PATH = resolve(REPO_ROOT, 'src/renderer/components/timer/TimerPanel.tsx');
const TODAY_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/TodayPage.tsx');
const REVIEWS_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/ReviewsPage.tsx');
const ONBOARDING_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/OnboardingPage.tsx');
const CYCLE_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/CyclePage.tsx');
const SYLLABUS_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/SyllabusPage.tsx');
const FLASHCARDS_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/FlashcardsPage.tsx');
const FLASHCARD_PRACTICE_VIEW_PATH = resolve(
  REPO_ROOT,
  'src/renderer/components/flashcards/FlashcardPracticeView.tsx'
);

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

function parseCssBlockVars(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, 'm'));
  if (!match) {
    throw new Error(`Could not find CSS block for selector "${selector}"`);
  }
  const vars: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const decl = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/i);
    if (decl) {
      vars[decl[1]] = decl[2].trim();
    }
  }
  return vars;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length !== 6) {
    throw new Error(`Expected 6-digit hex color, received "${hex}"`);
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928
      ? normalized / 12.92
      : Math.pow((normalized + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('60-30-10 semantic CSS token contract (tokens.css)', () => {
  const css = readFileSync(TOKENS_CSS_PATH, 'utf-8');
  const rootVars = parseCssBlockVars(css, ':root');
  const darkVars = parseCssBlockVars(css, '.dark');
  const lightVars = parseCssBlockVars(css, '.light');

  it('removes legacy obsidian/indigo accents and defines 60-30-10 pillars across light and dark themes', () => {
    expect(css.toLowerCase()).not.toContain('#5e6ad2');
    expect(css.toLowerCase()).not.toContain('#4c58c4');

    // 60% base: crisp white ladder in light mode, pure black ladder in dark mode
    expect(lightVars['--surface-0']).toBe('#f4f6fb');
    expect(lightVars['--surface-1']).toBe('#fafcff');
    expect(lightVars['--surface-elevated']).toBe('#ffffff');

    expect(rootVars['--surface-0']).toBe('#000000');
    expect(rootVars['--surface-1']).toBe('#0b0c0f');
    expect(rootVars['--surface-elevated']).toBe('#14161c');
    expect(darkVars['--surface-0']).toBe('#000000');
    expect(darkVars['--surface-1']).toBe('#0b0c0f');
    expect(darkVars['--surface-elevated']).toBe('#14161c');

    // 30% structural Royal Blue shared across both themes
    expect(lightVars['--accent']).toBe('#2563eb');
    expect(rootVars['--accent']).toBe('#2563eb');
    expect(darkVars['--accent']).toBe('#2563eb');
    expect(lightVars['--sidebar-bg']).toBe('#2563eb');
    expect(rootVars['--sidebar-bg']).toBe('#2563eb');
    expect(darkVars['--sidebar-bg']).toBe('#2563eb');

    // White <-> Black active pill swap inside the Royal Blue sidebar
    expect(lightVars['--sidebar-active-bg']).toBe('#ffffff');
    expect(rootVars['--sidebar-active-bg']).toBe('#000000');
    expect(darkVars['--sidebar-active-bg']).toBe('#000000');

    // 10% Solar Orange highlight tokens in both themes
    expect(lightVars['--highlight']).toBe('#d43e07');
    expect(lightVars['--highlight-vivid']).toBe('#e84a0f');
    expect(rootVars['--highlight']).toBe('#ff5a1f');
    expect(rootVars['--highlight-vivid']).toBe('#ff5a1f');
    expect(darkVars['--highlight']).toBe('#ff5a1f');
    expect(darkVars['--highlight-vivid']).toBe('#ff5a1f');
  });

  it('maintains strictly monotonic surface elevation luminance in both light and dark modes', () => {
    const lightS0 = relativeLuminance(lightVars['--surface-0']);
    const lightS1 = relativeLuminance(lightVars['--surface-1']);
    const lightElevated = relativeLuminance(lightVars['--surface-elevated']);
    expect(lightS0).toBeLessThan(lightS1);
    expect(lightS1).toBeLessThan(lightElevated);

    const darkS0 = relativeLuminance(darkVars['--surface-0']);
    const darkS1 = relativeLuminance(darkVars['--surface-1']);
    const darkElevated = relativeLuminance(darkVars['--surface-elevated']);
    expect(darkS0).toBeLessThan(darkS1);
    expect(darkS1).toBeLessThan(darkElevated);
  });

  it('satisfies WCAG 2.1 AA+ contrast ratios for all text, sidebar, highlight, and non-text pairs', () => {
    const textPairs: Array<[string, string, string]> = [
      ['light primary on surface-0', lightVars['--text-primary'], lightVars['--surface-0']],
      ['light muted on surface-0', lightVars['--text-muted'], lightVars['--surface-0']],
      ['light muted on surface-1', lightVars['--text-muted'], lightVars['--surface-1']],
      ['light accent button', lightVars['--accent-foreground'], lightVars['--accent']],
      ['light accent badge', lightVars['--accent-text'], lightVars['--accent-surface']],
      ['light highlight button', lightVars['--highlight-foreground'], lightVars['--highlight']],
      ['light highlight hover', lightVars['--highlight-foreground'], lightVars['--highlight-hover']],
      ['light highlight badge', lightVars['--highlight-text'], lightVars['--highlight-surface']],
      ['light sidebar foreground', lightVars['--sidebar-foreground'], lightVars['--sidebar-bg']],
      ['light sidebar muted', lightVars['--sidebar-muted'], lightVars['--sidebar-bg']],
      ['light sidebar active', lightVars['--sidebar-active-text'], lightVars['--sidebar-active-bg']],
      ['light success badge', lightVars['--success-text'], lightVars['--success-surface']],
      ['light warning badge', lightVars['--warning-text'], lightVars['--warning-surface']],
      ['light danger badge', lightVars['--danger-text'], lightVars['--danger-surface']],

      ['dark primary on surface-0', darkVars['--text-primary'], darkVars['--surface-0']],
      ['dark muted on surface-0', darkVars['--text-muted'], darkVars['--surface-0']],
      ['dark muted on surface-1', darkVars['--text-muted'], darkVars['--surface-1']],
      ['dark accent button', darkVars['--accent-foreground'], darkVars['--accent']],
      ['dark accent badge', darkVars['--accent-text'], darkVars['--accent-surface']],
      ['dark highlight button', darkVars['--highlight-foreground'], darkVars['--highlight']],
      ['dark highlight hover', darkVars['--highlight-foreground'], darkVars['--highlight-hover']],
      ['dark highlight badge', darkVars['--highlight-text'], darkVars['--highlight-surface']],
      ['dark sidebar foreground', darkVars['--sidebar-foreground'], darkVars['--sidebar-bg']],
      ['dark sidebar muted', darkVars['--sidebar-muted'], darkVars['--sidebar-bg']],
      ['dark sidebar active', darkVars['--sidebar-active-text'], darkVars['--sidebar-active-bg']],
      ['dark success badge', darkVars['--success-text'], darkVars['--success-surface']],
      ['dark warning badge', darkVars['--warning-text'], darkVars['--warning-surface']],
      ['dark danger badge', darkVars['--danger-text'], darkVars['--danger-surface']]
    ];

    for (const [label, fg, bg] of textPairs) {
      expect(contrastRatio(fg, bg), `${label} (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5);
    }

    const nonTextPairs: Array<[string, string, string]> = [
      ['light focus ring on surface-0', lightVars['--focus'], lightVars['--surface-0']],
      ['dark focus ring on surface-0', darkVars['--focus'], darkVars['--surface-0']],
      ['sidebar focus ring on sidebar-bg', lightVars['--sidebar-focus'], lightVars['--sidebar-bg']],
      ['light highlight-vivid on surface-0', lightVars['--highlight-vivid'], lightVars['--surface-0']],
      ['light highlight-vivid on surface-1', lightVars['--highlight-vivid'], lightVars['--surface-1']],
      ['light highlight-vivid on highlight-surface', lightVars['--highlight-vivid'], lightVars['--highlight-surface']],
      ['light highlight-vivid on sidebar-active-bg', lightVars['--highlight-vivid'], lightVars['--sidebar-active-bg']],
      ['light sidebar-active-bg halo on sidebar-bg', lightVars['--sidebar-active-bg'], lightVars['--sidebar-bg']],
      ['dark highlight-vivid on surface-0', darkVars['--highlight-vivid'], darkVars['--surface-0']],
      ['dark highlight-vivid on surface-1', darkVars['--highlight-vivid'], darkVars['--surface-1']],
      ['dark highlight-vivid on highlight-surface', darkVars['--highlight-vivid'], darkVars['--highlight-surface']],
      ['dark highlight-vivid on sidebar-active-bg', darkVars['--highlight-vivid'], darkVars['--sidebar-active-bg']],
      ['dark sidebar-active-bg halo on sidebar-bg', darkVars['--sidebar-active-bg'], darkVars['--sidebar-bg']]
    ];

    for (const [label, fg, bg] of nonTextPairs) {
      expect(contrastRatio(fg, bg), `${label} (${fg} on ${bg})`).toBeGreaterThanOrEqual(3.0);
    }
  });
});

describe('60-30-10 chart theme helper and Recharts pages', () => {
  it('returns Royal Blue + Solar Orange chart tokens matched to light and dark surfaces', () => {
    const light = getChartTheme('light');
    expect(light.isDark).toBe(false);
    expect(light.sessionBarFill).toBe('#2563eb');
    expect(light.mockBarFill).toBe('#e84a0f');
    expect(light.mockExamLineStroke).toBe('#2563eb');
    expect(light.dotStroke).toBe('#fafcff');
    expect(light.focusColor).toBe('#157a49');
    expect(light.difficultyColor).toBe('#d43e07');
    expect(light.axisTickColor).toBe('#4b5565');

    const dark = getChartTheme('dark');
    expect(dark.isDark).toBe(true);
    expect(dark.sessionBarFill).toBe('#3b82f6');
    expect(dark.mockBarFill).toBe('#ff5a1f');
    expect(dark.mockExamLineStroke).toBe('#60a5fa');
    expect(dark.dotStroke).toBe('#0b0c0f');
    expect(dark.focusColor).toBe('#22c574');
    expect(dark.difficultyColor).toBe('#ff5a1f');
    expect(dark.axisTickColor).toBe('#a1a8b8');
  });

  it('overrides legacy indigo mock-exam bucket color with Solar Orange while keeping subject colors', () => {
    const light = getChartTheme('light');
    const dark = getChartTheme('dark');

    expect(
      resolveHoursBySubjectBarColor({ color: '#6366F1', isMockExamBucket: true }, light)
    ).toBe('#e84a0f');
    expect(
      resolveHoursBySubjectBarColor({ color: '#6366F1', isMockExamBucket: true }, dark)
    ).toBe('#ff5a1f');
    expect(
      resolveHoursBySubjectBarColor({ color: '#0D9488', isMockExamBucket: false }, light)
    ).toBe('#0D9488');
  });

  it('removes hardcoded legacy obsidian/indigo hex colors from StatsPage and MockExamsPage', () => {
    const statsSrc = readFileSync(STATS_PAGE_PATH, 'utf-8').toLowerCase();
    const mockExamsSrc = readFileSync(MOCK_EXAMS_PAGE_PATH, 'utf-8').toLowerCase();

    for (const legacyHex of ['#5e6ad2', '#4c58c4', '#0f1011', '#f9fafb']) {
      expect(statsSrc).not.toContain(legacyHex);
      expect(mockExamsSrc).not.toContain(legacyHex);
    }
  });
});

describe('UI primitives highlight variants and 30% Royal Blue sidebar', () => {
  it('exposes semantic highlight variant on Button, AlertBanner, and Badge in ui/index.tsx', () => {
    const uiSrc = readFileSync(UI_INDEX_PATH, 'utf-8');
    expect(uiSrc).toMatch(/export type ButtonVariant =[\s\S]*?'highlight'/);
    expect(uiSrc).toMatch(/export type AlertVariant =[\s\S]*?'highlight'/);
    expect(uiSrc).toMatch(/export type BadgeVariant =[\s\S]*?'highlight'/);
    expect(uiSrc).toContain('bg-[var(--highlight)]');
    expect(uiSrc).toContain('text-[var(--highlight-foreground)]');
    expect(uiSrc).toContain('bg-[var(--highlight-surface)]');
    expect(uiSrc).toContain('text-[var(--highlight-text)]');
  });

  it('styles Sidebar.tsx with permanent 30% Royal Blue tokens, high-contrast focus rings, and neutral select', () => {
    const sidebarSrc = readFileSync(SIDEBAR_PATH, 'utf-8');
    expect(sidebarSrc).toContain('bg-[var(--sidebar-bg)]');
    expect(sidebarSrc).toContain('bg-[var(--sidebar-active-bg)]');
    expect(sidebarSrc).toContain('text-[var(--sidebar-active-text)]');
    expect(sidebarSrc).toContain('focus-visible:ring-[var(--sidebar-focus)]');
    expect(sidebarSrc).toContain('bg-[var(--highlight-vivid)]');
    expect(sidebarSrc).toContain('ring-2 ring-[var(--sidebar-active-bg)]');
    expect(sidebarSrc).toContain('bg-surface-0');
    // Blue-on-blue focus rings and low-contrast yellow sun icons must not appear on the blue sidebar
    expect(sidebarSrc).not.toContain('focus-visible:ring-focus');
    expect(sidebarSrc).not.toContain('text-warning');
    // Offset white focus ring with blue gap so it never blends into white active pills or light select
    expect(sidebarSrc).toContain('focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--sidebar-bg)]');
    expect(sidebarSrc).not.toContain('hover:border-[var(--sidebar-active-bg)]');
    expect(sidebarSrc).toContain('hover:border-[var(--sidebar-focus)]');
    expect(sidebarSrc).toContain('hover:border-[var(--highlight-hover)]');
  });
});

describe('disciplined 10% Solar Orange highlights across renderer pages', () => {
  it('applies highlight variant to key focus CTAs and badges on TimerPanel, TodayPage, ReviewsPage, MockExamsPage, and OnboardingPage', () => {
    const timerSrc = readFileSync(TIMER_PANEL_PATH, 'utf-8');
    expect(timerSrc).toContain("focus: 'highlight'");
    expect(timerSrc).toContain('bg-[var(--highlight-vivid)]');
    expect(timerSrc).toMatch(/variant="highlight"/);

    const todaySrc = readFileSync(TODAY_PAGE_PATH, 'utf-8');
    expect(todaySrc).toContain('border-[var(--highlight-border)] bg-[var(--highlight-surface)]');
    expect(todaySrc).toContain('text-[var(--highlight-vivid)]');
    expect(todaySrc).toContain('text-[var(--highlight-text)]');
    expect(todaySrc).toContain('<Badge variant="highlight" size="sm">');

    const reviewsSrc = readFileSync(REVIEWS_PAGE_PATH, 'utf-8');
    expect(reviewsSrc).toContain("overdueCount > 0 ? ('danger' as const) : ('highlight' as const)");
    expect(reviewsSrc).toContain('<Badge variant="highlight" size="sm">');

    const mockExamsSrc = readFileSync(MOCK_EXAMS_PAGE_PATH, 'utf-8');
    expect(mockExamsSrc).toContain('variant="highlight"');

    const onboardingSrc = readFileSync(ONBOARDING_PAGE_PATH, 'utf-8');
    expect(onboardingSrc).toContain('variant="highlight"');

    const flashcardsSrc = readFileSync(FLASHCARDS_PAGE_PATH, 'utf-8');
    const practiceSrc = readFileSync(FLASHCARD_PRACTICE_VIEW_PATH, 'utf-8');
    expect(flashcardsSrc).toContain('variant="highlight"');
    expect(practiceSrc).toContain('variant="highlight"');
    expect(flashcardsSrc).not.toContain('activePlan');
    expect(flashcardsSrc).not.toContain('hover:bg-surface-elevated');
    expect(practiceSrc).not.toContain('hover:bg-surface-elevated');

    const sidebarSrc = readFileSync(SIDEBAR_PATH, 'utf-8');
    const reviewsIdx = sidebarSrc.indexOf("route: 'reviews'");
    const flashcardsIdx = sidebarSrc.indexOf("route: 'flashcards'");
    const mockExamsIdx = sidebarSrc.indexOf("route: 'mock_exams'");
    expect(reviewsIdx).toBeGreaterThan(-1);
    expect(flashcardsIdx).toBeGreaterThan(reviewsIdx);
    expect(mockExamsIdx).toBeGreaterThan(flashcardsIdx);
  });

  it('uses highlight variant, tabular-nums, semantic tokens, and zero raw hex colors in PlanHeaderActions.tsx', () => {
    const planHeaderSrc = readFileSync(PLAN_HEADER_ACTIONS_PATH, 'utf-8');
    const uiSrc = readFileSync(UI_INDEX_PATH, 'utf-8');

    expect(planHeaderSrc).toContain('variant="highlight"');
    expect(planHeaderSrc).toContain('variant="accent"');
    expect(planHeaderSrc).toContain('variant="danger"');
    expect(planHeaderSrc).toContain('tabular-nums');
    expect(planHeaderSrc).not.toMatch(/#[0-9a-f]{3,8}/i);

    expect(uiSrc).toContain('var(--accent-border)');
    expect(uiSrc).toContain('var(--accent-surface)');
    expect(uiSrc).toContain('var(--accent-text)');
    expect(uiSrc).toContain('var(--highlight)');
    expect(uiSrc).toContain('var(--highlight-foreground)');
  });

  it('maintains clear light-mode segmented controls, elevated hover states, and matching difficulty tooltips', () => {
    const timerSrc = readFileSync(TIMER_PANEL_PATH, 'utf-8');
    const statsSrc = readFileSync(STATS_PAGE_PATH, 'utf-8');
    const cycleSrc = readFileSync(CYCLE_PAGE_PATH, 'utf-8');
    const reviewsSrc = readFileSync(REVIEWS_PAGE_PATH, 'utf-8');
    const syllabusSrc = readFileSync(SYLLABUS_PAGE_PATH, 'utf-8');

    expect(timerSrc).not.toContain('bg-surface-elevated text-text-primary shadow-[var(--shadow-sm)]');
    expect(statsSrc).not.toContain('bg-surface-elevated text-text-primary shadow-[var(--shadow-sm)]');
    expect(timerSrc).toContain(
      'border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)]'
    );
    expect(statsSrc).toContain(
      'border-[var(--accent-border)] bg-[var(--accent-surface)] text-[var(--accent-text)]'
    );

    for (const [name, src] of [
      ['StatsPage', statsSrc],
      ['CyclePage', cycleSrc],
      ['ReviewsPage', reviewsSrc],
      ['SyllabusPage', syllabusSrc]
    ] as const) {
      expect(src, `${name} should use hover:bg-interactive instead of low-contrast hover:bg-surface-elevated`).not.toContain(
        'hover:bg-surface-elevated'
      );
    }

    // Difficulty tooltips must match Solar Orange difficultyColor (highlight-text, not warning-text)
    const difficultyTooltipMatches = [
      ...statsSrc.matchAll(/Dificuldade média<\/span>\s*<span className="font-medium ([^"]+)">/g)
    ];
    expect(difficultyTooltipMatches).toHaveLength(2);
    for (const match of difficultyTooltipMatches) {
      expect(match[1]).toBe('text-[var(--highlight-text)]');
    }
  });

  it('leaves zero legacy indigo hexes anywhere under src/renderer', () => {
    for (const filePath of walkFiles(RENDERER_DIR)) {
      const content = readFileSync(filePath, 'utf-8').toLowerCase();
      expect(content, filePath).not.toContain('#5e6ad2');
      expect(content, filePath).not.toContain('#4c58c4');
    }
  });
});



