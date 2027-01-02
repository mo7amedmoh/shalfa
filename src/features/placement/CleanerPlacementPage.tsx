import { useContext, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Eye, EyeOff, ImagePlus, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { z } from 'zod';
import { exportBrandedXlsx } from '../../lib/brandedXlsx';
import { revealResidenceNumbers } from '../../lib/residence';
import { eligibleSchoolIds, type PlanEligibilityConfig } from '../../domain/planEligibility';
import { calculateStaffing, DEFAULT_STAFFING_RULES, hasSizeCorrectionMismatch, mergeStaffingRules, normalizeSchoolSize, parseClassCount, SCHOOL_SIZE_LABELS, SCHOOL_SIZES, type SchoolSize, type StaffingResult, type StaffingRuleTable } from '../../domain/staffing';
import type { UserProfile } from '../../lib/auth';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { loadSchoolSizeCorrections } from '../../lib/schoolSizeCorrections';
import { preferencesContext } from '../../app/preferencesContext';
import { ImportWizardLauncher } from '../imports/ImportWizard';
import { SchoolSizeCorrectionBadge } from '../schools/SchoolSizeCorrectionBadge';
import { Link } from 'react-router-dom';
import { paginateRows, TABLE_PAGE_SIZE } from '../../lib/pagination';
import { TablePagination } from '../../components/TablePagination';
import { usePermission } from '../../app/permissionContext';
import { analyzeResidenceNumbers, type ResidenceEmployee } from '../../domain/workforce';

const cleanerQualityEmployeeSchema = z.object({
  id: z.string().uuid(),
  full_name: z.string(),
  employee_number: z.string().nullable(),
});
const cleanerQualityAssignmentSchema = z.object({
  employee_id: z.string().uuid().nullable(),
  school: z.object({ id: z.string().uuid(), name: z.string() }).nullable(),
});

async function loadCleanerResidenceQuality() {
  if (!supabase) return { totalEmployees: 0, ...analyzeResidenceNumbers([]) };
  const [employeeRows, assignmentRows] = await Promise.all([
    fetchAllPages((from, to) => supabase!.from('employees')
      .select('id,full_name,employee_number:employee_no')
      .eq('category', 'cleaner')
      .order('full_name')
      .range(from, to)),
    fetchAllPages((from, to) => supabase!.from('cleaner_assignments')
      .select('employee_id,school:schools(id,name)')
      .range(from, to)),
  ]);
  const employees = z.array(cleanerQualityEmployeeSchema).parse(employeeRows);
  const assignments = z.array(cleanerQualityAssignmentSchema).parse(assignmentRows);
  const schoolsByEmployeeId = new Map<string, Map<string, string>>();
  for (const assignment of assignments) {
    if (!assignment.employee_id || !assignment.school) continue;
    const schools = schoolsByEmployeeId.get(assignment.employee_id) ?? new Map<string, string>();
    schools.set(assignment.school.id, assignment.school.name);
    schoolsByEmployeeId.set(assignment.employee_id, schools);
  }
  const residenceNumbers = await revealResidenceNumbers('employees', employees.map(({ id }) => id));
  const records: ResidenceEmployee[] = employees.map((employee) => ({
    id: employee.id,
    fullName: employee.full_name,
    employeeNumber: employee.employee_number,
    residenceNumber: residenceNumbers.get(employee.id) ?? null,
    schools: [...(schoolsByEmployeeId.get(employee.id) ?? new Map<string, string>())]
      .map(([id, name]) => ({ id, name }))
      .sort((left, right) => left.name.localeCompare(right.name, 'ar')),
  }));
  return {
    totalEmployees: records.length,
    ...analyzeResidenceNumbers(records),
  };
}

const configSchema = z.object({
  buildingTypeHeader: z.string(),
  independentBuildingValues: z.array(z.string()),
  primarySharedValues: z.array(z.string()),
  elevatorContractorHeader: z.string(),
  noElevatorValues: z.array(z.string()),
  classCountHeader: z.string().default('عدد الفصول'),
  schoolSizeHeader: z.string().default(''),
});
const schoolSchema = z.object({
  id: z.string().uuid(),
  school_name: z.string(),
  ministry_number: z.string(),
  source_fields: z.record(z.string(), z.unknown()),
  size_source: z.enum(SCHOOL_SIZES).nullable(),
});
const employeeSchema = z.object({
  id: z.string().uuid(),
  full_name: z.string(),
  employee_number: z.string().nullable(),
  job_title: z.string().nullable(),
  phone: z.string().nullable(),
  employee_category: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  nationality: z.string().nullable().optional(),
  hire_date: z.string().nullable().optional(),
  employment_status: z.string().nullable().optional(),
  manager_id: z.string().uuid().nullable().optional(),
  project_name: z.string().nullable().optional(),
  short_name: z.string().nullable().optional(),
  identity_card_path: z.string().nullable().optional(),
});
const assignmentSchema = z.object({
  id: z.string().uuid(),
  school_id: z.string().uuid(),
  employee_id: z.string().uuid(),
  labour_source: z.string().nullable(),
  employee: z.object({ full_name: z.string(), employee_number: z.string().nullable() }).nullable(),
});
const exceptionRowSchema = z.object({ school_id: z.string().uuid(), required_count: z.number().int(), reason: z.string() });
const exceptionSchema = z.object({ requiredCleaners: z.number().int().min(0), reason: z.string().trim().min(1) });
type School = z.infer<typeof schoolSchema>;
type Assignment = z.infer<typeof assignmentSchema>;
type StaffingConfig = PlanEligibilityConfig & {
  classCountHeader: string;
  schoolSizeHeader: string;
  staffingRules: StaffingRuleTable;
};
type SchoolData = {
  schools: School[];
  employees: z.infer<typeof employeeSchema>[];
  assignments: Assignment[];
  overrides: Map<string, {
    correctedSize: SchoolSize | null;
    correctedBy: string | null;
    correctedAt: string | null;
    exception: z.infer<typeof exceptionSchema> | null;
  }>;
  config: StaffingConfig | null;
};
type SchoolSummary = {
  school: School;
  staffing: StaffingResult;
  neighborhood: string;
  exception: z.infer<typeof exceptionSchema> | null;
  correctedSize: SchoolSize | null;
  correctedBy: string | null;
  correctedAt: string | null;
  sheetDeclaredSize: string | null;
  correctionMismatch: boolean;
};

async function loadPlacementData(canViewIdImage: boolean, canManageEmployeeProfile: boolean): Promise<SchoolData> {
  if (!supabase) return { schools: [], employees: [], assignments: [], overrides: new Map(), config: null };
  const [schoolsResult, employeeResult, assignmentResult, correctionRows, exceptionResult, configResult, rulesResult] = await Promise.all([
    supabase.from('schools').select(APP_SCHEMA_SELECT.schoolsWithSize).order('name'),
    supabase.from('employees').select([
      canManageEmployeeProfile
        ? APP_SCHEMA_SELECT.employeesCleaner.split(',').filter((column) => column !== 'identity_card_path').join(',')
        : APP_SCHEMA_SELECT.employeesBasic,
      ...(canViewIdImage ? ['identity_card_path'] : []),
    ].join(',')).eq('category', 'cleaner').order('full_name'),
    supabase.from('cleaner_assignments').select(APP_SCHEMA_SELECT.cleanerAssignments),
    loadSchoolSizeCorrections(),
    supabase.from('staffing_exceptions').select(APP_SCHEMA_SELECT.staffingException),
    supabase.from('app_config').select(APP_SCHEMA_SELECT.appConfigValue).eq('key', 'plan_eligibility').maybeSingle(),
    supabase.from('app_config').select(APP_SCHEMA_SELECT.appConfigValue).eq('key', 'staffing_rules').maybeSingle(),
  ]);
  for (const result of [schoolsResult, employeeResult, assignmentResult, exceptionResult, configResult, rulesResult]) {
    if (result.error) throw result.error;
  }
  const overrides = new Map<string, {
    correctedSize: SchoolSize | null;
    correctedBy: string | null;
    correctedAt: string | null;
    exception: z.infer<typeof exceptionSchema> | null;
  }>();
  const exceptions = new Map(z.array(exceptionRowSchema).parse(exceptionResult.data)
    .map((item) => [item.school_id, { requiredCleaners: item.required_count, reason: item.reason }]));
  for (const item of correctionRows) {
    overrides.set(item.schoolId, {
      correctedSize: item.correctedSize,
      correctedBy: item.updatedByName,
      correctedAt: item.updatedAt,
      exception: exceptions.get(item.schoolId) ?? null,
    });
  }
  for (const [schoolId, exception] of exceptions) {
    if (!overrides.has(schoolId)) {
      overrides.set(schoolId, { correctedSize: null, correctedBy: null, correctedAt: null, exception });
    }
  }
  const staffingRules = rulesResult.data
    ? mergeStaffingRules(z.object({
      small: z.number().int().min(0),
      small_plus: z.number().int().min(0),
      medium: z.number().int().min(0),
      medium_plus: z.number().int().min(0),
      large: z.number().int().min(0),
      large_plus: z.number().int().min(0),
      large_plus_plus: z.number().int().min(0),
    }).partial().parse(rulesResult.data.value))
    : DEFAULT_STAFFING_RULES;
  return {
    schools: z.array(schoolSchema).parse(schoolsResult.data),
    employees: z.array(employeeSchema).parse(employeeResult.data),
    assignments: z.array(assignmentSchema).parse(assignmentResult.data),
    overrides,
    config: configResult.data
      ? { ...configSchema.parse(configResult.data.value), staffingRules }
      : null,
  };
}

export function CleanerPlacementPage({ profile }: { profile: UserProfile | null }) {
  const client = useQueryClient();
  const { formatNumber, formatDateTime } = useDisplayFormat();
  const [searchParams] = useSearchParams();
  const shortageOnly = searchParams.get('shortage') === 'true';
  const preferences = useContext(preferencesContext);
  const [viewMode, setViewMode] = useState(preferences.cleaner_placement_view);
  const [balanceFilter, setBalanceFilter] = useState<'all' | 'shortage' | 'surplus'>(shortageOnly ? 'shortage' : 'all');
  const [search, setSearch] = useState('');
  const [qualityIssuePage, setQualityIssuePage] = useState(1);
  const [qualitySharedPage, setQualitySharedPage] = useState(1);
  const [correctionMismatchOnly, setCorrectionMismatchOnly] = useState(false);
  const [tablePage, setTablePage] = useState(1);
  const [newCleaner, setNewCleaner] = useState({ fullName: '', residenceNo: '' });
  const [openSchoolId, setOpenSchoolId] = useState<string | null>(null);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string | null>(null);
  const [identityCardUrl, setIdentityCardUrl] = useState('');
  const [identityCardFile, setIdentityCardFile] = useState<File | null>(null);
  const [identityCardError, setIdentityCardError] = useState('');
  const [showIdentityCard, setShowIdentityCard] = useState(false);
  const [uploadingIdentityCard, setUploadingIdentityCard] = useState(false);
  const [exceptions, setExceptions] = useState<Record<string, { requiredCleaners: string; reason: string }>>({});
  const [correctedSizes, setCorrectedSizes] = useState<Record<string, SchoolSize | ''>>({});
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const canManage = usePermission('workforce.assign_cleaners');
  const canManageStaffingRules = usePermission('staffing.exceptions.manage');
  const canCorrectSchoolSize = usePermission('schools.correct_size');
  const canRevealResidence = usePermission('residence.reveal');
  const canViewIdImage = usePermission('workforce.view_id_image');
  const canManageEmployeeProfile = usePermission('settings.view');
  const data = useQuery({
    queryKey: ['cleaner-placement-data', canViewIdImage, canManageEmployeeProfile],
    queryFn: () => loadPlacementData(canViewIdImage, canManageEmployeeProfile),
    enabled: Boolean(profile),
  });
  const cleanerResidenceQuality = useQuery({
    queryKey: ['cleaner-residence-quality'],
    queryFn: loadCleanerResidenceQuality,
    enabled: Boolean(profile && canManageEmployeeProfile && canRevealResidence),
    refetchInterval: 30_000,
  });
  const cleanerQualityIssues = cleanerResidenceQuality.data?.issues ?? [];
  const cleanerSharedResidenceRecords = cleanerResidenceQuality.data?.shared ?? [];
  const pagedCleanerQualityIssues = paginateRows(cleanerQualityIssues, qualityIssuePage);
  const pagedCleanerSharedRecords = paginateRows(cleanerSharedResidenceRecords, qualitySharedPage);
  const cleanerQualityAffectedIds = new Set([
    ...cleanerQualityIssues.map(({ id }) => id),
    ...cleanerSharedResidenceRecords.flatMap(({ employees }) => employees.map(({ id }) => id)),
  ]);
  const cleanerQualityRate = cleanerResidenceQuality.data?.totalEmployees
    ? Math.round((1 - cleanerQualityAffectedIds.size / cleanerResidenceQuality.data.totalEmployees) * 100)
    : 0;
  const selectedEmployee = data.data?.employees.find((employee) => employee.id === selectedEmployeeId) ?? null;
  const selectedEmployeeAssignment = data.data?.assignments.find((assignment) => assignment.employee_id === selectedEmployeeId) ?? null;
  const selectedEmployeeSchool = selectedEmployeeAssignment
    ? data.data?.schools.find((school) => school.id === selectedEmployeeAssignment.school_id) ?? null
    : null;
  useEffect(() => setViewMode(preferences.cleaner_placement_view), [preferences.cleaner_placement_view]);
  const eligibleIds = useMemo(() => {
    if (!data.data?.config) return [];
    return eligibleSchoolIds(data.data.schools.map((school) => ({ id: school.id, sourceFields: school.source_fields })), 'maintenance', data.data.config);
  }, [data.data]);
  const summaries = useMemo(() => {
    if (!data.data?.config) return [];
    const eligible = new Set(eligibleIds);
    return data.data.schools.filter((school) => eligible.has(school.id)).map((school): SchoolSummary => {
      const currentAssignments = data.data!.assignments.filter((item) => item.school_id === school.id);
      const override = data.data!.overrides.get(school.id);
      const classes = parseClassCount(school.source_fields[data.data!.config!.classCountHeader]);
      const sourceDeclaredSize = school.size_source ?? (data.data!.config!.schoolSizeHeader
        ? String(school.source_fields[data.data!.config!.schoolSizeHeader] ?? '')
        : null);
      const correctedSize = override?.correctedSize ?? null;
      const staffing = calculateStaffing({
        classes,
        declaredSize: sourceDeclaredSize,
        manualSizeOverride: correctedSize,
        assignedCleaners: currentAssignments.length,
        exception: override?.exception,
        rules: data.data!.config!.staffingRules,
      });
      return {
        school,
        staffing,
        neighborhood: String(school.source_fields['الحي'] ?? 'غير محدد'),
        exception: override?.exception ?? null,
        correctedSize,
        correctedBy: override?.correctedBy ?? null,
        correctedAt: override?.correctedAt ?? null,
        sheetDeclaredSize: sourceDeclaredSize,
        correctionMismatch: hasSizeCorrectionMismatch(correctedSize, sourceDeclaredSize),
      };
    });
  }, [data.data, eligibleIds]);
  const correctionMismatchCount = summaries.filter((row) => row.correctionMismatch).length;
  const shortageSchoolCount = summaries.filter((row) => row.staffing.shortage > 0).length;
  const surplusSchoolCount = summaries.filter((row) => row.staffing.surplus > 0).length;
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return summaries.filter(({ school, staffing, correctionMismatch }) => {
      const cleanerNames = data.data?.assignments
        .filter((assignment) => assignment.school_id === school.id)
        .map((assignment) => assignment.employee?.full_name ?? '')
        .join(' ') ?? '';
      return (
      (balanceFilter !== 'shortage' || staffing.shortage > 0)
      && (balanceFilter !== 'surplus' || staffing.surplus > 0)
      && (!correctionMismatchOnly || correctionMismatch)
      && `${school.school_name} ${school.ministry_number} ${cleanerNames}`.toLocaleLowerCase().includes(query)
      );
    });
  }, [summaries, search, balanceFilter, correctionMismatchOnly, data.data?.assignments]);
  useEffect(() => {
    setBalanceFilter(shortageOnly ? 'shortage' : 'all');
  }, [shortageOnly]);
  useEffect(() => setTablePage(1), [balanceFilter, correctionMismatchOnly]);
  const pagedSchools = paginateRows(filtered, tablePage);
  const employeeDirectory = useMemo(() => {
    const employeesById = new Map((data.data?.employees ?? []).map((employee) => [employee.id, employee]));
    const assignmentByEmployeeId = new Map((data.data?.assignments ?? []).map((assignment) => [assignment.employee_id, assignment]));
    const query = search.trim().toLocaleLowerCase();
    return [...employeesById.values()].map((employee) => {
      const assignment = assignmentByEmployeeId.get(employee.id) ?? null;
      const school = assignment
        ? data.data?.schools.find((item) => item.id === assignment.school_id) ?? null
        : null;
      return { employee, assignment, school };
    }).filter(({ employee, school }) =>
      `${employee.full_name} ${school?.school_name ?? ''} ${school?.ministry_number ?? ''}`.toLocaleLowerCase().includes(query),
    );
  }, [data.data, search]);
  const pagedDirectory = paginateRows(employeeDirectory, tablePage);
  const openSchoolAssignments = useMemo(
    () => data.data?.assignments.filter((item) => item.school_id === openSchoolId) ?? [],
    [data.data?.assignments, openSchoolId],
  );
  const openSchool = summaries.find((item) => item.school.id === openSchoolId) ?? null;

  useEffect(() => {
    if (!openSchoolId || !canRevealResidence || openSchoolAssignments.length === 0) return;
    let cancelled = false;
    void revealResidenceNumbers('employees', openSchoolAssignments.map(({ employee_id }) => employee_id))
      .then((numbers) => {
        if (cancelled) return;
        setRevealed((current) => ({ ...current, ...Object.fromEntries(numbers) }));
      })
      .catch((error: unknown) => {
        if (!cancelled) setMessage(`تعذر إظهار أرقام الإقامة: ${error instanceof Error ? error.message : String(error)}`);
      });
    return () => { cancelled = true; };
  }, [openSchoolId, canRevealResidence, openSchoolAssignments]);

  useEffect(() => {
    setIdentityCardUrl('');
    setIdentityCardError('');
    setShowIdentityCard(false);
    setIdentityCardFile(null);
    if (!supabase || !canViewIdImage || !selectedEmployee?.identity_card_path) return;
    let cancelled = false;
    void supabase.storage.from('employee-identity').createSignedUrl(selectedEmployee.identity_card_path, 600)
      .then(({ data: result, error }) => {
        if (error) throw error;
        if (!result?.signedUrl) throw new Error('لم يُنشأ رابط مؤقت لصورة الهوية.');
        if (!cancelled) setIdentityCardUrl(result.signedUrl);
      })
      .catch((error: unknown) => {
        if (!cancelled) setIdentityCardError(`تعذر تجهيز صورة الهوية: ${error instanceof Error ? error.message : String(error)}`);
      });
    return () => { cancelled = true; };
  }, [selectedEmployee?.id, selectedEmployee?.identity_card_path, canViewIdImage]);

  const persistAssignment = useMutation({
    mutationFn: async ({ schoolId, fullName, residenceNo }: { schoolId: string; fullName: string; residenceNo: string }) => {
      if (!supabase || !canManage) throw new Error('لا تملك صلاحية تعديل التسكين.');
      const parsed = z.object({
        fullName: z.string().trim().min(2, 'أدخل اسم العامل.').max(120)
          .regex(/\p{L}/u, 'اسم العامل يجب أن يحتوي على حروف. تأكد من عدم تبديل الاسم ورقم الإقامة.'),
        residenceNo: z.string().trim().min(1, 'أدخل رقم الإقامة.').max(30)
          .regex(/\p{Nd}/u, 'رقم الإقامة يجب أن يحتوي على أرقام. تأكد من عدم تبديل الاسم ورقم الإقامة.'),
      }).safeParse({ fullName, residenceNo });
      if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => issue.message).join(' '));
      const input = parsed.data;
      const { error } = await supabase.rpc('add_cleaner_to_school', {
        p_school_id: schoolId,
        p_full_name: input.fullName,
        p_residence_no: input.residenceNo,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage('تمت إضافة العامل وتسكينه مباشرة.');
      setNewCleaner({ fullName: '', residenceNo: '' });
      await Promise.all([
        client.invalidateQueries({ queryKey: ['cleaner-placement-data'] }),
        client.invalidateQueries({ queryKey: ['cleaner-residence-quality'] }),
        client.invalidateQueries({ queryKey: ['employees'] }),
      ]);
    },
    onError: (error: Error) => setMessage(`تعذر تحديث التسكين: ${error.message}`),
  });

  const deleteAssignment = useMutation({
    mutationFn: async (id: string) => {
      if (!supabase || !canManage) throw new Error('لا تملك صلاحية تعديل التسكين.');
      const { error } = await supabase.from('cleaner_assignments').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage('تم حذف التعيين.');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['cleaner-placement-data'] }),
        client.invalidateQueries({ queryKey: ['cleaner-residence-quality'] }),
      ]);
    },
    onError: (error: Error) => setMessage(`تعذر حذف التعيين: ${error.message}`),
  });

  const saveException = useMutation({
    mutationFn: async ({ schoolId, required, reason }: { schoolId: string; required: string; reason: string }) => {
      if (!supabase || !profile || !canManageStaffingRules) throw new Error('لا تملك صلاحية حفظ الاستثناء.');
      const parsed = /^\d+$/.test(required) ? exceptionSchema.safeParse({ requiredCleaners: Number(required), reason }) : null;
      if (!parsed?.success) throw new Error('يتطلب الاستثناء عدداً صحيحاً وسبباً واضحاً.');
      const { error } = await supabase.from('staffing_exceptions').upsert({
        school_id: schoolId,
        created_by: profile.id,
        required_count: parsed.data.requiredCleaners,
        reason: parsed.data.reason,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage('تم حفظ الاستثناء وسبب التعديل.');
      await client.invalidateQueries({ queryKey: ['cleaner-placement-data'] });
    },
    onError: (error: Error) => setMessage(`تعذر حفظ الاستثناء: ${error.message}`),
  });

  const saveCorrection = useMutation({
    mutationFn: async ({ schoolId, correctedSize }: { schoolId: string; correctedSize: SchoolSize | null }) => {
      if (!supabase || !profile || !canCorrectSchoolSize) throw new Error('لا تملك صلاحية تصحيح الحجم.');
      if (correctedSize === null) {
        const { error } = await supabase.rpc('delete_school_size_correction', { p_school_id: schoolId });
        if (error) {
          const migrationHint = error.code === 'PGRST202' || error.code === '42883'
            ? ' يلزم تطبيق ترحيل 202611190003_delete_school_size_correction_audit.sql.'
            : '';
          throw new Error(`${error.message}${migrationHint}`);
        }
        return;
      }
      const { error } = await supabase.from('school_size_corrections').upsert({
        school_id: schoolId,
        corrected_size: correctedSize,
        updated_by: profile.id,
      });
      if (error) throw error;
    },
    onSuccess: async (_result, { correctedSize }) => {
      setMessage(correctedSize === null
        ? 'تم إلغاء التصحيح اليدوي للحجم.'
        : 'تم حفظ تصحيح حجم المدرسة.');
      await Promise.all([
        client.invalidateQueries({ queryKey: ['cleaner-placement-data'] }),
        client.invalidateQueries({ queryKey: ['schools'] }),
        client.invalidateQueries({ queryKey: ['dashboard-staffing-data'] }),
      ]);
    },
    onError: (error: Error) => setMessage(`تعذر تصحيح الحجم: ${error.message}`),
  });

  async function revealResidence(employeeId: string) {
    if (!supabase || !profile || !canRevealResidence) return;
    if (revealed[employeeId]) {
      setRevealed((current) => { const next = { ...current }; delete next[employeeId]; return next; });
      return;
    }
    const { data: value, error } = await supabase.rpc('reveal_residence', { p_kind: 'employees', p_ids: [employeeId] });
    if (error) return setMessage(`تعذر إظهار رقم الإقامة: ${error.message}`);
    const parsed = z.array(z.object({ id: z.string().uuid(), residence_no: z.string().nullable() })).length(1).safeParse(value);
    if (!parsed.success) return setMessage('لم يُرجع النظام رقم إقامة صالحاً.');
    const residenceNumber = parsed.data[0].residence_no;
    if (!residenceNumber) return setMessage('لا يوجد رقم إقامة مسجل لهذا الموظف.');
    setRevealed((current) => ({ ...current, [employeeId]: residenceNumber }));
  }

  async function openIdentityCard() {
    if (!supabase || !selectedEmployee || !canViewIdImage || !selectedEmployee.identity_card_path) return;
    const { error } = await supabase.rpc('log_employee_identity_open', { p_employee_id: selectedEmployee.id });
    if (error) {
      setIdentityCardError(`تعذر تسجيل فتح الهوية: ${error.message}`);
      return;
    }
    if (!identityCardUrl) {
      setIdentityCardError('تعذر تجهيز صورة الهوية للعرض.');
      return;
    }
    setShowIdentityCard(true);
    setIdentityCardError('');
  }

  async function saveIdentityCard() {
    if (!supabase || !selectedEmployee || !identityCardFile || !canManageEmployeeProfile || !canViewIdImage) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(identityCardFile.type)
      || identityCardFile.size < 1
      || identityCardFile.size > 5 * 1024 * 1024) {
      setIdentityCardError('اختر صورة JPG أو PNG أو WebP لا يتجاوز حجمها 5 ميجابايت.');
      return;
    }

    setUploadingIdentityCard(true);
    setIdentityCardError('');
    const extension = identityCardFile.type === 'image/png' ? 'png' : identityCardFile.type === 'image/webp' ? 'webp' : 'jpg';
    const identityCardPath = `employees/${selectedEmployee.id}/${crypto.randomUUID()}.${extension}`;
    try {
      const { error: uploadError } = await supabase.storage.from('employee-identity').upload(identityCardPath, identityCardFile, {
        contentType: identityCardFile.type,
        upsert: false,
      });
      if (uploadError) throw uploadError;

      const { error } = await supabase.rpc('update_employee_profile', {
        p_employee_id: selectedEmployee.id,
        p_full_name: selectedEmployee.full_name,
        p_employee_no: selectedEmployee.employee_number ?? '',
        p_job_title: selectedEmployee.job_title ?? '',
        p_category: selectedEmployee.employee_category ?? 'cleaner',
        p_department: selectedEmployee.department ?? '',
        p_phone: selectedEmployee.phone ?? '',
        p_project_name: selectedEmployee.project_name ?? '',
        p_manager_id: selectedEmployee.manager_id,
        p_nationality: selectedEmployee.nationality ?? '',
        p_hire_date: selectedEmployee.hire_date ?? '',
        p_status: selectedEmployee.employment_status ?? 'active',
        p_identity_card_path: identityCardPath,
        p_short_name: selectedEmployee.short_name ?? '',
      });
      if (error) {
        const { error: cleanupError } = await supabase.storage.from('employee-identity').remove([identityCardPath]);
        if (cleanupError) throw new Error(`${error.message} وتعذر تنظيف الصورة المرفوعة: ${cleanupError.message}`);
        throw error;
      }

      setIdentityCardFile(null);
      setMessage('تم حفظ صورة الهوية.');
      await client.invalidateQueries({ queryKey: ['cleaner-placement-data'] });
    } catch (error) {
      setIdentityCardError(`تعذر حفظ صورة الهوية: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setUploadingIdentityCard(false);
    }
  }

  async function exportSummary() {
    try {
      const assignments = data.data?.assignments ?? [];
      const assignmentsBySchool = new Map<string, Assignment[]>();
      for (const assignment of assignments) {
        const current = assignmentsBySchool.get(assignment.school_id) ?? [];
        current.push(assignment);
        assignmentsBySchool.set(assignment.school_id, current);
      }
      for (const group of assignmentsBySchool.values()) {
        group.sort((left, right) => (left.employee?.full_name ?? '').localeCompare(right.employee?.full_name ?? '', 'ar'));
      }
      const exportAssignments = filtered.flatMap(({ school }) => (assignmentsBySchool.get(school.id) ?? []).slice(0, 5));
      const residenceNumbers = canRevealResidence
        ? await revealResidenceNumbers('employees', exportAssignments.map(({ employee_id }) => employee_id))
        : new Map<string, string>();
      const workerColumns = Array.from({ length: 5 }, (_, index) => {
        const ordinal = ['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس'][index];
        return [`اسم العامل ${ordinal}`, `رقم هوية العامل ${ordinal}`];
      }).flat();
      const rows = filtered.map(({ school, staffing, neighborhood }) => {
        const schoolAssignments = assignmentsBySchool.get(school.id) ?? [];
        return [
          school.ministry_number,
          school.school_name,
          neighborhood,
          sizeLabel(staffing.size),
          parseClassCount(school.source_fields[data.data?.config?.classCountHeader ?? '']) ?? '',
          staffing.requiredCleaners ?? '',
          staffing.assignedCleaners,
          staffing.shortage,
          staffing.surplus,
          ...Array.from({ length: 5 }, (_, index) => {
            const assignment = schoolAssignments[index];
            return [
              assignment?.employee?.full_name ?? '',
              canRevealResidence
                ? residenceNumbers.get(assignment?.employee_id ?? '') ?? ''
                : assignment ? '••••••' : '',
            ];
          }).flat(),
          schoolAssignments.length ? 'عقد أجير' : '',
        ];
      });

      await exportBrandedXlsx('تسكين-العمالة.xlsx', [
        {
          name: 'تسكين العمالة',
          title: 'تسكين العمالة',
          columns: [
            'الرقم الوزاري', 'اسم المدرسة', 'الحي', 'الحجم المعتمد', 'عدد الفصول',
            'المطلوب', 'المسند', 'العجز', 'الفائض', ...workerColumns, 'مصدر العمالة',
          ],
          rows,
        },
        {
          name: 'حسب الحجم',
          title: 'تسكين العمالة حسب الحجم',
          columns: ['الحجم', 'عدد المدارس', 'المطلوب', 'المسند', 'العجز', 'الفائض'],
          rows: groupedBySize.map((row) => [row.label, row.schools, row.required, row.assigned, row.shortage, row.surplus]),
        },
        {
          name: 'حسب الحي',
          title: 'تسكين العمالة حسب الحي',
          columns: ['الحي', 'المطلوب', 'المسند', 'العجز', 'الفائض'],
          rows: groupedByNeighborhood.map((row) => [row.label, row.required, row.assigned, row.shortage, row.surplus]),
        },
      ]);
      setMessage(canRevealResidence
        ? 'تم تصدير بيانات التسكين مع أسماء العمال وأرقام هوياتهم.'
        : 'تم تصدير بيانات التسكين؛ أرقام الهوية مقنعة لعدم توفر الصلاحية.');
    } catch (error) {
      setMessage(`تعذر تصدير بيانات التسكين: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function exportCleanerResidenceQuality() {
    const report = cleanerResidenceQuality.data;
    if (!report) {
      setMessage('لا توجد بيانات جودة أرقام إقامة عمال النظافة للتصدير.');
      return;
    }
    try {
      const protectCell = (value: string | null) => {
        const text = value ?? '';
        return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
      };
      const issueRows = report.issues.map((employee) => [
        employee.issue === 'missing'
          ? 'رقم غير مسجل'
          : employee.issue === 'passport-like'
            ? 'رقم شبيه بجواز السفر'
            : 'رقم ليس من 10 خانات',
        protectCell(employee.fullName),
        protectCell(employee.employeeNumber),
        protectCell(employee.residenceNumber),
        protectCell(employee.schools.map(({ name }) => name).join('، ')),
      ]);
      const sharedRows = report.shared.flatMap(({ residenceNumber, employees }) => employees.map((employee) => [
        protectCell(residenceNumber),
        protectCell(employee.fullName),
        protectCell(employee.employeeNumber),
        protectCell(employee.schools.map(({ name }) => name).join('، ')),
      ]));
      await exportBrandedXlsx('جودة-إقامة-عمال-النظافة.xlsx', [
        {
          name: 'أرقام تحتاج مراجعة',
          title: 'جودة أرقام إقامة عمال النظافة',
          columns: ['نوع التنبيه', 'اسم العامل', 'الرقم الوظيفي', 'رقم الإقامة/الوثيقة', 'المدارس المسندة'],
          rows: issueRows,
        },
        {
          name: 'أرقام مشتركة',
          title: 'أرقام إقامة مشتركة لعمال النظافة',
          columns: ['رقم الإقامة/الوثيقة', 'اسم العامل', 'الرقم الوظيفي', 'المدارس المسندة'],
          rows: sharedRows,
        },
      ]);
      setMessage('تم تصدير تقرير جودة أرقام إقامة عمال النظافة.');
    } catch (error) {
      setMessage(`تعذر تصدير تقرير جودة أرقام إقامة عمال النظافة: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function requestCorrectionRemoval(schoolId: string) {
    if (!window.confirm('هل تريد إلغاء التصحيح اليدوي للحجم؟ سيعود الحجم إلى مؤشر الشيت أو مرجع عدد الفصول.')) return;
    saveCorrection.mutate({ schoolId, correctedSize: null });
  }

  const totals = filtered.reduce((result, row) => ({
    required: result.required + (row.staffing.requiredCleaners ?? 0),
    assigned: result.assigned + row.staffing.assignedCleaners,
    shortage: result.shortage + row.staffing.shortage,
    surplus: result.surplus + row.staffing.surplus,
  }), { required: 0, assigned: 0, shortage: 0, surplus: 0 });
  const allSizeGroups = groupTotal(filtered, (row) => row.staffing.size ? SCHOOL_SIZE_LABELS[row.staffing.size] : 'غير محدد');
  const groupedBySize = [
    ...SCHOOL_SIZES.map((size) => allSizeGroups.find((row) => row.label === SCHOOL_SIZE_LABELS[size])
      ?? { label: SCHOOL_SIZE_LABELS[size], schools: 0, required: 0, assigned: 0, shortage: 0, surplus: 0 }),
    ...allSizeGroups.filter((row) => row.label === 'غير محدد'),
  ];
  const sizeMismatchCount = summaries.filter((row) => row.staffing.sizeDiffersFromClassCount).length;
  const groupedByNeighborhood = groupTotal(filtered, (row) => row.neighborhood);
  const saveViewMode = useMutation({
    mutationFn: async (next: 'placement' | 'index') => {
      if (!supabase || !profile) throw new Error('يلزم تسجيل الدخول لحفظ تفضيل العرض.');
      const { error } = await supabase.from('profiles').update({
        prefs: { ...preferences, cleaner_placement_view: next },
      }).eq('id', profile.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['user-preferences', profile?.id] });
    },
    onError: (error: Error) => {
      setMessage(`تعذر حفظ طريقة العرض: ${error.message}`);
      setViewMode(preferences.cleaner_placement_view);
    },
  });

  return (
    <div className="grid gap-5">
      <section className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-slate-500">{viewMode === 'placement' ? 'الاحتياج حسب الفصول والاستثناءات المعتمدة' : 'دليل العاملين والمدارس المسندة'}</p><h2 className="mt-1 text-2xl font-bold text-brand-900">{viewMode === 'placement' ? 'تسكين العمالة' : 'فهرس عمالة النظافة'}</h2></div>{viewMode === 'placement' && <ImportWizardLauncher target={{ kind: 'cleaners' }} profile={profile} />}</section>
      {data.error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">تعذر تحميل بيانات التسكين: {data.error.message}</div>}
      {shortageOnly && viewMode === 'placement' && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">تصفية مفعلة: المدارس التي لديها عجز في عمالة النظافة.</p>}
      {!data.data?.config && viewMode === 'placement' && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-950">يلزم إعداد مطابقة أهلية المدارس في إعدادات النظام قبل عرض المدارس المستقلة والمشترك الأساسي.</div>}
      {viewMode === 'placement' && <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Metric label="المطلوب" value={totals.required} formatNumber={formatNumber} />
        <Metric label="المسند" value={totals.assigned} formatNumber={formatNumber} />
        <Metric label="العجز" value={totals.shortage} formatNumber={formatNumber} />
        <Metric label="الفائض" value={totals.surplus} formatNumber={formatNumber} />
        <article className="card p-4">
          <p className="text-xs text-slate-500">الحجم يختلف عن عدد الفصول</p>
          <Link to="/schools?sizeDiff=true" className="mt-1 inline-block text-2xl font-bold text-brand-900 underline">
            {formatNumber(sizeMismatchCount)}
          </Link>
        </article>
      </section>}
      <section className="card grid min-w-0 gap-4 p-5">
        <div className="grid min-w-0 gap-3">
          <label className="block w-full text-sm font-semibold">
            بحث باسم المدرسة أو الرقم الوزاري أو اسم العامل
            <input value={search} onChange={(event) => { setSearch(event.target.value); setTablePage(1); }} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          <div className="flex min-w-0 flex-wrap gap-2">
            {viewMode === 'placement' && <div role="group" aria-label="تصفية المدارس حسب حالة العمالة" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
              {([
                { id: 'all', label: 'كل المدارس', count: summaries.length },
                { id: 'shortage', label: 'بها عجز', count: shortageSchoolCount },
                { id: 'surplus', label: 'بها فائض', count: surplusSchoolCount },
              ] as const).map(({ id, label, count }) => <button
                key={id}
                type="button"
                aria-pressed={balanceFilter === id}
                onClick={() => setBalanceFilter(id)}
                className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${balanceFilter === id ? 'bg-brand-800 text-white shadow-sm' : 'text-slate-600 hover:bg-white hover:text-brand-900'}`}
              >
                {label} · {formatNumber(count)}
              </button>)}
            </div>}
            {viewMode === 'placement' && <button
              type="button"
              aria-pressed={correctionMismatchOnly}
              onClick={() => setCorrectionMismatchOnly((current) => !current)}
              className={`rounded-lg border px-3 py-2 text-sm font-semibold ${correctionMismatchOnly ? 'border-violet-700 bg-violet-50 text-violet-900' : 'border-slate-300 text-slate-700'}`}
            >
              تصحيح يخالف الشيت · {formatNumber(correctionMismatchCount)}
            </button>}
            <label className="flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <span>طريقة العرض</span>
              <select value={viewMode} disabled={saveViewMode.isPending} onChange={(event) => {
                const next = event.target.value === 'index' ? 'index' : 'placement';
                setViewMode(next);
                setTablePage(1);
                saveViewMode.mutate(next);
              }} className="max-w-full rounded border border-slate-300 px-2 py-1">
                <option value="placement">تسكين المدارس</option>
                <option value="index">فهرس العمالة</option>
              </select>
            </label>
            {viewMode === 'placement' && <button type="button" onClick={exportSummary} disabled={!filtered.length} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50">تصدير Excel</button>}
          </div>
        </div>
        {data.isLoading ? <p role="status">جارٍ تحميل السجلات…</p> : viewMode === 'placement' ? (
          filtered.length === 0 ? <p className="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">لا توجد مدارس مؤهلة أو سجلات مطابقة.</p> : <div className="grid min-w-0 gap-3">
            <div className="table-scroll cleaner-placement-table-scroll" role="region" aria-label="جدول تسكين عمال النظافة" tabIndex={0}>
              <table className="cleaner-placement-table cleaner-placement-compact-table cleaner-directory-table">
                <thead><tr>
                  <th scope="col">الرقم الوزاري</th>
                  <th scope="col">اسم المدرسة</th>
                  <th scope="col">حجم المدرسة</th>
                  <th scope="col">عدد العمالة المطلوب</th>
                  <th scope="col">عدد العمالة المسكنة</th>
                </tr></thead>
                <tbody>{pagedSchools.rows.map(({ school, staffing, exception, correctedSize, correctedBy, correctedAt, sheetDeclaredSize }) => {
                  const balance = staffing.requiredCleaners === null
                    ? { label: 'الاحتياج غير محدد', style: 'bg-slate-100 text-slate-700' }
                    : staffing.shortage > 0
                      ? { label: `عجز ${formatNumber(staffing.shortage)}`, style: 'bg-rose-50 text-rose-800' }
                      : staffing.surplus > 0
                        ? { label: `فائض ${formatNumber(staffing.surplus)}`, style: 'bg-amber-50 text-amber-900' }
                        : { label: 'مكتمل', style: 'bg-emerald-50 text-emerald-800' };
                  return <tr key={school.id}>
                    <td data-label="الرقم الوزاري"><span dir="ltr">{school.ministry_number}</span></td>
                    <td data-label="اسم المدرسة" className="cleaner-placement-school-name">
                      <span className="font-semibold">{school.school_name}</span>
                      {staffing.sizeDiffersFromClassCount && <span className="mt-1 block w-fit rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-900">الحجم يختلف عن عدد الفصول</span>}
                      {(canCorrectSchoolSize || canManageStaffingRules) && <details className="mt-2">
                        <summary className="cursor-pointer text-xs font-semibold text-brand-800">إعدادات المدرسة</summary>
                        {canCorrectSchoolSize && <div className="mt-2 flex flex-wrap items-end gap-2">
                          <label className="grid gap-1 text-xs font-semibold text-slate-600">تصحيح الحجم
                            <select value={correctedSizes[school.id] ?? correctedSize ?? ''} onChange={(event) => setCorrectedSizes((current) => ({
                              ...current,
                              [school.id]: normalizeSchoolSize(event.target.value) ?? '',
                            }))} className="rounded-lg border border-slate-300 px-2 py-1 text-xs">
                              <option value="">دون تصحيح يدوي</option>
                              {SCHOOL_SIZES.map((size) => <option key={size} value={size}>{SCHOOL_SIZE_LABELS[size]}</option>)}
                            </select>
                          </label>
                          <button type="button" onClick={() => saveCorrection.mutate({
                            schoolId: school.id,
                            correctedSize: correctedSizes[school.id] === undefined ? correctedSize : correctedSizes[school.id] || null,
                          })} disabled={saveCorrection.isPending} className="rounded border border-amber-300 px-2 py-1 text-xs text-amber-900 disabled:opacity-50">حفظ الحجم</button>
                          {correctedSize && <button type="button" onClick={() => requestCorrectionRemoval(school.id)} disabled={saveCorrection.isPending} className="rounded border border-rose-300 px-2 py-1 text-xs text-rose-800 disabled:opacity-50">إلغاء التصحيح</button>}
                        </div>}
                        {canManageStaffingRules && staffing.requiredCleaners !== null && <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
                          <input aria-label="العدد المطلوب بعد الاستثناء" type="number" min="0" value={exceptions[school.id]?.requiredCleaners ?? String(exception?.requiredCleaners ?? staffing.requiredCleaners)} onChange={(event) => setExceptions((current) => ({ ...current, [school.id]: { requiredCleaners: event.target.value, reason: current[school.id]?.reason ?? exception?.reason ?? '' } }))} className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                          <input aria-label="سبب الاستثناء" value={exceptions[school.id]?.reason ?? exception?.reason ?? ''} onChange={(event) => setExceptions((current) => ({ ...current, [school.id]: { requiredCleaners: current[school.id]?.requiredCleaners ?? String(exception?.requiredCleaners ?? staffing.requiredCleaners), reason: event.target.value } }))} placeholder="سبب الاستثناء" className="rounded-lg border border-slate-300 px-2 py-1 text-sm" />
                          <button type="button" onClick={() => saveException.mutate({ schoolId: school.id, required: exceptions[school.id]?.requiredCleaners ?? String(exception?.requiredCleaners ?? staffing.requiredCleaners), reason: exceptions[school.id]?.reason ?? exception?.reason ?? '' })} disabled={saveException.isPending} className="rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:opacity-50">حفظ الاستثناء</button>
                        </div>}
                      </details>}
                    </td>
                    <td data-label="حجم المدرسة">
                      {sizeLabel(staffing.size)}
                      <SchoolSizeCorrectionBadge sheetSize={sheetDeclaredSize} correctedSize={correctedSize} updatedByName={correctedBy} updatedAt={correctedAt} formatDateTime={formatDateTime} />
                    </td>
                    <td data-label="عدد العمالة المطلوب">{formatNumber(staffing.requiredCleaners ?? '—')}</td>
                    <td data-label="عدد العمالة المسكنة">
                      <button type="button" onClick={() => setOpenSchoolId(school.id)} className="inline-flex min-w-12 items-center justify-center rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 font-bold text-brand-900 hover:bg-brand-100" aria-label={`عرض العمالة المسكنة في ${school.school_name}`}>
                        {formatNumber(staffing.assignedCleaners)}
                      </button>
                      <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${balance.style}`}>{balance.label}</span>
                    </td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <TablePagination label="جدول تسكين عمال النظافة" totalRows={filtered.length} pageSize={TABLE_PAGE_SIZE} currentPage={pagedSchools.currentPage} pageCount={pagedSchools.pageCount} onPageChange={setTablePage} formatNumber={formatNumber} />
          </div>
        ) : employeeDirectory.length === 0 ? <p className="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">لا توجد عمالة مطابقة للبحث.</p> : <div className="grid min-w-0 gap-3">
          <div className="table-scroll cleaner-placement-table-scroll" role="region" aria-label="فهرس عمالة النظافة" tabIndex={0}>
            <table className="cleaner-placement-table cleaner-directory-table cleaner-employee-index-table">
              <thead><tr><th scope="col">اسم العامل</th><th scope="col">رقم الإقامة</th><th scope="col">اسم المدرسة المسندة</th><th scope="col">الرقم الوزاري</th></tr></thead>
              <tbody>{pagedDirectory.rows.map(({ employee, school }) => <tr key={employee.id}>
                <td data-label="اسم العامل"><button type="button" onClick={() => setSelectedEmployeeId(employee.id)} className="font-bold text-brand-800 underline decoration-brand-300 underline-offset-2">{employee.full_name}</button></td>
                <td data-label="رقم الإقامة">
                  <span dir="ltr">{revealed[employee.id] ?? '••••••'}</span>
                  {canRevealResidence && <button type="button" onClick={() => void revealResidence(employee.id)} aria-label={revealed[employee.id] ? `إخفاء إقامة ${employee.full_name}` : `إظهار إقامة ${employee.full_name}`} className="ms-2 rounded p-1 text-brand-700">{revealed[employee.id] ? <EyeOff size={15} /> : <Eye size={15} />}</button>}
                </td>
                <td data-label="اسم المدرسة المسندة">{school?.school_name ?? 'غير مسند'}</td>
                <td data-label="الرقم الوزاري"><span dir="ltr">{school?.ministry_number ?? '—'}</span></td>
              </tr>)}</tbody>
            </table>
          </div>
          <TablePagination label="فهرس عمالة النظافة" totalRows={employeeDirectory.length} pageSize={TABLE_PAGE_SIZE} currentPage={pagedDirectory.currentPage} pageCount={pagedDirectory.pageCount} onPageChange={setTablePage} formatNumber={formatNumber} />
        </div>}
        {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
      </section>
      {openSchool && <div className="cleaner-modal-backdrop" role="presentation" onClick={(event) => {
        if (event.target === event.currentTarget) setOpenSchoolId(null);
      }}>
        <section className="cleaner-modal card" role="dialog" aria-modal="true" aria-labelledby="cleaner-assignment-title">
          <header className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div><h3 id="cleaner-assignment-title" className="text-lg font-bold text-brand-900">{openSchool.school.school_name}</h3><p className="mt-1 text-sm text-slate-500">العمالة المسكنة · الرقم الوزاري {openSchool.school.ministry_number}</p></div>
            <button type="button" onClick={() => setOpenSchoolId(null)} aria-label="إغلاق البطاقة" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={20} /></button>
          </header>
          <div className="grid max-h-[50vh] gap-2 overflow-y-auto py-3">
            {deleteAssignment.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذر حذف العامل: {deleteAssignment.error.message}</p>}
            {openSchoolAssignments.length === 0 ? <p className="rounded-lg bg-slate-50 p-4 text-center text-sm text-slate-500">لا يوجد عمال مسكنون في هذه المدرسة.</p> : openSchoolAssignments.map((assignment) => <div key={assignment.id} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3">
              <div className="min-w-0 flex-1"><p className="truncate font-semibold">{assignment.employee?.full_name ?? assignment.employee_id}</p><p className="mt-1 text-xs text-slate-500">رقم الإقامة: <span dir="ltr">{revealed[assignment.employee_id] ?? (canRevealResidence ? 'جارٍ التحميل…' : '••••••')}</span></p></div>
              {canRevealResidence && <button type="button" onClick={() => void revealResidence(assignment.employee_id)} aria-label="إظهار أو إخفاء رقم الإقامة" className="rounded p-2 text-brand-700">{revealed[assignment.employee_id] ? <EyeOff size={16} /> : <Eye size={16} />}</button>}
              {canManage && <button type="button" onClick={() => deleteAssignment.mutate(assignment.id)} disabled={deleteAssignment.isPending} aria-label={`حذف ${assignment.employee?.full_name ?? 'العامل'}`} className="rounded p-2 text-rose-700 disabled:opacity-50"><Trash2 size={16} /></button>}
            </div>)}
          </div>
          {canManage && <form className="grid gap-3 border-t border-slate-100 pt-4" onSubmit={(event) => {
            event.preventDefault();
            persistAssignment.mutate({ schoolId: openSchool.school.id, ...newCleaner });
          }}>
            <h4 className="font-bold">إضافة عامل مباشرة</h4>
            {persistAssignment.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذرت إضافة العامل: {persistAssignment.error.message}</p>}
            {persistAssignment.isSuccess && <p role="status" className="text-sm text-emerald-800">تمت إضافة العامل وتسكينه.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm font-semibold">اسم العامل<input required minLength={2} maxLength={120} value={newCleaner.fullName} onChange={(event) => setNewCleaner((current) => ({ ...current, fullName: event.target.value }))} className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
              <label className="grid gap-1 text-sm font-semibold">رقم الإقامة<input required maxLength={30} inputMode="numeric" value={newCleaner.residenceNo} onChange={(event) => setNewCleaner((current) => ({ ...current, residenceNo: event.target.value }))} className="min-w-0 rounded-lg border border-slate-300 px-3 py-2 font-normal" /></label>
            </div>
            <button type="submit" disabled={persistAssignment.isPending} className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-800 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Plus size={16} />{persistAssignment.isPending ? 'جارٍ الإضافة…' : 'إضافة العامل وتسـكينه'}</button>
          </form>}
        </section>
      </div>}
      {selectedEmployee && <div className="cleaner-modal-backdrop" role="presentation" onClick={(event) => {
        if (event.target === event.currentTarget) setSelectedEmployeeId(null);
      }}>
        <section className="cleaner-modal card" role="dialog" aria-modal="true" aria-labelledby="cleaner-profile-title">
          <header className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
            <div><p className="text-xs font-semibold text-brand-700">البطاقة التعريفية</p><h3 id="cleaner-profile-title" className="mt-1 text-lg font-bold text-brand-900">{selectedEmployee.full_name}</h3></div>
            <button type="button" onClick={() => setSelectedEmployeeId(null)} aria-label="إغلاق البطاقة" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={20} /></button>
          </header>
          <div className="grid gap-4 py-4 sm:grid-cols-2">
            <p className="text-sm"><span className="block text-xs text-slate-500">رقم الإقامة</span><span dir="ltr">{revealed[selectedEmployee.id] ?? '••••••'}</span>
              {canRevealResidence && <button type="button" onClick={() => void revealResidence(selectedEmployee.id)} aria-label="إظهار أو إخفاء رقم الإقامة" className="ms-2 rounded p-1 text-brand-700">{revealed[selectedEmployee.id] ? <EyeOff size={15} /> : <Eye size={15} />}</button>}
            </p>
            <p className="text-sm"><span className="block text-xs text-slate-500">المدرسة المسندة</span>{selectedEmployeeSchool?.school_name ?? 'غير مسند'}</p>
            <p className="text-sm"><span className="block text-xs text-slate-500">الرقم الوزاري</span><span dir="ltr">{selectedEmployeeSchool?.ministry_number ?? '—'}</span></p>
            <p className="text-sm"><span className="block text-xs text-slate-500">حجم المدرسة</span>{selectedEmployeeSchool ? sizeLabel(normalizeSchoolSize(selectedEmployeeSchool.size_source)) : '—'}</p>
            {selectedEmployeeSchool && <p className="text-sm"><span className="block text-xs text-slate-500">الحي</span>{String(selectedEmployeeSchool.source_fields['الحي'] ?? 'غير محدد')}</p>}
          </div>
          {canViewIdImage && <div className="grid gap-3 border-t border-slate-100 pt-4">
            {selectedEmployee.identity_card_path
              ? <button type="button" onClick={() => void openIdentityCard()} className="inline-flex items-center justify-center gap-2 rounded-lg border border-brand-200 px-3 py-2 text-sm font-semibold text-brand-800"><Eye size={16} />عرض صورة الهوية</button>
              : <p className="text-sm text-slate-500">لا توجد صورة هوية مضافة.</p>}
            {showIdentityCard && identityCardUrl && <img src={identityCardUrl} alt={`صورة هوية ${selectedEmployee.full_name}`} className="max-h-72 w-full rounded-xl border border-slate-200 object-contain" />}
            {canManageEmployeeProfile && <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"><ImagePlus size={16} />{identityCardFile?.name ?? 'إضافة صورة الهوية'}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => setIdentityCardFile(event.target.files?.[0] ?? null)} /></label>
              {identityCardFile && <button type="button" onClick={() => void saveIdentityCard()} disabled={uploadingIdentityCard} className="rounded-lg bg-brand-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{uploadingIdentityCard ? 'جارٍ الحفظ…' : 'حفظ الصورة'}</button>}
            </div>}
            {identityCardError && <p role="alert" className="text-sm text-rose-700">{identityCardError}</p>}
          </div>}
        </section>
      </div>}
      {viewMode === 'placement' && <section className="grid items-start gap-4 lg:grid-cols-2">
        <TotalsTable title="الملخص حسب حجم المدرسة" rows={groupedBySize} formatNumber={formatNumber} />
        <TotalsTable title="الملخص حسب الحي" rows={groupedByNeighborhood} formatNumber={formatNumber} />
      </section>}
      {canManageEmployeeProfile && canRevealResidence && <details className="card min-w-0 overflow-hidden">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-5 py-4 font-bold text-brand-900">
          <span>تحليل جودة أرقام الإقامة والوثائق لعمال النظافة</span>
          {cleanerResidenceQuality.data && <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-800">
            {formatNumber(cleanerResidenceQuality.data.totalEmployees)} عامل
          </span>}
        </summary>
        <div className="grid min-w-0 gap-4 border-t border-slate-100 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm leading-6 text-slate-600">ملخص سلامة أرقام الإقامة، الأرقام غير المسجلة أو غير القياسية، والأرقام المشتركة بين العمال.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void cleanerResidenceQuality.refetch()} disabled={cleanerResidenceQuality.isFetching} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">
                <RefreshCw size={15} className={cleanerResidenceQuality.isFetching ? 'animate-spin' : ''} />
                {cleanerResidenceQuality.isFetching ? 'جارٍ التحديث…' : 'تحديث'}
              </button>
              <button type="button" onClick={() => void exportCleanerResidenceQuality()} disabled={!cleanerResidenceQuality.data} className="rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:opacity-50">تصدير Excel</button>
            </div>
          </div>
          {cleanerResidenceQuality.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذر تحميل بيانات الجودة: {cleanerResidenceQuality.error.message}</p>}
          {cleanerResidenceQuality.isLoading ? <p role="status">جارٍ فحص أرقام إقامة عمال النظافة…</p> : cleanerResidenceQuality.data && <>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Metric label="إجمالي عمال النظافة" value={cleanerResidenceQuality.data.totalEmployees} formatNumber={formatNumber} />
              <Metric label="نسبة السجلات السليمة" value={cleanerQualityRate} formatNumber={(value) => `${formatNumber(value)}٪`} />
              <Metric label="أرقام تحتاج مراجعة" value={cleanerQualityIssues.length} formatNumber={formatNumber} />
              <Metric label="مجموعات الأرقام المشتركة" value={cleanerSharedResidenceRecords.length} formatNumber={formatNumber} />
            </div>
            {cleanerQualityIssues.length > 0 && <details className="rounded-xl border border-amber-200">
              <summary className="cursor-pointer rounded-xl bg-amber-50 px-4 py-3 text-sm font-bold text-amber-950">
                تفاصيل الأرقام التي تحتاج مراجعة · {formatNumber(cleanerQualityIssues.length)}
              </summary>
              <div className="grid min-w-0 gap-3 p-3">
                <div className="table-scroll cleaner-placement-table-scroll" role="region" aria-label="أرقام إقامة عمال النظافة التي تحتاج مراجعة" tabIndex={0}>
                  <table className="cleaner-placement-table cleaner-quality-table">
                    <thead><tr><th scope="col">التنبيه</th><th scope="col">اسم العامل</th><th scope="col">الرقم الوظيفي</th><th scope="col">رقم الإقامة/الوثيقة</th><th scope="col">المدارس المسندة</th></tr></thead>
                    <tbody>{pagedCleanerQualityIssues.rows.map((employee) => <tr key={employee.id}>
                      <td data-label="التنبيه">{employee.issue === 'missing' ? 'غير مسجل' : employee.issue === 'passport-like' ? 'شبيه بجواز سفر' : 'ليس 10 خانات'}</td>
                      <td data-label="اسم العامل">{employee.fullName}</td>
                      <td data-label="الرقم الوظيفي">{employee.employeeNumber ?? '—'}</td>
                      <td data-label="رقم الإقامة/الوثيقة"><span dir="ltr" className="font-mono">{employee.residenceNumber ?? '—'}</span></td>
                      <td data-label="المدارس المسندة">{employee.schools.map(({ name }) => name).join('، ') || '—'}</td>
                    </tr>)}</tbody>
                  </table>
                </div>
                <TablePagination label="تفاصيل أرقام الإقامة التي تحتاج مراجعة" totalRows={cleanerQualityIssues.length} pageSize={TABLE_PAGE_SIZE} currentPage={pagedCleanerQualityIssues.currentPage} pageCount={pagedCleanerQualityIssues.pageCount} onPageChange={setQualityIssuePage} formatNumber={formatNumber} />
              </div>
            </details>}
            {cleanerSharedResidenceRecords.length > 0 && <details className="rounded-xl border border-rose-200">
              <summary className="cursor-pointer rounded-xl bg-rose-50 px-4 py-3 text-sm font-bold text-rose-950">
                تفاصيل الأرقام المشتركة بين العمال · {formatNumber(cleanerSharedResidenceRecords.length)}
              </summary>
              <div className="grid min-w-0 gap-3 p-3">
                <div className="table-scroll cleaner-placement-table-scroll" role="region" aria-label="أرقام الإقامة المشتركة لعمال النظافة" tabIndex={0}>
                  <table className="cleaner-placement-table cleaner-quality-shared-table">
                    <thead><tr><th scope="col">رقم الإقامة/الوثيقة</th><th scope="col">العمال والمدارس المسندة</th></tr></thead>
                    <tbody>{pagedCleanerSharedRecords.rows.map(({ residenceNumber, employees }) => <tr key={residenceNumber}>
                      <td data-label="رقم الإقامة/الوثيقة"><span dir="ltr" className="font-mono">{residenceNumber}</span></td>
                      <td data-label="العمال والمدارس المسندة">{employees.map((employee) => `${employee.fullName} (${employee.schools.map(({ name }) => name).join('، ') || 'دون مدرسة مسندة'})`).join('؛ ')}</td>
                    </tr>)}</tbody>
                  </table>
                </div>
                <TablePagination label="تفاصيل أرقام الإقامة المشتركة" totalRows={cleanerSharedResidenceRecords.length} pageSize={TABLE_PAGE_SIZE} currentPage={pagedCleanerSharedRecords.currentPage} pageCount={pagedCleanerSharedRecords.pageCount} onPageChange={setQualitySharedPage} formatNumber={formatNumber} />
              </div>
            </details>}
            {!cleanerQualityIssues.length && !cleanerSharedResidenceRecords.length && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">لا توجد مشكلات في أرقام إقامة عمال النظافة أو وثائقهم.</p>}
          </>}
        </div>
      </details>}
    </div>
  );
}

function sizeLabel(size: StaffingResult['size']): string {
  return size ? SCHOOL_SIZE_LABELS[size] : 'غير محدد';
}

function groupTotal(rows: SchoolSummary[], key: (row: SchoolSummary) => string) {
  const groups = new Map<string, { schools: number; required: number; assigned: number; shortage: number; surplus: number }>();
  for (const row of rows) {
    const label = key(row);
    const current = groups.get(label) ?? { schools: 0, required: 0, assigned: 0, shortage: 0, surplus: 0 };
    current.schools += 1;
    current.required += row.staffing.requiredCleaners ?? 0;
    current.assigned += row.staffing.assignedCleaners;
    current.shortage += row.staffing.shortage;
    current.surplus += row.staffing.surplus;
    groups.set(label, current);
  }
  return [...groups.entries()].map(([label, values]) => ({ label, ...values }));
}

function Metric({ label, value, formatNumber }: { label: string; value: number; formatNumber: (value: string | number) => string }) {
  return <article className="card p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-brand-900">{formatNumber(value)}</p></article>;
}

function TotalsTable({ title, rows, formatNumber }: { title: string; rows: ReturnType<typeof groupTotal>; formatNumber: (value: string | number) => string }) {
  return <section className="card grid min-w-0 content-start self-start gap-3 p-4">
    <h3 className="font-bold">{title}</h3>
    <div className="cleaner-summary-table-scroll" role="region" aria-label={title}>
      <table className="cleaner-placement-table cleaner-summary-table">
        <thead><tr>
          <th scope="col">التصنيف</th><th scope="col">المدارس</th><th scope="col">مطلوب</th>
          <th scope="col">مسند</th><th scope="col">عجز</th><th scope="col">فائض</th>
        </tr></thead>
        <tbody>{rows.map((row) => <tr key={row.label}>
          <td data-label="التصنيف">{row.label}</td>
          <td data-label="المدارس">{formatNumber(row.schools)}</td>
          <td data-label="مطلوب">{formatNumber(row.required)}</td>
          <td data-label="مسند">{formatNumber(row.assigned)}</td>
          <td data-label="عجز">{formatNumber(row.shortage)}</td>
          <td data-label="فائض">{formatNumber(row.surplus)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
