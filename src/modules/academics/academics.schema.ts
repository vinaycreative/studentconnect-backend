import { z } from 'zod';

export const createQuestionSchema = z.object({
  courseId: z.string().uuid().optional(),
  subject: z.string().trim().min(1, 'Subject is required').max(100),
  topic: z.string().trim().max(100).optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  type: z.enum(['mcq_single', 'mcq_multiple', 'numerical', 'descriptive']),
  questionText: z.string().trim().min(1, 'Question text is required'),
  options: z
    .array(
      z.object({
        id: z.string().min(1),
        text: z.string().min(1),
      }),
    )
    .optional()
    .default([]),
  correctAnswers: z.unknown().optional().default([]),
  explanation: z.string().trim().optional(),
  defaultMarks: z.coerce.number().min(0).default(1),
  negativeMarks: z.coerce.number().min(0).default(0),
});

export const updateQuestionSchema = createQuestionSchema.partial();

export const listQuestionsQuerySchema = z.object({
  courseId: z.string().uuid().optional(),
  subject: z.string().trim().optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional(),
  type: z.enum(['mcq_single', 'mcq_multiple', 'numerical', 'descriptive']).optional(),
  search: z.string().trim().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const createExamSchema = z.object({
  courseId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  title: z.string().trim().min(2, 'Title must be at least 2 characters').max(200),
  code: z.string().trim().min(1, 'Code is required').max(50),
  description: z.string().trim().optional(),
  examType: z.enum(['practice', 'mock_test', 'unit_test', 'midterm', 'final']),
  durationMinutes: z.coerce.number().int().min(1, 'Duration must be at least 1 minute'),
  totalMarks: z.coerce.number().min(1, 'Total marks must be greater than 0'),
  passingMarks: z.coerce.number().min(0, 'Passing marks cannot be negative'),
  scheduledStartTime: z.string().datetime().optional(),
  scheduledEndTime: z.string().datetime().optional(),
});

export const updateExamSchema = createExamSchema.partial().extend({
  status: z.enum(['draft', 'published', 'ongoing', 'completed', 'cancelled']).optional(),
});

export const listExamsQuerySchema = z.object({
  courseId: z.string().uuid().optional(),
  batchId: z.string().uuid().optional(),
  status: z.enum(['draft', 'published', 'ongoing', 'completed', 'cancelled']).optional(),
  examType: z.enum(['practice', 'mock_test', 'unit_test', 'midterm', 'final']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const examQuestionItemSchema = z.object({
  questionId: z.string().uuid('Invalid question ID'),
  sectionName: z.string().trim().min(1).max(100).default('Default'),
  orderIndex: z.coerce.number().int().min(1).default(1),
  marks: z.coerce.number().min(0),
  negativeMarks: z.coerce.number().min(0).default(0),
});

export const addExamQuestionsSchema = z.object({
  questions: z.array(examQuestionItemSchema).min(1, 'At least one question is required'),
});

export const recordResultItemSchema = z.object({
  studentId: z.string().uuid('Invalid student ID'),
  marksObtained: z.coerce.number().min(0),
  status: z.enum(['submitted', 'evaluated', 'absent']).default('evaluated'),
  remarks: z.string().trim().max(500).optional(),
});

export const recordExamResultsSchema = z.object({
  results: z.array(recordResultItemSchema).min(1, 'At least one student result is required'),
});

export const listExamResultsQuerySchema = z.object({
  batchId: z.string().uuid().optional(),
});

export const studentResultsQuerySchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export type CreateQuestionInput = z.infer<typeof createQuestionSchema>;
export type UpdateQuestionInput = z.infer<typeof updateQuestionSchema>;
export type ListQuestionsQuery = z.infer<typeof listQuestionsQuerySchema>;

export type CreateExamInput = z.infer<typeof createExamSchema>;
export type UpdateExamInput = z.infer<typeof updateExamSchema>;
export type ListExamsQuery = z.infer<typeof listExamsQuerySchema>;

export type ExamQuestionItemInput = z.infer<typeof examQuestionItemSchema>;
export type AddExamQuestionsInput = z.infer<typeof addExamQuestionsSchema>;

export type RecordResultItemInput = z.infer<typeof recordResultItemSchema>;
export type RecordExamResultsInput = z.infer<typeof recordExamResultsSchema>;
export type ListExamResultsQuery = z.infer<typeof listExamResultsQuerySchema>;
export type StudentResultsQuery = z.infer<typeof studentResultsQuerySchema>;
