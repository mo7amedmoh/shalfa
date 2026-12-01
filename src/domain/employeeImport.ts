import { parseImportDate } from './imports';
import { employeeCategorySchema } from './workforce';

export type EmployeeImportRow = {
  full_name: string;
  employee_no: string | null;
  residence_no: string | null;
  job_title: string | null;
  category: string | null;
  department: string | null;
  phone: string | null;
  nationality: string | null;
  hire_date: string | null;
  status: string | null;
  project_name: string | null;
  manager_number: string | null;
  rating: number | string | null;
  review_name: string;
  decision_employee_id?: string;
};

export type EmployeeImportDuplicateKey = {
  key: 'employee_no' | 'residence_no';
  label: string;
  otherRows: Array<{ row: number; employeeName: string }>;
};

export const employeeImportColumnDefinitions = [
  { key: 'full_name', label: 'الاسم', aliases: ['الاسم', 'اسم الموظف', 'اسم', 'Full Name', 'Name'], required: true },
  { key: 'employee_no', label: 'الرقم الوظيفي', aliases: ['الرقم الوظيفي', 'رقم الموظف', 'Employee No', 'Employee Number'] },
  { key: 'job_title', label: 'الوظيفة', aliases: ['الوظيفة', 'المسمى الوظيفي', 'المهنة', 'المهنه', 'Job Title'] },
  { key: 'category', label: 'الفئة الوظيفية', aliases: ['الفئة الوظيفية', 'فئة الموظف', 'المهنة', 'المهنه', 'Category'] },
  { key: 'department', label: 'القسم', aliases: ['القسم', 'الإدارة', 'الشركة', 'الشركه', 'Department'] },
  { key: 'phone', label: 'رقم الجوال', aliases: ['رقم الجوال', 'رقم التواصل', 'الجوال', 'Phone'] },
  { key: 'residence_no', label: 'رقم الإقامة', aliases: ['رقم الإقامة', 'رقم الاقامة', 'رقم الهوية', 'الهويه', 'Residence No'] },
  { key: 'nationality', label: 'الجنسية', aliases: ['الجنسية', 'Nationality'] },
  { key: 'hire_date', label: 'تاريخ المباشرة', aliases: ['تاريخ المباشرة', 'تاريخ التعيين', 'Hire Date'] },
  { key: 'status', label: 'الحالة', aliases: ['الحالة', 'حالة الموظف', 'Status'] },
  { key: 'review_name', label: 'مراجعة الاسم', aliases: ['مراجعة الاسم', 'Review Name'] },
  { key: 'project_name', label: 'المشروع', aliases: ['المشروع', 'Project'] },
  { key: 'manager_number', label: 'الرقم الوظيفي للمدير', aliases: ['الرقم الوظيفي للمدير', 'Manager Employee No'] },
  { key: 'rating', label: 'التقييم', aliases: ['التقييم', 'Rating'] },
] as const;

export type EmployeeImportColumnKey = (typeof employeeImportColumnDefinitions)[number]['key'];
export type EmployeeImportColumnMap = Partial<Record<EmployeeImportColumnKey, string>>;

function cellText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function importHeader(
  row: Record<string, unknown>,
  field: EmployeeImportColumnKey,
  columnMap?: EmployeeImportColumnMap,
): string {
  const definition = employeeImportColumnDefinitions.find((item) => item.key === field);
  if (!definition) return '';
  if (columnMap) {
    const key = columnMap[field];
    return key ? cellText(row[key]) : '';
  }
  const key = Object.keys(row).find((header) => definition.aliases.some(
    (alias) => header.trim().toLocaleLowerCase() === alias.toLocaleLowerCase(),
  ));
  return key ? cellText(row[key]) : '';
}

export function suggestEmployeeImportColumnMap(headers: string[]): EmployeeImportColumnMap {
  return Object.fromEntries(employeeImportColumnDefinitions.flatMap((definition) => {
    const header = headers.find((item) => definition.aliases.some(
      (alias) => item.trim().toLocaleLowerCase() === alias.toLocaleLowerCase(),
    ));
    return header ? [[definition.key, header]] : [];
  })) as EmployeeImportColumnMap;
}

function normalizeEmployeeCategoryText(value: string): string {
  return value
    .normalize('NFKC')
    .trim()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

function categoryFromArabic(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const canonical = trimmed.toLocaleLowerCase();
  if (employeeCategorySchema.safeParse(canonical).success) return canonical;

  const normalized = normalizeEmployeeCategoryText(trimmed);
  if (/^(حارس|حراس|بواب)/.test(normalized)) return 'gatekeeper';
  if (/^مشرف/.test(normalized)) return 'supervisor';
  if (/^مهندس/.test(normalized)) return 'engineer';
  if (/^(اداري|موظف اداري|شؤون اداريه)/.test(normalized)) return 'admin_staff';
  if (/^(سائق|سواق)/.test(normalized)) return 'driver';
  if (/^(عامل(?:ه|ات|ون|ين)?|عمال).*(نظافه|تنظيف)|^(منظف|نظافه|تنظيف)/.test(normalized)) return 'cleaner';
  if (/^فني/.test(normalized) || /كهرب|سباك|مبلط|دهان|نجار|بلاط|مكيف|تكييف|اعمال مدنيه/.test(normalized)) return 'technician';
  return trimmed;
}

function statusFromArabic(value: string): string | null {
  const normalized = value.trim();
  if (!normalized) return null;
  if (normalized === 'نشط') return 'active';
  if (normalized === 'غير نشط') return 'inactive';
  if (normalized === 'منتهي الخدمة') return 'terminated';
  return normalized;
}

function dateValue(value: string): string | null {
  if (!value) return null;
  return parseImportDate(value) ?? value;
}

function normalizeImportDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

export function findDuplicateEmployeeImportKeys(
  rows: readonly EmployeeImportRow[],
  rowNumber: number,
): EmployeeImportDuplicateKey[] {
  const current = rows[rowNumber - 1];
  if (!current) return [];

  const duplicateKeys: EmployeeImportDuplicateKey[] = [];
  const employeeNo = current.employee_no?.trim();
  if (employeeNo) {
    const otherRows = rows.flatMap((row, index) =>
      index !== rowNumber - 1 && row.employee_no?.trim() === employeeNo
        ? [{ row: index + 1, employeeName: row.full_name || 'اسم غير متوفر' }]
        : []);
    if (otherRows.length) duplicateKeys.push({ key: 'employee_no', label: 'الرقم الوظيفي', otherRows });
  }

  const residenceNo = normalizeImportDigits(current.residence_no?.trim() ?? '');
  if (/^[0-9]{10}$/.test(residenceNo)) {
    const otherRows = rows.flatMap((row, index) =>
      index !== rowNumber - 1
        && normalizeImportDigits(row.residence_no?.trim() ?? '') === residenceNo
        ? [{ row: index + 1, employeeName: row.full_name || 'اسم غير متوفر' }]
        : []);
    if (otherRows.length) duplicateKeys.push({ key: 'residence_no', label: 'رقم الإقامة', otherRows });
  }

  return duplicateKeys;
}

export function parseEmployeeImportRows(
  fileRows: Record<string, unknown>[],
  columnMap?: EmployeeImportColumnMap,
): EmployeeImportRow[] {
  return fileRows.map((row) => {
    const rawHireDate = importHeader(row, 'hire_date', columnMap);
    const ratingText = importHeader(row, 'rating', columnMap);
    const rating = ratingText === '' ? null : Number(ratingText);
    return {
      full_name: importHeader(row, 'full_name', columnMap),
      employee_no: importHeader(row, 'employee_no', columnMap) || null,
      residence_no: importHeader(row, 'residence_no', columnMap) || null,
      job_title: importHeader(row, 'job_title', columnMap) || null,
      category: categoryFromArabic(importHeader(row, 'category', columnMap)),
      department: importHeader(row, 'department', columnMap) || null,
      phone: importHeader(row, 'phone', columnMap) || null,
      nationality: importHeader(row, 'nationality', columnMap) || null,
      hire_date: dateValue(rawHireDate),
      status: statusFromArabic(importHeader(row, 'status', columnMap)),
      project_name: importHeader(row, 'project_name', columnMap) || null,
      manager_number: importHeader(row, 'manager_number', columnMap) || null,
      rating: Number.isFinite(rating) ? rating : ratingText || null,
      review_name: importHeader(row, 'review_name', columnMap),
    };
  });
}
