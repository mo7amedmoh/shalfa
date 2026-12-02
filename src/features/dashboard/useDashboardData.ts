import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { dashboardAccessForPermissions } from '../../domain/dashboardAccess';
import { dashboardWorkforceSummarySchema, type DashboardWorkforceSummary } from '../../domain/dashboardWorkforceSummary';
import { usePermissions } from '../../app/permissionContext';
import { cleanerShortageSchools, countDashboardActions, eligibleSchoolsMissingClassCount, schoolsWithSizeClassDifference, staffingRowsForEligibleSchools, summarizeDashboardServices, summarizeSupervisorCompliance, summarizeWorkforce, type DashboardCleanerShortageSchool, type DashboardStaffingRow, type WorkforceSummary } from '../../domain/dashboard';
import { DEFAULT_STAFFING_RULES, mergeStaffingRules, SCHOOL_SIZES } from '../../domain/staffing';
import { formatDashboardActivity } from '../../domain/dashboardActivity';
import { summarizeDeliverables } from '../../domain/deliverables';
import { KPI_WORK_ORDER } from '../../domain/kpi/config';
import { ratingBand } from '../../domain/kpi/scoring';
import { eligibleSchoolIds } from '../../domain/planEligibility';
import { lateVisitRows, summarizeDashboardVerdict, type ReportPlanMetricRow } from '../../domain/planReport';
import type { PlanEligibilityConfig } from '../../domain/planEligibility';
import type { PlanType } from '../../domain/types';
import type { UserProfile } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import { fetchAllPages } from '../../lib/supabase';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { loadCurrentSchoolSupervisors, loadSheetSupervisorFallback } from '../../lib/schoolSupervisors';
import { excludeIneligibleSupervisor, resolvePlanSupervisor } from '../../domain/schoolSupervisors';
import { isSupervisorEligibleEmployee } from '../../domain/workforce';
import { planSectionStatusKey, type PlanSection } from '../../domain/planSections';
import { loadActivePlanIds } from '../../lib/activePlanIds';
import { usePlanSections } from '../../lib/usePlanSections';

const planTypeSchema = z.enum(['maintenance', 'cleaning', 'security_safety', 'elevators']);
const planHeaderSchema = z.object({
  id: z.string().uuid(),
  plan_type: planTypeSchema,
  late_by_planned_date: z.boolean(),
});
const planRowSchema = z.object({
  id: z.string().uuid(),
  plan_id: z.string().uuid(),
  school_id: z.string().uuid(),
  school: z.object({ id: z.string().uuid(), name: z.string(), source_fields: z.record(z.string(), z.unknown()) }).nullable(),
  planned_date: z.string(),
  visited: z.boolean(),
  visited_at: z.string().nullable(),
  report_done: z.boolean(),
  report_completed_at: z.string().nullable(),
  supervisor_id: z.string().uuid().nullable(),
  supervisor_name: z.string().nullable(),
});
const sourceSchoolSchema = z.object({
  id: z.string().uuid(),
  school_name: z.string(),
  ministry_number: z.string().nullable(),
  source_fields: z.record(z.string(), z.unknown()),
  size_source: z.enum(SCHOOL_SIZES).nullable(),
});
const assignmentSchema = z.object({ school_id: z.string().uuid() });
const dashboardEmployeeSchema = z.object({
  id: z.string().uuid(),
  full_name: z.string(),
  category: z.string(),
  job_title: z.string().nullable(),
});
const gatekeeperNameSchema = z.object({ full_name: z.string() });
const dashboardSchoolSchema = z.object({ id: z.string().uuid(), name: z.string() });
const currentSupervisorCoverageSchema = z.array(dashboardSchoolSchema);
const gatekeeperSchema = z.object({ school_id: z.string().uuid() });
const sizeCorrectionSchema = z.object({ school_id: z.string().uuid(), corrected_size: z.enum(SCHOOL_SIZES) });
const exceptionSchemaRow = z.object({ school_id: z.string().uuid(), required_count: z.number().int(), reason: z.string() });
const eligibilitySchema = z.object({
  buildingTypeHeader: z.string(),
  independentBuildingValues: z.array(z.string()),
  primarySharedValues: z.array(z.string()),
  elevatorContractorHeader: z.string(),
  noElevatorValues: z.array(z.string()),
  classCountHeader: z.string().default('عدد الفصول'),
  schoolSizeHeader: z.string().default(''),
});
const staffingRulesSchema = z.object({
  small: z.number().int().min(0),
  small_plus: z.number().int().min(0),
  medium: z.number().int().min(0),
  medium_plus: z.number().int().min(0),
  large: z.number().int().min(0),
  large_plus: z.number().int().min(0),
  large_plus_plus: z.number().int().min(0),
});
const exceptionSchema = z.object({ requiredCleaners: z.number().int().min(0), reason: z.string().trim().min(1) });
const dashboardPermissionKeys = [
  'plans.view',
  'plans.record_visit_report',
  'plans.create_delete',
  'plans.edit_rows',
  'workforce.view',
  'workforce.assign_cleaners',
  'schools.sync',
  'rewards.distribute',
  'kpi.edit',
  'deliverables.edit',
  'settings.view',
] as const;
const syncSchema = z.object({ synced_at: z.string().nullable() });
const deliverableSchema = z.object({
  due_basis: z.string().nullable(),
  duration_days: z.number().int().nullable(),
  due_date: z.string().nullable(),
  status: z.enum(['not_delivered', 'delivered_pending', 'approved']),
});
const deliverableSettingsSchema = z.object({
  contract_signing_date: z.string(),
  site_handover_date: z.string(),
  award_letter_date: z.string().nullable(),
});
const kpiSchema = z.object({ id: z.string().uuid(), status: z.enum(['draft', 'submitted', 'approved']) });
const kpiTotalsSchema = z.object({
  month: z.string(),
  status: z.enum(['draft', 'submitted', 'approved']),
  contract_month: z.number().int().nullable(),
  total_score: z.number().nullable(),
  payable_factor: z.number().nullable(),
});
const auditEventSchema = z.object({
  id: z.number(),
  action: z.string(),
  entity: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
  created_at: z.string(),
});

type EligibilitySettings = PlanEligibilityConfig & { classCountHeader: string; schoolSizeHeader: string };
type DashboardPlanRow = ReportPlanMetricRow & {
  id: string;
  planId: string;
  lateByPlannedDate: boolean;
  schoolName: string;
  supervisorId: string | null;
  supervisorName: string | null;
};
type DashboardDeliverable = {
  dueBasis: string | null;
  durationDays: number | null;
  dueDateOverride: string | null;
  status: 'not_delivered' | 'delivered_pending' | 'approved';
};
type StaffingData = {
  rows: DashboardStaffingRow[];
  configured: boolean;
  workforce: (WorkforceSummary & {
    missingClassCountSchools: Array<{ id: string; name: string }>;
    cleanerShortageSchools: DashboardCleanerShortageSchool[];
    sizeMismatchSchools: Array<{ id: string; name: string }>;
  }) | null;
};
type SupervisorCoverage = {
  maintenanceMissing: Array<{ id: string; name: string }>;
  cleaningMissing: Array<{ id: string; name: string }>;
};
type DeliverablesData = {
  items: DashboardDeliverable[];
  dates: { contractSigningDate: string | null; siteHandoverDate: string | null; awardLetterDate: string | null };
};
type DashboardKpi = {
  month: string;
  status: 'draft' | 'submitted' | 'approved';
  contractMonth: number | null;
  scorePercent: number | null;
  rating: ReturnType<typeof ratingBand> | null;
  payablePercent: number | null;
};
type DashboardActivity = { id: number; at: string; message: string };
export type DashboardFilter = { month: string; supervisorId: string; serviceType: PlanType | 'all' };
export type DashboardDataOptions = { workforceSummaryEnabled?: boolean };

const EMPTY_PLAN_ROWS: DashboardPlanRow[] = [];

function localDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function asOfForMonth(month: string): string {
  const today = localDate();
  if (month === today.slice(0, 7)) return today;
  const firstDay = new Date(`${month}-01T00:00:00Z`);
  const endOfMonth = new Date(Date.UTC(firstDay.getUTCFullYear(), firstDay.getUTCMonth() + 1, 0));
  const selectedEnd = endOfMonth.toISOString().slice(0, 10);
  return selectedEnd < today ? selectedEnd : new Date(firstDay.getTime() - 86_400_000).toISOString().slice(0, 10);
}

function previousMonth(month: string): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}

async function loadPlanRows(month: string, sections: readonly PlanSection[]): Promise<DashboardPlanRow[]> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const activePlanIds = await loadActivePlanIds('monthly_plans', sections);
  if (!activePlanIds.length) return [];
  const { data: plansData, error } = await supabase.from('monthly_plans')
    .select('id,plan_type,late_by_planned_date')
    .in('id', activePlanIds)
    .eq('month', `${month}-01`)
    .eq('is_active', true);
  if (error) throw error;
  const plans = z.array(planHeaderSchema).parse(plansData);
  if (!plans.length) return [];
  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  const rawRows = await fetchAllPages((from, to) => supabase!.from('monthly_plan_rows')
    .select('id,plan_id,school_id,school:schools(id,name,source_fields:extra),planned_date,visited,visited_at:visited_date,report_done,report_completed_at:report_done_date,supervisor_id,supervisor_name')
    .in('plan_id', plans.map((plan) => plan.id))
    .order('id')
    .range(from, to));
  const rows = z.array(planRowSchema).parse(rawRows).map((row) => ({
    plan: planById.get(row.plan_id)!,
    row,
  }));
  const schoolIds = [...new Set(rows.map(({ row }) => row.school_id))];
  const [currentSupervisors, useSheetFallback, gatekeeperRows] = await Promise.all([
    loadCurrentSchoolSupervisors(schoolIds),
    loadSheetSupervisorFallback(),
    fetchAllPages((from, to) => supabase!.from('gatekeepers').select('full_name').order('id').range(from, to)),
  ]);
  const currentBySchool = new Map(currentSupervisors.map((assignment) => [assignment.school_id, assignment]));
  const supervisorIds = [...new Set([
    ...rows.flatMap(({ row }) => row.supervisor_id ? [row.supervisor_id] : []),
    ...currentSupervisors.flatMap((assignment) => [
      assignment.maintenance_supervisor_id,
      assignment.cleaning_supervisor_id,
    ].filter((id): id is string => Boolean(id))),
  ])];
  const employeesResult = supervisorIds.length
    ? await supabase.from('employees').select('id,full_name,category,job_title').in('id', supervisorIds)
    : { data: [], error: null };
  if (employeesResult.error) throw employeesResult.error;
  const employees = z.array(dashboardEmployeeSchema).parse(employeesResult.data);
  const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
  const excludedSupervisorNames = [
    ...z.array(gatekeeperNameSchema).parse(gatekeeperRows).map(({ full_name }) => full_name),
    ...employees.filter((employee) => !isSupervisorEligibleEmployee({
      category: employee.category,
      jobTitle: employee.job_title,
    })).map(({ full_name }) => full_name),
  ];
  return rows.map(({ plan, row }) => {
    const resolvedSupervisor = resolvePlanSupervisor({
      planType: plan.plan_type,
      supervisorId: row.supervisor_id,
      supervisorName: row.supervisor_id ? employeeById.get(row.supervisor_id)?.full_name ?? row.supervisor_name : row.supervisor_name,
      current: currentBySchool.get(row.school_id),
      schoolSourceFields: row.school?.source_fields,
      useSheetFallback,
    });
    const supervisor = excludeIneligibleSupervisor(resolvedSupervisor, {
      employeeById,
      excludedSupervisorNames,
    });
    return {
      id: row.id,
      planId: plan.id,
      lateByPlannedDate: plan.late_by_planned_date,
      schoolName: row.school?.name ?? 'مدرسة غير معروفة',
      month,
      planType: plan.plan_type,
      plannedDate: row.planned_date,
      visited: row.visited,
      visitedDate: row.visited_at,
      reportDone: row.report_done,
      reportCompletedDate: row.report_completed_at,
      supervisorId: supervisor.supervisorId,
      supervisorName: supervisor.supervisorName,
    };
  });
}

async function loadSupervisorCoverage(): Promise<SupervisorCoverage> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [schoolsResult, currentSupervisors] = await Promise.all([
    supabase.from('schools').select('id,name').order('name'),
    loadCurrentSchoolSupervisors(),
  ]);
  if (schoolsResult.error) throw schoolsResult.error;
  const schools = currentSupervisorCoverageSchema.parse(schoolsResult.data);
  const assignments = new Map(currentSupervisors.map((assignment) => [assignment.school_id, assignment]));
  return {
    maintenanceMissing: schools.filter((school) => !assignments.get(school.id)?.maintenance_supervisor_id),
    cleaningMissing: schools.filter((school) => !assignments.get(school.id)?.cleaning_supervisor_id),
  };
}

async function loadWorkforceSummary(): Promise<DashboardWorkforceSummary> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const { data, error } = await supabase.rpc('workforce_summary');
  if (error) throw error;
  return dashboardWorkforceSummarySchema.parse(data);
}

async function loadStaffingData(): Promise<StaffingData> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [schoolsResult, assignmentsResult, overridesResult, exceptionsResult, configResult, gatekeepersResult, staffingRulesResult] = await Promise.all([
    supabase.from('schools').select(APP_SCHEMA_SELECT.schoolsDashboard),
    supabase.from('cleaner_assignments').select(APP_SCHEMA_SELECT.cleanerAssignmentSchool),
    supabase.from('school_size_corrections').select(APP_SCHEMA_SELECT.schoolSizeCorrection),
    supabase.from('staffing_exceptions').select(APP_SCHEMA_SELECT.staffingException),
    supabase.from('app_config').select(APP_SCHEMA_SELECT.appConfigValue).eq('key', 'plan_eligibility').maybeSingle(),
    supabase.from('gatekeepers').select(APP_SCHEMA_SELECT.gatekeeperDashboard),
    supabase.from('app_config').select(APP_SCHEMA_SELECT.appConfigValue).eq('key', 'staffing_rules').maybeSingle(),
  ]);
  for (const result of [schoolsResult, assignmentsResult, overridesResult, exceptionsResult, configResult, gatekeepersResult, staffingRulesResult]) {
    if (result.error) throw result.error;
  }
  if (!configResult.data) return { rows: [], configured: false, workforce: null };

  const config = eligibilitySchema.parse(configResult.data.value);
  const assignmentCounts = new Map<string, number>();
  for (const { school_id } of z.array(assignmentSchema).parse(assignmentsResult.data)) {
    assignmentCounts.set(school_id, (assignmentCounts.get(school_id) ?? 0) + 1);
  }
  const overrides = new Map<string, { correctedSize: string | null; exception: z.infer<typeof exceptionSchema> | null }>();
  for (const row of z.array(sizeCorrectionSchema).parse(overridesResult.data)) {
    overrides.set(row.school_id, { correctedSize: row.corrected_size, exception: null });
  }
  for (const row of z.array(exceptionSchemaRow).parse(exceptionsResult.data)) {
    const current = overrides.get(row.school_id) ?? { correctedSize: null, exception: null };
    current.exception = exceptionSchema.parse({ requiredCleaners: row.required_count, reason: row.reason });
    overrides.set(row.school_id, current);
  }
  const schools = z.array(sourceSchoolSchema).parse(schoolsResult.data);
  const dashboardSchools = schools.map((school) => {
    const override = overrides.get(school.id);
    return {
      id: school.id,
      schoolName: school.school_name,
      ministryNumber: school.ministry_number,
      sourceFields: school.source_fields,
      assignedCleaners: assignmentCounts.get(school.id) ?? 0,
      declaredSize: school.size_source
        ?? (config.schoolSizeHeader ? String(school.source_fields[config.schoolSizeHeader] ?? '') : null),
      manualSizeOverride: override?.correctedSize,
      exception: override?.exception,
    };
  });
  const rules = staffingRulesResult.data
    ? mergeStaffingRules(staffingRulesSchema.partial().parse(staffingRulesResult.data.value))
    : DEFAULT_STAFFING_RULES;
  const eligibility: EligibilitySettings & { staffingRules: typeof rules } = { ...config, staffingRules: rules };
  const rows = staffingRowsForEligibleSchools(dashboardSchools, eligibility);
  const eligibleSchools = new Set(eligibleSchoolIds(dashboardSchools, 'maintenance', config));
  const gatekeeperAssignments = new Map<string, number>();
  for (const { school_id } of z.array(gatekeeperSchema).parse(gatekeepersResult.data)) {
    if (eligibleSchools.has(school_id)) {
      gatekeeperAssignments.set(school_id, (gatekeeperAssignments.get(school_id) ?? 0) + 1);
    }
  }
  const gatekeeperAssignmentsBySchool = [...eligibleSchools]
    .map((schoolId) => gatekeeperAssignments.get(schoolId) ?? 0);
  const cleanerShortageSchoolRows = cleanerShortageSchools(dashboardSchools, eligibility);
  const totalShortageSchoolIds = new Set(cleanerShortageSchoolRows.map((school) => school.id));
  for (const schoolId of eligibleSchools) {
    if ((gatekeeperAssignments.get(schoolId) ?? 0) < 1) totalShortageSchoolIds.add(schoolId);
  }
  return {
    rows,
    configured: true,
    workforce: {
      ...summarizeWorkforce(rows, gatekeeperAssignmentsBySchool, totalShortageSchoolIds.size),
      missingClassCountSchools: eligibleSchoolsMissingClassCount(dashboardSchools, eligibility),
      cleanerShortageSchools: cleanerShortageSchoolRows,
      sizeMismatchSchools: schoolsWithSizeClassDifference(dashboardSchools, config.classCountHeader),
    },
  };
}

async function loadLastSchoolSync(): Promise<string | null> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const { data, error } = await supabase.from('schools')
    .select(APP_SCHEMA_SELECT.schoolsSyncTime)
    .not('synced_at', 'is', null)
    .order('synced_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  return z.array(syncSchema).parse(data)[0]?.synced_at ?? null;
}

async function loadDeliverables(): Promise<DeliverablesData> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [deliverablesResult, settingsResult] = await Promise.all([
    supabase.from('deliverables').select(APP_SCHEMA_SELECT.deliverablesSummary),
    supabase.from('app_settings').select(APP_SCHEMA_SELECT.appSettingsDeliverables).eq('id', 1).single(),
  ]);
  if (deliverablesResult.error) throw deliverablesResult.error;
  if (settingsResult.error) throw settingsResult.error;
  const settings = deliverableSettingsSchema.parse(settingsResult.data);
  return {
    items: z.array(deliverableSchema).parse(deliverablesResult.data).map((item) => ({
      dueBasis: item.due_basis,
      durationDays: item.duration_days,
      dueDateOverride: item.due_date,
      status: item.status,
    })),
    dates: {
      contractSigningDate: settings.contract_signing_date,
      siteHandoverDate: settings.site_handover_date,
      awardLetterDate: settings.award_letter_date,
    },
  };
}

async function loadPreviousKpiStatus(month: string): Promise<'draft' | 'submitted' | 'approved' | null> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const priorMonth = previousMonth(month);
  const { data, error } = await supabase.from('kpi_months')
    .select(APP_SCHEMA_SELECT.kpiMonth)
    .eq('month', `${priorMonth}-01`)
    .eq('work_order', KPI_WORK_ORDER)
    .maybeSingle();
  if (error) throw error;
  return data ? kpiSchema.parse(data).status : null;
}

async function loadLatestKpi(month: string): Promise<DashboardKpi | null> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const query = supabase.from('kpi_month_totals')
    .select(APP_SCHEMA_SELECT.kpiDashboardTotals)
    .eq('work_order', KPI_WORK_ORDER);
  const { data: selectedData, error: selectedError } = await query
    .eq('month', `${month}-01`)
    .maybeSingle();
  if (selectedError) throw selectedError;
  let data = selectedData;
  if (!data) {
    const { data: latestData, error: latestError } = await supabase.from('kpi_month_totals')
      .select(APP_SCHEMA_SELECT.kpiDashboardTotals)
      .eq('work_order', KPI_WORK_ORDER)
      .order('month', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latestError) throw latestError;
    data = latestData;
  }
  if (!data) return null;
  const kpi = kpiTotalsSchema.parse(data);
  const scorePercent = kpi.total_score === null ? null : kpi.total_score * 100;
  return {
    month: kpi.month,
    status: kpi.status,
    contractMonth: kpi.contract_month,
    scorePercent,
    rating: scorePercent === null ? null : ratingBand(scorePercent),
    payablePercent: kpi.payable_factor === null ? null : kpi.payable_factor * 100,
  };
}

async function loadRecentActivity(month: string): Promise<DashboardActivity[]> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [year, monthNumber] = month.split('-').map(Number);
  const monthStart = new Date(year, monthNumber - 1, 1);
  const nextMonthStart = new Date(year, monthNumber, 1);
  const { data, error } = await supabase.from('audit_log')
    .select(APP_SCHEMA_SELECT.auditLog)
    .in('action', ['bulk_update_plan_rows', 'sync', 'school_sync', 'schools_sync', 'approve', 'import', 'bulk_import', 'UPDATE'])
    .gte('at', monthStart.toISOString())
    .lt('at', nextMonthStart.toISOString())
    .order('at', { ascending: false })
    .limit(250);
  if (error) throw error;
  return z.array(auditEventSchema).parse(data)
    .flatMap((event) => {
      const message = formatDashboardActivity(event);
      return message ? [{ id: event.id, at: event.created_at, message }] : [];
    })
    .slice(0, 15);
}

export function useDashboardData(
  profile: UserProfile | null,
  filters: DashboardFilter,
  options: DashboardDataOptions = {},
) {
  const permissions = usePermissions(dashboardPermissionKeys);
  const access = dashboardAccessForPermissions(permissions);
  const permissionFingerprint = [...permissions].sort().join(',');
  const month = filters.month;
  const asOf = asOfForMonth(month);
  const planSections = usePlanSections();
  const sections = planSections.data ?? [];
  const sectionStatus = planSectionStatusKey(sections);
  const plans = useQuery({
    queryKey: ['dashboard-plan-rows', profile?.id, permissionFingerprint, month, sectionStatus],
    queryFn: () => {
      if (planSections.error) throw planSections.error;
      return loadPlanRows(month, sections);
    },
    enabled: access.plans && !planSections.isLoading,
    staleTime: 60_000,
  });
  const staffing = useQuery({
    queryKey: ['dashboard-staffing-data', profile?.id, permissionFingerprint],
    queryFn: loadStaffingData,
    enabled: access.staffing,
    staleTime: 60_000,
  });
  const supervisorCoverage = useQuery({
    queryKey: ['dashboard-supervisor-coverage', profile?.id, permissionFingerprint],
    queryFn: loadSupervisorCoverage,
    enabled: permissions.has('workforce.view'),
    staleTime: 60_000,
  });
  const workforceSummary = useQuery({
    queryKey: ['dashboard-workforce-summary', profile?.id, permissionFingerprint],
    queryFn: loadWorkforceSummary,
    enabled: options.workforceSummaryEnabled === true && permissions.has('workforce.view'),
    staleTime: 60_000,
  });
  const syncTime = useQuery({
    queryKey: ['dashboard-school-sync-time', profile?.id],
    queryFn: loadLastSchoolSync,
    enabled: access.syncTime,
    staleTime: 60_000,
  });
  const deliverables = useQuery({
    queryKey: ['dashboard-deliverables', profile?.id, permissionFingerprint],
    queryFn: loadDeliverables,
    enabled: access.deliverables,
    staleTime: 60_000,
  });
  const previousKpi = useQuery({
    queryKey: ['dashboard-previous-kpi-status', profile?.id, permissionFingerprint, month],
    queryFn: () => loadPreviousKpiStatus(month),
    enabled: access.kpi,
    staleTime: 60_000,
  });
  const latestKpi = useQuery({
    queryKey: ['dashboard-latest-kpi', profile?.id, permissionFingerprint, month],
    queryFn: () => loadLatestKpi(month),
    enabled: access.kpi,
    staleTime: 60_000,
  });
  const activity = useQuery({
    queryKey: ['dashboard-recent-activity', profile?.id, permissionFingerprint, month],
    queryFn: () => loadRecentActivity(month),
    enabled: access.activity,
    staleTime: 60_000,
  });

  const allRows = plans.data ?? EMPTY_PLAN_ROWS;
  const deliverableSummary = useMemo(() => deliverables.data
    ? summarizeDeliverables(deliverables.data.items, deliverables.data.dates, asOf)
    : null, [deliverables.data, asOf]);
  const supervisorRows = useMemo(() => allRows.filter((row) => {
    if (!filters.supervisorId) return true;
    if (!filters.supervisorId.startsWith('name:')) return row.supervisorId === filters.supervisorId;
    return !row.supervisorId && `name:${row.supervisorName ?? ''}` === filters.supervisorId;
  }), [allRows, filters.supervisorId]);
  const filteredRows = useMemo(() => supervisorRows.filter((row) =>
    filters.serviceType === 'all' || row.planType === filters.serviceType,
  ), [supervisorRows, filters.serviceType]);
  const compliance = useMemo(() => summarizeSupervisorCompliance(
    filteredRows.filter((row) => row.planType === 'maintenance').map((row) => ({
      supervisorId: row.supervisorId,
      supervisorName: row.supervisorName,
      plannedDate: row.plannedDate,
      visited: row.visited,
      visitedDate: row.visitedDate,
    })),
    asOf,
  ), [filteredRows, asOf]);
  const supervisors = useMemo(() => [...new Map(allRows
    .filter((row) => row.supervisorId || row.supervisorName)
    .map((row) => {
      const id = row.supervisorId ?? `name:${row.supervisorName ?? ''}`;
      return [id, { id, name: row.supervisorName ?? 'مشرف غير محدد' }] as const;
    })).values()].sort((a, b) => a.name.localeCompare(b.name, 'ar')), [allRows]);
  const services = useMemo(() => summarizeDashboardServices(supervisorRows, month, asOf)
    .filter((service) => filters.serviceType === 'all' || service.planType === filters.serviceType),
  [supervisorRows, month, asOf, filters.serviceType]);
  const verdict = useMemo(() => summarizeDashboardVerdict(filteredRows, month, asOf), [filteredRows, month, asOf]);
  const actionTotals = plans.data ? countDashboardActions({
    rows: filteredRows,
    month,
    asOf,
    staffing: staffing.data?.rows ?? [],
    deliverables: deliverables.data?.items ?? [],
    deliverableDates: deliverables.data?.dates ?? {
      contractSigningDate: null,
      siteHandoverDate: null,
      awardLetterDate: null,
    },
    previousKpiStatus: previousKpi.data ?? null,
  }) : null;
  const actionCounts = access.actions && actionTotals ? {
    lateVisits: actionTotals.lateVisits,
    visitedWithoutReport: actionTotals.visitedWithoutReport,
    cleanerShortage: staffing.data?.workforce?.cleaners.shortage,
    deliverablesDueSoon: access.deliverables && deliverables.data ? actionTotals.deliverablesDueSoon : undefined,
    previousKpiNotApproved: access.kpi && previousKpi.data !== undefined ? actionTotals.previousKpiNotApproved : undefined,
  } : null;
  const lateVisits = lateVisitRows(filteredRows, asOf);
  const lateItems = filteredRows
    .filter((row) => lateVisits.has(row) && !row.visited)
    .sort((left, right) => left.plannedDate.localeCompare(right.plannedDate))
    .slice(0, 5);

  return {
    access,
    month,
    asOf,
    allRows: access.plans ? allRows : EMPTY_PLAN_ROWS,
    supervisorRows: access.plans ? supervisorRows : EMPTY_PLAN_ROWS,
    filteredRows: access.plans ? filteredRows : EMPTY_PLAN_ROWS,
    supervisors: access.plans ? supervisors : [],
    services: access.plans ? services : [],
    verdict: access.plans ? verdict : summarizeDashboardVerdict([], month, asOf),
    actionCounts,
    lateVisitCount: actionTotals?.lateVisits ?? 0,
    staffingConfigured: access.staffing && (staffing.data?.configured ?? false),
    lastSchoolSyncAt: access.syncTime ? syncTime.data ?? null : null,
    compliance: access.plans ? compliance : [],
    workforce: access.workforce ? staffing.data?.workforce ?? null : null,
    supervisorCoverage: permissions.has('workforce.view') ? supervisorCoverage.data ?? null : null,
    supervisorCoverageLoading: permissions.has('workforce.view') && supervisorCoverage.isLoading,
    supervisorCoverageError: supervisorCoverage.error,
    workforceSummary: permissions.has('workforce.view') ? workforceSummary.data ?? null : null,
    workforceSummaryLoading: options.workforceSummaryEnabled === true
      && permissions.has('workforce.view')
      && workforceSummary.isLoading,
    workforceSummaryError: workforceSummary.error,
    deliverableSummary: access.deliverables ? deliverableSummary : null,
    latestKpi: access.kpi ? latestKpi.data ?? null : null,
    recentActivity: access.activity ? activity.data ?? [] : [],
    lateItems: access.reportFollowerView ? lateItems : [],
    plansLoading: access.plans && (plans.isLoading || planSections.isLoading),
    plansError: plans.error ?? planSections.error,
    staffingLoading: access.staffing && staffing.isLoading,
    staffingError: staffing.error,
    syncTimeLoading: access.syncTime && syncTime.isLoading,
    syncTimeError: syncTime.error,
    deliverablesLoading: access.deliverables && deliverables.isLoading,
    deliverablesError: deliverables.error,
    kpiLoading: access.kpi && latestKpi.isLoading,
    kpiError: latestKpi.error,
    activityLoading: access.activity && activity.isLoading,
    activityError: activity.error,
    previousKpiLoading: access.kpi && previousKpi.isLoading,
    previousKpiError: previousKpi.error,
  };
}
