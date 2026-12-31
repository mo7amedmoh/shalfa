import type { CurrentSchoolSupervisors } from './schoolSupervisors';
import { normalizeTicketText } from './ticketAnalysis';
import { isDirectFineTicket } from './ticketDirectFine';
import { ticketStatusGroup } from './ticketImport';
import {
  resolveTicketLayerCategory,
  type TicketLayerCategory,
  type TicketLayerCategoryMapping,
} from './ticketLayerClassification';
import { resolveTicketResponsible } from './ticketResponsibility';
import {
  calculateOpenTicketSla,
  MISSING_MODIFIED_DATE_STATUS,
  type TicketCategorySlaSetting,
  type TicketPrioritySlaSetting,
} from './ticketSla';

export const TICKET_BROWSER_COLUMNS = [
  'معرّف البلاغ',
  'تاريخ الإنشاء',
  'تاريخ التعديل',
  'تاريخ الحل',
  'مدة الحل (ساعة)',
  'الحالة',
  'حالة الالتزام',
  'الأولوية',
  'الفئة',
  'التصنيف',
  'الوصف',
  'المدرسة',
  'الرقم الوزاري',
  'الحي',
  'المسؤول',
  'نوع المسؤول',
  'حالة المنصة',
  'حالة SLM',
  'سبب الاستثناء',
  'غرامة مباشرة',
] as const;

export type TicketBrowserColumn = (typeof TICKET_BROWSER_COLUMNS)[number];

export interface ColumnSetting<T extends string> {
  label: T;
  visible: boolean;
}

export type TicketBrowserColumnSetting = ColumnSetting<TicketBrowserColumn>;

/** Columns of the on-screen table, grouped like the open tickets table. */
export const TICKET_BROWSER_DISPLAY_COLUMNS = [
  'البلاغ',
  'التصنيف والوصف',
  'المدرسة',
  'الأولوية',
  'الحالة والالتزام',
  'الحل',
  'حالة SLM',
] as const;

export type TicketBrowserDisplayColumn = (typeof TICKET_BROWSER_DISPLAY_COLUMNS)[number];
export type TicketBrowserDisplayColumnSetting = ColumnSetting<TicketBrowserDisplayColumn>;

const DEFAULT_EXPORT_VISIBLE = new Set<TicketBrowserColumn>([
  'معرّف البلاغ',
  'تاريخ الإنشاء',
  'الحالة',
  'حالة الالتزام',
  'الأولوية',
  'الفئة',
  'الوصف',
  'المدرسة',
  'المسؤول',
  'غرامة مباشرة',
]);
const DEFAULT_DISPLAY_VISIBLE = new Set<TicketBrowserDisplayColumn>(
  TICKET_BROWSER_DISPLAY_COLUMNS.filter((label) => label !== 'حالة SLM'),
);

function defaultColumnSettings<T extends string>(
  columns: readonly T[],
  defaults: ReadonlySet<T>,
): ColumnSetting<T>[] {
  return columns.map((label) => ({ label, visible: defaults.has(label) }));
}

function normalizeColumnSettings<T extends string>(
  value: unknown,
  columns: readonly T[],
  defaults: ReadonlySet<T>,
  required: T,
): ColumnSetting<T>[] {
  if (!Array.isArray(value)) return defaultColumnSettings(columns, defaults);
  const known = new Set<string>(columns);
  const settings: ColumnSetting<T>[] = [];
  const seen = new Set<T>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { label?: unknown; visible?: unknown };
    if (typeof candidate.label !== 'string' || !known.has(candidate.label)) continue;
    const label = candidate.label as T;
    if (seen.has(label)) continue;
    seen.add(label);
    settings.push({ label, visible: label === required || candidate.visible === true });
  }
  for (const label of columns) {
    if (!seen.has(label)) settings.push({ label, visible: defaults.has(label) });
  }
  return settings;
}

export function defaultTicketBrowserColumnSettings(): TicketBrowserColumnSetting[] {
  return defaultColumnSettings(TICKET_BROWSER_COLUMNS, DEFAULT_EXPORT_VISIBLE);
}

export function normalizeTicketBrowserColumnSettings(value: unknown): TicketBrowserColumnSetting[] {
  return normalizeColumnSettings(value, TICKET_BROWSER_COLUMNS, DEFAULT_EXPORT_VISIBLE, 'معرّف البلاغ');
}

export function defaultTicketBrowserDisplayColumnSettings(): TicketBrowserDisplayColumnSetting[] {
  return defaultColumnSettings(TICKET_BROWSER_DISPLAY_COLUMNS, DEFAULT_DISPLAY_VISIBLE);
}

export function normalizeTicketBrowserDisplayColumnSettings(value: unknown): TicketBrowserDisplayColumnSetting[] {
  return normalizeColumnSettings(value, TICKET_BROWSER_DISPLAY_COLUMNS, DEFAULT_DISPLAY_VISIBLE, 'البلاغ');
}

export function moveTicketBrowserColumn<T extends string>(
  settings: readonly ColumnSetting<T>[],
  index: number,
  direction: -1 | 1,
): ColumnSetting<T>[] {
  const target = index + direction;
  if (index < 0 || target < 0 || target >= settings.length) return [...settings];
  const next = [...settings];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export type TicketBrowserStatus = 'open' | 'closed' | 'cancelled' | 'manual';
export type TicketBrowserCompliance = 'breached' | 'warning' | 'within' | 'excluded' | 'unknown' | 'missing-modified-date';

export const TICKET_BROWSER_STATUS_LABELS: Record<TicketBrowserStatus, string> = {
  open: 'مفتوح',
  closed: 'مغلق',
  cancelled: 'ملغى',
  manual: 'مستثنى يدويًا (حُل فعليًا)',
};

export const TICKET_BROWSER_COMPLIANCE_LABELS: Record<TicketBrowserCompliance, string> = {
  breached: 'مخترق',
  warning: 'تحذير',
  within: 'ملتزم',
  excluded: 'مستبعد',
  unknown: 'مهلة غير معرفة',
  'missing-modified-date': MISSING_MODIFIED_DATE_STATUS,
};

export interface StoredTicketInput {
  id: string;
  case_id: string;
  priority_id: string | null;
  priority_key: string;
  status_raw: string;
  slm_raw: string;
  created_at: string;
  resolved_at: string | null;
  modified_at?: string | null;
  last_uploaded_at?: string;
  description: string;
  layer2_raw: string | null;
  layer2_key: string | null;
  layer3_raw: string | null;
  layer3_key: string | null;
  school_id: string | null;
  school_no_raw: string | null;
  manual_resolved: boolean;
  manual_resolved_reason: string | null;
}

export interface TicketBrowserReferences {
  priorities: ReadonlyArray<TicketPrioritySlaSetting & { label: string }>;
  categories: ReadonlyArray<TicketLayerCategory & TicketCategorySlaSetting & { label?: string }>;
  layerMappings: ReadonlyArray<TicketLayerCategoryMapping & { display_text: string }>;
  schools: ReadonlyArray<{ id: string; name: string | null; ministry_no: string | null; neighbourhood: string | null }>;
  currentSupervisors: readonly CurrentSchoolSupervisors[];
}

export interface TicketBrowserRow {
  ticket: StoredTicketInput;
  status: TicketBrowserStatus;
  compliance: TicketBrowserCompliance;
  priorityLabel: string;
  categoryKey: string;
  categoryLabel: string;
  classification: string;
  schoolName: string;
  ministryNo: string;
  neighbourhood: string;
  responsible: string;
  responsibleRole: string;
  resolutionHours: number | null;
  directFine: boolean;
}

const BREACHED_SLM = normalizeTicketText('تم اختراقه');

function findPriority(ticket: StoredTicketInput, references: TicketBrowserReferences) {
  return ticket.priority_id
    ? references.priorities.find(({ id }) => id === ticket.priority_id)
    : references.priorities.find(({ key }) => normalizeTicketText(key) === normalizeTicketText(ticket.priority_key));
}

function layerText(ticket: StoredTicketInput, references: TicketBrowserReferences): string {
  const layer3 = ticket.layer3_key
    ? references.layerMappings.find(({ kind, raw_key }) => kind === 'layer3' && raw_key === ticket.layer3_key)
    : undefined;
  const layer2 = ticket.layer2_key
    ? references.layerMappings.find(({ kind, raw_key }) => kind === 'layer2' && raw_key === ticket.layer2_key)
    : undefined;
  return layer3?.display_text || layer2?.display_text || ticket.layer3_raw || ticket.layer2_raw || '';
}

/**
 * Derives display fields for every stored ticket with the same rules as the analysis:
 * manual exceptions count as closed and not breached, closed tickets use the SLM column,
 * open tickets use the live priority deadlines, cancelled tickets are excluded.
 */
export function buildTicketBrowserRows(
  tickets: readonly StoredTicketInput[],
  references: TicketBrowserReferences,
  now: Date = new Date(),
): TicketBrowserRow[] {
  const schoolsById = new Map(references.schools.map((school) => [school.id, school]));
  const prepared = tickets.map((ticket) => {
    let categoryKey = '';
    let responsibilityOverride: TicketLayerCategoryMapping['responsibility_override'] = null;
    try {
      const category = resolveTicketLayerCategory(ticket, references.layerMappings, references.categories);
      categoryKey = category.categoryKey;
      responsibilityOverride = category.responsibilityOverride;
    } catch {
      categoryKey = '';
    }
    const status: TicketBrowserStatus = ticket.manual_resolved
      ? 'manual'
      : ticketStatusGroup(ticket.status_raw);
    return { ticket, categoryKey, responsibilityOverride, status, priority: findPriority(ticket, references) };
  });

  const openSla = new Map(calculateOpenTicketSla(
    prepared
      .filter(({ status, priority, categoryKey }) => status === 'open' && priority && categoryKey)
      .map(({ ticket, categoryKey, responsibilityOverride }) => ({
        id: ticket.id,
        status_raw: ticket.status_raw,
        priority_id: ticket.priority_id,
        priority_key: ticket.priority_key,
        category_key: categoryKey,
        responsibility_override: responsibilityOverride,
        school_id: ticket.school_id,
        created_at: ticket.created_at,
        manual_resolved: ticket.manual_resolved,
        slm_raw: ticket.slm_raw,
        modified_at: ticket.modified_at,
        last_uploaded_at: ticket.last_uploaded_at,
      })),
    references.priorities,
    references.categories,
    references.currentSupervisors,
    now,
  ).map((result) => [result.ticketId, result.slaStatus]));

  return prepared.map(({ ticket, categoryKey, responsibilityOverride, status, priority }) => {
    let responsible = 'غير مسند';
    let responsibleRole = 'غير مسند';
    if (categoryKey) {
      try {
        const details = resolveTicketResponsible(
          { id: ticket.id, category_key: categoryKey, responsibility_override: responsibilityOverride, school_id: ticket.school_id },
          references.categories,
          references.currentSupervisors,
        );
        responsible = details.responsible;
        responsibleRole = details.role;
      } catch {
        // Unknown category: keep the ticket visible as unassigned.
      }
    }

    let compliance: TicketBrowserCompliance;
    if (status === 'cancelled') compliance = 'excluded';
    else if (status === 'manual') compliance = 'within';
    else if (status === 'closed') {
      compliance = normalizeTicketText(ticket.slm_raw) === BREACHED_SLM ? 'breached' : 'within';
    } else {
      const sla = openSla.get(ticket.id);
      compliance = sla === MISSING_MODIFIED_DATE_STATUS ? 'missing-modified-date' : sla === 'مخترق' ? 'breached' : sla === 'تحذير' ? 'warning' : sla ? 'within' : 'unknown';
    }

    const createdAt = Date.parse(ticket.created_at);
    const resolvedAt = ticket.resolved_at ? Date.parse(ticket.resolved_at) : Number.NaN;
    const resolutionHours = status === 'closed' && Number.isFinite(createdAt) && Number.isFinite(resolvedAt)
      && resolvedAt >= createdAt
      ? Math.round(((resolvedAt - createdAt) / 3_600_000) * 10) / 10
      : null;
    const school = ticket.school_id ? schoolsById.get(ticket.school_id) : undefined;

    return {
      ticket,
      status,
      compliance,
      priorityLabel: priority?.label || ticket.priority_key || '',
      categoryKey,
      categoryLabel: references.categories.find(({ key }) => key === categoryKey)?.label?.trim() || categoryKey,
      classification: layerText(ticket, references),
      schoolName: school?.name?.trim() || '',
      ministryNo: school?.ministry_no?.trim() || ticket.school_no_raw?.trim() || '',
      neighbourhood: school?.neighbourhood?.trim() || '',
      responsible,
      responsibleRole,
      resolutionHours,
      directFine: isDirectFineTicket({ ...ticket, category_key: categoryKey }),
    };
  });
}

export interface TicketBrowserFilters {
  fromDate: string;
  toDate: string;
  status: 'all' | TicketBrowserStatus | 'not-cancelled';
  compliance: 'all' | TicketBrowserCompliance;
  priority: string;
  category: string;
  responsible: string;
  school: string;
  search: string;
  directFineOnly: boolean;
}

export const DEFAULT_TICKET_BROWSER_FILTERS: TicketBrowserFilters = {
  fromDate: '',
  toDate: '',
  status: 'all',
  compliance: 'all',
  priority: 'all',
  category: 'all',
  responsible: 'all',
  school: '',
  search: '',
  directFineOnly: false,
};

function searchText(value: string): string {
  return normalizeTicketText(value).replace(/[ءؤئ]/g, '');
}

function riyadhDate(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  return new Date(time + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function filterTicketBrowserRows(
  rows: readonly TicketBrowserRow[],
  filters: TicketBrowserFilters,
): TicketBrowserRow[] {
  const school = searchText(filters.school);
  const search = searchText(filters.search);
  return rows.filter((row) => {
    if (filters.directFineOnly && !row.directFine) return false;
    const created = riyadhDate(row.ticket.created_at);
    if (filters.fromDate && created < filters.fromDate) return false;
    if (filters.toDate && created > filters.toDate) return false;
    if (filters.status === 'not-cancelled' ? row.status === 'cancelled'
      : filters.status !== 'all' && row.status !== filters.status) return false;
    if (filters.compliance !== 'all' && row.compliance !== filters.compliance) return false;
    if (filters.priority !== 'all' && row.priorityLabel !== filters.priority) return false;
    if (filters.category !== 'all' && row.categoryKey !== filters.category) return false;
    if (filters.responsible !== 'all' && row.responsible !== filters.responsible) return false;
    if (school && !searchText(`${row.schoolName} ${row.ministryNo} ${row.neighbourhood}`).includes(school)) return false;
    if (search && !searchText(`${row.ticket.case_id} ${row.ticket.description} ${row.classification}`).includes(search)) return false;
    return true;
  }).sort((left, right) => (
    right.ticket.created_at.localeCompare(left.ticket.created_at)
    || left.ticket.case_id.localeCompare(right.ticket.case_id)
  ));
}

export function ticketBrowserCellText(
  row: TicketBrowserRow,
  column: TicketBrowserColumn,
  format: { dateTime: (value: string) => string; number: (value: number) => string },
): string {
  switch (column) {
    case 'معرّف البلاغ': return row.ticket.case_id;
    case 'تاريخ الإنشاء': return format.dateTime(row.ticket.created_at);
    case 'تاريخ التعديل': return row.ticket.modified_at ? format.dateTime(row.ticket.modified_at) : '';
    case 'تاريخ الحل': return row.ticket.resolved_at ? format.dateTime(row.ticket.resolved_at) : '';
    case 'مدة الحل (ساعة)': return row.resolutionHours === null ? '' : format.number(row.resolutionHours);
    case 'الحالة': return TICKET_BROWSER_STATUS_LABELS[row.status];
    case 'حالة الالتزام': return TICKET_BROWSER_COMPLIANCE_LABELS[row.compliance];
    case 'الأولوية': return row.priorityLabel;
    case 'الفئة': return row.categoryLabel;
    case 'التصنيف': return row.classification;
    case 'الوصف': return row.ticket.description;
    case 'المدرسة': return row.schoolName;
    case 'الرقم الوزاري': return row.ministryNo;
    case 'الحي': return row.neighbourhood;
    case 'المسؤول': return row.responsible;
    case 'نوع المسؤول': return row.responsibleRole;
    case 'حالة المنصة': return row.ticket.status_raw;
    case 'حالة SLM': return row.ticket.slm_raw;
    case 'سبب الاستثناء': return row.ticket.manual_resolved_reason ?? '';
    case 'غرامة مباشرة': return row.directFine ? 'نعم' : 'لا';
  }
}
