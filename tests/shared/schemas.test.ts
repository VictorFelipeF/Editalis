import { describe, expect, it } from 'vitest';
import {
  createMockExamSchema,
  createPlanSchema,
  createSessionSchema,
  localDateSchema,
  scheduleReviewsSchema,
  sessionListFilterSchema,
  updateMockExamSchema,
  updatePlanSchema,
  updateSessionSchema
} from '@shared/schemas';

describe('shared Zod schemas', () => {
  it('validates calendar dates in localDateSchema and date-bearing schemas', () => {
    expect(localDateSchema.safeParse('2026-11-29').success).toBe(true);
    expect(localDateSchema.safeParse('2024-02-29').success).toBe(true);

    expect(localDateSchema.safeParse('2026-02-30').success).toBe(false);
    expect(localDateSchema.safeParse('2026-13-01').success).toBe(false);
    expect(localDateSchema.safeParse('2026-11-31').success).toBe(false);

    expect(
      createSessionSchema.safeParse({
        planId: 1,
        subjectId: 1,
        studyDate: '2026-02-30',
        durationSeconds: 1800,
        mode: 'manual'
      }).success
    ).toBe(false);

    expect(
      scheduleReviewsSchema.safeParse({
        planId: 1,
        subjectId: 1,
        topicId: 1,
        baseDate: '2026-13-01'
      }).success
    ).toBe(false);
  });

  it('requires at least one answered question across scores in createMockExamSchema', () => {
    const basePayload = {
      planId: 1,
      title: 'Simulado #01',
      examDate: '2026-11-29',
      durationSeconds: 3600,
      mode: 'manual' as const
    };

    expect(
      createMockExamSchema.safeParse({
        ...basePayload,
        scores: []
      }).success
    ).toBe(false);

    expect(
      createMockExamSchema.safeParse({
        ...basePayload,
        scores: [
          { subjectId: 1, correctCount: 0, wrongCount: 0 },
          { subjectId: 2, correctCount: 0, wrongCount: 0 }
        ]
      }).success
    ).toBe(false);

    expect(
      createMockExamSchema.safeParse({
        ...basePayload,
        scores: [
          { subjectId: 1, correctCount: 0, wrongCount: 0 },
          { subjectId: 2, correctCount: 15, wrongCount: 5 }
        ]
      }).success
    ).toBe(true);
  });

  it('validates mock exam scores in updateMockExamSchema only when scores are provided', () => {
    expect(
      updateMockExamSchema.safeParse({
        title: 'Simulado #01 Revisado'
      }).success
    ).toBe(true);

    expect(
      updateMockExamSchema.safeParse({
        scores: [{ subjectId: 1, correctCount: 0, wrongCount: 0 }]
      }).success
    ).toBe(false);

    expect(
      updateMockExamSchema.safeParse({
        scores: [{ subjectId: 1, correctCount: 1, wrongCount: 0 }]
      }).success
    ).toBe(true);
  });

  it('validates session notes length and session list filter fields', () => {
    const validBase = {
      planId: 1,
      subjectId: 1,
      durationSeconds: 1800,
      mode: 'manual' as const
    };

    expect(createSessionSchema.safeParse({ ...validBase }).success).toBe(true);
    expect(createSessionSchema.safeParse({ ...validBase, notes: null }).success).toBe(true);
    expect(createSessionSchema.safeParse({ ...validBase, notes: '' }).success).toBe(true);
    const parsedMultiline = createSessionSchema.safeParse({
      ...validBase,
      notes: '  Linha 1\nLinha 2  '
    });
    expect(parsedMultiline.success).toBe(true);
    if (parsedMultiline.success) {
      expect(parsedMultiline.data.notes).toBe('Linha 1\nLinha 2');
    }
    expect(
      createSessionSchema.safeParse({ ...validBase, notes: 'a'.repeat(2000) }).success
    ).toBe(true);
    expect(
      createSessionSchema.safeParse({ ...validBase, notes: 'a'.repeat(2001) }).success
    ).toBe(false);

    expect(updateSessionSchema.safeParse({ notes: null }).success).toBe(true);
    expect(updateSessionSchema.safeParse({ notes: '' }).success).toBe(true);
    expect(updateSessionSchema.safeParse({ notes: 'a'.repeat(2000) }).success).toBe(true);
    expect(updateSessionSchema.safeParse({ notes: 'a'.repeat(2001) }).success).toBe(false);

    const validFilter = sessionListFilterSchema.safeParse({
      subjectId: 1,
      topicId: 2,
      onlyWithNotes: true,
      limit: 1
    });
    expect(validFilter.success).toBe(true);
    if (validFilter.success) {
      expect(validFilter.data).toEqual({
        subjectId: 1,
        topicId: 2,
        onlyWithNotes: true,
        limit: 1
      });
    }
    expect(sessionListFilterSchema.safeParse({ topicId: 0 }).success).toBe(false);
    expect(sessionListFilterSchema.safeParse({ onlyWithNotes: 'yes' }).success).toBe(false);
  });

  it('validates optional examDate in createPlanSchema and updatePlanSchema', () => {
    expect(createPlanSchema.safeParse({ name: 'Concurso TCU' }).success).toBe(true);
    expect(createPlanSchema.safeParse({ name: 'Concurso TCU', examDate: null }).success).toBe(true);
    const parsedFuture = createPlanSchema.safeParse({
      name: 'Concurso TCU',
      examDate: '2027-05-25'
    });
    expect(parsedFuture.success).toBe(true);
    if (parsedFuture.success) {
      expect(parsedFuture.data.examDate).toBe('2027-05-25');
    }
    expect(
      createPlanSchema.safeParse({ name: 'Concurso Antigo', examDate: '2025-01-10' }).success
    ).toBe(true);

    expect(createPlanSchema.safeParse({ name: 'Inválido', examDate: '2026-02-30' }).success).toBe(
      false
    );
    expect(createPlanSchema.safeParse({ name: 'Inválido', examDate: '2026-13-01' }).success).toBe(
      false
    );
    expect(createPlanSchema.safeParse({ name: 'Inválido', examDate: '' }).success).toBe(false);

    expect(updatePlanSchema.safeParse({ examDate: '2027-06-15' }).success).toBe(true);
    expect(updatePlanSchema.safeParse({ examDate: null }).success).toBe(true);
    expect(updatePlanSchema.safeParse({ examDate: '2026-02-30' }).success).toBe(false);
    expect(updatePlanSchema.safeParse({ examDate: '' }).success).toBe(false);
  });
});
