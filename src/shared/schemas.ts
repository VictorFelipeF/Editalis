import { z } from 'zod';
import { isValidLocalDateString } from './date';

export const positiveIdSchema = z.number().int().positive();
export const optionalNullableIdSchema = positiveIdSchema.nullable().optional();
export const booleanSchema = z.boolean();
export const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data deve estar no formato YYYY-MM-DD')
  .refine(isValidLocalDateString, 'Data inválida no calendário');
export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor deve ser um hexadecimal #RRGGBB');

export const themeModeSchema = z.enum(['light', 'dark', 'system']);
export const timerTargetTypeSchema = z.enum(['session', 'mock_exam']);
export const timerModeSchema = z.enum(['stopwatch', 'pomodoro']);
export const studyModeSchema = z.enum(['stopwatch', 'pomodoro', 'manual']);
export const reviewIntervalsSchema = z
  .array(z.number().int().positive().max(3650))
  .min(1, 'Informe ao menos 1 intervalo de revisão')
  .max(20);

export const updateAppSettingsSchema = z.object({
  theme: themeModeSchema.optional(),
  activePlanId: positiveIdSchema.nullable().optional(),
  pomodoroFocusMinutes: z.number().int().min(1).max(180).optional(),
  pomodoroShortBreakMinutes: z.number().int().min(1).max(60).optional(),
  pomodoroLongBreakMinutes: z.number().int().min(1).max(120).optional(),
  pomodoroCyclesBeforeLongBreak: z.number().int().min(1).max(12).optional()
});

export const createPlanSchema = z.object({
  name: z.string().trim().min(1, 'Nome do plano é obrigatório').max(120),
  description: z.string().trim().max(500).nullable().optional(),
  dailyGoalMinutes: z.number().int().min(1).max(1440).optional(),
  weeklyGoalMinutes: z.number().int().min(1).max(10080).optional(),
  reviewIntervals: reviewIntervalsSchema.optional(),
  examDate: localDateSchema.nullable().optional()
});

export const listPlansOptionsSchema = z
  .object({
    includeArchived: z.boolean().optional()
  })
  .optional();

export const updatePlanSchema = z.object({
  name: z.string().trim().min(1, 'Nome do plano é obrigatório').max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  dailyGoalMinutes: z.number().int().min(1).max(1440).optional(),
  weeklyGoalMinutes: z.number().int().min(1).max(10080).optional(),
  reviewIntervals: reviewIntervalsSchema.optional(),
  examDate: localDateSchema.nullable().optional()
});

export const createSubjectSchema = z.object({
  planId: positiveIdSchema,
  name: z.string().trim().min(1, 'Nome da matéria é obrigatório').max(120),
  color: hexColorSchema.optional()
});

export const listSubjectsOptionsSchema = z
  .object({
    includeArchived: z.boolean().optional()
  })
  .optional();

export const updateSubjectSchema = z.object({
  name: z.string().trim().min(1, 'Nome da matéria é obrigatório').max(120).optional(),
  color: hexColorSchema.optional()
});

export const createTopicSchema = z.object({
  subjectId: positiveIdSchema,
  title: z.string().trim().min(1, 'Título do tópico é obrigatório').max(250)
});

export const bulkCreateTopicsSchema = z.object({
  subjectId: positiveIdSchema,
  rawText: z.string().refine((value) => value.trim().length > 0, 'Informe ao menos um tópico')
});

export const updateTopicSchema = z.object({
  title: z.string().trim().min(1, 'Título do tópico é obrigatório').max(250).optional()
});

export const startTimerSchema = z.object({
  planId: positiveIdSchema,
  targetType: timerTargetTypeSchema,
  subjectId: positiveIdSchema.nullable().optional(),
  topicId: positiveIdSchema.nullable().optional(),
  reviewId: positiveIdSchema.nullable().optional(),
  mode: timerModeSchema
});

export const updateTimerTargetSchema = z.object({
  targetType: timerTargetTypeSchema.optional(),
  subjectId: positiveIdSchema.nullable().optional(),
  topicId: positiveIdSchema.nullable().optional(),
  mode: timerModeSchema.optional()
});

export const cycleItemInputSchema = z.object({
  subjectId: positiveIdSchema,
  targetMinutes: z.number().int().positive().max(100000)
});

export const saveCycleItemsSchema = z
  .array(cycleItemInputSchema)
  .min(1, 'O ciclo deve conter ao menos uma disciplina');

export const scheduleReviewsSchema = z.object({
  planId: positiveIdSchema,
  subjectId: positiveIdSchema,
  topicId: positiveIdSchema,
  baseDate: localDateSchema,
  sourceSessionId: positiveIdSchema.nullable().optional()
});

export const sessionNotesSchema = z
  .string()
  .trim()
  .max(2000, 'Anotações devem ter no máximo 2000 caracteres')
  .nullable()
  .optional();

export const createSessionSchema = z.object({
  planId: positiveIdSchema,
  subjectId: positiveIdSchema,
  topicId: positiveIdSchema.nullable().optional(),
  studyDate: localDateSchema.optional(),
  durationSeconds: z.number().int().positive('Duração deve ser maior que zero').max(86400),
  mode: studyModeSchema,
  questionsCorrect: z.number().int().min(0).max(10000).nullable().optional(),
  questionsWrong: z.number().int().min(0).max(10000).nullable().optional(),
  focusRating: z.number().int().min(1).max(5).nullable().optional(),
  difficultyRating: z.number().int().min(1).max(5).nullable().optional(),
  notes: sessionNotesSchema,
  fromTimer: z.boolean().optional(),
  reviewId: positiveIdSchema.nullable().optional(),
  scheduleReviews: z.boolean().optional(),
  linkToActiveCycle: z.boolean().optional()
});

export const updateSessionSchema = z.object({
  subjectId: positiveIdSchema.optional(),
  topicId: positiveIdSchema.nullable().optional(),
  studyDate: localDateSchema.optional(),
  durationSeconds: z.number().int().positive('Duração deve ser maior que zero').max(86400).optional(),
  questionsCorrect: z.number().int().min(0).max(10000).nullable().optional(),
  questionsWrong: z.number().int().min(0).max(10000).nullable().optional(),
  focusRating: z.number().int().min(1).max(5).nullable().optional(),
  difficultyRating: z.number().int().min(1).max(5).nullable().optional(),
  notes: sessionNotesSchema,
  linkToActiveCycle: z.boolean().optional()
});

export const sessionListFilterSchema = z
  .object({
    startDate: localDateSchema.optional(),
    endDate: localDateSchema.optional(),
    subjectId: positiveIdSchema.optional(),
    topicId: positiveIdSchema.optional(),
    onlyWithNotes: z.boolean().optional(),
    limit: z.number().int().positive().max(1000).optional()
  })
  .optional();

export const mockExamScoreInputSchema = z.object({
  subjectId: positiveIdSchema,
  correctCount: z.number().int().min(0).max(10000),
  wrongCount: z.number().int().min(0).max(10000)
});

export const mockExamScoresSchema = z
  .array(mockExamScoreInputSchema)
  .min(1, 'Informe notas para ao menos uma matéria')
  .refine(
    (scores) => scores.some((score) => score.correctCount + score.wrongCount > 0),
    'Informe ao menos uma matéria com questões respondidas (acertos + erros > 0)'
  );

export const createMockExamSchema = z.object({
  planId: positiveIdSchema,
  title: z.string().trim().min(1, 'Título do simulado é obrigatório').max(150),
  examDate: localDateSchema.optional(),
  durationSeconds: z.number().int().positive('Duração deve ser maior que zero').max(86400),
  mode: studyModeSchema,
  scores: mockExamScoresSchema,
  fromTimer: z.boolean().optional()
});

export const updateMockExamSchema = z.object({
  title: z.string().trim().min(1, 'Título do simulado é obrigatório').max(150).optional(),
  examDate: localDateSchema.optional(),
  durationSeconds: z.number().int().positive('Duração deve ser maior que zero').max(86400).optional(),
  scores: mockExamScoresSchema.optional()
});

export const statsFilterSchema = z.object({
  period: z.enum(['7d', '30d', '90d', 'all']),
  subjectId: positiveIdSchema.nullable().optional(),
  questionSource: z.enum(['all', 'sessions', 'mock_exams']).optional()
});

export const flashcardDeckDescriptionSchema = z
  .string()
  .trim()
  .max(300, 'Descrição do tema deve ter no máximo 300 caracteres')
  .nullable()
  .optional();

export const createFlashcardDeckSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nome do tema é obrigatório')
    .max(120, 'Nome do tema deve ter no máximo 120 caracteres'),
  description: flashcardDeckDescriptionSchema
});

export const updateFlashcardDeckSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Nome do tema é obrigatório')
    .max(120, 'Nome do tema deve ter no máximo 120 caracteres')
    .optional(),
  description: flashcardDeckDescriptionSchema
});

export const createFlashcardSchema = z.object({
  deckId: positiveIdSchema,
  front: z
    .string()
    .trim()
    .min(1, 'Frente do cartão é obrigatória')
    .max(2000, 'Frente do cartão deve ter no máximo 2000 caracteres'),
  back: z
    .string()
    .trim()
    .min(1, 'Verso do cartão é obrigatório')
    .max(2000, 'Verso do cartão deve ter no máximo 2000 caracteres')
});

export const updateFlashcardSchema = z.object({
  front: z
    .string()
    .trim()
    .min(1, 'Frente do cartão é obrigatória')
    .max(2000, 'Frente do cartão deve ter no máximo 2000 caracteres')
    .optional(),
  back: z
    .string()
    .trim()
    .min(1, 'Verso do cartão é obrigatório')
    .max(2000, 'Verso do cartão deve ter no máximo 2000 caracteres')
    .optional()
});
