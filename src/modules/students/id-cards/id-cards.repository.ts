import { userDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import type { Json } from '../../../types/supabase.js';
import type {
  IssueStudentIdCardsInput,
  ReplaceStudentIdCardInput,
  RevokeStudentIdCardInput,
  ResolveStudentIdCardInput,
} from './id-cards.schema.js';
import type { ResolvedStudentIdCard, StudentIdCard, StudentIdCardReady } from './id-cards.types.js';

const mapCardError = (error: { code?: string; message?: string }): never => {
  const message = error.message ?? '';
  const errors: Array<[string, number, string, string]> = [
    ['CARD_STUDENT_NOT_FOUND', 404, 'STUDENT_NOT_FOUND', 'Student not found in this institute'],
    ['CARD_NOT_FOUND', 404, 'STUDENT_ID_CARD_NOT_FOUND', 'Student ID card not found in this institute'],
    ['CARD_ALREADY_ACTIVE', 409, 'CARD_ALREADY_ACTIVE', 'Student already has an active ID card'],
    ['CARD_NOT_ACTIVE', 409, 'CARD_NOT_ACTIVE', 'Only an active ID card can be replaced or revoked'],
    ['CARD_IDENTIFIER_IN_USE', 409, 'CARD_IDENTIFIER_IN_USE', 'This card identifier has already been used in this institute'],
    ['CARD_STUDENT_INACTIVE', 409, 'STUDENT_NOT_ACTIVE', 'ID cards can only be issued to active students'],
    ['CARD_ACCESS_DENIED', 403, 'PERMISSION_DENIED', 'You do not have permission to manage student ID cards'],
    ['CARD_TOKEN_NOT_RESOLVED', 404, 'CARD_NOT_FOUND', 'No active student ID card matches this identifier'],
    ['CARD_BULK_LIMIT_EXCEEDED', 400, 'VALIDATION_ERROR', 'A maximum of 100 cards can be issued per request'],
    ['CARD_INVALID_PAYLOAD', 400, 'VALIDATION_ERROR', 'The student ID card request is invalid'],
  ];
  for (const [needle, status, code, description] of errors) {
    if (message.includes(needle)) throw new AppError(status, code, description);
  }
  if (error.code === '23505') throw new AppError(409, 'CARD_IDENTIFIER_IN_USE', 'This card identifier has already been used in this institute');
  throw new AppError(400, 'STUDENT_ID_CARD_OPERATION_FAILED', 'Unable to complete the student ID card operation');
};

const callManage = async (token: string, instituteId: string, action: string, payload: object) => {
  const { data, error } = await userDb(token).rpc('manage_student_id_cards', {
    p_institute_id: instituteId,
    p_action: action,
    p_payload: payload as Json,
  });
  if (error) mapCardError(error);
  return data as unknown as StudentIdCardReady[] | StudentIdCardReady | StudentIdCard;
};

export const issueStudentIdCards = (token: string, instituteId: string, input: IssueStudentIdCardsInput) =>
  callManage(token, instituteId, 'issue', input).then((data) =>
    (data as unknown as { cards: StudentIdCardReady[] }).cards,
  );

export const replaceStudentIdCard = (token: string, instituteId: string, cardId: string, input: ReplaceStudentIdCardInput) =>
  callManage(token, instituteId, 'replace', { card_id: cardId, ...input }) as Promise<StudentIdCardReady>;

export const revokeStudentIdCard = (token: string, instituteId: string, cardId: string, input: RevokeStudentIdCardInput) =>
  callManage(token, instituteId, 'revoke', { card_id: cardId, reason: input.reason }) as Promise<StudentIdCard>;

export const listStudentIdCards = async (token: string, instituteId: string, studentId: string) => {
  const db = userDb(token);
  const [studentResult, instituteResult, cardsResult] = await Promise.all([
    db.from('students').select('id,student_code,first_name,last_name,photo_url,status')
      .eq('institute_id', instituteId).eq('id', studentId).maybeSingle(),
    db.from('institutes').select('id,name,email,phone,address,city,state,branding')
      .eq('id', instituteId).maybeSingle(),
    db.from('student_id_cards').select('id,institute_id,student_id,card_token,source,status,issued_at,issued_by,revoked_at,revoked_by,revocation_reason')
      .eq('institute_id', instituteId).eq('student_id', studentId)
      .order('issued_at', { ascending: false }).order('id', { ascending: true }),
  ]);
  for (const result of [studentResult, instituteResult, cardsResult]) {
    if (result.error) throw result.error;
  }
  if (!studentResult.data) throw new AppError(404, 'STUDENT_NOT_FOUND', 'Student not found in this institute');
  const student = studentResult.data;
  const branding = (instituteResult.data?.branding ?? {}) as Record<string, unknown>;
  const institute = {
    id: instituteId,
    name: instituteResult.data?.name ?? '',
    email: instituteResult.data?.email ?? null,
    phone: instituteResult.data?.phone ?? null,
    address: instituteResult.data?.address ?? null,
    city: instituteResult.data?.city ?? null,
    state: instituteResult.data?.state ?? null,
    logo_url: typeof branding.logo_url === 'string' ? branding.logo_url : null,
  };
  return (cardsResult.data ?? []).map((row) => ({
    card: { ...row, card_token: row.status === 'active' ? row.card_token : null } as StudentIdCard,
    student: {
      id: student.id,
      name: [student.first_name, student.last_name].filter(Boolean).join(' '),
      student_code: student.student_code,
      photo_url: student.photo_url,
    },
    institute,
  })) satisfies StudentIdCardReady[];
};

export const resolveStudentIdCard = async (
  token: string,
  instituteId: string,
  input: ResolveStudentIdCardInput,
) => {
  const { data, error } = await userDb(token).rpc('resolve_student_id_card', {
    p_institute_id: instituteId,
    p_card_token: input.card_token,
  });
  if (error) mapCardError(error);
  return data as unknown as ResolvedStudentIdCard;
};
