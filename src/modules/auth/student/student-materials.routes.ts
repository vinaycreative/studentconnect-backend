import { Router } from 'express';
import { z } from 'zod';
import { adminDb } from '../../../config/db.js';
import { AppError } from '../../../middleware/error.middleware.js';
import { requireStudentAcademicContext } from '../../../middleware/student-institute-context.middleware.js';
import { getAvailableAcademicFileSummary } from '../../academic/files/academic-files.service.js';
import { studentAssignmentWindow, studentLocalDateAt, type StudentAcademicEnrollment, type StudentBatchAssignment } from './student-academic.helpers.js';

const fail = () => new AppError(500, 'STUDENT_MATERIAL_LOOKUP_FAILED', 'Unable to load academic materials');
type StudentMaterialRow = { id: string; subject_id: string | null; title: string; description: string | null; resource_type: 'document' | 'image' | 'external_link' | 'video_link'; file_id: string | null; external_url: string | null; published_at: string | null; created_by: string };
type StudentMaterialTarget = { material_id: string; course_id: string | null; batch_id: string | null };
const querySchema = z.object({
  course_id: z.uuid().optional(), subject_id: z.uuid().optional(), batch_id: z.uuid().optional(),
  resource_type: z.enum(['document', 'image', 'external_link', 'video_link']).optional(),
  type: z.enum(['document', 'image', 'external_link', 'video_link']).optional(),
  search: z.string().trim().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createStudentMaterialsRouter = (): Router => {
  const router = Router({ mergeParams: true });

  const loadEligible = async (instituteId: string, studentId: string, filters: z.infer<typeof querySchema>) => {
    const db = adminDb();
    const [{ data: institute, error: instituteError }, { data: enrollmentRows, error: enrollmentError }] = await Promise.all([
      db.from('institutes').select('id,timezone').eq('id', instituteId).maybeSingle(),
      db.from('student_enrollments').select('id,course_id,branch_id,status,admission_date,start_date,expected_end_date,completed_at,cancelled_at')
        .eq('institute_id', instituteId).eq('student_id', studentId).eq('status', 'active'),
    ]);
    if (instituteError || enrollmentError || !institute) throw fail();
    const today = studentLocalDateAt(new Date().toISOString(), institute.timezone);
    const enrollments = (enrollmentRows ?? []).filter((row) => (row.start_date ?? row.admission_date ?? '9999-12-31') <= today) as StudentAcademicEnrollment[];
    const courseIds = [...new Set(enrollments.map((row) => row.course_id))];
    const { data: assignmentRows, error: assignmentError } = enrollments.length
      ? await db.from('student_batch_assignments').select('id,enrollment_id,batch_id,roll_number,start_date,end_date').eq('institute_id', instituteId).in('enrollment_id', enrollments.map((row) => row.id))
      : { data: [], error: null };
    if (assignmentError) throw fail();
    const enrollmentById = new Map(enrollments.map((row) => [row.id, row]));
    const assignments = ((assignmentRows ?? []) as StudentBatchAssignment[]).filter((assignment) => {
      const enrollment = enrollmentById.get(assignment.enrollment_id);
      const window = enrollment ? studentAssignmentWindow(assignment, enrollment, institute.timezone) : null;
      return Boolean(window && window.from <= today && (window.through === null || window.through >= today));
    });
    const batchIds = [...new Set(assignments.map((row) => row.batch_id))];
    if ((filters.course_id && !courseIds.includes(filters.course_id)) || (filters.batch_id && !batchIds.includes(filters.batch_id))) return [];

    let materialQuery = db.from('academic_materials').select('id,subject_id,title,description,resource_type,file_id,external_url,published_at,created_by')
      .eq('institute_id', instituteId).eq('status', 'published').not('published_at', 'is', null);
    if (filters.subject_id) materialQuery = materialQuery.eq('subject_id', filters.subject_id);
    const resourceType = filters.resource_type ?? filters.type;
    if (resourceType) materialQuery = materialQuery.eq('resource_type', resourceType);
    const orderedMaterialQuery = materialQuery.order('published_at', { ascending: false }).order('id');
    const materials: StudentMaterialRow[] = [];
    for (let pageOffset = 0; ; pageOffset += 1000) {
      const { data: page, error: materialError } = await orderedMaterialQuery.range(pageOffset, pageOffset + 999);
      if (materialError) throw fail();
      materials.push(...((page ?? []) as StudentMaterialRow[]));
      if (!page || page.length < 1000) break;
    }
    if (!materials?.length) return [];
    const { data: targetRows, error: targetError } = await db.from('academic_material_targets').select('material_id,course_id,batch_id')
      .eq('institute_id', instituteId).in('material_id', materials.map((row) => row.id));
    if (targetError) throw fail();
    const targets = (targetRows ?? []) as StudentMaterialTarget[];
    const courseTargetIds = new Set(enrollments.filter((row) => !filters.course_id || row.course_id === filters.course_id).map((row) => row.course_id));
    const eligibleAssignments = assignments.filter((row) => !filters.batch_id || row.batch_id === filters.batch_id);
    const batchTargetIds = new Set(eligibleAssignments.map((row) => row.batch_id));
    const eligible = materials.filter((material) => !filters.search || `${material.title} ${material.description ?? ''} ${material.external_url ?? ''}`.toLocaleLowerCase().includes(filters.search.toLocaleLowerCase())).map((material) => {
      const matchingTargets = (targets ?? []).filter((target) => target.material_id === material.id &&
        ((target.course_id && courseTargetIds.has(target.course_id)) || (target.batch_id && batchTargetIds.has(target.batch_id))));
      if (!matchingTargets.length) return null;
      if (filters.course_id && !matchingTargets.some((target) => target.course_id === filters.course_id ||
        (target.batch_id && eligibleAssignments.some((assignment) => assignment.batch_id === target.batch_id && enrollmentById.get(assignment.enrollment_id)?.course_id === filters.course_id)))) return null;
      if (filters.batch_id && !matchingTargets.some((target) => target.batch_id === filters.batch_id ||
        (target.course_id && eligibleAssignments.some((assignment) => assignment.batch_id === filters.batch_id && enrollmentById.get(assignment.enrollment_id)?.course_id === target.course_id)))) return null;
      const branchIds = new Set<string>();
      for (const target of matchingTargets) {
        if (target.course_id) enrollments.filter((enrollment) => enrollment.course_id === target.course_id && (!filters.course_id || enrollment.course_id === filters.course_id)).forEach((enrollment) => branchIds.add(enrollment.branch_id));
        if (target.batch_id) eligibleAssignments.filter((assignment) => assignment.batch_id === target.batch_id).forEach((assignment) => {
          const enrollment = enrollmentById.get(assignment.enrollment_id);
          if (enrollment) branchIds.add(enrollment.branch_id);
        });
      }
      return { material, matchingTargets, branchIds: [...branchIds] };
    }).filter((row): row is NonNullable<typeof row> => Boolean(row));
    const fileResults = await Promise.all(eligible.map(async ({ material }) => material.file_id ? getAvailableAcademicFileSummary(instituteId, material.file_id) : null));
    return eligible.map(({ material, matchingTargets, branchIds }, index) => ({ material, matchingTargets, branchIds, file: fileResults[index] ?? null }));
  };

  const enrich = async (instituteId: string, rows: Awaited<ReturnType<typeof loadEligible>>) => {
    const db = adminDb();
    const courseIds = [...new Set(rows.flatMap(({ matchingTargets }) => matchingTargets.flatMap((target) => target.course_id ? [target.course_id] : [])))];
    const batchIds = [...new Set(rows.flatMap(({ matchingTargets }) => matchingTargets.flatMap((target) => target.batch_id ? [target.batch_id] : [])))];
    const subjectIds = [...new Set(rows.flatMap(({ material }) => material.subject_id ? [material.subject_id] : []))];
    const authorIds = [...new Set(rows.map(({ material }) => material.created_by))];
    const branchIds = [...new Set(rows.flatMap((row) => row.branchIds))];
    const [{ data: batches, error: batchError }, { data: subjects, error: subjectError }, { data: authors, error: authorError }, { data: branches, error: branchError }] = await Promise.all([
      batchIds.length ? db.from('academic_batches').select('id,code,name,course_id,branch_id').eq('institute_id', instituteId).in('id', batchIds) : Promise.resolve({ data: [], error: null }),
      subjectIds.length ? db.from('academic_subjects').select('id,code,name').eq('institute_id', instituteId).in('id', subjectIds) : Promise.resolve({ data: [], error: null }),
      authorIds.length ? db.from('institute_members').select('id,first_name,last_name,avatar_url').eq('institute_id', instituteId).in('id', authorIds) : Promise.resolve({ data: [], error: null }),
      branchIds.length ? db.from('institute_branches').select('id,code,name').eq('institute_id', instituteId).in('id', branchIds) : Promise.resolve({ data: [], error: null }),
    ]);
    if (batchError || subjectError || authorError || branchError) throw fail();
    const allCourseIds = [...new Set([...courseIds, ...(batches ?? []).map((batch) => batch.course_id)])];
    const { data: courses, error: courseError } = allCourseIds.length
      ? await db.from('academic_courses').select('id,code,name').eq('institute_id', instituteId).in('id', allCourseIds)
      : { data: [], error: null };
    if (courseError) throw fail();
    const courseById = new Map((courses ?? []).map((row) => [row.id, row]));
    const batchById = new Map((batches ?? []).map((row) => [row.id, row]));
    const subjectById = new Map((subjects ?? []).map((row) => [row.id, row]));
    const branchById = new Map((branches ?? []).map((row) => [row.id, row]));
    const authorById = new Map((authors ?? []).map((row) => [row.id, { id: row.id, name: [row.first_name, row.last_name].filter(Boolean).join(' '), photo_url: row.avatar_url }]));
    return rows.map(({ material, matchingTargets, branchIds: itemBranchIds, file }) => {
      const targetedCourses = [...new Set(matchingTargets.flatMap((target) => target.course_id ? [target.course_id] : []))].map((id) => courseById.get(id)).filter(Boolean);
      const targetedBatches = [...new Set(matchingTargets.flatMap((target) => target.batch_id ? [target.batch_id] : []))].map((id) => batchById.get(id)).filter(Boolean);
      const associatedCourseIds = [...new Set([...targetedCourses.map((course) => course!.id), ...targetedBatches.map((batch) => batch!.course_id)])];
      return {
        id: material.id, title: material.title, description: material.description, resource_type: material.resource_type,
        published_at: material.published_at, courses: associatedCourseIds.map((id) => courseById.get(id)).filter(Boolean),
        subject: material.subject_id ? subjectById.get(material.subject_id) ?? null : null, batches: targetedBatches,
        branches: itemBranchIds.map((id: string) => branchById.get(id)).filter(Boolean),
        author: authorById.get(material.created_by) ?? null,
        attachments: file ? [{ id: file.id, file_name: file.original_filename, mime_type: file.mime_type, size_bytes: file.size_bytes }] : [],
        resource_url: material.external_url,
      };
    });
  };

  router.get('/institutes/:instituteId/academic-materials', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId);
    const filters = querySchema.parse(req.query);
    const eligible = await loadEligible(instituteId, req.studentInstituteContext!.studentId, filters);
    const data = await enrich(instituteId, eligible);
    res.json({ data: { materials: data.slice(filters.offset, filters.offset + filters.limit), pagination: { total: data.length, limit: filters.limit, offset: filters.offset } } });
  });

  router.get('/institutes/:instituteId/academic-materials/:materialId', requireStudentAcademicContext, async (req, res) => {
    const instituteId = z.uuid().parse(req.params.instituteId); const materialId = z.uuid().parse(req.params.materialId);
    const eligible = await loadEligible(instituteId, req.studentInstituteContext!.studentId, querySchema.parse({ limit: 100, offset: 0 }));
    const selected = eligible.filter((row) => row.material.id === materialId);
    if (!selected.length) throw new AppError(404, 'STUDENT_MATERIAL_NOT_FOUND', 'Academic material not found');
    const [material] = await enrich(instituteId, selected);
    res.json({ data: { material } });
  });

  return router;
};

export const studentMaterialsRouter = createStudentMaterialsRouter();
