import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compile } from 'tailwindcss';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const TODAY_PAGE_PATH = resolve(REPO_ROOT, 'src/renderer/pages/TodayPage.tsx');
const TOKENS_CSS_PATH = resolve(REPO_ROOT, 'src/renderer/styles/tokens.css');
const TAILWIND_THEME_PATH = resolve(REPO_ROOT, 'node_modules/tailwindcss/theme.css');

describe('TodayPage daily motivational quote header contract', () => {
  it('imports getDailyMotivationalQuote and memoizes dailyQuote on todayDate', () => {
    const src = readFileSync(TODAY_PAGE_PATH, 'utf-8');

    expect(src).toContain("from '@renderer/utils/motivational-quotes'");
    expect(src).toContain('getDailyMotivationalQuote');
    expect(src).toContain(
      'const dailyQuote = useMemo(() => getDailyMotivationalQuote(todayDate), [todayDate]);'
    );
  });

  it('renders the daily quote as a highlighted semantic blockquote below the title/date row inside <header>', () => {
    const src = readFileSync(TODAY_PAGE_PATH, 'utf-8');
    const headerMatch = src.match(/<header[\s\S]*?<\/header>/);

    expect(headerMatch).not.toBeNull();
    const header = headerMatch![0];

    const headingIdx = header.indexOf('{todayHeading}');
    const badgeIdx = header.indexOf('<Badge variant="accent">{activePlan.name}</Badge>');
    const blockquoteIdx = header.indexOf('<blockquote');
    const quoteIdx = header.indexOf('{dailyQuote.text}');

    expect(headingIdx).toBeGreaterThan(-1);
    expect(badgeIdx).toBeGreaterThan(headingIdx);
    expect(blockquoteIdx).toBeGreaterThan(badgeIdx);
    expect(quoteIdx).toBeGreaterThan(blockquoteIdx);

    expect(header).toContain('aria-label="Frase motivacional do dia"');
    expect(header).toContain(
      'className="flex items-start gap-3 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-surface)] px-4 py-3 shadow-[var(--shadow-sm)]"'
    );
    expect(header).toContain(
      'className="w-1 shrink-0 self-stretch rounded-full bg-accent"'
    );
    expect(header).toContain('<Quote');
    expect(header).toContain(
      'className="max-w-prose text-sm font-medium leading-relaxed text-text-primary"'
    );
    expect(header).not.toContain('<button');
    expect(header).not.toContain('<Button');
    expect(header).not.toContain('<Card');
  });

  it('compiles all Tailwind v4 utility classes used by the quote block against theme.css and tokens.css', async () => {
    const tailwindThemeCss = readFileSync(TAILWIND_THEME_PATH, 'utf-8');
    const tokensCss = readFileSync(TOKENS_CSS_PATH, 'utf-8');
    const compiler = await compile(
      `${tailwindThemeCss}\n${tokensCss}\n@tailwind utilities;`
    );
    const css = compiler.build([
      'space-y-3',
      'flex',
      'items-start',
      'gap-3',
      'rounded-lg',
      'border',
      'border-[var(--accent-border)]',
      'bg-[var(--accent-surface)]',
      'px-4',
      'py-3',
      'shadow-[var(--shadow-sm)]',
      'w-1',
      'shrink-0',
      'self-stretch',
      'rounded-full',
      'bg-accent',
      'mt-1',
      'h-4',
      'w-4',
      'text-[var(--accent-text)]',
      'max-w-prose',
      'text-sm',
      'font-medium',
      'leading-relaxed',
      'text-text-primary',
      'min-w-0'
    ]);

    expect(css).toContain('border-color: var(--accent-border)');
    expect(css).toContain('background-color: var(--accent-surface)');
    expect(css).toContain('background-color: var(--color-accent)');
    expect(css).toContain('color: var(--accent-text)');
    expect(css).toContain('color: var(--color-text-primary)');
    expect(css).toContain('max-width: 65ch');
    expect(css).toContain('var(--leading-relaxed)');
    expect(css).toContain('font-size: var(--text-sm)');
  });
});
