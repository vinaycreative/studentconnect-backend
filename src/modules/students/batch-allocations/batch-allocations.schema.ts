import { z } from 'zod';

export const batchStudentsParamsSchema = z.object({ instituteId: z.uuid(), batchId: z.uuid() });
export const batchStudentsQuerySchema = z.object({ as_of: z.string().date().optional(), limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).default(0) });
export type BatchStudentsQuery = z.infer<typeof batchStudentsQuerySchema>;
