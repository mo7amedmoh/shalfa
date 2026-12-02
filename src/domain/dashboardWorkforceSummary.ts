import { z } from 'zod';

const countSchema = z.number().int().nonnegative();

export const dashboardWorkforceSummarySchema = z.object({
  employees: z.object({
    active_total: countSchema,
    active_by_category: z.record(z.string(), countSchema),
    job_title_counts: z.object({
      carpenter: countSchema,
      hvac_technician: countSchema,
      plumber: countSchema,
      electrician: countSchema,
      painter: countSchema,
      tiler: countSchema,
      water_pump_technician: countSchema,
      mechanical_technician: countSchema,
      fire_safety_technician: countSchema,
    }).optional(),
    job_title_counts_are_technicians: z.boolean().optional(),
    cleaner_assignments: countSchema,
  }),
  schools: z.object({
    active_total: countSchema,
    with_maintenance_supervisor: countSchema,
    with_cleaning_supervisor: countSchema,
    with_gatekeeper: countSchema,
  }),
  supervisors: z.array(z.object({
    short_name: z.string().nullable(),
    maintenance_school_count: countSchema,
    cleaning_school_count: countSchema,
  })),
}).transform((summary) => ({
  ...summary,
  employees: {
    ...summary.employees,
    job_title_counts: summary.employees.job_title_counts ?? {
      carpenter: 0,
      hvac_technician: 0,
      plumber: 0,
      electrician: 0,
      painter: 0,
      tiler: 0,
      water_pump_technician: 0,
      mechanical_technician: 0,
      fire_safety_technician: 0,
    },
  },
  profession_counts_available: summary.employees.job_title_counts !== undefined
    && summary.employees.job_title_counts_are_technicians === true,
}));

export type DashboardWorkforceSummary = z.infer<typeof dashboardWorkforceSummarySchema>;
export type DashboardWorkforceJobTitle = keyof DashboardWorkforceSummary['employees']['job_title_counts'];

export const dashboardWorkforceJobOptions = [
  { id: 'cleaning_supervisor', label: 'مشرف نظافة' },
  { id: 'maintenance_supervisor', label: 'مشرف صيانة' },
  { id: 'carpenter', label: 'نجار' },
  { id: 'hvac_technician', label: 'فني تكييف وتبريد' },
  { id: 'plumber', label: 'سباك' },
  { id: 'electrician', label: 'كهربائي' },
  { id: 'painter', label: 'دهان' },
  { id: 'tiler', label: 'مبلط' },
  { id: 'water_pump_technician', label: 'فني مضخات مياه' },
  { id: 'mechanical_technician', label: 'فني ميكانيكي' },
  { id: 'fire_safety_technician', label: 'فني سلامة وحريق' },
  { id: 'other', label: 'أخرى' },
] as const;

export type DashboardWorkforceJobId = (typeof dashboardWorkforceJobOptions)[number]['id'];

export const dashboardWorkforceCategoryOrder = [
  'engineer',
  'supervisor',
  'admin_staff',
  'technician',
  'driver',
  'cleaner',
  'gatekeeper',
] as const;

const dashboardWorkforceCategoryLabels: Record<(typeof dashboardWorkforceCategoryOrder)[number], string> = {
  engineer: 'مهندس',
  supervisor: 'مشرف',
  admin_staff: 'إداري',
  technician: 'فني',
  driver: 'سائق',
  cleaner: 'عامل نظافة',
  gatekeeper: 'حارس مدرسة',
};

export function dashboardWorkforceCategoryRows(summary: DashboardWorkforceSummary) {
  return dashboardWorkforceCategoryOrder.map((category) => ({
    category,
    label: dashboardWorkforceCategoryLabels[category],
    count: summary.employees.active_by_category[category] ?? 0,
  }));
}

export function dashboardWorkforceJobTitleCount(
  summary: DashboardWorkforceSummary,
  jobTitle: DashboardWorkforceJobTitle,
): number | null {
  return summary.profession_counts_available ? summary.employees.job_title_counts[jobTitle] : null;
}

export function dashboardWorkforceJobCount(
  summary: DashboardWorkforceSummary,
  job: DashboardWorkforceJobId,
): number | null {
  if (job === 'cleaning_supervisor') return dashboardWorkforceSupervisorCount(summary, 'cleaning');
  if (job === 'maintenance_supervisor') return dashboardWorkforceSupervisorCount(summary, 'maintenance');
  if (job === 'other') return dashboardWorkforceOtherTechnicianCount(summary);
  return dashboardWorkforceJobTitleCount(summary, job);
}

export function dashboardWorkforceOtherTechnicianCount(summary: DashboardWorkforceSummary): number | null {
  if (!summary.profession_counts_available) return null;
  const specialtyCount = Object.values(summary.employees.job_title_counts)
    .reduce((total, count) => total + count, 0);
  const technicianCount = summary.employees.active_by_category.technician ?? 0;
  return Math.max(0, technicianCount - specialtyCount);
}

export function dashboardWorkforceSupervisorCount(
  summary: DashboardWorkforceSummary,
  service: 'maintenance' | 'cleaning',
): number {
  const schoolCountKey = service === 'maintenance' ? 'maintenance_school_count' : 'cleaning_school_count';
  return summary.supervisors.filter((supervisor) => supervisor[schoolCountKey] > 0).length;
}

export function dashboardWorkforceSupervisorTable(summary: DashboardWorkforceSummary) {
  const rows = summary.supervisors.flatMap((supervisor, index) => {
    const shortName = supervisor.short_name?.trim();
    const schoolCount = supervisor.maintenance_school_count + supervisor.cleaning_school_count;
    if (schoolCount === 0) {
      return [];
    }
    return [{
      key: `${shortName || 'unnamed-supervisor'}-${index}`,
      name: shortName || 'اسم مختصر غير مسجل',
      maintenance_school_count: supervisor.maintenance_school_count,
      cleaning_school_count: supervisor.cleaning_school_count,
      school_count: schoolCount,
    }];
  });
  rows.sort((left, right) =>
    right.school_count - left.school_count
      || right.maintenance_school_count - left.maintenance_school_count
      || left.name.localeCompare(right.name, 'ar'),
  );
  const zeroSchoolCount = summary.supervisors.length - rows.length;
  const total = rows.reduce((counts, supervisor) => ({
    maintenance_school_count: counts.maintenance_school_count + supervisor.maintenance_school_count,
    cleaning_school_count: counts.cleaning_school_count + supervisor.cleaning_school_count,
  }), { maintenance_school_count: 0, cleaning_school_count: 0 });

  return { rows, zeroSchoolCount, total };
}
