import { userDb } from '../../../config/db.js';
import type { Json } from '../../../types/supabase.js';
import { mapAcademicPgError } from '../academic.helper.js';
import type { CreateMaterialInput, ListMaterialsQuery, UpdateMaterialInput } from './materials.schema.js';
import type { AcademicMaterial, AcademicMaterialTarget } from './materials.types.js';

export async function listMaterials(token: string, instituteId: string, filters: ListMaterialsQuery) {
  const db = userDb(token);
  let ids: string[] | undefined;
  if (filters.course_id || filters.batch_id) {
    let targets = db.from('academic_material_targets').select('material_id').eq('institute_id', instituteId);
    if (filters.course_id) targets = targets.eq('course_id', filters.course_id);
    if (filters.batch_id) targets = targets.eq('batch_id', filters.batch_id);
    const targetResult = await targets;
    if (targetResult.error) mapAcademicPgError(targetResult.error);
    ids = [...new Set((targetResult.data ?? []).map((row) => row.material_id))];
    if (!ids.length) return { materials: [] as AcademicMaterial[], total: 0 };
  }
  let query = db.from('academic_materials').select('*', { count: 'exact' }).eq('institute_id', instituteId)
    .order('updated_at', { ascending: false }).order('id', { ascending: true }).range(filters.offset, filters.offset + filters.limit - 1);
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.resource_type) query = query.eq('resource_type', filters.resource_type);
  if (filters.subject_id) query = query.eq('subject_id', filters.subject_id);
  if (ids) query = query.in('id', ids);
  if (filters.search) query = query.ilike('title', `%${filters.search.replace(/[,%_]/g, '')}%`);
  const { data, count, error } = await query;
  if (error) mapAcademicPgError(error);
  const rows = (data ?? []) as AcademicMaterial[];
  const targets = rows.length ? await listTargets(token, instituteId, rows.map((row) => row.id)) : [];
  return { materials: rows.map((material) => ({ ...material, targets: targets.filter((target) => target.material_id === material.id) })), total: count ?? 0 };
}

export async function getMaterial(token: string, instituteId: string, materialId: string) {
  const db = userDb(token);
  const { data, error } = await db.from('academic_materials').select('*').eq('institute_id', instituteId).eq('id', materialId).maybeSingle();
  if (error) mapAcademicPgError(error);
  if (!data) return null;
  return { ...data, targets: await listTargets(token, instituteId, [materialId]) } as AcademicMaterial & { targets: AcademicMaterialTarget[] };
}

async function listTargets(token: string, instituteId: string, materialIds: string[]) {
  const { data, error } = await userDb(token).from('academic_material_targets').select('*').eq('institute_id', instituteId).in('material_id', materialIds).order('id');
  if (error) mapAcademicPgError(error);
  return (data ?? []) as AcademicMaterialTarget[];
}

async function materialRpc(token: string, instituteId: string, action: string, id: string | null, payload: object) {
  const { data, error } = await userDb(token).rpc('manage_academic_material', {
    p_institute_id: instituteId, p_action: action, ...(id ? { p_material_id: id } : {}), p_payload: payload as Json,
  });
  if (error) mapAcademicPgError(error);
  return data as unknown as { material: AcademicMaterial; targets: AcademicMaterialTarget[] };
}
export const createMaterial = (token: string, instituteId: string, input: CreateMaterialInput) => materialRpc(token, instituteId, 'create', null, input);
export const updateMaterial = (token: string, instituteId: string, id: string, input: UpdateMaterialInput) => materialRpc(token, instituteId, 'update', id, input);
export const setTargets = (token: string, instituteId: string, id: string, targets: object[]) => materialRpc(token, instituteId, 'targets', id, { targets });
export const transitionMaterial = (token: string, instituteId: string, id: string, action: 'publish' | 'unpublish' | 'archive') => materialRpc(token, instituteId, action, id, {});
export async function listStudentMaterials(token: string, instituteId: string, studentId: string, limit: number, offset: number) {
  const { data, error } = await userDb(token).rpc('list_student_academic_materials', { p_institute_id: instituteId, p_student_id: studentId, p_limit: limit, p_offset: offset });
  if (error) mapAcademicPgError(error);
  return (data ?? { materials: [], total: 0 }) as unknown as { materials: Array<{ material: AcademicMaterial; targets: AcademicMaterialTarget[] }>; total: number };
}
