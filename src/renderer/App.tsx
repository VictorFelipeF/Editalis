import { useEffect } from 'react';
import { Loader2 } from 'lucide-react';
import { useAppStore, type AppRoute } from '@renderer/stores/app.store';
import { useTimerStore } from '@renderer/stores/timer.store';
import { AlertBanner, Button, Card } from '@renderer/components/ui';
import { Sidebar } from '@renderer/components/layout/Sidebar';
import { CyclePage } from '@renderer/pages/CyclePage';
import { FlashcardsPage } from '@renderer/pages/FlashcardsPage';
import { MockExamsPage } from '@renderer/pages/MockExamsPage';
import { OnboardingPage } from '@renderer/pages/OnboardingPage';
import { ReviewsPage } from '@renderer/pages/ReviewsPage';
import { SettingsPage } from '@renderer/pages/SettingsPage';
import { StatsPage } from '@renderer/pages/StatsPage';
import { SyllabusPage } from '@renderer/pages/SyllabusPage';
import { TodayPage } from '@renderer/pages/TodayPage';

function renderRouteView(route: AppRoute) {
  switch (route) {
    case 'today':
      return <TodayPage />;
    case 'syllabus':
      return <SyllabusPage />;
    case 'cycle':
      return <CyclePage />;
    case 'reviews':
      return <ReviewsPage />;
    case 'flashcards':
      return <FlashcardsPage />;
    case 'mock_exams':
      return <MockExamsPage />;
    case 'stats':
      return <StatsPage />;
    case 'settings':
      return <SettingsPage />;
  }
}

/**
 * Root desktop application shell handling bootstrap initialization, onboarding fallback,
 * persistent sidebar layout, and route rendering.
 */
export function App() {
  const initialized = useAppStore((state) => state.initialized);
  const error = useAppStore((state) => state.error);
  const plans = useAppStore((state) => state.plans);
  const route = useAppStore((state) => state.route);
  const initialize = useAppStore((state) => state.initialize);

  const syncFromDb = useTimerStore((state) => state.syncFromDb);

  useEffect(() => {
    void initialize();
    void syncFromDb();
  }, [initialize, syncFromDb]);

  if (!initialized && error !== null) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-0 text-text-primary">
        <main className="mx-auto w-full max-w-md px-6 py-8">
          <Card
            title="Não foi possível carregar o aplicativo"
            subtitle="Ocorreu um erro ao inicializar os dados locais."
          >
            <div className="space-y-4">
              <AlertBanner variant="danger">{error}</AlertBanner>
              <Button
                className="hover:bg-accent-hover active:translate-y-px focus-visible:ring-2 disabled:opacity-50"
                onClick={() => {
                  void initialize();
                  void syncFromDb();
                }}
              >
                Tentar novamente
              </Button>
            </div>
          </Card>
        </main>
      </div>
    );
  }

  if (!initialized) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-0 text-text-primary">
        <main className="mx-auto flex w-full max-w-[var(--container-content)] items-center justify-center px-6 py-8">
          <div className="flex items-center gap-2.5 text-sm text-text-muted" role="status">
            <Loader2
              className="h-4 w-4 animate-spin text-accent motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span>Carregando Editalis...</span>
          </div>
        </main>
      </div>
    );
  }

  if (plans.length === 0) {
    return <OnboardingPage />;
  }

  return (
    <div className="flex h-screen overflow-hidden bg-surface-0 text-text-primary">
      <Sidebar />

      <div className="flex-1 overflow-y-auto">
        <main className="mx-auto w-full max-w-[var(--container-content)] px-6 py-7 lg:px-8">
          {error !== null && (
            <AlertBanner variant="danger" className="mb-5">
              {error}
            </AlertBanner>
          )}

          {renderRouteView(route)}
        </main>
      </div>
    </div>
  );
}
