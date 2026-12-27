export type FireSafetyCell = string | number | boolean | null | undefined;
export type FireSafetyMatrix = readonly (readonly FireSafetyCell[])[];

export type FireSafetyDate = {
  /** التاريخ المعروض والمحتسب بصيغة YYYY-MM-DD. */
  value: string | null;
  /** النص أو التاريخ كما ورد في الشيت. */
  original: string;
  status: 'ok' | 'corrected' | 'review' | 'missing';
};

export type FireVisitRow = {
  sequence: number;
  schoolName: string;
  co2: number | null;
  fm200: number | null;
  powder: number | null;
  checkedAt: FireSafetyDate;
  expiresAt: FireSafetyDate;
  boxesWorking: number | null;
  boxesFaulty: number | null;
};

export type FireSystemRow = {
  sequence: number;
  ministryNo: string;
  schoolName: string;
  extinguisherCount: number | null;
  nextMaintenance: FireSafetyDate;
  extinguisherNotes: string;
  alarmType: string;
  alarmCoverage: string;
  pumps: string;
  boxes: string;
  pipes: string;
};

export type FireSafetyTone = 'good' | 'warn' | 'bad' | 'neutral';

export const NO_DATA = 'بلا بيانات';
const NO_SYSTEM = 'لا يوجد نظام';
const WORKING = 'يعمل / تمت';
const SCHEDULED = 'مجدول صيانة';
const REPLACE = 'يحتاج إحلال';

const DAY_MS = 86_400_000;
const EXCEL_EPOCH_OFFSET = 25_569;
// صلاحية التعبئة ستة أشهر؛ الهامش يغطي اختلاف أطوال الأشهر وتأخر أيام قليلة.
const VALIDITY_MIN_DAYS = 175;
const VALIDITY_MAX_DAYS = 195;

function cellText(value: FireSafetyCell): string {
  return value === null || value === undefined ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function normalizeArabic(value: FireSafetyCell): string {
  return cellText(value)
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');
}

function countValue(value: FireSafetyCell): number | null {
  if (cellText(value) === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function toIso(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

function serialToIso(serial: number): string {
  return new Date((Math.floor(serial) - EXCEL_EPOCH_OFFSET) * DAY_MS).toISOString().slice(0, 10);
}

/** يبدّل اليوم والشهر؛ يعيد null إذا كان التبديل غير ممكن. */
export function swapDayAndMonth(iso: string): string | null {
  const [year, month, day] = iso.split('-').map(Number);
  return toIso(year, day, month);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

function readDate(value: FireSafetyCell): { iso: string | null; original: string; fromSerial: boolean } {
  if (typeof value === 'number' && value > 0) {
    const iso = serialToIso(value);
    return { iso, original: iso, fromSerial: true };
  }
  const original = cellText(value);
  const match = original.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return {
    iso: match ? toIso(Number(match[3]), Number(match[2]), Number(match[1])) : null,
    original,
    fromSerial: false,
  };
}

function isValidityPeriod(from: string, to: string): boolean {
  const days = daysBetween(from, to);
  return days >= VALIDITY_MIN_DAYS && days <= VALIDITY_MAX_DAYS;
}

/**
 * يصحح انقلاب اليوم والشهر في تاريخي الفحص والصلاحية فقط عندما يعطي التبديل
 * مدة ستة أشهر بنتيجة وحيدة؛ وما عدا ذلك يبقى كما ورد مع علامة مراجعة.
 */
export function resolveVisitDates(
  checked: FireSafetyCell,
  expires: FireSafetyCell,
): { checkedAt: FireSafetyDate; expiresAt: FireSafetyDate } {
  const from = readDate(checked);
  const to = readDate(expires);
  const plain = (date: typeof from, status: FireSafetyDate['status']): FireSafetyDate => ({
    value: date.iso,
    original: date.original,
    status: date.original === '' ? 'missing' : date.iso ? status : 'review',
  });
  if (!from.iso || !to.iso) return { checkedAt: plain(from, 'review'), expiresAt: plain(to, 'review') };
  if (isValidityPeriod(from.iso, to.iso)) return { checkedAt: plain(from, 'ok'), expiresAt: plain(to, 'ok') };

  const swappedFrom = swapDayAndMonth(from.iso);
  const swappedTo = swapDayAndMonth(to.iso);
  const candidates = new Map<string, [string, string]>();
  for (const [start, end] of [[swappedFrom, swappedTo], [swappedFrom, to.iso], [from.iso, swappedTo]]) {
    if (start && end && isValidityPeriod(start, end)) candidates.set(`${start}|${end}`, [start, end]);
  }
  if (candidates.size !== 1) return { checkedAt: plain(from, 'review'), expiresAt: plain(to, 'review') };
  const [[start, end]] = [...candidates.values()];
  return {
    checkedAt: { value: start, original: from.original, status: start === from.iso ? 'ok' : 'corrected' },
    expiresAt: { value: end, original: to.original, status: end === to.iso ? 'ok' : 'corrected' },
  };
}

/** لا يوجد تاريخ فحص يؤكد الانقلاب هنا، فيبقى التاريخ كما ورد ويُعلَّم الملتبس. */
export function resolveMaintenanceDate(value: FireSafetyCell): FireSafetyDate {
  const { iso, original, fromSerial } = readDate(value);
  if (original === '') return { value: null, original, status: 'missing' };
  if (!iso) return { value: null, original, status: 'review' };
  const swapped = fromSerial ? swapDayAndMonth(iso) : null;
  return { value: iso, original, status: swapped && swapped !== iso ? 'review' : 'ok' };
}

function findHeader(matrix: FireSafetyMatrix, required: readonly string[]): number {
  return matrix.findIndex((row) => {
    const cells = row.map(normalizeArabic);
    return required.every((label) => cells.some((cell) => cell.includes(normalizeArabic(label))));
  });
}

function findColumn(row: readonly FireSafetyCell[], label: string): number {
  const wanted = normalizeArabic(label);
  return row.findIndex((cell) => normalizeArabic(cell).includes(wanted));
}

export function isFireVisitSheet(matrix: FireSafetyMatrix): boolean {
  return findHeader(matrix.slice(0, 20), ['المدرسة', 'الطفايات', 'صناديق الحريق']) >= 0;
}

export function isFireSystemSheet(matrix: FireSafetyMatrix): boolean {
  return findHeader(matrix.slice(0, 20), ['اسم المدرسة', 'نظام إنذار الحريق', 'نظام مكافحة الحريق']) >= 0;
}

function requireColumns(columns: Record<string, number>): void {
  const missing = Object.entries(columns).filter(([, index]) => index < 0).map(([label]) => label);
  if (missing.length) throw new Error(`أعمدة غير موجودة في الشيت: ${missing.join('، ')}`);
}

export function parseFireVisits(matrix: FireSafetyMatrix): FireVisitRow[] {
  const headerIndex = findHeader(matrix.slice(0, 20), ['المدرسة', 'الطفايات', 'صناديق الحريق']);
  if (headerIndex < 0) throw new Error('لم يعثر على جدول كشف زيارة الطفايات في الشيت.');
  const header = matrix[headerIndex];
  const sub = matrix[headerIndex + 1] ?? [];
  const columns = {
    'المدرسة': findColumn(header, 'المدرسة'),
    CO2: findColumn(sub, 'CO2'),
    FM200: findColumn(sub, 'FM200'),
    'بودرة': findColumn(sub, 'بودرة'),
    'تاريخ الفحص': findColumn(header, 'تاريخ الفحص'),
    'نهاية الصلاحية': findColumn(header, 'نهاية الصلاحية'),
    'لا يعمل': findColumn(sub, 'لا يعمل'),
    'يعمل': sub.findIndex((cell) => normalizeArabic(cell) === 'يعمل'),
  };
  requireColumns(columns);
  return matrix.slice(headerIndex + 2)
    .filter((row) => cellText(row[columns['المدرسة']]) !== '')
    .map((row, index) => ({
      sequence: index + 1,
      schoolName: cellText(row[columns['المدرسة']]),
      co2: countValue(row[columns.CO2]),
      fm200: countValue(row[columns.FM200]),
      powder: countValue(row[columns['بودرة']]),
      ...resolveVisitDates(row[columns['تاريخ الفحص']], row[columns['نهاية الصلاحية']]),
      boxesWorking: countValue(row[columns['يعمل']]),
      boxesFaulty: countValue(row[columns['لا يعمل']]),
    }));
}

export function parseFireSystems(matrix: FireSafetyMatrix): FireSystemRow[] {
  const headerIndex = findHeader(matrix.slice(0, 20), ['اسم المدرسة', 'نظام إنذار الحريق', 'نظام مكافحة الحريق']);
  if (headerIndex < 0) throw new Error('لم يعثر على جدول تقرير الأمن والسلامة في الشيت.');
  const header = matrix[headerIndex];
  const sub = matrix[headerIndex + 1] ?? [];
  const columns = {
    'الرقم الوزاري': findColumn(header, 'الرقم'),
    'اسم المدرسة': findColumn(header, 'اسم المدرسة'),
    'العدد': findColumn(sub, 'العدد'),
    'تاريخ الصيانة القادمة': findColumn(sub, 'تاريخ الصيانة'),
    'ملاحظات الطفايات': findColumn(sub, 'الملاحظات'),
    'نوع النظام': findColumn(sub, 'نوع النظام'),
    'حالة النظام': findColumn(sub, 'حالة النظام'),
    'مضخات الحريق': findColumn(sub, 'مضخات الحريق'),
    'صناديق الإطفاء': findColumn(sub, 'صناديق الإطفاء'),
    'شبكة المواسير': findColumn(sub, 'شبكة المواسير'),
  };
  requireColumns(columns);
  return matrix.slice(headerIndex + 2)
    .filter((row) => cellText(row[columns['اسم المدرسة']]) !== '')
    .map((row, index) => ({
      sequence: index + 1,
      ministryNo: cellText(row[columns['الرقم الوزاري']]),
      schoolName: cellText(row[columns['اسم المدرسة']]),
      extinguisherCount: countValue(row[columns['العدد']]),
      nextMaintenance: resolveMaintenanceDate(row[columns['تاريخ الصيانة القادمة']]),
      extinguisherNotes: cellText(row[columns['ملاحظات الطفايات']]),
      alarmType: cellText(row[columns['نوع النظام']]),
      alarmCoverage: cellText(row[columns['حالة النظام']]),
      pumps: cellText(row[columns['مضخات الحريق']]),
      boxes: cellText(row[columns['صناديق الإطفاء']]),
      pipes: cellText(row[columns['شبكة المواسير']]),
    }));
}

const STATUS_RULES: ReadonlyArray<[RegExp, string]> = [
  [/لا ?يوجد/, NO_SYSTEM],
  [/مفصول/, 'مفصولة عن الشبكة'],
  [/تالف/, 'تالفة'],
  [/مشترك/, 'مشتركة'],
  [/احلال/, REPLACE],
  [/مجد/, SCHEDULED],
  [/جيد|تمت/, WORKING],
];

export function componentStatus(raw: string): string {
  const text = normalizeArabic(raw);
  return STATUS_RULES.find(([pattern]) => pattern.test(text))?.[1] ?? NO_DATA;
}

export function alarmCoverageStatus(raw: string): string {
  const text = normalizeArabic(raw);
  if (/كامل/.test(text)) return 'يغطي كامل المبنى';
  if (/اجزاء/.test(text)) return 'يغطي أجزاء';
  const status = componentStatus(raw);
  return status === NO_SYSTEM ? 'لا يوجد' : status;
}

export function alarmTypeStatus(raw: string): string {
  const text = normalizeArabic(raw);
  if (/لا ?يوجد/.test(text)) return NO_SYSTEM;
  if (/معنون/.test(text)) return 'معنون';
  if (/عادي/.test(text)) return 'عادي';
  return NO_DATA;
}

export function hasExtinguisherNotes(raw: string): boolean {
  const text = normalizeArabic(raw);
  return /تحتاج/.test(text) && !/لا ?تحتاج/.test(text);
}

export const SUPPRESSION_AVAILABLE = 'يوجد نظام إطفاء';

export function suppressionStatus(row: Pick<FireSystemRow, 'pumps' | 'pipes' | 'boxes'>): string {
  if (!row.pumps && !row.pipes && !row.boxes) return NO_DATA;
  return componentStatus(row.pumps) === NO_SYSTEM && componentStatus(row.pipes) === NO_SYSTEM
    ? 'لا يوجد نظام إطفاء'
    : SUPPRESSION_AVAILABLE;
}

export function expiryStatus(value: string | null, today: string): string {
  if (!value) return 'غير محدد';
  const days = daysBetween(today, value);
  if (days < 0) return 'منتهية';
  if (days <= 30) return 'تنتهي خلال 30 يومًا';
  return days <= 90 ? 'من 31 إلى 90 يومًا' : 'أكثر من 90 يومًا';
}

export const REFILLED = 'تمت التعبئة';

export function refillStatus(row: Pick<FireVisitRow, 'co2' | 'fm200' | 'powder'>): string {
  return (row.co2 ?? 0) + (row.fm200 ?? 0) + (row.powder ?? 0) > 0 ? REFILLED : 'لم تتم التعبئة';
}

export function boxesStatus(row: Pick<FireVisitRow, 'boxesWorking' | 'boxesFaulty'>): string {
  if ((row.boxesFaulty ?? 0) > 0) return 'يوجد معطل';
  return (row.boxesWorking ?? 0) > 0 ? 'كلها تعمل' : 'جاري العمل عليها';
}

const TONES: Record<string, FireSafetyTone> = {
  [WORKING]: 'good', 'معنون': 'good', 'عادي': 'good', 'يغطي كامل المبنى': 'good',
  [SUPPRESSION_AVAILABLE]: 'good', 'أكثر من 90 يومًا': 'good', [REFILLED]: 'good', 'كلها تعمل': 'good',
  [SCHEDULED]: 'warn', 'يغطي أجزاء': 'warn', 'من 31 إلى 90 يومًا': 'warn', 'تنتهي خلال 30 يومًا': 'warn',
  'لم تتم التعبئة': 'warn', 'جاري العمل عليها': 'warn',
  [NO_SYSTEM]: 'bad', 'لا يوجد': 'bad', [REPLACE]: 'bad', 'تالفة': 'bad', 'مفصولة عن الشبكة': 'bad',
  'لا يوجد نظام إطفاء': 'bad', 'منتهية': 'bad', 'يوجد معطل': 'bad',
};

export function fireSafetyTone(status: string): FireSafetyTone {
  return TONES[status] ?? 'neutral';
}

export type FacetCount = { label: string; count: number; percent: number };

export function countFacet<Row>(rows: readonly Row[], read: (row: Row) => string): FacetCount[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(read(row), (counts.get(read(row)) ?? 0) + 1);
  return [...counts]
    .map(([label, count]) => ({ label, count, percent: Math.round((count / rows.length) * 100) }))
    .sort((left, right) => right.count - left.count);
}

export function matchesSchoolSearch(row: { schoolName: string; ministryNo?: string }, search: string): boolean {
  const wanted = normalizeArabic(search).toLocaleLowerCase();
  return !wanted
    || normalizeArabic(row.schoolName).toLocaleLowerCase().includes(wanted)
    || (row.ministryNo ?? '').includes(wanted);
}

export function googleSheetId(link: string): string | null {
  return link.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,})(?:[/?#]|$)/)?.[1] ?? null;
}
