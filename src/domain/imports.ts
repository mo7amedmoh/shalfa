import { facilitiesPersonHeaders } from './schoolContacts';
export function normalizeMinistryNumber(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value)
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(/^M(?=\d)/, '')
    .replace(/^0+(?=\d)/, '');
}

export function normalizeImportName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase();
}

const supervisorSourceHeaders = {
  maintenance: [
    'اسم المشرف (صيانة)',
    'اسم المشرف صيانة',
    'مشرف الصيانة',
    'مشرف صيانة',
    'مشرف الصيانه',
    'اسم مشرف الصيانة',
    'اسم مشرف الصيانه',
  ],
  cleaning: [
    'اسم المشرف (نظافة)',
    'اسم المشرف نظافة',
    'مشرف النظافة',
    'مشرف نظافة',
    'مشرف النظافه',
    'اسم مشرف النظافة',
    'اسم مشرف النظافه',
  ],
} as const;

export function isSchoolSupervisorSourceHeader(header: string): boolean {
  const normalized = normalizeImportName(header);
  if ([...supervisorSourceHeaders.maintenance, ...supervisorSourceHeaders.cleaning]
    .some((candidate) => normalizeImportName(candidate) === normalized)) return true;
  return /مشرف/.test(normalized)
    && /(صيانة|صيانه)/.test(normalized)
    || /مشرف/.test(normalized)
    && /(نظافة|نظافه)/.test(normalized);
}

export type SchoolSupervisorService = 'maintenance' | 'cleaning';

export function schoolSupervisorHeaderService(header: string): SchoolSupervisorService | null {
  if (!isSchoolSupervisorSourceHeader(header)) return null;
  return /(نظافة|نظافه)/.test(normalizeImportName(header)) ? 'cleaning' : 'maintenance';
}

/**
 * Keeps the sheet order and marks the supervisor columns, one per service.
 * A service whose column is absent from the sheet is added at the end.
 */
export function placeSchoolSupervisorColumns<T extends { index: number; header: string }>(
  columns: readonly T[],
  isVisible: (index: number) => boolean,
): Array<{ index: number; header: string; supervisorService: SchoolSupervisorService | null }> {
  const placed = new Set<SchoolSupervisorService>();
  const result = columns.flatMap(({ index, header }) => {
    const supervisorService = schoolSupervisorHeaderService(header);
    if (supervisorService) {
      if (placed.has(supervisorService)) return [];
      placed.add(supervisorService);
    }
    return isVisible(index) ? [{ index, header, supervisorService }] : [];
  });
  const missing = (['maintenance', 'cleaning'] as const).filter((service) => !placed.has(service));
  return [...result, ...missing.map((service, position) => ({
    index: -1 - position,
    header: service === 'cleaning' ? 'مشرف النظافة' : 'مشرف الصيانة',
    supervisorService: service,
  }))];
}

export function schoolSupervisorSheetName(
  sourceFields: Record<string, unknown>,
  planType: string,
): string {
  const headers = planType === 'cleaning' ? supervisorSourceHeaders.cleaning : supervisorSourceHeaders.maintenance;
  const fields = new Map(Object.entries(sourceFields)
    .map(([header, value]) => [normalizeImportName(header), value] as const));
  for (const header of headers) {
    const value = fields.get(normalizeImportName(header));
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    const name = String(value).trim();
    if (name) return name;
  }
  for (const [header, value] of Object.entries(sourceFields)) {
    if (!isSchoolSupervisorSourceHeader(header)) continue;
    const normalizedHeader = normalizeImportName(header);
    const matchesService = planType === 'cleaning'
      ? /(نظافة|نظافه)/.test(normalizedHeader)
      : /(صيانة|صيانه)/.test(normalizedHeader);
    if (!matchesService) continue;
    if (typeof value !== 'string' && typeof value !== 'number') continue;
    const name = String(value).trim();
    if (name) return name;
  }
  return '';
}

export type PlanPersonResolution<T> = {
  employee: T | null;
  name: string;
  source: 'alias' | 'employee' | 'assignment' | 'school' | 'free_text' | 'empty';
};

export function resolvePlanPerson<T extends { id: string; full_name: string }>(
  value: unknown,
  employees: readonly T[],
  aliases: readonly { alias_normalised: string; employee_id: string }[],
  schoolDefault: unknown = '',
): PlanPersonResolution<T> {
  const supplied = String(value ?? '').trim();
  const normalized = normalizeImportName(supplied);
  if (normalized) {
    const alias = aliases.find((item) => item.alias_normalised === normalized);
    const aliasEmployee = alias ? employees.find((item) => item.id === alias.employee_id) : undefined;
    if (aliasEmployee) return { employee: aliasEmployee, name: aliasEmployee.full_name, source: 'alias' };
    const employee = employees.find((item) => normalizeImportName(item.full_name) === normalized);
    if (employee) return { employee, name: employee.full_name, source: 'employee' };
    return { employee: null, name: supplied, source: 'free_text' };
  }
  const fallback = String(schoolDefault ?? '').trim();
  const fallbackNormalized = normalizeImportName(fallback);
  if (!fallbackNormalized) return { employee: null, name: '', source: 'empty' };
  const alias = aliases.find((item) => item.alias_normalised === fallbackNormalized);
  const aliasEmployee = alias ? employees.find((item) => item.id === alias.employee_id) : undefined;
  if (aliasEmployee) return { employee: aliasEmployee, name: aliasEmployee.full_name, source: 'alias' };
  const employee = employees.find((item) => normalizeImportName(item.full_name) === fallbackNormalized);
  return employee
    ? { employee, name: employee.full_name, source: 'employee' }
    : { employee: null, name: fallback, source: 'school' };
}

export function schoolPersonDefault(
  school: { source_fields: Record<string, unknown> },
  kind: 'engineer' | 'supervisor',
  planType: string,
  currentSupervisors?: {
    maintenance_supervisor_id?: string | null;
    maintenance_supervisor_name?: string | null;
    cleaning_supervisor_id?: string | null;
    cleaning_supervisor_name?: string | null;
  } | null,
  useSheetFallback = true,
): string {
  if (kind === 'supervisor') {
    const assignedName = planType === 'cleaning'
      ? currentSupervisors?.cleaning_supervisor_name
      : currentSupervisors?.maintenance_supervisor_name;
    if (assignedName?.trim()) return assignedName.trim();
    if (!useSheetFallback) return '';
  }
  const names = kind === 'engineer'
    ? [...facilitiesPersonHeaders, 'اسم مهندس المقاول']
    : [];
  if (kind === 'supervisor') {
    return schoolSupervisorSheetName(school.source_fields, planType);
  }
  for (const header of names) {
    const value = school.source_fields[header];
    if (String(value ?? '').trim()) return String(value).trim();
  }
  return '';
}

export function resolveSchoolPlanPerson<T extends { id: string; full_name: string }>(
  value: unknown,
  employees: readonly T[],
  aliases: readonly { alias_normalised: string; employee_id: string }[],
  school: { source_fields: Record<string, unknown> },
  planType: string,
  currentSupervisors?: {
    maintenance_supervisor_id?: string | null;
    maintenance_supervisor_name?: string | null;
    cleaning_supervisor_id?: string | null;
    cleaning_supervisor_name?: string | null;
  } | null,
  useSheetFallback = true,
): PlanPersonResolution<T> {
  if (String(value ?? '').trim()) return resolvePlanPerson(value, employees, aliases);

  const service = planType === 'cleaning' ? 'cleaning' : 'maintenance';
  const employeeId = service === 'cleaning'
    ? currentSupervisors?.cleaning_supervisor_id
    : currentSupervisors?.maintenance_supervisor_id;
  const employeeName = service === 'cleaning'
    ? currentSupervisors?.cleaning_supervisor_name
    : currentSupervisors?.maintenance_supervisor_name;
  if (employeeId) {
    const employee = employees.find((item) => item.id === employeeId);
    return {
      employee: employee ?? null,
      name: employee?.full_name ?? employeeName?.trim() ?? '',
      source: 'assignment',
    };
  }

  return resolvePlanPerson(
    '',
    employees,
    aliases,
    schoolPersonDefault(school, 'supervisor', planType, currentSupervisors, useSheetFallback),
  );
}

export function matchImportEmployees<T extends { id: string; full_name: string }>(
  value: unknown,
  employees: readonly T[],
  aliases: readonly { alias_normalised: string; employee_id: string }[],
): T[] {
  const normalized = normalizeImportName(value);
  if (!normalized) return [];
  const alias = aliases.find((item) => item.alias_normalised === normalized);
  if (alias) {
    const employee = employees.find((item) => item.id === alias.employee_id);
    if (employee) return [employee];
  }
  return employees.filter((item) => normalizeImportName(item.full_name) === normalized);
}

export function normalizePhone(value: unknown): { phone: string | null; valid: boolean } {
  if (typeof value !== 'string' && typeof value !== 'number') return { phone: null, valid: false };
  let digits = String(value).replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\s()+.-]/g, '');
  if (digits.startsWith('00966')) digits = digits.slice(2);
  if (digits.startsWith('966')) digits = digits.slice(3);
  if (digits.startsWith('05')) digits = digits.slice(1);
  if (/^5\d{8}$/.test(digits)) return { phone: `+966${digits}`, valid: true };
  return { phone: null, valid: false };
}

export function parseImportInteger(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const normalized = String(value)
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .trim();
  if (!/^\d+$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function parseImportDate(value: unknown): string | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return formatCalendarDate(value.getFullYear(), value.getMonth() + 1, value.getDate());
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const serial = Math.floor(value);
    if (serial < 1 || serial > 2958465) return null;
    const date = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
    return formatCalendarDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = value.trim().replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0));
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(normalized);
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(normalized);
  const named = /^(\d{1,2})[-\s](Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)[-\s](\d{2}|\d{4})$/i.exec(normalized);
  const parts = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : dmy ? [expandTwoDigitYear(Number(dmy[3])), Number(dmy[2]), Number(dmy[1])]
      : named ? [expandTwoDigitYear(Number(named[3])), monthNameToNumber(named[2]), Number(named[1])] : null;
  return parts ? formatCalendarDate(parts[0], parts[1], parts[2]) : null;
}

function expandTwoDigitYear(year: number): number {
  return year < 100 ? 2000 + year : year;
}

function monthNameToNumber(value: string): number {
  return ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
    .findIndex((month) => value.toLocaleLowerCase().startsWith(month)) + 1;
}

function formatCalendarDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    : null;
}

export type MonthlyImportRow = {
  ministryNumber: string;
  buildingType: string;
  engineerName: string;
  plannedDate: string | null;
  supervisorName: string;
  contractorName: string;
  acDate: string | null;
  acSupervisor: string;
  notes: string;
};

export function parseMonthlyPlanRows(
  headers: readonly string[],
  records: readonly (readonly unknown[])[],
  dateHeader: string,
  assignmentHeader: string,
): MonthlyImportRow[] {
  const ministryIndex = headers.indexOf('الرقم الوزاري');
  const buildingIndex = headers.indexOf('تصنيف الوحدة');
  const engineerIndex = headers.indexOf('مهندس المرافق مقاول الباطن');
  const dateIndex = headers.indexOf(dateHeader);
  const assignmentIndex = headers.indexOf(assignmentHeader);
  const acDateIndex = headers.indexOf('تاريخ التكييف');
  const acSupervisorIndex = headers.indexOf('مشرف التكييف');
  const notesIndex = headers.indexOf('ملاحظات');
  if ([ministryIndex, buildingIndex, dateIndex, assignmentIndex].some((index) => index < 0)) {
    throw new Error('عناوين الأعمدة المطلوبة غير مكتملة.');
  }
  return records.map((record) => ({
    ministryNumber: String(record[ministryIndex] ?? '').trim(),
    buildingType: String(record[buildingIndex] ?? '').trim(),
    engineerName: engineerIndex < 0 ? '' : String(record[engineerIndex] ?? '').trim(),
    plannedDate: parseImportDate(record[dateIndex]),
    supervisorName: assignmentHeader.startsWith('مشرف ') ? String(record[assignmentIndex] ?? '').trim() : '',
    contractorName: assignmentHeader.startsWith('شركة ') ? String(record[assignmentIndex] ?? '').trim() : '',
    acDate: acDateIndex < 0 ? null : parseImportDate(record[acDateIndex]),
    acSupervisor: acSupervisorIndex < 0 ? '' : String(record[acSupervisorIndex] ?? '').trim(),
    notes: notesIndex < 0 ? '' : String(record[notesIndex] ?? '').trim(),
  }));
}

export function autoDetectImportColumns(
  headers: readonly string[],
  fields: Readonly<Record<string, readonly string[] | { aliases: readonly string[]; occurrence?: number }>>,
): Record<string, number> {
  const normalizeHeader = (header: string) => normalizeImportName(header).replace(/[^\p{L}\p{N}]/gu, '');
  const normalizedHeaders = headers.map(normalizeHeader);
  return Object.fromEntries(Object.entries(fields).flatMap(([field, hint]) => {
    const aliases = 'aliases' in hint ? hint.aliases : hint;
    const occurrence = 'aliases' in hint ? hint.occurrence ?? 0 : 0;
    const accepted = new Set(aliases.map(normalizeHeader));
    const matches = normalizedHeaders.flatMap((header, index) => accepted.has(header) ? [index] : []);
    const index = matches.length ? matches[Math.min(occurrence, matches.length - 1)] : -1;
    return index < 0 ? [] : [[field, index]];
  }));
}
