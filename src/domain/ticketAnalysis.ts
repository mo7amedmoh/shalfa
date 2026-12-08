import { normalizeImportName, normalizeMinistryNumber, schoolPersonDefault } from './imports';
import type { CurrentSchoolSupervisors } from './schoolSupervisors';
import {
  countEligibleSchoolsForSupervisor,
  type SupervisorEligibleSchoolSource,
} from './planEligibility';

export interface TicketRecord {
  id: string;
  priority: string;
  description: string;
  status: string;
  slaStatus: string;
  categoryGroup: string;
  category: string;
  categoryGroupRaw?: string;
  categoryRaw?: string;
  schoolNumber: string;
  schoolName: string;
  neighbourhood?: string;
  supervisor: string;
  createdAt: Date | null;
  updatedAt: Date | null;
  resolvedAt: Date | null;
  reopened: boolean | null;
  qualityIssues: TicketRowQualityIssues;
}

export interface TicketRowQualityIssues {
  missingIdentifier: boolean;
  missingPriority: boolean;
  missingStatus: boolean;
  missingSlaStatus: boolean;
  missingCategory: boolean;
  missingSchool: boolean;
  missingCreatedDate: boolean;
  invalidCreatedDate: boolean;
}

export interface TicketDataWarnings {
  missingIdentifiers: number;
  missingPriorities: number;
  missingStatuses: number;
  missingSlaStatuses: number;
  missingCategories: number;
  missingSchools: number;
  missingCreatedDates: number;
  invalidCreatedDates: number;
  missingSupervisors: number;
}

export interface ParsedTickets {
  tickets: TicketRecord[];
  warnings: TicketDataWarnings;
  hasSupervisorColumn: boolean;
}

export interface TicketCount {
  label: string;
  count: number;
  percent: number;
}

export interface TicketCategorySummary extends TicketCount {
  withinSla: number;
  warningSla: number;
  breachedSla: number;
  assessed: number;
  compliancePercent: number | null;
}

export interface TicketSchoolSummary {
  key: string;
  name: string;
  schoolNumber: string;
  total: number;
  resolved: number;
  open: number;
  cancelled: number;
}

export interface TicketBreachSummary {
  key: string;
  label: string;
  schoolNumber: string;
  total: number;
  withinSla: number;
  warningSla: number;
  breachedSla: number;
  assessed: number;
  compliancePercent: number | null;
}

export interface RepeatedTicketSummary {
  schoolName: string;
  category: string;
  supervisor: string;
  count: number;
  open: number;
}

export interface TicketSupervisorSummary {
  name: string;
  kind: 'supervisor' | 'contractor' | 'unassigned';
  total: number;
  resolved: number;
  open: number;
  cancelled: number;
  withinSla: number;
  breachedSla: number;
  warningSla: number;
  criticalOpen: number;
  schoolCount: number;
  ticketsPerSchool: number | null;
  compliancePercent: number | null;
}

export interface TicketAnalysis {
  total: number;
  firstCreatedAt: Date | null;
  lastCreatedAt: Date | null;
  resolved: number;
  open: number;
  cancelled: number;
  assigned: number;
  inProgress: number;
  consultantApproval: number;
  reopened: number;
  critical: number;
  criticalOpen: number;
  statuses: Array<{ label: string; count: number; resolved: number; open: number; cancelled: number }>;
  priorities: TicketCount[];
  categories: TicketCategorySummary[];
  categoryGroups: TicketCategorySummary[];
  categoryGroupAvailable: boolean;
  schoolsCount: number;
  categoriesCount: number;
  sla: {
    within: number;
    warning: number;
    breached: number;
    unknown: number;
    manuallyExcluded: number;
    assessed: number;
    compliancePercent: number | null;
    breachPercent: number | null;
  };
  averageResolutionHours: number | null;
  resolvedWithDuration: number;
  schoolsByTotal: TicketSchoolSummary[];
  schoolsByOpen: TicketSchoolSummary[];
  schoolsByBreach: TicketBreachSummary[];
  neighbourhoodsByBreach: TicketBreachSummary[];
  repeats: {
    groups: number;
    schools: number;
    tickets: number;
    additionalTickets: number;
    openTickets: number;
    top: RepeatedTicketSummary[];
  };
  supervisors: TicketSupervisorSummary[];
  hasSupervisorData: boolean;
}

export interface TicketSlaTrendPoint {
  month: string;
  assessed: number;
  breached: number;
  monthlyBreachPercent: number | null;
}

export interface TicketSchoolSupervisorSource {
  id?: string;
  ministryNumber: string;
  ministryKey: string | null;
  sourceFields: Record<string, unknown> | null;
  buildingType?: string | null;
  neighbourhood?: string | null;
  currentSupervisor?: CurrentSchoolSupervisors | null;
}

type TicketField =
  | 'id'
  | 'priority'
  | 'description'
  | 'status'
  | 'slaStatus'
  | 'categoryGroup'
  | 'category'
  | 'schoolNumber'
  | 'schoolName'
  | 'supervisor'
  | 'createdAt'
  | 'updatedAt'
  | 'resolvedAt'
  | 'reopened';

const fieldAliases: Record<TicketField, readonly string[]> = {
  id: ['معرف الحالة', 'رقم الحالة', 'case id', 'case number', 'ticket id', 'ticket number'],
  priority: ['الاولوية', 'priority', 'urgency'],
  description: ['الوصف', 'وصف البلاغ', 'description', 'details'],
  status: ['الحالة', 'status', 'state'],
  slaStatus: ['حالة slm', 'حالة sla', 'slm status', 'sla status'],
  categoryGroup: ['الطبقة 2 للفئة', 'الفئة الطبقة 2', 'category level 2'],
  category: ['الطبقة 3 للفئة', 'الفئة الطبقة 3', 'category level 3', 'category'],
  schoolNumber: ['رقم المدرسة', 'school number', 'school id'],
  schoolName: ['اسم المبنى', 'اسم المدرسة', 'building name', 'school name'],
  supervisor: ['المشرف', 'اسم المشرف', 'المسؤول', 'مسؤول البلاغ', 'supervisor', 'assignee', 'assigned to'],
  createdAt: ['تاريخ الانشاء', 'تاريخ فتح البلاغ', 'created at', 'created on', 'creation date'],
  updatedAt: ['تاريخ التعديل', 'modified at', 'modified date', 'last modified'],
  resolvedAt: ['تاريخ الحل', 'تاريخ الاغلاق', 'resolved date', 'closed date'],
  reopened: ['معاد فتحها', 'اعيد فتحها', 'reopened', 'reopened status'],
};

const requiredFields: readonly TicketField[] = [
  'id',
  'priority',
  'status',
  'slaStatus',
  'category',
  'schoolName',
  'createdAt',
];

const ticketCategoryRenameEntries = [
  ['الصيانة', 'أعمال مدنية', 'أعمال مدنية'],
  ['الصيانة', 'أعمال سباكة', 'أعمال سباكة'],
  ['الصيانة', 'صيانة الأعمال الصحية', 'أعمال سباكة'],
  ['الصيانة', 'بلاغات صيانة العناصر المعمارية والمدنية', 'أعمال مدنية'],
  ['التكييف', 'بلاغات صيانة أجهزة التكييف', 'أعمال التكييف'],
  ['أعمال الصيانة', 'صيانة الأعمال الكهربائية', 'أعمال كهرباء'],
  ['الصيانة', 'بلاغات صيانة نظام الانذار ومكافحة الحريق', 'امن و سلامة'],
  ['الصيانة', 'بلاغات صيانة الاعمال الكهربائية', 'أعمال كهرباء'],
  ['الصيانة', 'المصاعد والسلالم الكهربائية', 'مصاعد'],
  ['النظافة', 'خدمات النظافة', 'أعمال نظافة'],
  ['الصيانة', 'بلاغات صيانة الاعمال الصحية', 'أعمال سباكة'],
  ['الصيانة', 'أعمال كهربائية', 'أعمال كهرباء'],
  ['النظافة', 'بلاغات أعمال النظافة العامة', 'أعمال نظافة'],
  ['الصيانة', 'بلاغات صيانة أنظمة المراقبة', 'أنظمة مراقبة'],
  ['الصيانة', 'الأنظمة الصوتية', 'أنظمة صوتية'],
  ['النظافة', 'استفسارات اعمال النظافة العامة', 'أعمال نظافة'],
  ['التكييف', 'بلاغات نظافة أجهزة التكييف', 'أعمال التكييف'],
  ['الصيانة', 'بلاغات صيانة الأعمال الميكانيكية', 'اعمال ميكانيكية'],
  ['الصيانة', 'بلاغات صيانة المصاعد والسلالم الكهربائية', 'مصاعد'],
] as const;

const ticketCategoryRenames = new Map<string, string>(ticketCategoryRenameEntries.map(
  ([group, category, renamed]): [string, string] => [
    `${normalizeTicketText(group)}|${normalizeTicketText(category)}`,
    renamed,
  ],
));
const ticketCategoryRenamesWithoutGroup = new Map<string, string>(ticketCategoryRenameEntries.map(
  ([, category, renamed]): [string, string] => [normalizeTicketText(category), renamed],
));

function renameTicketCategory(categoryGroup: string, category: string): string {
  const normalizedCategory = normalizeTicketText(category);
  if (categoryGroup) {
    const key = `${normalizeTicketText(categoryGroup)}|${normalizedCategory}`;
    const groupSpecificRename = ticketCategoryRenames.get(key);
    if (groupSpecificRename) return groupSpecificRename;
  }
  return ticketCategoryRenamesWithoutGroup.get(normalizedCategory) ?? category;
}

const schoolNumberHeaders = new Set([
  'رقم المدرسة',
  'الرقم الوزاري',
  'رقم المبنى',
  'school number',
  'school id',
  'ministry number',
].map(normalizeImportName));

export function normalizeTicketSchoolNumber(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return normalizeMinistryNumber(String(value).normalize('NFKC').trim().replace(/^s\s*-\s*/i, ''));
}

function normalizeTicketSchoolSearchText(value: string): string {
  return normalizeTicketText(value).replace(/[ءؤئ]/g, '');
}

export function createTicketSchoolSearchMatcher(
  schools: readonly { id: string; name: string | null; ministry_no: string | null }[],
  search: string,
): ((ticket: { school_id: string | null; school_no_raw: string | null }) => boolean) | null {
  const normalizedSearch = normalizeTicketSchoolSearchText(search);
  if (!normalizedSearch) return null;

  const normalizedNumberSearch = normalizeTicketSchoolNumber(search);
  const matchingSchools = schools.filter((school) => (
    normalizeTicketSchoolSearchText(school.name ?? '').includes(normalizedSearch)
    || normalizeTicketSchoolNumber(school.ministry_no).includes(normalizedNumberSearch)
  ));
  const matchingSchoolIds = new Set(matchingSchools.map(({ id }) => id));
  const matchingMinistryNumbers = new Set(matchingSchools
    .map(({ ministry_no }) => normalizeTicketSchoolNumber(ministry_no))
    .filter(Boolean));

  return (ticket) => {
    if (ticket.school_id && matchingSchoolIds.has(ticket.school_id)) return true;
    const ministryNumber = normalizeTicketSchoolNumber(ticket.school_no_raw);
    return Boolean(
      ministryNumber
      && (matchingMinistryNumbers.has(ministryNumber) || ministryNumber.includes(normalizedNumberSearch)),
    );
  };
}

export function attachSchoolSupervisors(
  tickets: readonly TicketRecord[],
  schools: readonly TicketSchoolSupervisorSource[],
  useSheetFallback = true,
): TicketRecord[] {
  const supervisorsByNumber = new Map<string, Set<string>>();
  const neighbourhoodsByNumber = new Map<string, Set<string>>();
  for (const school of schools) {
    const supervisor = schoolPersonDefault(
      { source_fields: school.sourceFields ?? {} },
      'supervisor',
      'maintenance',
      school.currentSupervisor,
      useSheetFallback,
    );
    const numbers = new Set([
      normalizeTicketSchoolNumber(school.ministryNumber),
      normalizeTicketSchoolNumber(school.ministryKey),
      ...Object.entries(school.sourceFields ?? {})
        .filter(([header]) => schoolNumberHeaders.has(normalizeImportName(header)))
        .map(([, value]) => normalizeTicketSchoolNumber(value)),
    ]);
    const neighbourhood = school.neighbourhood?.trim()
        || Object.entries(school.sourceFields ?? {})
          .find(([header]) => ['الحي', 'اسم الحي', 'neighborhood', 'neighbourhood'].includes(normalizeImportName(header)))?.[1]
          ?.toString().trim()
        || '';

    for (const number of numbers) {
      if (!number) continue;
        if (supervisor) {
          const supervisors = supervisorsByNumber.get(number) ?? new Set<string>();
          supervisors.add(supervisor);
          supervisorsByNumber.set(number, supervisors);
        }
        if (neighbourhood) {
          const neighbourhoods = neighbourhoodsByNumber.get(number) ?? new Set<string>();
          neighbourhoods.add(neighbourhood);
          neighbourhoodsByNumber.set(number, neighbourhoods);
        }
    }
  }

  return tickets.map((ticket) => {
    const key = normalizeTicketSchoolNumber(ticket.schoolNumber);
    const supervisors = supervisorsByNumber.get(key);
    const neighbourhoods = neighbourhoodsByNumber.get(key);
    const supervisor = ticket.supervisor.trim()
        ? ticket.supervisor
        : supervisors?.size === 1 ? [...supervisors][0] : ticket.supervisor;
    const neighbourhood = ticket.neighbourhood?.trim()
        || (neighbourhoods?.size === 1 ? [...neighbourhoods][0] : '');
    if (supervisor === ticket.supervisor && neighbourhood === ticket.neighbourhood) return ticket;
    return { ...ticket, supervisor, neighbourhood };
  });
}

const arabicDigits: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

function textValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  return String(value).trim();
}

export function normalizeTicketText(value: string): string {
  return value.normalize('NFKC')
    .toLocaleLowerCase('ar')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findColumns(headers: readonly string[]): Partial<Record<TicketField, string>> {
  const normalizedHeaders = new Map(headers.map((header) => [normalizeTicketText(header), header]));
  const columns: Partial<Record<TicketField, string>> = {};
  for (const [field, aliases] of Object.entries(fieldAliases) as Array<[TicketField, readonly string[]]>) {
    const alias = aliases.find((candidate) => normalizedHeaders.has(normalizeTicketText(candidate)));
    if (alias) columns[field] = normalizedHeaders.get(normalizeTicketText(alias));
  }
  return columns;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + value * 86_400_000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const source = textValue(value);
  if (!source) return null;
  const normalized = source
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[٠-٩۰-۹]/g, (digit) => arabicDigits[digit] ?? digit)
    .trim();
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(normalized)) {
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const match = normalized.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s*[,،]?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(ص|م|am|pm)?)?$/i);
  if (!match) return null;
  const [, dayText, monthText, yearText, hourText = '0', minuteText = '0', secondText = '0', period = ''] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  let hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const normalizedPeriod = period.toLocaleLowerCase('ar');
  if ((normalizedPeriod === 'م' || normalizedPeriod === 'pm') && hour < 12) hour += 12;
  if ((normalizedPeriod === 'ص' || normalizedPeriod === 'am') && hour === 12) hour = 0;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day
    || hour > 23 || minute > 59 || second > 59) return null;
  return date;
}

function booleanValue(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  const normalized = normalizeTicketText(textValue(value));
  if (['true', 'yes', '1', 'صواب', 'صحيح', 'نعم'].includes(normalized)) return true;
  if (['false', 'no', '0', 'خطا', 'لا'].includes(normalized)) return false;
  return null;
}

export function parseTicketRows(rows: readonly Record<string, unknown>[]): ParsedTickets {
  if (!rows.length) throw new Error('الملف لا يحتوي على صفوف بيانات.');
  const columns = findColumns(Object.keys(rows[0]));
  const missingHeaders = requiredFields.filter((field) => !columns[field]);
  if (missingHeaders.length) {
    const fieldLabels: Record<TicketField, string> = {
      id: 'مُعرّف الحالة',
      priority: 'الأولوية',
      description: 'الوصف',
      status: 'الحالة',
      slaStatus: 'حالة SLA',
      categoryGroup: 'الفئة (الطبقة 2)',
      category: 'الفئة (الطبقة 3)',
      schoolNumber: 'رقم المدرسة',
      schoolName: 'اسم المدرسة أو المبنى',
      supervisor: 'المشرف',
      createdAt: 'تاريخ الإنشاء',
      updatedAt: 'تاريخ التعديل',
      resolvedAt: 'تاريخ الحل',
      reopened: 'معاد فتحها',
    };
    throw new Error(`تعذر تحليل الملف؛ الأعمدة المطلوبة غير موجودة: ${missingHeaders.map((field) => fieldLabels[field]).join('، ')}.`);
  }
  const records = rows.filter((row) => Object.values(row).some((value) => textValue(value) !== ''));
  if (!records.length) throw new Error('الورقة لا تحتوي على بلاغات بعد صف العناوين.');

  const warnings: TicketDataWarnings = {
    missingIdentifiers: 0,
    missingPriorities: 0,
    missingStatuses: 0,
    missingSlaStatuses: 0,
    missingCategories: 0,
    missingSchools: 0,
    missingCreatedDates: 0,
    invalidCreatedDates: 0,
    missingSupervisors: columns.supervisor ? 0 : records.length,
  };
  const tickets = records.map((row, index): TicketRecord => {
    const getValue = (field: TicketField) => columns[field] ? row[columns[field]!] : '';
    const id = textValue(getValue('id'));
    const priority = textValue(getValue('priority'));
    const description = textValue(getValue('description'));
    const status = textValue(getValue('status'));
    const slaStatus = textValue(getValue('slaStatus'));
    const categoryGroup = textValue(getValue('categoryGroup'));
    const category = textValue(getValue('category'));
    const schoolNumber = textValue(getValue('schoolNumber'));
    const schoolName = textValue(getValue('schoolName'));
    const supervisor = textValue(getValue('supervisor'));
    const createdValue = getValue('createdAt');
    const createdAt = parseDate(createdValue);
    const updatedAt = parseDate(getValue('updatedAt'));
    const resolvedAt = parseDate(getValue('resolvedAt'));
    const qualityIssues: TicketRowQualityIssues = {
      missingIdentifier: !id,
      missingPriority: !priority,
      missingStatus: !status,
      missingSlaStatus: !slaStatus,
      missingCategory: !category,
      missingSchool: !schoolName && !schoolNumber,
      missingCreatedDate: !textValue(createdValue),
      invalidCreatedDate: Boolean(textValue(createdValue) && !createdAt),
    };
    if (qualityIssues.missingIdentifier) warnings.missingIdentifiers += 1;
    if (qualityIssues.missingPriority) warnings.missingPriorities += 1;
    if (qualityIssues.missingStatus) warnings.missingStatuses += 1;
    if (qualityIssues.missingSlaStatus) warnings.missingSlaStatuses += 1;
    if (qualityIssues.missingCategory) warnings.missingCategories += 1;
    if (qualityIssues.missingSchool) warnings.missingSchools += 1;
    if (qualityIssues.missingCreatedDate) warnings.missingCreatedDates += 1;
    if (qualityIssues.invalidCreatedDate) warnings.invalidCreatedDates += 1;
    if (columns.supervisor && !supervisor) warnings.missingSupervisors += 1;
    return {
      id: id || `ROW-${index + 2}`,
      priority: priority || 'غير محدد',
      description,
      status: status || 'غير محدد',
      slaStatus: slaStatus || 'غير محدد',
      categoryGroup,
      category: category ? renameTicketCategory(categoryGroup, category) : 'غير مصنف',
      categoryGroupRaw: categoryGroup,
      categoryRaw: category,
      schoolNumber,
      schoolName: schoolName || 'مدرسة غير محددة',
      supervisor,
      createdAt,
      updatedAt,
      resolvedAt,
      reopened: booleanValue(getValue('reopened')),
      qualityIssues,
    };
  });
  return { tickets, warnings, hasSupervisorColumn: Boolean(columns.supervisor) };
}

export function deduplicateTicketRecords(tickets: readonly TicketRecord[]): TicketRecord[] {
  const byId = new Map<string, TicketRecord>();
  const withoutIdentifiers: TicketRecord[] = [];
  for (const ticket of tickets) {
    if (ticket.qualityIssues.missingIdentifier) {
      withoutIdentifiers.push(ticket);
      continue;
    }
    const existing = byId.get(ticket.id);
    if (!existing) {
      byId.set(ticket.id, ticket);
      continue;
    }
    const newest = (ticket.updatedAt?.getTime() ?? Number.NEGATIVE_INFINITY)
      >= (existing.updatedAt?.getTime() ?? Number.NEGATIVE_INFINITY)
      ? ticket
      : existing;
    byId.set(ticket.id, {
      ...newest,
      supervisor: newest.supervisor || existing.supervisor || ticket.supervisor,
    });
  }
  return [...byId.values(), ...withoutIdentifiers];
}

export function countTicketDataWarnings(tickets: readonly TicketRecord[]): TicketDataWarnings {
  const warnings: TicketDataWarnings = {
    missingIdentifiers: 0,
    missingPriorities: 0,
    missingStatuses: 0,
    missingSlaStatuses: 0,
    missingCategories: 0,
    missingSchools: 0,
    missingCreatedDates: 0,
    invalidCreatedDates: 0,
    missingSupervisors: 0,
  };
  for (const ticket of tickets) {
    const { qualityIssues } = ticket;
    if (qualityIssues.missingIdentifier) warnings.missingIdentifiers += 1;
    if (qualityIssues.missingPriority) warnings.missingPriorities += 1;
    if (qualityIssues.missingStatus) warnings.missingStatuses += 1;
    if (qualityIssues.missingSlaStatus) warnings.missingSlaStatuses += 1;
    if (qualityIssues.missingCategory) warnings.missingCategories += 1;
    if (qualityIssues.missingSchool) warnings.missingSchools += 1;
    if (qualityIssues.missingCreatedDate) warnings.missingCreatedDates += 1;
    if (qualityIssues.invalidCreatedDate) warnings.invalidCreatedDates += 1;
    if (!ticket.supervisor.trim()) warnings.missingSupervisors += 1;
  }
  return warnings;
}

export function filterTicketRecordsByCreatedMonth(
  tickets: readonly TicketRecord[],
  month: string,
): TicketRecord[] {
  return tickets.filter((ticket) => ticket.createdAt?.toISOString().slice(0, 7) === month);
}

export function filterTicketRecordsThroughMonth(
  tickets: readonly TicketRecord[],
  month: string,
): TicketRecord[] {
  return tickets.filter((ticket) => Boolean(ticket.createdAt && ticket.createdAt.toISOString().slice(0, 7) <= month));
}

type TicketState = 'resolved' | 'open' | 'cancelled' | 'unknown';
type SlaState = 'within' | 'warning' | 'breached' | 'unknown' | 'manually-excluded';

function ticketState(status: string): TicketState {
  const text = normalizeTicketText(status);
  if (!text || text === normalizeTicketText('غير محدد')) return 'unknown';
  if (text.includes('ملغ') || text.includes('cancel') || text.includes('void')) return 'cancelled';
  if (text.includes('حل') || text.includes('مغلق') || text.includes('closed') || text.includes('resolved') || text.includes('completed')) return 'resolved';
  return 'open';
}

function slaState(status: string): SlaState {
  const text = normalizeTicketText(status);
  if (
    text.includes('مخترق')
    || text.includes('اختراق')
    || text.includes('اخترق')
    || text.includes('تجاوز')
    || text.includes('متاخر')
    || text.includes('breach')
    || text.includes('overdue')
  ) return 'breached';
  if (text.includes('تحذير') || text.includes('warning')) return 'warning';
  if (text.includes('ضمن المهلة') || text.includes('within') || text.includes('compliant') || text.includes('on time')) return 'within';
  return 'unknown';
}

export function buildTicketSlaTrend(
  tickets: readonly TicketRecord[],
  throughMonth: string,
): TicketSlaTrendPoint[] {
  const [lastYear, lastMonth] = throughMonth.split('-').map(Number);
  if (!Number.isInteger(lastYear) || !Number.isInteger(lastMonth) || lastMonth < 1 || lastMonth > 12) return [];
  const monthly = new Map<string, { within: number; warning: number; breached: number }>();
  for (const ticket of tickets) {
    if (!ticket.createdAt) continue;
    const month = ticket.createdAt.toISOString().slice(0, 7);
    const counts = monthly.get(month) ?? { within: 0, warning: 0, breached: 0 };
    const state = slaState(ticket.slaStatus);
    if (state === 'within') counts.within += 1;
    if (state === 'warning') counts.warning += 1;
    if (state === 'breached') counts.breached += 1;
    monthly.set(month, counts);
  }
  const firstMonth = [...monthly.keys()].sort()[0];
  if (!firstMonth) return [];

  const [firstYear, firstMonthNumber] = firstMonth.split('-').map(Number);
  const latestDataMonth = [...monthly.keys()].sort().at(-1);
  const finalMonth = latestDataMonth && latestDataMonth > throughMonth ? latestDataMonth : throughMonth;
  const cursor = new Date(Date.UTC(firstYear, firstMonthNumber - 1, 1));
  const trend: TicketSlaTrendPoint[] = [];
  while (cursor.toISOString().slice(0, 7) <= finalMonth) {
    const month = cursor.toISOString().slice(0, 7);
    const counts = monthly.get(month) ?? { within: 0, warning: 0, breached: 0 };
    const assessed = counts.within + counts.warning + counts.breached;
    trend.push({
      month,
      assessed,
      breached: counts.breached,
      monthlyBreachPercent: assessed ? (counts.breached / assessed) * 100 : null,
    });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return trend;
}

function isCritical(priority: string): boolean {
  const text = normalizeTicketText(priority);
  return text.includes('حرج') || text.includes('عاجل') || text.includes('critical') || text.includes('emergency');
}

function schoolKey(ticket: TicketRecord): string {
  const number = normalizeTicketText(ticket.schoolNumber);
  if (number) return `number:${number}`;
  const name = normalizeTicketText(ticket.schoolName);
  return name && name !== normalizeTicketText('مدرسة غير محددة') ? `name:${name}` : '';
}

function sortedCounts(counter: Map<string, number>, total: number): TicketCount[] {
  return [...counter].map(([label, count]) => ({
    label,
    count,
    percent: total ? (count / total) * 100 : 0,
  })).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'ar'));
}

type SlaBreakdown = { count: number; withinSla: number; warningSla: number; breachedSla: number };
type BreachBreakdown = SlaBreakdown & { key: string; label: string; schoolNumber: string };
type SupervisorBreakdown = Omit<TicketSupervisorSummary, 'schoolCount' | 'ticketsPerSchool' | 'compliancePercent'> & {
  schoolKeys: Set<string>;
};

function incrementSlaBreakdown(map: Map<string, SlaBreakdown>, label: string, sla: SlaState) {
  const counts = map.get(label) ?? { count: 0, withinSla: 0, warningSla: 0, breachedSla: 0 };
  counts.count += 1;
  if (sla === 'within') counts.withinSla += 1;
  if (sla === 'warning') counts.warningSla += 1;
  if (sla === 'breached') counts.breachedSla += 1;
  map.set(label, counts);
}

function toTicketCategorySummaries(
  map: Map<string, SlaBreakdown>,
  total: number,
): TicketCategorySummary[] {
  return [...map].map(([label, counts]) => {
    const assessed = counts.withinSla + counts.warningSla + counts.breachedSla;
    return {
      label,
      percent: total ? (counts.count / total) * 100 : 0,
      ...counts,
      assessed,
      compliancePercent: assessed ? ((counts.withinSla + counts.warningSla) / assessed) * 100 : null,
    };
  }).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'ar'));
}

function toTicketBreachSummaries(map: Map<string, BreachBreakdown>): TicketBreachSummary[] {
  return [...map.values()]
    .map((item) => {
      const assessed = item.withinSla + item.warningSla + item.breachedSla;
      const { count, ...summary } = item;
      return {
        ...summary,
        total: count,
        assessed,
        compliancePercent: assessed ? ((item.withinSla + item.warningSla) / assessed) * 100 : null,
      };
    })
    .filter((item) => item.breachedSla > 0)
    .sort((left, right) =>
      right.breachedSla - left.breachedSla
      || (right.breachedSla / right.total) - (left.breachedSla / left.total)
      || right.total - left.total
      || left.label.localeCompare(right.label, 'ar'));
}

function addBreachBreakdown(
  map: Map<string, BreachBreakdown>,
  key: string,
  label: string,
  schoolNumber: string,
  sla: SlaState,
) {
  const counts = map.get(key) ?? { key, label, schoolNumber, count: 0, withinSla: 0, warningSla: 0, breachedSla: 0 };
  counts.count += 1;
  if (sla === 'within') counts.withinSla += 1;
  if (sla === 'warning') counts.warningSla += 1;
  if (sla === 'breached') counts.breachedSla += 1;
  map.set(key, counts);
}

function supervisorGroup(name: string): { key: string; name: string; kind: TicketSupervisorSummary['kind'] } {
  const normalized = normalizeTicketText(name);
  if (!normalized || ['غير مسند', 'غير محدد', 'غير معين', 'بدون مشرف', 'unassigned', 'not assigned'].includes(normalized)) {
    return { key: 'unassigned', name: 'غير مسند', kind: 'unassigned' };
  }
  if (['مقاول', 'متعهد', 'contractor', 'vendor'].some((term) => normalized.includes(term))) {
    return { key: `contractor:${normalized}`, name: name.trim(), kind: 'contractor' };
  }
  return { key: `supervisor:${normalized}`, name: name.trim(), kind: 'supervisor' };
}

export function analyzeTickets(
  tickets: readonly TicketRecord[],
  hasSupervisorData: boolean,
  manuallyExcludedIds: ReadonlySet<string> = new Set(),
  eligibleSchools: readonly SupervisorEligibleSchoolSource[] = [],
): TicketAnalysis {
  const states = tickets.map((ticket) => (
    manuallyExcludedIds.has(ticket.id) ? 'resolved' : ticketState(ticket.status)
  ));
  const slaStates = tickets.map((ticket) => (
    manuallyExcludedIds.has(ticket.id) ? 'manually-excluded' : slaState(ticket.slaStatus)
  ));
  const resolved = states.filter((state) => state === 'resolved').length;
  const open = states.filter((state) => state === 'open').length;
  const cancelled = states.filter((state) => state === 'cancelled').length;
  const within = slaStates.filter((state) => state === 'within').length;
  const warning = slaStates.filter((state) => state === 'warning').length;
  const breached = slaStates.filter((state) => state === 'breached').length;
  const unknown = slaStates.filter((state) => state === 'unknown').length;
  const manuallyExcluded = slaStates.filter((state) => state === 'manually-excluded').length;
  const assessed = within + warning + breached;
  const compliancePercent = assessed ? ((within + warning) / assessed) * 100 : null;
  const breachPercent = assessed ? (breached / assessed) * 100 : null;
  const dates = tickets.flatMap((ticket) => ticket.createdAt ? [ticket.createdAt] : []);
  const resolvedDurations = tickets.flatMap((ticket) => {
    if (ticketState(ticket.status) !== 'resolved' || !ticket.createdAt || !ticket.resolvedAt) return [];
    const hours = (ticket.resolvedAt.getTime() - ticket.createdAt.getTime()) / 3_600_000;
    return Number.isFinite(hours) && hours >= 0 ? [hours] : [];
  });

  const statusGroups = new Map<string, { count: number; resolved: number; open: number; cancelled: number }>();
  const priorityGroups = new Map<string, number>();
  const categoryGroups = new Map<string, SlaBreakdown>();
  const categoryLevel2Groups = new Map<string, SlaBreakdown>();
  const schools = new Map<string, TicketSchoolSummary>();
  const schoolsByBreach = new Map<string, BreachBreakdown>();
  const neighbourhoodsByBreach = new Map<string, BreachBreakdown>();
  const repeats = new Map<string, { schoolKey: string; schoolName: string; category: string; supervisor: string; count: number; open: number }>();
  const supervisors = new Map<string, SupervisorBreakdown>();

  tickets.forEach((ticket, index) => {
    const state = states[index];
    const sla = slaStates[index];
    const statusLabel = ticket.status || 'غير محدد';
    const statusGroup = statusGroups.get(statusLabel) ?? { count: 0, resolved: 0, open: 0, cancelled: 0 };
    statusGroup.count += 1;
    if (state === 'resolved') statusGroup.resolved += 1;
    if (state === 'open') statusGroup.open += 1;
    if (state === 'cancelled') statusGroup.cancelled += 1;
    statusGroups.set(statusLabel, statusGroup);
    priorityGroups.set(ticket.priority || 'غير محدد', (priorityGroups.get(ticket.priority || 'غير محدد') ?? 0) + 1);
    incrementSlaBreakdown(categoryGroups, ticket.category || 'غير مصنف', sla);
    if (ticket.categoryGroup) {
      incrementSlaBreakdown(categoryLevel2Groups, ticket.categoryGroup, sla);
    }

    const key = schoolKey(ticket);
    if (key) {
      const school = schools.get(key) ?? {
        key,
        name: ticket.schoolName || 'مدرسة غير محددة',
        schoolNumber: ticket.schoolNumber,
        total: 0,
        resolved: 0,
        open: 0,
        cancelled: 0,
      };
      school.total += 1;
      if (state === 'resolved') school.resolved += 1;
      if (state === 'open') school.open += 1;
      if (state === 'cancelled') school.cancelled += 1;
      schools.set(key, school);
      addBreachBreakdown(schoolsByBreach, key, school.name, school.schoolNumber, sla);

      const categoryKey = normalizeTicketText(ticket.category);
      if (categoryKey) {
        const repeatKey = `${key}|${categoryKey}`;
        const repeat = repeats.get(repeatKey) ?? {
          schoolKey: key,
          schoolName: ticket.schoolName,
          category: ticket.category,
          supervisor: ticket.supervisor,
          count: 0,
          open: 0,
        };
        repeat.count += 1;
        if (state === 'open') repeat.open += 1;
        if (!repeat.supervisor && ticket.supervisor) repeat.supervisor = ticket.supervisor;
        repeats.set(repeatKey, repeat);
      }
    }

    const neighbourhood = ticket.neighbourhood?.trim();
    const neighbourhoodKey = neighbourhood ? normalizeTicketText(neighbourhood) : '';
    if (neighbourhoodKey) {
      addBreachBreakdown(neighbourhoodsByBreach, neighbourhoodKey, neighbourhood ?? '', '', sla);
    }

    const supervisorGroupInfo = supervisorGroup(ticket.supervisor);
    const supervisor = supervisors.get(supervisorGroupInfo.key) ?? {
        name: supervisorGroupInfo.name,
        kind: supervisorGroupInfo.kind,
        total: 0,
        resolved: 0,
        open: 0,
        cancelled: 0,
        withinSla: 0,
        breachedSla: 0,
        warningSla: 0,
        criticalOpen: 0,
        schoolKeys: new Set<string>(),
      };
    supervisor.total += 1;
    if (state === 'resolved') supervisor.resolved += 1;
    if (state === 'open') supervisor.open += 1;
    if (state === 'cancelled') supervisor.cancelled += 1;
    if (sla === 'within') supervisor.withinSla += 1;
    if (sla === 'warning') supervisor.warningSla += 1;
    if (sla === 'breached') supervisor.breachedSla += 1;
    if (state === 'open' && isCritical(ticket.priority)) supervisor.criticalOpen += 1;
    if (key) supervisor.schoolKeys.add(key);
    supervisors.set(supervisorGroupInfo.key, supervisor);
  });

  const repeatedGroups = [...repeats.values()].filter((item) => item.count > 1);
  const sortedSchools = [...schools.values()].sort((left, right) =>
    right.total - left.total || left.name.localeCompare(right.name, 'ar'));
  const openSchools = [...schools.values()].filter((school) => school.open > 0).sort((left, right) =>
    right.open - left.open || left.name.localeCompare(right.name, 'ar'));
  const topRepeats = repeatedGroups.sort((left, right) =>
    right.count - left.count || left.schoolName.localeCompare(right.schoolName, 'ar') || left.category.localeCompare(right.category, 'ar'));
  const supervisorSummaries = [...supervisors.values()]
    .map(({ schoolKeys, ...supervisor }) => {
      const assessed = supervisor.withinSla + supervisor.warningSla + supervisor.breachedSla;
      const schoolCount = eligibleSchools.length
        ? countEligibleSchoolsForSupervisor(eligibleSchools, supervisor.name)
        : schoolKeys.size;
      return {
        ...supervisor,
        schoolCount,
        ticketsPerSchool: schoolCount ? supervisor.total / schoolCount : null,
        compliancePercent: assessed
          ? ((supervisor.withinSla + supervisor.warningSla) / assessed) * 100
          : null,
      };
    })
    .sort((left, right) => {
      const kindOrder = { supervisor: 0, contractor: 1, unassigned: 2 };
      return kindOrder[left.kind] - kindOrder[right.kind]
        || right.total - left.total
        || left.name.localeCompare(right.name, 'ar');
    });
  const firstCreatedTimestamp = dates.reduce((value, date) => Math.min(value, date.getTime()), Number.POSITIVE_INFINITY);
  const lastCreatedTimestamp = dates.reduce((value, date) => Math.max(value, date.getTime()), Number.NEGATIVE_INFINITY);

  return {
    total: tickets.length,
    firstCreatedAt: dates.length ? new Date(firstCreatedTimestamp) : null,
    lastCreatedAt: dates.length ? new Date(lastCreatedTimestamp) : null,
    resolved,
    open,
    cancelled,
    assigned: tickets.filter((ticket) => normalizeTicketText(ticket.status).includes('تعيين') || normalizeTicketText(ticket.status).includes('assigned')).length,
    inProgress: tickets.filter((ticket) => normalizeTicketText(ticket.status).includes('قيد التنفيذ') || normalizeTicketText(ticket.status).includes('in progress')).length,
    consultantApproval: tickets.filter((ticket) => normalizeTicketText(ticket.status).includes('موافقة الاستشاري') || normalizeTicketText(ticket.status).includes('consultant')).length,
    reopened: tickets.filter((ticket) => ticket.reopened === true).length,
    critical: tickets.filter((ticket) => isCritical(ticket.priority)).length,
    criticalOpen: tickets.filter((ticket, index) => states[index] === 'open' && isCritical(ticket.priority)).length,
    statuses: [...statusGroups].map(([label, counts]) => ({ label, ...counts })).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, 'ar')),
    priorities: sortedCounts(priorityGroups, tickets.length),
    categories: toTicketCategorySummaries(categoryGroups, tickets.length),
    categoryGroups: toTicketCategorySummaries(categoryLevel2Groups, tickets.length),
    categoryGroupAvailable: tickets.some((ticket) => Boolean(ticket.categoryGroup)),
    schoolsCount: schools.size,
    categoriesCount: categoryGroups.size,
    sla: {
      within,
      warning,
      breached,
      unknown,
      manuallyExcluded,
      assessed,
      compliancePercent,
      breachPercent,
    },
    averageResolutionHours: resolvedDurations.length
      ? resolvedDurations.reduce((sum, hours) => sum + hours, 0) / resolvedDurations.length
      : null,
    resolvedWithDuration: resolvedDurations.length,
    schoolsByTotal: sortedSchools.slice(0, 15),
    schoolsByOpen: openSchools.slice(0, 15),
    schoolsByBreach: toTicketBreachSummaries(schoolsByBreach).slice(0, 10),
    neighbourhoodsByBreach: toTicketBreachSummaries(neighbourhoodsByBreach).slice(0, 10),
    repeats: {
      groups: repeatedGroups.length,
      schools: new Set(repeatedGroups.map((item) => item.schoolKey)).size,
      tickets: repeatedGroups.reduce((sum, item) => sum + item.count, 0),
      additionalTickets: repeatedGroups.reduce((sum, item) => sum + item.count - 1, 0),
      openTickets: repeatedGroups.reduce((sum, item) => sum + item.open, 0),
      top: topRepeats.slice(0, 15).map(({ schoolName, category, supervisor, count, open: repeatedOpen }) => ({
        schoolName,
        category,
        supervisor,
        count,
        open: repeatedOpen,
      })),
    },
    supervisors: supervisorSummaries,
    hasSupervisorData,
  };
}
