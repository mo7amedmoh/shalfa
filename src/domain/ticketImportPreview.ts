import { normalizeMinistryNumber } from './imports';
import {
  isKnownTicketStatus,
  isOpenTicketStatus,
  type ParsedTicketImport,
  type RejectedTicketImportRow,
  type TicketImportRecord,
} from './ticketImport';

export interface ExistingTicketForPreview {
  case_id: string;
  priority_key: string;
  status_raw: string;
  slm_raw: string;
  created_at: string;
  resolved_at: string | null;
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
}

export interface TicketDatabaseStats {
  total: number;
  open: number;
  lastUploadAt: string | null;
  oldestCreatedAt: string | null;
  newestCreatedAt: string | null;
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
}: {
  parsed: ParsedTicketImport;
  existingTickets: readonly ExistingTicketForPreview[];
  schools: readonly TicketPreviewSchool[];
  priorities: readonly TicketPreviewPriority[];
  layerMappings: readonly TicketLayerMapping[];
}): TicketImportPreview {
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
    const preparedTicket = {
      ...ticket,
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

    const current = existingByCaseId.get(ticket.case_id);
    if (!current) {
      newRows.push({ ticket: preparedTicket, status: 'new', changes: [] });
      continue;
    }

    const changes: string[] = [];
    if (ticket.status_raw !== current.status_raw) changes.push('الحالة');
    if (ticket.slm_raw !== current.slm_raw) changes.push('SLM');
    if (!sameDate(ticket.resolved_at, current.resolved_at)) changes.push('تاريخ الحل');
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
    unknownPriorities: sortedCounts(unknownPriorities),
    unknownStatuses: sortedCounts(unknownStatuses),
    unknownLayers: [...unknownLayers.values()]
      .sort((left, right) => right.count - left.count || left.value.localeCompare(right.value, 'ar')),
  };
}
