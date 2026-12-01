import { normalisePlanName } from '../../domain/customPlans';

export type PlanSummaryCategory =
  | 'maintenance'
  | 'cleaning'
  | 'security'
  | 'elevators'
  | 'water'
  | 'sewage';

export type PlanSummaryRecord = {
  id: string;
  schoolId: string | null;
  schoolName: string;
  ministryNumber: string;
  periodKey: string;
  category: PlanSummaryCategory | null;
  extraType?: string;
  plannedDate: string | null;
  engineerName: string | null;
  responsibleName: string | null;
  contractorName: string | null;
  visited: boolean | null;
  reportDone: boolean | null;
};

type SummaryColumn = { key: string; header: string };

function fixedColumns(sectionNames: Partial<Record<PlanSummaryCategory, string>>): SummaryColumn[] {
  const header = (category: PlanSummaryCategory, action: string, fallback: string) =>
    sectionNames[category] ? `${sectionNames[category]} - ${action}` : fallback;
  return [
  { key: 'school', header: 'المدرسة' },
  { key: 'ministryNumber', header: 'الرقم الوزاري' },
  { key: 'maintenanceEngineer', header: header('maintenance', 'المهندس', 'المهندس') },
  { key: 'maintenanceDate', header: header('maintenance', 'التاريخ', 'تاريخ خطة الصيانة') },
  { key: 'maintenanceSupervisor', header: header('maintenance', 'المشرف', 'مشرف الصيانة') },
  { key: 'maintenanceVisited', header: header('maintenance', 'تمت الزيارة', 'تمت الزيارة') },
  { key: 'maintenanceReport', header: header('maintenance', 'تم التقرير', 'تم التقرير') },
  { key: 'cleaningDate', header: header('cleaning', 'التاريخ', 'تاريخ خطة النظافة') },
  { key: 'cleaningSupervisor', header: header('cleaning', 'المشرف', 'مشرف النظافة') },
  { key: 'cleaningVisited', header: header('cleaning', 'تمت الزيارة', 'تمت الزيارة') },
  { key: 'cleaningReport', header: header('cleaning', 'تم التقرير', 'تم التقرير') },
  { key: 'securityDate', header: header('security', 'التاريخ', 'تاريخ خطة الامن و السلامة') },
  { key: 'securityContractor', header: header('security', 'المقاول', 'مقاول الامن و السلامة') },
  { key: 'securityVisited', header: header('security', 'تمت الزيارة', 'تمت الزيارة') },
  { key: 'securityReport', header: header('security', 'تم التقرير', 'تم التقرير') },
  { key: 'elevatorsDate', header: header('elevators', 'التاريخ', 'تاريخ خطة المصاعد') },
  { key: 'elevatorsContractor', header: header('elevators', 'المقاول', 'مقاول المصاعد') },
  { key: 'elevatorsVisited', header: header('elevators', 'تمت الزيارة', 'تمت الزيارة') },
  { key: 'elevatorsReport', header: header('elevators', 'تم التقرير', 'تم التقرير') },
  { key: 'waterDate', header: header('water', 'التاريخ', 'تاريخ خطة توريد المياة') },
  { key: 'waterVisited', header: header('water', 'تمت الزيارة', 'تمت الزيارة') },
  { key: 'sewageDate', header: header('sewage', 'التاريخ', 'تاريخ خطة النزح') },
  { key: 'sewageVisited', header: header('sewage', 'تمت الزيارة', 'تمت الزيارة') },
];
}

const categoryColumns: Record<PlanSummaryCategory, Partial<Record<keyof PlanSummaryRecord, string>>> = {
  maintenance: {
    plannedDate: 'maintenanceDate',
    engineerName: 'maintenanceEngineer',
    responsibleName: 'maintenanceSupervisor',
    visited: 'maintenanceVisited',
    reportDone: 'maintenanceReport',
  },
  cleaning: {
    plannedDate: 'cleaningDate',
    responsibleName: 'cleaningSupervisor',
    visited: 'cleaningVisited',
    reportDone: 'cleaningReport',
  },
  security: {
    plannedDate: 'securityDate',
    contractorName: 'securityContractor',
    visited: 'securityVisited',
    reportDone: 'securityReport',
  },
  elevators: {
    plannedDate: 'elevatorsDate',
    contractorName: 'elevatorsContractor',
    visited: 'elevatorsVisited',
    reportDone: 'elevatorsReport',
  },
  water: { plannedDate: 'waterDate', visited: 'waterVisited' },
  sewage: { plannedDate: 'sewageDate', visited: 'sewageVisited' },
};

const extraFields = [
  { suffix: 'date', label: 'تاريخ الخطة', source: 'plannedDate' },
  { suffix: 'engineer', label: 'المهندس', source: 'engineerName' },
  { suffix: 'responsible', label: 'المسؤول', source: 'responsibleName' },
  { suffix: 'visited', label: 'تمت الزيارة', source: 'visited' },
  { suffix: 'report', label: 'تم التقرير', source: 'reportDone' },
] as const;

function categoryForName(name: string): PlanSummaryCategory | null {
  const normalised = normalisePlanName(name);
  if (normalised.includes('توريد') && normalised.includes('مياه')) return 'water';
  if (normalised.includes('نزح') || normalised.includes('صرف صحي')) return 'sewage';
  if (normalised.includes('مصاعد') || normalised.includes('مصعد')) return 'elevators';
  if (normalised.includes('امن') || normalised.includes('سلامه')) return 'security';
  if (normalised.includes('نظافه') || normalised.includes('تنظيف')) return 'cleaning';
  if (normalised.includes('صيانه') || normalised.includes('تكييف')) return 'maintenance';
  return null;
}

function displayValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  return value == null ? '' : String(value);
}

function appendValue(target: Record<string, string>, key: string, value: unknown) {
  const next = displayValue(value);
  if (!next) return;
  target[key] = target[key] ? `${target[key]}\n${next}` : next;
}

export function buildPlanSummary(
  records: readonly PlanSummaryRecord[],
  sectionNames: Partial<Record<PlanSummaryCategory, string>> = {},
) {
  const extraTypes = [...new Set(records
    .filter((record) => !record.category && record.extraType)
    .map((record) => record.extraType!))]
    .sort((left, right) => left.localeCompare(right, 'ar'));
  const columns = [
    ...fixedColumns(sectionNames),
    ...extraTypes.flatMap((name) => extraFields.map(({ suffix, label }) => ({
      key: `extra:${name}:${suffix}`,
      header: `${name} - ${label}`,
    }))),
  ];
  const rows = new Map<string, Record<string, string>>();

  for (const record of records) {
    const schoolKey = record.schoolId
      ?? (record.ministryNumber ? `ministry:${record.ministryNumber}` : record.schoolName ? `name:${record.schoolName}` : `unknown:${record.id}`);
    const rowKey = `${schoolKey}\u001f${record.periodKey}`;
    let row = rows.get(rowKey);
    if (!row) {
      row = { school: record.schoolName, ministryNumber: record.ministryNumber };
      rows.set(rowKey, row);
    } else {
      if (!row.school && record.schoolName) row.school = record.schoolName;
      if (!row.ministryNumber && record.ministryNumber) row.ministryNumber = record.ministryNumber;
    }

    if (record.category) {
      for (const [source, target] of Object.entries(categoryColumns[record.category])) {
        appendValue(row, target, record[source as keyof PlanSummaryRecord]);
      }
    } else if (record.extraType) {
      for (const { suffix, source } of extraFields) {
        appendValue(row, `extra:${record.extraType}:${suffix}`, record[source as keyof PlanSummaryRecord]);
      }
    }
  }

  return { columns, rows: [...rows.values()] };
}

export function matchCustomPlanCategory(name: string): PlanSummaryCategory | null {
  return categoryForName(name);
}
