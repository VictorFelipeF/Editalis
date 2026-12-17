import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  CalendarPlus,
  Check,
  ClipboardPaste,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X
} from 'lucide-react';
import { toLocalDateString } from '@shared/date';
import type { PlanSyllabusProgress, SubjectWithStats, TopicWithStats } from '@shared/types';
import { api } from '@renderer/api/client';
import { useAppStore } from '@renderer/stores/app.store';
import { syncTimerPreservingBanner, useTimerStore } from '@renderer/stores/timer.store';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  IconButton,
  LoadingPanel,
  Modal,
  ProgressBar,
  checkboxClassName,
  cn,
  inputClassName,
  labelClassName,
  textareaClassName
} from '@renderer/components/ui';
import { PageBanners } from '@renderer/components/layout/PageBanners';
import { PlanHeaderActions } from '@renderer/components/layout/PlanHeaderActions';
import { formatDatePtBr, formatPercentPtBr, getErrorMessage } from '@renderer/utils/format';

// Accessible 12-color swatch palette matching the backend defaults (kept local to renderer).
const SUBJECT_COLORS: readonly string[] = [
  '#2563EB',
  '#0D9488',
  '#16A34A',
  '#D97706',
  '#DC2626',
  '#9333EA',
  '#DB2777',
  '#EA580C',
  '#0891B2',
  '#4F46E5',
  '#65A30D',
  '#E11D48'
];

interface LoadedSyllabusState {
  planId: number;
  subjects: SubjectWithStats[];
  progress: PlanSyllabusProgress;
}

interface LoadedTopicsState {
  planId: number;
  subjectId: number;
  topics: TopicWithStats[];
}

type SubjectModalState =
  | { open: false }
  | { open: true; mode: 'create' }
  | { open: true; mode: 'edit'; subject: SubjectWithStats };

interface PendingScheduleConfirm {
  topic: TopicWithStats;
  subjectId: number;
  pendingCount: number;
}

/**
 * Verticalized syllabus page ("Edital") with two-pane subject/topic management,
 * bulk paste import, completion tracking, study metrics, and spaced review scheduling.
 */
export function SyllabusPage() {
  const activePlan = useAppStore((state) => state.activePlan);
  const revision = useAppStore((state) => state.revision);
  const bumpRevision = useAppStore((state) => state.bumpRevision);
  const timer = useTimerStore((state) => state.timer);

  const planId = activePlan?.id ?? null;

  const [syllabusState, setSyllabusState] = useState<LoadedSyllabusState | null>(null);
  const [topicsState, setTopicsState] = useState<LoadedTopicsState | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const [subjectsLoading, setSubjectsLoading] = useState(true);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [topicsLoadError, setTopicsLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Subject create/edit modal state
  const [subjectModal, setSubjectModal] = useState<SubjectModalState>({ open: false });
  const [subjectNameInput, setSubjectNameInput] = useState('');
  const [subjectColorInput, setSubjectColorInput] = useState(SUBJECT_COLORS[0]);
  const [subjectFormError, setSubjectFormError] = useState<string | null>(null);
  const [subjectSubmitting, setSubjectSubmitting] = useState(false);

  // Subject archive / delete state
  const [busySubjectId, setBusySubjectId] = useState<number | null>(null);
  const [deleteSubjectTarget, setDeleteSubjectTarget] = useState<SubjectWithStats | null>(null);
  const [deletingSubject, setDeletingSubject] = useState(false);

  // Topic inline create & bulk paste state
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  // Topic row edit / delete / review schedule state
  const [editingTopicId, setEditingTopicId] = useState<number | null>(null);
  const [editingTopicTitle, setEditingTopicTitle] = useState('');
  const [confirmDeleteTopicId, setConfirmDeleteTopicId] = useState<number | null>(null);
  const [busyTopicId, setBusyTopicId] = useState<number | null>(null);
  const [scheduleConfirm, setScheduleConfirm] = useState<PendingScheduleConfirm | null>(null);
  const [scheduleModalError, setScheduleModalError] = useState<string | null>(null);
  const [schedulingReviews, setSchedulingReviews] = useState(false);

  const subjectsRequestIdRef = useRef(0);
  const topicsRequestIdRef = useRef(0);
  const lastPlanIdRef = useRef<number | null>(null);
  const selectedSubjectIdRef = useRef<number | null>(null);
  selectedSubjectIdRef.current = selectedSubjectId;

  const subjectFormId = useId();
  const subjectNameFieldId = useId();
  const bulkFormId = useId();
  const bulkTextareaId = useId();

  // Current plan-scoped data: guarantees zero stale-data flash on synchronous plan switch.
  const currentSyllabus =
    planId !== null && syllabusState?.planId === planId ? syllabusState : null;
  const subjects = currentSyllabus?.subjects ?? [];
  const progress = currentSyllabus?.progress ?? null;

  const selectedSubject = useMemo(
    () => subjects.find((item) => item.id === selectedSubjectId) ?? null,
    [subjects, selectedSubjectId]
  );

  const currentTopics = useMemo(() => {
    if (
      planId === null ||
      !selectedSubject ||
      topicsState === null ||
      topicsState.planId !== planId ||
      topicsState.subjectId !== selectedSubject.id
    ) {
      return [];
    }
    return topicsState.topics;
  }, [planId, selectedSubject, topicsState]);

  const parsedBulkLines = useMemo(
    () =>
      bulkText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0),
    [bulkText]
  );

  const fetchSyllabusOverview = useCallback(
    async (targetPlanId: number, includeArchived: boolean, showSpinner: boolean) => {
      const requestId = ++subjectsRequestIdRef.current;
      if (showSpinner) {
        setSubjectsLoading(true);
      }
      setLoadError(null);

      try {
        const [subjectList, planProgress] = await Promise.all([
          api.syllabus.listSubjects(targetPlanId, { includeArchived }),
          api.syllabus.getProgress(targetPlanId)
        ]);

        if (subjectsRequestIdRef.current !== requestId) {
          return;
        }

        setSyllabusState({
          planId: targetPlanId,
          subjects: subjectList,
          progress: planProgress
        });

        const currentSelection = selectedSubjectIdRef.current;
        if (currentSelection === null || !subjectList.some((item) => item.id === currentSelection)) {
          setSelectedSubjectId(subjectList[0]?.id ?? null);
        }
      } catch (err) {
        if (subjectsRequestIdRef.current === requestId) {
          setLoadError(getErrorMessage(err, 'Não foi possível carregar o edital.'));
        }
      } finally {
        if (subjectsRequestIdRef.current === requestId) {
          setSubjectsLoading(false);
        }
      }
    },
    []
  );

  const fetchTopics = useCallback(
    async (targetPlanId: number, subjectId: number, showSpinner: boolean) => {
      const requestId = ++topicsRequestIdRef.current;
      if (showSpinner) {
        setTopicsLoading(true);
      }
      setTopicsLoadError(null);

      try {
        const list = await api.syllabus.listTopics(subjectId);
        if (topicsRequestIdRef.current !== requestId) {
          return;
        }
        setTopicsState({
          planId: targetPlanId,
          subjectId,
          topics: list
        });
      } catch (err) {
        if (topicsRequestIdRef.current === requestId) {
          setTopicsLoadError(getErrorMessage(err, 'Não foi possível carregar os tópicos.'));
        }
      } finally {
        if (topicsRequestIdRef.current === requestId) {
          setTopicsLoading(false);
        }
      }
    },
    []
  );

  // Load subjects & reset transient state cleanly on plan switch.
  useEffect(() => {
    if (planId === null) {
      return;
    }

    const isPlanSwitch = lastPlanIdRef.current !== planId;
    lastPlanIdRef.current = planId;

    if (isPlanSwitch) {
      topicsRequestIdRef.current += 1;
      selectedSubjectIdRef.current = null;
      setSyllabusState(null);
      setTopicsState(null);
      setSelectedSubjectId(null);
      setShowArchived(false);
      setLoadError(null);
      setTopicsLoadError(null);
      setActionError(null);
      setActionSuccess(null);
      setSubjectModal({ open: false });
      setDeleteSubjectTarget(null);
      setNewTopicTitle('');
      setBulkModalOpen(false);
      setBulkText('');
      setBulkError(null);
      setEditingTopicId(null);
      setEditingTopicTitle('');
      setConfirmDeleteTopicId(null);
      setScheduleConfirm(null);
      setScheduleModalError(null);
      setBusySubjectId(null);
      setBusyTopicId(null);
      void fetchSyllabusOverview(planId, false, true);
      return;
    }

    const needsSpinner = syllabusState?.planId !== planId;
    void fetchSyllabusOverview(planId, showArchived, needsSpinner);
  }, [planId, showArchived, revision, fetchSyllabusOverview]);

  // Load topics whenever the selected subject or revision changes.
  useEffect(() => {
    if (planId === null || selectedSubject === null) {
      setTopicsLoading(false);
      return;
    }

    const isDifferentSubject =
      topicsState?.planId !== planId || topicsState.subjectId !== selectedSubject.id;

    if (isDifferentSubject) {
      setTopicsLoadError(null);
      setEditingTopicId(null);
      setEditingTopicTitle('');
      setConfirmDeleteTopicId(null);
      setNewTopicTitle('');
    }

    void fetchTopics(planId, selectedSubject.id, isDifferentSubject);
  }, [planId, selectedSubject?.id, revision, fetchTopics]);

  function openCreateSubjectModal() {
    setSubjectNameInput('');
    setSubjectColorInput(SUBJECT_COLORS[subjects.length % SUBJECT_COLORS.length]);
    setSubjectFormError(null);
    setSubjectSubmitting(false);
    setSubjectModal({ open: true, mode: 'create' });
  }

  function openEditSubjectModal(subject: SubjectWithStats) {
    setSubjectNameInput(subject.name);
    setSubjectColorInput(subject.color);
    setSubjectFormError(null);
    setSubjectSubmitting(false);
    setSubjectModal({ open: true, mode: 'edit', subject });
  }

  async function handleSaveSubject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePlan || !subjectModal.open || subjectSubmitting) {
      return;
    }

    const trimmedName = subjectNameInput.trim();
    if (trimmedName.length === 0) {
      setSubjectFormError('Informe o nome da matéria.');
      return;
    }

    setSubjectFormError(null);
    setActionError(null);
    setActionSuccess(null);
    setSubjectSubmitting(true);

    try {
      if (subjectModal.mode === 'create') {
        const created = await api.syllabus.createSubject({
          planId: activePlan.id,
          name: trimmedName,
          color: subjectColorInput
        });
        setSelectedSubjectId(created.id);
        setActionSuccess(`Matéria "${created.name}" adicionada ao edital.`);
      } else {
        const updated = await api.syllabus.updateSubject(subjectModal.subject.id, {
          name: trimmedName,
          color: subjectColorInput
        });
        setActionSuccess(`Matéria "${updated.name}" atualizada.`);
      }

      setSubjectModal({ open: false });
      await fetchSyllabusOverview(activePlan.id, showArchived, false);
      bumpRevision();
    } catch (err) {
      setSubjectFormError(getErrorMessage(err, 'Não foi possível salvar a matéria.'));
    } finally {
      setSubjectSubmitting(false);
    }
  }

  async function handleToggleArchiveSubject(subject: SubjectWithStats) {
    if (!activePlan || busySubjectId !== null) {
      return;
    }

    setBusySubjectId(subject.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      if (subject.isArchived) {
        await api.syllabus.unarchiveSubject(subject.id);
        setActionSuccess(`Matéria "${subject.name}" reativada.`);
      } else {
        await api.syllabus.archiveSubject(subject.id);
        if (useTimerStore.getState().timer?.subjectId === subject.id) {
          await syncTimerPreservingBanner();
        }
        setActionSuccess(`Matéria "${subject.name}" arquivada.`);
      }
      await fetchSyllabusOverview(activePlan.id, showArchived, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível atualizar o status da matéria.'));
    } finally {
      setBusySubjectId(null);
    }
  }

  async function handleConfirmDeleteSubject() {
    if (!activePlan || !deleteSubjectTarget || deletingSubject) {
      return;
    }

    setDeletingSubject(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      const target = deleteSubjectTarget;
      await api.syllabus.deleteSubject(target.id);
      if (timer?.subjectId === target.id) {
        await syncTimerPreservingBanner();
      }
      setDeleteSubjectTarget(null);
      if (selectedSubjectId === target.id) {
        setSelectedSubjectId(null);
      }
      setActionSuccess(`Matéria "${target.name}" excluída.`);
      await fetchSyllabusOverview(activePlan.id, showArchived, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível excluir a matéria.'));
      setDeleteSubjectTarget(null);
    } finally {
      setDeletingSubject(false);
    }
  }

  async function handleAddTopic(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePlan || !selectedSubject || creatingTopic) {
      return;
    }

    const trimmed = newTopicTitle.trim();
    if (trimmed.length === 0) {
      setActionError('Informe o título do tópico.');
      return;
    }

    setCreatingTopic(true);
    setActionError(null);
    setActionSuccess(null);

    try {
      await api.syllabus.createTopic({
        subjectId: selectedSubject.id,
        title: trimmed
      });
      setNewTopicTitle('');
      await Promise.all([
        fetchTopics(activePlan.id, selectedSubject.id, false),
        fetchSyllabusOverview(activePlan.id, showArchived, false)
      ]);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível adicionar o tópico.'));
    } finally {
      setCreatingTopic(false);
    }
  }

  async function handleBulkCreateTopics(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePlan || !selectedSubject || bulkSubmitting) {
      return;
    }

    if (parsedBulkLines.length === 0) {
      setBulkError('Cole ao menos um tópico não vazio.');
      return;
    }

    setBulkSubmitting(true);
    setBulkError(null);
    setActionError(null);
    setActionSuccess(null);

    try {
      const created = await api.syllabus.bulkCreateTopics({
        subjectId: selectedSubject.id,
        rawText: bulkText
      });
      setBulkModalOpen(false);
      setBulkText('');
      setActionSuccess(
        `${created.length} ${created.length === 1 ? 'tópico adicionado' : 'tópicos adicionados'} em "${selectedSubject.name}".`
      );
      await Promise.all([
        fetchTopics(activePlan.id, selectedSubject.id, false),
        fetchSyllabusOverview(activePlan.id, showArchived, false)
      ]);
      bumpRevision();
    } catch (err) {
      setBulkError(getErrorMessage(err, 'Não foi possível importar os tópicos.'));
    } finally {
      setBulkSubmitting(false);
    }
  }

  async function handleToggleTopicCompleted(topic: TopicWithStats) {
    if (!activePlan || !selectedSubject || busyTopicId !== null) {
      return;
    }

    setBusyTopicId(topic.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      await api.syllabus.toggleTopicCompleted(topic.id, !topic.isCompleted);
      await Promise.all([
        fetchTopics(activePlan.id, selectedSubject.id, false),
        fetchSyllabusOverview(activePlan.id, showArchived, false)
      ]);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível atualizar o status do tópico.'));
    } finally {
      setBusyTopicId(null);
    }
  }

  async function handleSaveTopicTitle(topic: TopicWithStats) {
    if (!activePlan || !selectedSubject || busyTopicId !== null) {
      return;
    }

    const trimmed = editingTopicTitle.trim();
    if (trimmed.length === 0) {
      setActionError('O título do tópico não pode ficar vazio.');
      return;
    }

    if (trimmed === topic.title) {
      setEditingTopicId(null);
      return;
    }

    setBusyTopicId(topic.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      await api.syllabus.updateTopic(topic.id, { title: trimmed });
      setEditingTopicId(null);
      await fetchTopics(activePlan.id, selectedSubject.id, false);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível atualizar o tópico.'));
    } finally {
      setBusyTopicId(null);
    }
  }

  async function handleDeleteTopic(topic: TopicWithStats) {
    if (!activePlan || !selectedSubject || busyTopicId !== null) {
      return;
    }

    setBusyTopicId(topic.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      await api.syllabus.deleteTopic(topic.id);
      if (timer?.topicId === topic.id) {
        await syncTimerPreservingBanner();
      }
      setConfirmDeleteTopicId(null);
      setActionSuccess(`Tópico "${topic.title}" excluído.`);
      await Promise.all([
        fetchTopics(activePlan.id, selectedSubject.id, false),
        fetchSyllabusOverview(activePlan.id, showArchived, false)
      ]);
      bumpRevision();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível excluir o tópico.'));
    } finally {
      setBusyTopicId(null);
    }
  }

  async function executeScheduleReviews(
    topic: TopicWithStats,
    subjectId: number,
    fromModal: boolean
  ) {
    if (!activePlan) {
      return;
    }

    setSchedulingReviews(true);
    if (fromModal) {
      setScheduleModalError(null);
    } else {
      setActionError(null);
    }
    setActionSuccess(null);

    try {
      const scheduled = await api.reviews.scheduleForTopic({
        planId: activePlan.id,
        subjectId,
        topicId: topic.id,
        baseDate: toLocalDateString()
      });
      setScheduleConfirm(null);
      setScheduleModalError(null);
      setActionSuccess(
        `${scheduled.length} ${scheduled.length === 1 ? 'revisão agendada' : 'revisões agendadas'} para "${topic.title}" (${activePlan.reviewIntervals.map((d) => `${d}d`).join(', ')}).`
      );
      await fetchTopics(activePlan.id, subjectId, false);
      bumpRevision();
    } catch (err) {
      const message = getErrorMessage(err, 'Não foi possível agendar as revisões.');
      if (fromModal) {
        setScheduleModalError(message);
      } else {
        setActionError(message);
      }
    } finally {
      setSchedulingReviews(false);
    }
  }

  async function handleScheduleReviewsClick(topic: TopicWithStats) {
    if (!activePlan || !selectedSubject || selectedSubject.isArchived || busyTopicId !== null) {
      return;
    }

    setBusyTopicId(topic.id);
    setActionError(null);
    setActionSuccess(null);

    try {
      const pendingCount = await api.reviews.countPendingForTopic(topic.id);
      if (pendingCount > 0) {
        setScheduleModalError(null);
        setScheduleConfirm({
          topic,
          subjectId: selectedSubject.id,
          pendingCount
        });
      } else {
        await executeScheduleReviews(topic, selectedSubject.id, false);
      }
    } catch (err) {
      setActionError(getErrorMessage(err, 'Não foi possível verificar as revisões pendentes.'));
    } finally {
      setBusyTopicId(null);
    }
  }

  if (!activePlan) {
    return null;
  }

  const archivedCountHiddenHint = !showArchived ? ' (matérias ativas)' : '';
  const showInitialLoading = currentSyllabus === null && (subjectsLoading || loadError === null);
  const hasSyncedTopicsForSelection =
    planId !== null &&
    selectedSubject !== null &&
    topicsState !== null &&
    topicsState.planId === planId &&
    topicsState.subjectId === selectedSubject.id;
  const showTopicsLoading =
    selectedSubject !== null &&
    !hasSyncedTopicsForSelection &&
    (topicsLoading || topicsLoadError === null);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold leading-tight tracking-[var(--tracking-display)] text-text-primary">
            Edital
          </h1>
          <p className="mt-1 max-w-prose text-sm leading-relaxed text-text-muted">
            Matérias, tópicos verticalizados e acompanhamento de conclusão.
          </p>
        </div>
        <PlanHeaderActions planName={activePlan.name} />
      </header>

      {/* Plan-level Edital Progress */}
      <Card padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="text-xs font-medium text-text-muted">
              Progresso geral do Edital{archivedCountHiddenHint}
            </span>
            <div className="mt-1 flex items-baseline gap-2.5">
              <span className="text-2xl font-semibold tracking-tight text-text-primary tabular-nums">
                {progress && progress.totalTopics > 0
                  ? formatPercentPtBr(progress.completionPercent)
                  : '—'}
              </span>
              <span className="text-xs text-text-muted tabular-nums">
                {progress && progress.totalTopics > 0
                  ? `${progress.completedTopics}/${progress.totalTopics} ${progress.totalTopics === 1 ? 'tópico concluído' : 'tópicos concluídos'}`
                  : 'Nenhum tópico cadastrado nas matérias ativas'}
              </span>
            </div>
          </div>

          {progress && progress.totalTopics > 0 && (
            <Badge
              variant={progress.completionPercent === 100 ? 'success' : 'accent'}
              className="tabular-nums"
            >
              {progress.completedTopics}/{progress.totalTopics}
            </Badge>
          )}
        </div>

        {progress && progress.totalTopics > 0 && (
          <ProgressBar
            value={progress.completionPercent ?? 0}
            max={100}
            size="md"
            label="Progresso geral do edital"
            className="mt-3"
          />
        )}
      </Card>

      {/* Feedback banners */}
      <PageBanners
        loadError={loadError}
        onRetryLoad={() => bumpRevision()}
        actionError={actionError}
        onDismissActionError={() => setActionError(null)}
        actionSuccess={actionSuccess}
        onDismissActionSuccess={() => setActionSuccess(null)}
      />

      {showInitialLoading ? (
        <LoadingPanel label="Carregando edital..." />
      ) : currentSyllabus === null ? null : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          {/* Left Pane: Subjects List */}
          <Card
            className="lg:col-span-4"
            title="Matérias"
            subtitle={
              subjects.length > 0
                ? `${subjects.length} ${subjects.length === 1 ? 'matéria listada' : 'matérias listadas'}`
                : 'Organize as disciplinas do plano'
            }
            action={
              <Button size="sm" onClick={openCreateSubjectModal}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Nova matéria</span>
              </Button>
            }
            padding="sm"
          >
            <div className="mb-3 flex items-center justify-between border-b border-border-subtle pb-2.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-text-muted select-none">
                <input
                  type="checkbox"
                  aria-label="Mostrar matérias arquivadas"
                  checked={showArchived}
                  onChange={(event) => setShowArchived(event.target.checked)}
                  className={checkboxClassName}
                />
                <span>Mostrar arquivadas</span>
              </label>
            </div>

            {subjects.length === 0 ? (
              <EmptyState
                icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
                title={showArchived ? 'Nenhuma matéria cadastrada' : 'Nenhuma matéria ativa'}
                description={
                  showArchived
                    ? 'Cadastre a primeira matéria deste plano para começar a verticalizar o edital.'
                    : 'Cadastre uma nova matéria ou marque "Mostrar arquivadas" para reativar uma disciplina.'
                }
                action={
                  <Button size="sm" onClick={openCreateSubjectModal}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Nova matéria</span>
                  </Button>
                }
              />
            ) : (
              <ul className="space-y-2">
                {subjects.map((subject) => {
                  const isSelected = selectedSubject?.id === subject.id;
                  const isBusy = busySubjectId === subject.id;

                  return (
                    <li key={subject.id}>
                      <div
                        className={cn(
                          'rounded-md border p-3 transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none',
                          isSelected
                            ? 'border-[var(--accent-border)] bg-[var(--accent-surface)]'
                            : 'border-border-subtle bg-surface-0 hover:border-[var(--border-strong)] hover:bg-interactive'
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            aria-current={isSelected ? 'true' : undefined}
                            onClick={() => setSelectedSubjectId(subject.id)}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm text-left transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:text-text-primary active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: subject.color }}
                              aria-hidden="true"
                            />
                            <span
                              className={cn(
                                'truncate text-sm font-medium',
                                subject.isArchived ? 'text-text-muted' : 'text-text-primary'
                              )}
                            >
                              {subject.name}
                            </span>
                            {subject.isArchived && (
                              <Badge variant="neutral" size="sm">
                                Arquivada
                              </Badge>
                            )}
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <IconButton
                              size="sm"
                              disabled={isBusy}
                              onClick={() => openEditSubjectModal(subject)}
                              title={`Editar ${subject.name}`}
                              aria-label={`Editar ${subject.name}`}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </IconButton>

                            <IconButton
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleToggleArchiveSubject(subject)}
                              title={
                                subject.isArchived
                                  ? `Reativar ${subject.name}`
                                  : `Arquivar ${subject.name}`
                              }
                              aria-label={
                                subject.isArchived
                                  ? `Reativar ${subject.name}`
                                  : `Arquivar ${subject.name}`
                              }
                            >
                              {subject.isArchived ? (
                                <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </IconButton>

                            <span
                              title={
                                subject.canDelete
                                  ? `Excluir ${subject.name}`
                                  : 'Matéria com histórico — use Arquivar para preservar suas estatísticas'
                              }
                              className="inline-flex"
                            >
                              <IconButton
                                size="sm"
                                variant="danger"
                                disabled={!subject.canDelete || isBusy}
                                onClick={() => setDeleteSubjectTarget(subject)}
                                aria-label={
                                  subject.canDelete
                                    ? `Excluir ${subject.name}`
                                    : `Excluir ${subject.name} (indisponível: Matéria com histórico — use Arquivar para preservar suas estatísticas)`
                                }
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </IconButton>
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setSelectedSubjectId(subject.id)}
                          aria-label={`Abrir tópicos de ${subject.name}`}
                          className="mt-2.5 block w-full cursor-pointer space-y-1.5 rounded-sm text-left transition-colors duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:opacity-95 active:translate-y-px motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <div className="flex items-center justify-between text-xs text-text-muted tabular-nums">
                            <span>
                              {subject.totalTopics === 0
                                ? '0 tópicos'
                                : `${subject.completedTopics}/${subject.totalTopics} tópicos`}
                            </span>
                            <span className="font-medium text-text-primary">
                              {subject.totalTopics > 0
                                ? formatPercentPtBr(subject.completionPercent)
                                : '—'}
                            </span>
                          </div>

                          {subject.totalTopics > 0 && (
                            <ProgressBar
                              value={subject.completionPercent ?? 0}
                              max={100}
                              color={subject.color}
                              size="sm"
                              label={`${subject.name}: ${formatPercentPtBr(subject.completionPercent)}`}
                            />
                          )}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {/* Right Pane: Selected Subject Topics */}
          <Card
            className="lg:col-span-8"
            title={
              selectedSubject ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: selectedSubject.color }}
                    aria-hidden="true"
                  />
                  <span>{selectedSubject.name}</span>
                  {selectedSubject.isArchived && <Badge variant="neutral">Arquivada</Badge>}
                </div>
              ) : (
                'Tópicos do edital'
              )
            }
            subtitle={
              selectedSubject ? (
                selectedSubject.totalTopics === 0 ? (
                  'Nenhum tópico cadastrado ainda'
                ) : (
                  <span className="tabular-nums">
                    {selectedSubject.completedTopics}/{selectedSubject.totalTopics} concluídos (
                    {formatPercentPtBr(selectedSubject.completionPercent)})
                  </span>
                )
              ) : (
                'Selecione uma matéria ao lado para gerenciar os tópicos'
              )
            }
            action={
              selectedSubject ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setBulkText('');
                    setBulkError(null);
                    setBulkModalOpen(true);
                  }}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Colar em lote</span>
                </Button>
              ) : undefined
            }
          >
            {!selectedSubject ? (
              <EmptyState
                icon={<BookOpen className="h-5 w-5" aria-hidden="true" />}
                title="Selecione uma matéria"
                description="Escolha uma matéria na lista à esquerda ou crie uma nova para adicionar os tópicos do edital."
              />
            ) : (
              <div className="space-y-4">
                {/* Inline + Tópico form */}
                <form onSubmit={handleAddTopic} className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="Título do novo tópico"
                    value={newTopicTitle}
                    disabled={creatingTopic}
                    maxLength={240}
                    onChange={(event) => setNewTopicTitle(event.target.value)}
                    placeholder="Ex: 1.1 Princípios Fundamentais"
                    className={cn(inputClassName, 'min-w-[200px] flex-1')}
                  />
                  <Button type="submit" loading={creatingTopic}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tópico</span>
                  </Button>
                </form>

                {topicsLoadError !== null && (
                  <AlertBanner
                    variant="danger"
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void fetchTopics(
                            activePlan.id,
                            selectedSubject.id,
                            !hasSyncedTopicsForSelection
                          )
                        }
                      >
                        Tentar novamente
                      </Button>
                    }
                  >
                    {topicsLoadError}
                  </AlertBanner>
                )}

                {showTopicsLoading ? (
                  <div
                    role="status"
                    className="flex items-center justify-center py-10 text-xs text-text-muted"
                  >
                    <Loader2
                      className="mr-2 h-4 w-4 animate-spin text-accent motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span>Carregando tópicos...</span>
                  </div>
                ) : !hasSyncedTopicsForSelection ? null : currentTopics.length === 0 ? (
                  <EmptyState
                    icon={<ClipboardPaste className="h-5 w-5" aria-hidden="true" />}
                    title="Nenhum tópico nesta matéria"
                    description="Adicione tópicos um a um acima ou cole o edital verticalizado completo em lote."
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setBulkText('');
                          setBulkError(null);
                          setBulkModalOpen(true);
                        }}
                      >
                        <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Colar em lote</span>
                      </Button>
                    }
                  />
                ) : (
                  <ul className="divide-y divide-border-subtle">
                    {currentTopics.map((topic) => {
                      const isEditing = editingTopicId === topic.id;
                      const isConfirmingDelete = confirmDeleteTopicId === topic.id;
                      const isBusy = busyTopicId === topic.id;
                      const totalQuestions = topic.questionsCorrect + topic.questionsWrong;

                      return (
                        <li key={topic.id} className="space-y-2 py-3 first:pt-1 last:pb-1">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                            <div className="flex min-w-0 flex-1 items-start gap-2.5">
                              <input
                                type="checkbox"
                                aria-label={`Marcar "${topic.title}" como ${topic.isCompleted ? 'não concluído' : 'concluído'}`}
                                checked={topic.isCompleted}
                                disabled={isBusy}
                                onChange={() => void handleToggleTopicCompleted(topic)}
                                className={cn(checkboxClassName, 'mt-1')}
                              />

                              <div className="min-w-0 flex-1">
                                {isEditing ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <input
                                      type="text"
                                      autoFocus
                                      maxLength={240}
                                      aria-label="Editar título do tópico"
                                      value={editingTopicTitle}
                                      disabled={isBusy}
                                      onChange={(event) => setEditingTopicTitle(event.target.value)}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Enter') {
                                          event.preventDefault();
                                          void handleSaveTopicTitle(topic);
                                        } else if (event.key === 'Escape') {
                                          event.preventDefault();
                                          setEditingTopicId(null);
                                        }
                                      }}
                                      className={cn(
                                        inputClassName,
                                        'h-8 min-w-[200px] flex-1 py-1 text-xs'
                                      )}
                                    />
                                    <Button
                                      size="sm"
                                      loading={isBusy}
                                      onClick={() => void handleSaveTopicTitle(topic)}
                                    >
                                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>Salvar</span>
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      disabled={isBusy}
                                      aria-label="Cancelar edição"
                                      onClick={() => setEditingTopicId(null)}
                                    >
                                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                                    </Button>
                                  </div>
                                ) : (
                                  <span
                                    className={cn(
                                      'block text-sm leading-snug',
                                      topic.isCompleted
                                        ? 'text-text-muted line-through'
                                        : 'font-medium text-text-primary'
                                    )}
                                  >
                                    {topic.title}
                                  </span>
                                )}

                                {/* Metrics Pills */}
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  <Badge variant="neutral" size="sm" className="tabular-nums">
                                    {topic.sessionCount}{' '}
                                    {topic.sessionCount === 1 ? 'sessão' : 'sessões'}
                                  </Badge>

                                  {topic.accuracyPercent !== null && (
                                    <Badge
                                      variant={
                                        topic.accuracyPercent >= 75
                                          ? 'success'
                                          : topic.accuracyPercent >= 50
                                            ? 'accent'
                                            : 'warning'
                                      }
                                      size="sm"
                                      className="tabular-nums"
                                    >
                                      {formatPercentPtBr(topic.accuracyPercent)} questões (
                                      {topic.questionsCorrect}/{totalQuestions})
                                    </Badge>
                                  )}

                                  {topic.avgDifficulty !== null && (
                                    <Badge variant="neutral" size="sm" className="tabular-nums">
                                      Dificuldade{' '}
                                      {topic.avgDifficulty.toFixed(1).replace('.', ',')}/5
                                    </Badge>
                                  )}

                                  {topic.lastReviewDate !== null && (
                                    <Badge variant="neutral" size="sm" className="tabular-nums">
                                      Última rev.: {formatDatePtBr(topic.lastReviewDate)}
                                    </Badge>
                                  )}

                                  {topic.pendingReviewsCount > 0 && (
                                    <Badge variant="accent" size="sm" className="tabular-nums">
                                      {topic.pendingReviewsCount}{' '}
                                      {topic.pendingReviewsCount === 1
                                        ? 'rev. pendente'
                                        : 'rev. pendentes'}
                                    </Badge>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Topic Row Actions */}
                            <div className="flex shrink-0 flex-wrap items-center gap-1 pl-6 sm:pl-0">
                              <span
                                title={
                                  selectedSubject.isArchived
                                    ? 'Reative a matéria para agendar revisões'
                                    : 'Agendar revisões a partir de hoje'
                                }
                                className="inline-flex"
                              >
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={selectedSubject.isArchived || isBusy}
                                  onClick={() => void handleScheduleReviewsClick(topic)}
                                >
                                  <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Agendar revisões</span>
                                </Button>
                              </span>

                              {!isEditing && (
                                <IconButton
                                  disabled={isBusy}
                                  onClick={() => {
                                    setEditingTopicId(topic.id);
                                    setEditingTopicTitle(topic.title);
                                    setConfirmDeleteTopicId(null);
                                  }}
                                  title="Editar título do tópico"
                                  aria-label={`Editar "${topic.title}"`}
                                >
                                  <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                </IconButton>
                              )}

                              {isConfirmingDelete ? (
                                <div className="flex items-center gap-1.5 rounded-md border border-[var(--danger-border)] bg-[var(--danger-surface)] px-2.5 py-1">
                                  <span className="text-xs font-medium text-[var(--danger-text)]">
                                    Excluir?
                                  </span>
                                  <Button
                                    variant="danger"
                                    size="sm"
                                    loading={isBusy}
                                    onClick={() => void handleDeleteTopic(topic)}
                                  >
                                    Confirmar
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteTopicId(null)}
                                  >
                                    Cancelar
                                  </Button>
                                </div>
                              ) : (
                                <IconButton
                                  variant="danger"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setConfirmDeleteTopicId(topic.id);
                                    setEditingTopicId(null);
                                  }}
                                  title="Excluir tópico"
                                  aria-label={`Excluir "${topic.title}"`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                </IconButton>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Subject Create / Edit Modal */}
      <Modal
        open={subjectModal.open && currentSyllabus !== null}
        onClose={() => !subjectSubmitting && setSubjectModal({ open: false })}
        title={
          subjectModal.open && subjectModal.mode === 'edit' ? 'Editar matéria' : 'Nova matéria'
        }
        subtitle="Defina o nome e a cor de identificação usada nos gráficos, ciclo e revisões."
        size="sm"
        closeOnBackdrop={!subjectSubmitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={subjectSubmitting}
              onClick={() => setSubjectModal({ open: false })}
            >
              Cancelar
            </Button>
            <Button type="submit" form={subjectFormId} loading={subjectSubmitting}>
              {subjectModal.open && subjectModal.mode === 'edit'
                ? 'Salvar alterações'
                : 'Criar matéria'}
            </Button>
          </>
        }
      >
        <form id={subjectFormId} onSubmit={handleSaveSubject} className="space-y-4">
          {subjectFormError !== null && (
            <AlertBanner variant="danger">{subjectFormError}</AlertBanner>
          )}

          <div className="space-y-1.5">
            <label htmlFor={subjectNameFieldId} className={labelClassName}>
              Nome da matéria
            </label>
            <input
              id={subjectNameFieldId}
              type="text"
              autoFocus
              maxLength={120}
              aria-label="Nome da matéria"
              value={subjectNameInput}
              disabled={subjectSubmitting}
              onChange={(event) => setSubjectNameInput(event.target.value)}
              placeholder="Ex: Direito Constitucional"
              className={inputClassName}
            />
          </div>

          <div className="space-y-2">
            <span className={labelClassName}>Cor da matéria</span>
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Cor da matéria">
              {SUBJECT_COLORS.map((hex) => {
                const isSelected = subjectColorInput.toUpperCase() === hex.toUpperCase();
                return (
                  <button
                    key={hex}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={`Cor ${hex}`}
                    disabled={subjectSubmitting}
                    onClick={() => setSubjectColorInput(hex)}
                    style={{ backgroundColor: hex }}
                    className={cn(
                      'flex h-8 w-full cursor-pointer items-center justify-center rounded-md text-accent-foreground transition-transform duration-[var(--duration-default)] ease-[var(--ease-default)] motion-reduce:transition-none hover:scale-105 active:scale-95 motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50',
                      isSelected &&
                        'ring-2 ring-text-primary ring-offset-2 ring-offset-surface-elevated'
                    )}
                  >
                    {isSelected && <Check className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        </form>
      </Modal>

      {/* Delete Subject Confirmation Modal */}
      <Modal
        open={deleteSubjectTarget !== null && currentSyllabus !== null}
        onClose={() => !deletingSubject && setDeleteSubjectTarget(null)}
        title="Excluir matéria"
        subtitle="Esta ação é permanente e removerá os tópicos e revisões pendentes desta matéria."
        size="sm"
        closeOnBackdrop={!deletingSubject}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deletingSubject}
              onClick={() => setDeleteSubjectTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={deletingSubject}
              onClick={() => void handleConfirmDeleteSubject()}
            >
              Excluir matéria
            </Button>
          </>
        }
      >
        <p className="max-w-prose text-sm leading-relaxed text-text-muted">
          Deseja excluir permanentemente a matéria{' '}
          <strong className="font-semibold text-text-primary">{deleteSubjectTarget?.name}</strong>?
        </p>
      </Modal>

      {/* Bulk Paste Topics Modal */}
      <Modal
        open={bulkModalOpen && currentSyllabus !== null && selectedSubject !== null}
        onClose={() => !bulkSubmitting && setBulkModalOpen(false)}
        title="Colar tópicos em lote"
        subtitle={
          selectedSubject
            ? `Importe vários tópicos para "${selectedSubject.name}" de uma só vez.`
            : undefined
        }
        size="lg"
        closeOnBackdrop={!bulkSubmitting}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={bulkSubmitting}
              onClick={() => setBulkModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              form={bulkFormId}
              loading={bulkSubmitting}
              disabled={parsedBulkLines.length === 0}
            >
              Importar tópicos
            </Button>
          </>
        }
      >
        <form id={bulkFormId} onSubmit={handleBulkCreateTopics} className="space-y-4">
          {bulkError !== null && <AlertBanner variant="danger">{bulkError}</AlertBanner>}

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={bulkTextareaId} className={labelClassName}>
                Lista de tópicos (um por linha)
              </label>
              <Badge
                variant={parsedBulkLines.length > 0 ? 'accent' : 'neutral'}
                className="tabular-nums"
              >
                {parsedBulkLines.length}{' '}
                {parsedBulkLines.length === 1
                  ? 'tópico será adicionado'
                  : 'tópicos serão adicionados'}
              </Badge>
            </div>
            <textarea
              id={bulkTextareaId}
              rows={9}
              autoFocus
              aria-label="Lista de tópicos (um por linha)"
              value={bulkText}
              disabled={bulkSubmitting}
              onChange={(event) => {
                setBulkText(event.target.value);
                setBulkError(null);
              }}
              placeholder={
                '1.1 Princípios Fundamentais\n1.2 Direitos e Garantias Fundamentais\n2. Organização do Estado\n2.1 União, Estados e Municípios'
              }
              className={cn(textareaClassName, 'resize-y font-sans')}
            />
            <p className="max-w-prose text-xs leading-relaxed text-text-muted">
              Linhas em branco serão ignoradas. Numerações como &quot;1.2 Direitos&quot; são
              preservadas na ordem exata.
            </p>
          </div>
        </form>
      </Modal>

      {/* Confirm Review Reschedule Replacement Modal */}
      <Modal
        open={scheduleConfirm !== null && currentSyllabus !== null}
        onClose={() => {
          if (!schedulingReviews) {
            setScheduleConfirm(null);
            setScheduleModalError(null);
          }
        }}
        title="Substituir revisões pendentes?"
        subtitle={scheduleConfirm?.topic.title}
        size="sm"
        closeOnBackdrop={!schedulingReviews}
        footer={
          <>
            <Button
              variant="secondary"
              disabled={schedulingReviews}
              onClick={() => {
                setScheduleConfirm(null);
                setScheduleModalError(null);
              }}
            >
              Cancelar
            </Button>
            <Button
              loading={schedulingReviews}
              onClick={() => {
                if (scheduleConfirm) {
                  void executeScheduleReviews(
                    scheduleConfirm.topic,
                    scheduleConfirm.subjectId,
                    true
                  );
                }
              }}
            >
              Substituir e agendar
            </Button>
          </>
        }
      >
        <div className="space-y-2.5 text-sm text-text-muted">
          {scheduleModalError !== null && (
            <AlertBanner variant="danger">{scheduleModalError}</AlertBanner>
          )}
          <p className="max-w-prose font-medium text-text-primary">
            Substituirá {scheduleConfirm?.pendingCount}{' '}
            {scheduleConfirm?.pendingCount === 1
              ? 'revisão pendente'
              : 'revisões pendentes'}{' '}
            deste tópico.
          </p>
          <p className="max-w-prose text-xs leading-relaxed text-text-muted">
            Serão criadas novas revisões a partir de hoje com os intervalos do plano (
            <span className="tabular-nums">
              {activePlan.reviewIntervals.map((d) => `${d}d`).join(' · ')}
            </span>
            ). O histórico de revisões já concluídas ou puladas será preservado.
          </p>
        </div>
      </Modal>
    </div>
  );
}
