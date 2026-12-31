import { normalizeMinistryNumber } from './imports';
import {
  isKnownTicketStatus,
  isOpenTicketStatus,
  type ParsedTicketImport,
  type RejectedTicketImportRow,
  type TicketImportRecord,
} from './ticketImport';
import { normalizeTicketText } from './ticketAnalysis';
import { resolveTicketSlaWindow } from './ticketSla';

export interface ExistingTicketForPreview {
  case_id: string;
  priority_key: string;
  status_raw: string;
  slm_raw: string;
  created_at: string;
  resolved_at: string | null;
  modified_at?: string | null;
  last_uploaded_at?: string;
  description: string;
  layer2_raw?: string | null;
  layer2_key: string | null;
  layer3_raw?: string | null;
  layer3_key: string | null;
  school_id: string | null;
  school_no_raw: string | null;
  manual_resolved?: boolean;
}

export interface TicketPreviewSchool {
  id: string;
  ministry_key: string;
  plan_scope: boolean;
}

export interface TicketLayerMapping {
  kind: 'layer2' | 'layer3';
  raw_key: string;
}

export interface TicketPreviewPriority {
  id: string;
  key: string;
  resolve_hours?: number;
}

export type TicketPreviewRowStatus = 'new' | 'updated' | 'unchanged';

export interface TicketPreviewRow {
  ticket: TicketImportRecord;
  status: TicketPreviewRowStatus;
  changes: string[];
}

export interface TicketPreviewValueCount {
  value: string;
  count: number;
}

export interface TicketImportPreview {
  totalRows: number;
  newRows: TicketPreviewRow[];
  updatedRows: TicketPreviewRow[];
  unchangedRows: TicketPreviewRow[];
  rejectedRows: RejectedTicketImportRow[];
  unmatchedSchools: TicketPreviewValueCount[];
  unknownStatuses: TicketPreviewValueCount[];
  unknownPriorities: TicketPreviewValueCount[];
  unknownLayers: Array<TicketPreviewValueCount & { kind: 'layer2' | 'layer3' }>;
  fileDateRange: { first: string; last: string } | null;
  latestDatabaseDate: string | null;
  fileIsOlder: boolean;
  /** Open tickets whose SLA was renewed on the platform but came without a modification date. */
  missingModifiedDates: string[];
  modifiedColumnMissing: boolean;
}

export interface TicketDatabaseStats {
  total: number;
  open: number;
  lastUploadAt: string | null;
  oldestCreatedAt: string | null;
  newestCreatedAt: string | null;
  missingModifiedDates: string[];
  unknownPriorities: TicketPreviewValueCount[];
  unknownStatuses: TicketPreviewValueCount[];
  unknownLayers: Array<TicketPreviewValueCount & { kind: 'layer2' | 'layer3' }>;
}

function resolveSchoolId(
  schoolNumber: string | null | undefined,
  schoolsByMinistryKey: ReadonlyMap<string, readonly TicketPreviewSchool[]>,
): string | null {
  const ministryKey = normalizeMinistryNumber(schoolNumber ?? '');
  if (!ministryKey) return null;

  const candidates = schoolsByMinistryKey.get(ministryKey) ?? [];
  const matches = candidates.length > 1 ? candidates.filter((school) => school.plan_scope) : candidates;
  if (matches.length <= 1) return matches[0]?.id ?? null;
  const inScope = matches.filter((school) => school.plan_scope);
  return inScope.length === 1 ? inScope[0].id : null;
}

function addCount(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function sameDate(left: string | null, right: string | null): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  return Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime === rightTime;
}

type SlaWindowTicket = Pick<
  ExistingTicketForPreview,
  'case_id' | 'priority_key' | 'status_raw' | 'slm_raw' | 'created_at' | 'modified_at' | 'manual_resolved'
>;

function openTicketSlaWindow(
  ticket: SlaWindowTicket,
  hoursByPriority: ReadonlyMap<string, number | undefined>,
  uploadedAt: string | undefined,
) {
  const hours = hoursByPriority.get(normalizeTicketText(ticket.priority_key));
  if (!hours || !isOpenTicketStatus(ticket.status_raw, ticket.manual_resolved)) return null;
  return resolveTicketSlaWindow({
    id: ticket.case_id,
    created_at: ticket.created_at,
    slm_raw: ticket.slm_raw,
    modified_at: ticket.modified_at,
    last_uploaded_at: uploadedAt,
  }, hours);
}

function resolveHoursByPriority(priorities: readonly TicketPreviewPriority[]) {
  return new Map(priorities.map(({ key, resolve_hours }) => [normalizeTicketText(key), resolve_hours]));
}

function sortedCounts(counts: ReadonlyMap<string, number>): TicketPreviewValueCount[] {
  return [...counts].map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'ar'));
}

function schoolValue(
  schoolId: string | null,
  schoolNumber: string | null | undefined,
  schoolsByMinistryKey: ReadonlyMap<string, readonly TicketPreviewSchool[]>,
): string {
  const resolvedId = schoolId ?? resolveSchoolId(schoolNumber, schoolsByMinistryKey);
  return resolvedId ? `school:${resolvedId}` : `number:${normalizeMinistryNumber(schoolNumber ?? '')}`;
}

export function buildTicketImportPreview({
  parsed,
  existingTickets,
  schools,
  priorities,
  layerMappings,
  now = new Date(),
}: {
  parsed: ParsedTicketImport;
  existingTickets: readonly ExistingTicketForPreview[];
  schools: readonly TicketPreviewSchool[];
  priorities: readonly TicketPreviewPriority[];
  layerMappings: readonly TicketLayerMapping[];
  now?: Date;
}): TicketImportPreview {
  const uploadedAt = now.toISOString();
  const hoursByPriority = resolveHoursByPriority(priorities);
  const missingModifiedDates: string[] = [];
  const existingByCaseId = new Map(existingTickets.map((ticket) => [ticket.case_id, ticket]));
  const schoolsByMinistryKey = new Map<string, TicketPreviewSchool[]>();
  for (const school of schools) {
    const key = normalizeMinistryNumber(school.ministry_key);
    if (!key) continue;
    const candidates = schoolsByMinistryKey.get(key) ?? [];
    candidates.push(school);
    schoolsByMinistryKey.set(key, candidates);
  }

  const priorityIds = new Map(priorities.map(({ key, id }) => [key, id]));
  const knownPriorities = new Set(priorityIds.keys());
  const knownLayers = new Set(layerMappings.map(({ kind, raw_key }) => `${kind}|${raw_key}`));
  const unmatchedSchools = new Map<string, number>();
  const unknownStatuses = new Map<string, number>();
  const unknownPriorities = new Map<string, number>();
  const unknownLayers = new Map<string, { value: string; kind: 'layer2' | 'layer3'; count: number }>();
  const newRows: TicketPreviewRow[] = [];
  const updatedRows: TicketPreviewRow[] = [];
  const unchangedRows: TicketPreviewRow[] = [];

  for (const ticket of parsed.tickets) {
    if (!isKnownTicketStatus(ticket.status_raw)) {
      addCount(unknownStatuses, ticket.status_raw || 'بدون قيمة');
    }

    const schoolId = resolveSchoolId(ticket.school_no_raw, schoolsByMinistryKey);
    const current = existingByCaseId.get(ticket.case_id);
    // A file without the modification date keeps the stored one, unless its renewed SLA has ended
    // too: the platform still says "within", so the ticket was modified again.
    let modifiedAt = ticket.modified_at;
    if (!modifiedAt && current?.modified_at) {
      const stored = openTicketSlaWindow({ ...ticket, modified_at: current.modified_at }, hoursByPriority, uploadedAt);
      if (stored?.basis !== 'modified' || stored.deadlineAt > now) modifiedAt = current.modified_at;
    }
    const preparedTicket = {
      ...ticket,
      modified_at: modifiedAt,
      priority_id: priorityIds.get(ticket.priority_key) ?? null,
      school_id: schoolId,
    };
    if (!schoolId) addCount(unmatchedSchools, ticket.school_no_raw || 'بدون رقم مدرسة');

    if (!knownPriorities.has(ticket.priority_key)) {
      addCount(unknownPriorities, ticket.priority_key || 'بدون قيمة');
    }

    for (const [kind, value] of [
      ['layer2', ticket.layer2_key],
      ['layer3', ticket.layer3_key],
    ] as const) {
      if (!value || knownLayers.has(`${kind}|${value}`)) continue;
      const mapKey = `${kind}|${value}`;
      const current = unknownLayers.get(mapKey);
      if (current) current.count += 1;
      else unknownLayers.set(mapKey, { value: kind === 'layer2' ? ticket.layer2_raw ?? value : ticket.layer3_raw ?? value, kind, count: 1 });
    }

    const slaWindow = openTicketSlaWindow(
      { ...preparedTicket, manual_resolved: current?.manual_resolved }, hoursByPriority, uploadedAt,
    );
    if (slaWindow?.basis === 'missing-modified-date') missingModifiedDates.push(ticket.case_id);

    if (!current) {
      newRows.push({ ticket: preparedTicket, status: 'new', changes: [] });
      continue;
    }

    const changes: string[] = [];
    if (ticket.status_raw !== current.status_raw) changes.push('الحالة');
    if (ticket.slm_raw !== current.slm_raw) changes.push('SLM');
    if (!sameDate(ticket.resolved_at, current.resolved_at)) changes.push('تاريخ الحل');
    if (!sameDate(modifiedAt, current.modified_at ?? null)) changes.push('تاريخ التعديل');
    // Saving moves the upload time past the original deadline, which proves the SLA was renewed.
    if (slaWindow && slaWindow.basis !== 'created' && ticket.slm_raw === current.slm_raw
      && openTicketSlaWindow(current, hoursByPriority, current.last_uploaded_at)?.basis === 'created') {
      changes.push('تجديد المهلة');
    }
    if (ticket.priority_key !== current.priority_key) changes.push('الأولوية');
    if (ticket.layer2_key !== current.layer2_key || ticket.layer3_key !== current.layer3_key) changes.push('الطبقات');
    if (ticket.description !== current.description) changes.push('الوصف');
    if (
      schoolValue(schoolId, ticket.school_no_raw, schoolsByMinistryKey)
      !== schoolValue(current.school_id, current.school_no_raw, schoolsByMinistryKey)
    ) changes.push('المدرسة');

    if (changes.length) updatedRows.push({ ticket: preparedTicket, status: 'updated', changes });
    else unchangedRows.push({ ticket: preparedTicket, status: 'unchanged', changes: [] });
  }

  const fileDates = parsed.tickets.map(({ created_at }) => created_at)
    .filter((date) => Number.isFinite(Date.parse(date)))
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  const databaseDates = existingTickets.map(({ created_at }) => created_at)
    .filter((date) => Number.isFinite(Date.parse(date)))
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  const firstFileDate = fileDates[0] ?? null;
  const lastFileDate = fileDates[fileDates.length - 1] ?? null;
  const latestDatabaseDate = databaseDates[databaseDates.length - 1] ?? null;

  return {
    totalRows: parsed.tickets.length + parsed.rejectedRows.length,
    newRows,
    updatedRows,
    unchangedRows,
    rejectedRows: parsed.rejectedRows,
    unmatchedSchools: sortedCounts(unmatchedSchools),
    unknownStatuses: sortedCounts(unknownStatuses),
    unknownPriorities: sortedCounts(unknownPriorities),
    unknownLayers: [...unknownLayers.values()]
      .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'ar')),
    fileDateRange: firstFileDate && lastFileDate ? { first: firstFileDate, last: lastFileDate } : null,
    latestDatabaseDate,
    fileIsOlder: Boolean(
      lastFileDate && latestDatabaseDate && Date.parse(lastFileDate) < Date.parse(latestDatabaseDate),
    ),
    missingModifiedDates: [...new Set(missingModifiedDates)],
    modifiedColumnMissing: parsed.modifiedColumnMissing ?? false,
  };
}

export function buildTicketDatabaseStats({
  tickets,
  priorities,
  layerMappings,
}: {
  tickets: readonly (ExistingTicketForPreview & { last_uploaded_at: string })[];
  priorities: readonly TicketPreviewPriority[];
  layerMappings: readonly TicketLayerMapping[];
}): TicketDatabaseStats {
  const knownPriorities = new Set(priorities.map(({ key }) => key));
  const hoursByPriority = resolveHoursByPriority(priorities);
  const knownLayers = new Set(layerMappings.map(({ kind, raw_key }) => `${kind}|${raw_key}`));
  const unknownPriorities = new Map<string, number>();
  const unknownStatuses = new Map<string, number>();
  const unknownLayers = new Map<string, { value: string; kind: 'layer2' | 'layer3'; count: number }>();
  for (const ticket of tickets) {
    if (!isKnownTicketStatus(ticket.status_raw)) {
      addCount(unknownStatuses, ticket.status_raw || 'بدون قيمة');
    }

    if (!knownPriorities.has(ticket.priority_key)) {
      addCount(unknownPriorities, ticket.priority_key || 'بدون قيمة');
    }
    for (const [kind, key, raw] of [
      ['layer2', ticket.layer2_key, ticket.layer2_raw],
      ['layer3', ticket.layer3_key, ticket.layer3_raw],
    ] as const) {
      if (!key || knownLayers.has(`${kind}|${key}`)) continue;
      const mapKey = `${kind}|${key}`;
      const current = unknownLayers.get(mapKey);
      if (current) current.count += 1;
      else unknownLayers.set(mapKey, { value: raw ?? key, kind, count: 1 });
    }
  }

  const orderedDates = (values: readonly string[]) => values
    .filter((value) => Number.isFinite(Date.parse(value)))
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  const createdDates = orderedDates(tickets.map(({ created_at }) => created_at));
  const uploadDates = orderedDates(tickets.map(({ last_uploaded_at }) => last_uploaded_at));

  return {
    total: tickets.length,
    open: tickets.filter(({ status_raw, manual_resolved }) => isOpenTicketStatus(status_raw, manual_resolved)).length,
    lastUploadAt: uploadDates[uploadDates.length - 1] ?? null,
    oldestCreatedAt: createdDates[0] ?? null,
    newestCreatedAt: createdDates[createdDates.length - 1] ?? null,
    missingModifiedDates: tickets
      .filter((ticket) => openTicketSlaWindow(ticket, hoursByPriority, ticket.last_uploaded_at)?.basis === 'missing-modified-date')
      .map(({ case_id }) => case_id),
    unknownPriorities: sortedCounts(unknownPriorities),
    unknownStatuses: sortedCounts(unknownStatuses),
    unknownLayers: [...unknownLayers.values()]
      .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'ar')),
  };
}
