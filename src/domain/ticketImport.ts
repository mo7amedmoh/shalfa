import { normalizeTicketSchoolNumber, normalizeTicketText } from './ticketAnalysis';

type TicketSlmStatus = 'within' | 'warning' | 'breached' | 'unknown';
export type TicketStatusGroup = 'closed' | 'cancelled' | 'open';
export type TicketImportRejectionReason = 'missing_case_id' | 'invalid_created_at';

export interface TicketImportRecord {
  case_id: string;
  priority_key: string;
  priority_id: string | null;
  status_raw: string;
  slm_raw: string;
  slm_status: TicketSlmStatus;
  created_at: string;
  resolved_at: string | null;
  modified_at: string | null;
  description: string;
  layer2_raw: string | null;
  layer2_key: string | null;
  layer3_raw: string | null;
  layer3_key: string | null;
  school_id: string | null;
  school_no_raw: string;
  building_name: string;
  school_type: string;
  reopened: boolean;
  needs_attention: boolean;
  ticketStatusGroup: TicketStatusGroup;
}

export interface RejectedTicketImportRow {
  sourceRow: number;
  case_id: string;
  reasons: TicketImportRejectionReason[];
}

export interface ParsedTicketImport {
  tickets: TicketImportRecord[];
  rejectedRows: RejectedTicketImportRow[];
  /** True when the file has no modification date column. */
  modifiedColumnMissing?: boolean;
}

type TicketImportField =
  | 'caseId'
  | 'priority'
  | 'status'
  | 'createdAt'
  | 'slm'
  | 'description'
  | 'layer3'
  | 'schoolNumber'
  | 'buildingName'
  | 'reopened'
  | 'schoolType'
  | 'needsAttention'
  | 'layer2'
  | 'resolvedAt'
  | 'modifiedAt';

const fieldAliases: Record<TicketImportField, readonly string[]> = {
  caseId: ['مُعرّف الحالة', 'معرف الحالة', 'رقم الحالة', 'case id', 'ticket id', 'ticket number'],
  priority: ['الأولوية', 'الاولوية', 'priority'],
  status: ['الحالة', 'status', 'state'],
  createdAt: ['تاريخ الإنشاء', 'تاريخ الانشاء', 'created at', 'creation date'],
  slm: ['حالة SLM', 'حالة SLA', 'slm status', 'sla status'],
  description: ['الوصف', 'description'],
  layer3: ['الطبقة 3 للفئة', 'الفئة الطبقة 3', 'category level 3'],
  schoolNumber: ['رقم المدرسة', 'school number', 'school id'],
  buildingName: ['اسم المبنى', 'اسم المدرسة', 'building name', 'school name'],
  reopened: ['معاد فتحها', 'أعيد فتحها', 'اعيد فتحها', 'reopened'],
  schoolType: ['نوع المدرسة', 'school type'],
  needsAttention: ['بحاجة إلى الانتباه', 'بحاجة الى الانتباه', 'needs attention'],
  layer2: ['الطبقة 2 للفئة', 'الفئة الطبقة 2', 'category level 2'],
  resolvedAt: ['تاريخ الحل', 'تاريخ الإغلاق', 'تاريخ الاغلاق', 'resolved date', 'closed date'],
  modifiedAt: [
    'تاريخ التعديل', 'تاريخ آخر تعديل', 'تاريخ التعديل الأخير', 'آخر تعديل', 'وقت التعديل',
    'modified on', 'modified at', 'modified date', 'last modified', 'last modified date',
  ],
};

const requiredFields: readonly TicketImportField[] = [
  'caseId',
  'priority',
  'status',
  'createdAt',
  'slm',
  'description',
  'layer3',
  'schoolNumber',
  'buildingName',
  'reopened',
  'schoolType',
  'needsAttention',
];

const arabicDigits: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
  '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};

function textValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  return String(value).trim();
}

function formatRiyadhTimestamp(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): string | null {
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (
    year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]
    || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59
  ) return null;

  const pad = (part: number) => String(part).padStart(2, '0');
  return `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}+03:00`;
}

function parseTicketDate(value: unknown): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const riyadhTime = new Date(value.getTime() + 3 * 60 * 60 * 1000);
    return formatRiyadhTimestamp(
      riyadhTime.getUTCFullYear(),
      riyadhTime.getUTCMonth() + 1,
      riyadhTime.getUTCDate(),
      riyadhTime.getUTCHours(),
      riyadhTime.getUTCMinutes(),
      riyadhTime.getUTCSeconds(),
    );
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const excelDate = new Date(Date.UTC(1899, 11, 30) + value * 86_400_000);
    if (Number.isNaN(excelDate.getTime())) return null;
    return formatRiyadhTimestamp(
      excelDate.getUTCFullYear(),
      excelDate.getUTCMonth() + 1,
      excelDate.getUTCDate(),
      excelDate.getUTCHours(),
      excelDate.getUTCMinutes(),
      excelDate.getUTCSeconds(),
    );
  }

  const source = textValue(value)
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[٠-٩۰-۹]/g, (digit) => arabicDigits[digit] ?? digit)
    .trim();
  const match = source.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s*[,،]?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(ص|م|am|pm)?)?$/i,
  );
  if (!match) return null;

  const [, dayText, monthText, yearText, hourText = '0', minuteText = '0', secondText = '0', period = ''] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const normalizedPeriod = period.toLocaleLowerCase('ar');
  let hour = Number(hourText);

  if (normalizedPeriod) {
    if (hour < 1 || hour > 12) return null;
    if ((normalizedPeriod === 'ص' || normalizedPeriod === 'am') && hour === 12) hour = 0;
    if ((normalizedPeriod === 'م' || normalizedPeriod === 'pm') && hour < 12) hour += 12;
  }

  return formatRiyadhTimestamp(year, month, day, hour, minute, second);
}

function booleanValue(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  return ['true', 'yes', '1', 'صواب', 'صحيح', 'نعم'].includes(normalizeTicketText(textValue(value)));
}

export function ticketSlmStatus(value: string): TicketSlmStatus {
  const text = normalizeTicketText(value);
  if (text.includes('ضمن المهلة الزمنية')) return 'within';
  if (text.includes('تحذير') || text.includes('قابل للاختراق')) return 'warning';
  if (text.includes('تم اختراقه')) return 'breached';
  return 'unknown';
}

const ticketStatusGroups = new Map<string, TicketStatusGroup>([
  [normalizeTicketText('مغلق'), 'closed'],
  [normalizeTicketText('تم حله'), 'closed'],
  [normalizeTicketText('ملغى'), 'cancelled'],
  [normalizeTicketText('قيد التنفيذ'), 'open'],
]);

export function ticketStatusGroup(value: string): TicketStatusGroup {
  return ticketStatusGroups.get(normalizeTicketText(value)) ?? 'open';
}

export function isOpenTicketStatus(value: string, manualResolved = false): boolean {
  return !manualResolved && ticketStatusGroup(value) === 'open';
}

export function isKnownTicketStatus(value: string): boolean {
  return ticketStatusGroups.has(normalizeTicketText(value));
}

function plainDescription(value: unknown): string {
  return textValue(value)
    .replace(/<br\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .trim()
    .slice(0, 2000);
}

function findColumns(headers: readonly string[]): Partial<Record<TicketImportField, string>> {
  const normalizedHeaders = new Map(headers.map((header) => [normalizeTicketText(header), header]));
  const columns: Partial<Record<TicketImportField, string>> = {};
  for (const [field, aliases] of Object.entries(fieldAliases) as Array<[TicketImportField, readonly string[]]>) {
    const alias = aliases.find((candidate) => normalizedHeaders.has(normalizeTicketText(candidate)));
    if (alias) columns[field] = normalizedHeaders.get(normalizeTicketText(alias));
  }
  // Platform exports may prefix this header, e.g. "(Do Not Modify) Modified On".
  columns.modifiedAt ??= headers.find((header) => /(تاريخ التعديل|modified on)$/.test(normalizeTicketText(header)));
  return columns;
}

export function parseTicketRows(rows: readonly Record<string, unknown>[]): ParsedTicketImport {
  if (!rows.length) return { tickets: [], rejectedRows: [] };

  const columns = findColumns(Object.keys(rows[0]));
  const missingHeaders = requiredFields.filter((field) => !columns[field]);
  if (missingHeaders.length) {
    throw new Error(`أعمدة البلاغات المطلوبة غير موجودة: ${missingHeaders.join('، ')}.`);
  }

  const tickets: TicketImportRecord[] = [];
  const rejectedRows: RejectedTicketImportRow[] = [];
  rows.forEach((row, index) => {
    const getValue = (field: TicketImportField) => columns[field] ? row[columns[field]!] : '';
    const caseId = textValue(getValue('caseId'));
    const createdAt = parseTicketDate(getValue('createdAt'));
    const reasons: TicketImportRejectionReason[] = [];
    if (!caseId) reasons.push('missing_case_id');
    if (!createdAt) reasons.push('invalid_created_at');
    if (reasons.length) {
      rejectedRows.push({ sourceRow: index + 2, case_id: caseId, reasons });
      return;
    }

    const priority = textValue(getValue('priority'));
    const status = textValue(getValue('status'));
    const slm = textValue(getValue('slm'));
    const layer2 = textValue(getValue('layer2'));
    const layer3 = textValue(getValue('layer3'));
    tickets.push({
      case_id: caseId,
      priority_key: normalizeTicketText(priority),
      priority_id: null,
      status_raw: status,
      slm_raw: slm,
      slm_status: ticketSlmStatus(slm),
      created_at: createdAt!,
      resolved_at: parseTicketDate(getValue('resolvedAt')),
      modified_at: parseTicketDate(getValue('modifiedAt')),
      description: plainDescription(getValue('description')),
      layer2_raw: layer2 || null,
      layer2_key: layer2 ? normalizeTicketText(layer2) : null,
      layer3_raw: layer3 || null,
      layer3_key: layer3 ? normalizeTicketText(layer3) : null,
      school_id: null,
      school_no_raw: normalizeTicketSchoolNumber(getValue('schoolNumber')),
      building_name: textValue(getValue('buildingName')),
      school_type: textValue(getValue('schoolType')),
      reopened: booleanValue(getValue('reopened')),
      needs_attention: booleanValue(getValue('needsAttention')),
      ticketStatusGroup: ticketStatusGroup(status),
    });
  });

  return { tickets, rejectedRows, modifiedColumnMissing: !columns.modifiedAt };
}
