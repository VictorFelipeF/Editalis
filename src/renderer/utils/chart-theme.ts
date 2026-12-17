export interface ChartThemeTokens {
  isDark: boolean;
  gridStroke: string;
  axisTickColor: string;
  axisLineColor: string;
  barCursorFill: string;
  dotStroke: string;
  sessionBarFill: string;
  mockBarFill: string;
  mockExamLineStroke: string;
  focusColor: string;
  difficultyColor: string;
}

/**
 * Returns Recharts SVG color tokens aligned with the 60-30-10 semantic palette
 * (White/Black base, Royal Blue sessions/trends, Solar Orange mock exams/difficulty).
 */
export function getChartTheme(resolvedTheme: 'light' | 'dark'): ChartThemeTokens {
  const isDark = resolvedTheme === 'dark';
  return {
    isDark,
    gridStroke: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(10,11,14,0.08)',
    axisTickColor: isDark ? '#a1a8b8' : '#4b5565',
    axisLineColor: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(10,11,14,0.18)',
    barCursorFill: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(10,11,14,0.05)',
    dotStroke: isDark ? '#0b0c0f' : '#fafcff',
    sessionBarFill: isDark ? '#3b82f6' : '#2563eb',
    mockBarFill: isDark ? '#ff5a1f' : '#e84a0f',
    mockExamLineStroke: isDark ? '#60a5fa' : '#2563eb',
    focusColor: isDark ? '#22c574' : '#157a49',
    difficultyColor: isDark ? '#ff5a1f' : '#d43e07'
  };
}

/**
 * Resolves bar and tooltip colors for the "Hours by subject" chart, overriding the
 * backend's legacy mock-exam bucket color with the active theme's Solar Orange highlight.
 */
export function resolveHoursBySubjectBarColor(
  item: { color: string; isMockExamBucket: boolean },
  theme: ChartThemeTokens
): string {
  return item.isMockExamBucket ? theme.mockBarFill : item.color;
}
