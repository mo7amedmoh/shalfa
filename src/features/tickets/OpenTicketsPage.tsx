import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, FileSpreadsheet } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { usePermission } from '../../app/permissionContext';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import {
  calculateOpenTicketSla,
  MISSING_MODIFIED_DATE_STATUS,
  resolveTicketSlaWindow,
  type TicketSlaRecord,
  type TicketSlaResult,
} from '../../domain/ticketSla';
import { resolveTicketLayerCategory } from '../../domain/ticketLayerClassification';
import {
  createTicketSchoolSearchMatcher,
  normalizeTicketText,
} from '../../domain/ticketAnalysis';
import { DIRECT_FINE_HINT, DIRECT_FINE_LABEL, isDirectFineTicket } from '../../domain/ticketDirectFine';
import { isOpenTicketStatus } from '../../domain/ticketImport';
import { ticketDatabaseRowSchema, ticketCategoryRowSchema } from '../../domain/ticketDatabaseSchema';
import { TICKET_RESPONSIBLE_LABELS } from '../../domain/ticketResponsibility';
import { exportBrandedXlsx } from '../../lib/brandedXlsx';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { loadCurrentSchoolSupervisors } from '../../lib/schoolSupervisors';
import { saveTicketManualResolution, saveTicketManualResolutions } from './ticketManualResolution';
import { TicketModifiedDateAlert } from './TicketModifiedDateAlert';
import { TicketManualResolutionDialog } from './TicketManualResolutionDialog';
import {
  defaultOpenTicketColumnSettings,
  moveOpenTicketColumn,
  normalizeOpenTicketColumnSettings,
  OPEN_TICKET_EXPORT_COLUMNS,
  type OpenTicketColumn,
  type OpenTicketExportColumn,
  type OpenTicketColumnSetting,
} from './openTicketColumns';
import { loadTicketPriorityRules, checkTicketPriority, type TicketPriorityCheck } from '../../domain/ticketPriorityRules';

const PAGE_SIZE = 25;
const STATUS_SCAN_SIZE = 500;
const COLUMN_STORAGE_PREFIX = 'shalfa:open-tickets:columns:v2:';
const OPEN_TICKET_COLUMN_WIDTHS: Record<OpenTicketColumn, number> = {
  'البلاغ': 180,
  'التصنيف والوصف': 340,
  'المدرسة': 235,
  'الأولوية': 135,
  'الوقت المتبقي وحالة SLA': 220,
  'حالة SLM': 170,
};

const prioritySchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  sort_order: z.number(),
  is_critical: z.boolean(),
  receive_hours: z.number(),
  resolve_hours: z.number(),
  warning_pct: z.number(),
});
const layerMappingSchema = z.object({
  kind: z.enum(['layer2', 'layer3']),
  raw_key: z.string(),
  display_text: z.string(),
  category_id: z.string().nullable(),
  override_category_id: z.string().nullable(),
  responsibility_override: z.enum(['maintenance', 'cleaning', 'contractor_elevators', 'contractor_safety']).nullable(),
});
const schoolSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  ministry_no: z.string().nullable(),
});

type Priority = z.infer<typeof prioritySchema>;
type TicketRow = z.infer<typeof ticketDatabaseRowSchema>;
type OpenTicketPage = {
  tickets: Array<{
    ticket: TicketRow;
    assignee: string | null;
    deadlineAt: Date;
    remainingTime: { hours: number; minutes: number; isNegative: boolean };
    slaStatus: TicketSlaResult['slaStatus'] | 'مهلة غير معرفة';
    renewedAt: Date | null;
    withinByPlatform: boolean;
    priorityCheck: TicketPriorityCheck;
  }>;
  hasMore: boolean;
};

async function loadReferences() {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [priorityRows, categoryRows, layerRows, schoolRows, currentSupervisors, priorityRules] = await Promise.all([
    fetchAllPages<unknown>((from, to) => client.from('ticket_priorities')
      .select('id,key,label,sort_order,is_critical,receive_hours,resolve_hours,warning_pct').order('sort_order').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_categories')
      .select(APP_SCHEMA_SELECT.ticketCategories).order('sort_order').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_layer_map')
      .select('kind,raw_key,display_text,category_id,override_category_id,responsibility_override').order('kind').order('raw_key').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('schools')
      .select('id,name,ministry_no').order('name').order('id').range(from, to)),
    loadCurrentSchoolSupervisors(),
    loadTicketPriorityRules(),
  ]);
  return {
    priorities: z.array(prioritySchema).parse(priorityRows),
    categories: z.array(ticketCategoryRowSchema).parse(categoryRows),
    layerMappings: z.array(layerMappingSchema).parse(layerRows),
    schools: z.array(schoolSchema).parse(schoolRows),
    currentSupervisors,
    priorityRules,
  };
}

type References = Awaited<ReturnType<typeof loadReferences>>;
type SchoolSearchMatcher = ReturnType<typeof createTicketSchoolSearchMatcher>;

function ticketStreamQuery(priority: Priority, source: 'id' | 'key') {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  let query = client.from('tickets')
    .select(APP_SCHEMA_SELECT.ticketDatabasePreview)
    .order('created_at')
    .order('case_id');
  query = source === 'id'
    ? query.eq('priority_id', priority.id)
    : query.is('priority_id', null).eq('priority_key', priority.key);
  return query;
}

function queryTicketStream(
  priority: Priority,
  source: 'id' | 'key',
  limit: number,
  schoolMatcher: SchoolSearchMatcher,
): Promise<{ rows: TicketRow[]; hasMore: boolean }> {
  const openRows: TicketRow[] = [];
  let offset = 0;

  return (async () => {
    while (openRows.length <= limit) {
      const { data, error } = await ticketStreamQuery(priority, source)
        .range(offset, offset + STATUS_SCAN_SIZE - 1);
      if (error) throw error;
      const page = data ?? [];
      openRows.push(...z.array(ticketDatabaseRowSchema).parse(page).filter(
        (ticket) => isOpenTicketStatus(ticket.status_raw, ticket.manual_resolved)
          && (!schoolMatcher || schoolMatcher(ticket)),
      ));
      offset += page.length;
      if (page.length < STATUS_SCAN_SIZE) break;
    }
    return { rows: openRows.slice(0, limit), hasMore: openRows.length > limit };
  })();
}

async function queryAllTicketStream(
  priority: Priority,
  source: 'id' | 'key',
  schoolMatcher: SchoolSearchMatcher,
): Promise<TicketRow[]> {
  const openRows: TicketRow[] = [];
  for (let offset = 0; ; offset += STATUS_SCAN_SIZE) {
    const { data, error } = await ticketStreamQuery(priority, source)
      .range(offset, offset + STATUS_SCAN_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    openRows.push(...z.array(ticketDatabaseRowSchema).parse(page).filter(
      (ticket) => isOpenTicketStatus(ticket.status_raw, ticket.manual_resolved)
        && (!schoolMatcher || schoolMatcher(ticket)),
    ));
    if (page.length < STATUS_SCAN_SIZE) return openRows;
  }
}

async function loadPriorityRows(
  priority: Priority,
  limit: number,
  schoolMatcher: SchoolSearchMatcher,
): Promise<{ rows: TicketRow[]; hasMore: boolean }> {
  const [byId, withoutId] = await Promise.all([
    queryTicketStream(priority, 'id', limit, schoolMatcher),
    queryTicketStream(priority, 'key', limit, schoolMatcher),
  ]);
  const rows = [...byId.rows, ...withoutId.rows]
    .sort((left, right) => left.created_at.localeCompare(right.created_at) || left.case_id.localeCompare(right.case_id))
    .slice(0, limit);
  return {
    rows,
    hasMore: byId.hasMore || withoutId.hasMore || byId.rows.length + withoutId.rows.length > limit,
  };
}

async function loadUnconfiguredPriorityRows(references: References): Promise<TicketRow[]> {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const configuredIds = references.priorities.map(({ id }) => id);
  const configuredKeys = new Set(references.priorities.map(({ key }) => normalizeTicketText(key)));
  const requests = [
    (from: number, to: number) => client.from('tickets')
      .select(APP_SCHEMA_SELECT.ticketDatabasePreview)
      .not('priority_id', 'in', `(${configuredIds.join(',')})`)
      .order('created_at').order('case_id').range(from, to),
    (from: number, to: number) => client.from('tickets')
      .select(APP_SCHEMA_SELECT.ticketDatabasePreview)
      .is('priority_id', null)
      .order('created_at').order('case_id').range(from, to),
  ];
  const pages = await Promise.all(requests.map((request) => fetchAllPages<unknown>(request)));
  const unique = new Map<string, TicketRow>();
  for (const ticket of z.array(ticketDatabaseRowSchema).parse(pages.flat())) {
    if (!isOpenTicketStatus(ticket.status_raw, ticket.manual_resolved)) continue;
    const hasConfiguredKey = configuredKeys.has(normalizeTicketText(ticket.priority_key));
    if (ticket.priority_id === null && hasConfiguredKey) continue;
    unique.set(ticket.id, ticket);
  }
  return [...unique.values()];
}

async function loadAllPriorityRows(
  priority: Priority,
  schoolMatcher: SchoolSearchMatcher,
): Promise<TicketRow[]> {
  const [byId, withoutId] = await Promise.all([
    queryAllTicketStream(priority, 'id', schoolMatcher),
    queryAllTicketStream(priority, 'key', schoolMatcher),
  ]);
  return [...byId, ...withoutId]
    .sort((left, right) => left.created_at.localeCompare(right.created_at) || left.case_id.localeCompare(right.case_id));
}

async function loadOpenTicketPage(
  references: References,
  filters: { page: number; priorityId: string; owner: string; slaStatus: string; schoolMatcher: SchoolSearchMatcher },
): Promise<OpenTicketPage> {
  const selectedPriorities = references.priorities
    .filter((priority) => filters.priorityId === 'all' || priority.id === filters.priorityId);
  const start = filters.page * PAGE_SIZE;
  const end = start + PAGE_SIZE;
  let candidateLimit = end + 1;

  while (selectedPriorities.length) {
    const streams = await Promise.all(selectedPriorities.map((priority) => (
      loadPriorityRows(priority, candidateLimit, filters.schoolMatcher)
    )));
    const unconfiguredRows = filters.slaStatus === 'missing-deadline'
      ? await loadUnconfiguredPriorityRows(references)
      : [];
    const rows = [...streams.flatMap(({ rows: streamRows }) => streamRows), ...unconfiguredRows];
    const filtered = addSlaToRows(rows, references, filters.owner, filters.slaStatus);
    const hasMoreStreams = streams.some(({ hasMore }) => hasMore);
    if (filtered.length > end || !hasMoreStreams) {
      return { tickets: filtered.slice(start, end), hasMore: filtered.length > end };
    }
    candidateLimit += PAGE_SIZE;
  }

  return { tickets: [], hasMore: false };
}

function addSlaToRows(
  rows: readonly TicketRow[],
  references: References,
  ownerFilter: string,
  slaStatusFilter = 'all',
): OpenTicketPage['tickets'] {
  const configuredIds = new Set(references.priorities.map(({ id }) => id));
  const configuredKeys = new Set(references.priorities.map(({ key }) => normalizeTicketText(key)));
  const isConfigured = (ticket: TicketRow) => ticket.priority_id
    ? configuredIds.has(ticket.priority_id)
    : configuredKeys.has(normalizeTicketText(ticket.priority_key));
  const slaRecords: TicketSlaRecord[] = rows.filter(isConfigured).map((ticket) => {
    const categoryMapping = resolveTicketLayerCategory(ticket, references.layerMappings, references.categories);
    return {
      id: ticket.case_id,
      status_raw: ticket.status_raw,
      priority_id: ticket.priority_id,
      priority_key: ticket.priority_key,
      category_key: categoryMapping.categoryKey,
      responsibility_override: categoryMapping.responsibilityOverride,
      school_id: ticket.school_id,
      created_at: ticket.created_at,
      manual_resolved: ticket.manual_resolved,
      slm_raw: ticket.slm_raw,
      modified_at: ticket.modified_at,
      last_uploaded_at: ticket.last_uploaded_at,
    };
  });
  const slaById = new Map(calculateOpenTicketSla(
    slaRecords,
    references.priorities,
    references.categories,
    references.currentSupervisors,
  ).map((result) => [result.ticketId, result]));
  return rows.flatMap<OpenTicketPage['tickets'][number]>((ticket) => {
    const sla = slaById.get(ticket.case_id);
    if (!isConfigured(ticket)) {
      if (slaStatusFilter !== 'missing-deadline'
        || (ownerFilter !== 'all' && ownerFilter !== '__unassigned__')) return [];
      return [{
        ticket,
        assignee: null,
        deadlineAt: new Date(ticket.created_at),
        remainingTime: { hours: 0, minutes: 0, isNegative: false },
        slaStatus: 'مهلة غير معرفة' as const,
        renewedAt: null,
        withinByPlatform: false,
        priorityCheck: null,
      }];
    }
    if (!sla
      || (ownerFilter !== 'all'
        && (ownerFilter === '__unassigned__' ? sla.assignee !== null : sla.assignee !== ownerFilter))
      || (slaStatusFilter !== 'all'
        && (slaStatusFilter === 'at-risk'
          ? sla.slaStatus !== 'تحذير' && sla.slaStatus !== 'مخترق'
          : sla.slaStatus !== slaStatusFilter))) return [];
    return [{
      ticket,
      assignee: sla.assignee,
      deadlineAt: sla.deadlineAt,
      remainingTime: sla.remainingTime,
      slaStatus: sla.slaStatus,
      renewedAt: sla.renewedAt,
      withinByPlatform: sla.withinByPlatform,
      priorityCheck: checkTicketPriority(
        ticket.description,
        references.priorities.find((priority) =>
          priority.id === ticket.priority_id
          || (!ticket.priority_id && normalizeTicketText(priority.key) === normalizeTicketText(ticket.priority_key)))?.label
          ?? ticket.priority_key,
        references.priorityRules,
      ),
    }];
  }).sort((left, right) => (
    left.deadlineAt.getTime() - right.deadlineAt.getTime()
    || left.ticket.case_id.localeCompare(right.ticket.case_id)
  ));
}

async function loadAllFilteredTicketsForExport(
  references: References,
  filters: { priorityId: string; owner: string; slaStatus: string; schoolMatcher: SchoolSearchMatcher },
): Promise<OpenTicketPage['tickets']> {
  const priorities = references.priorities
    .filter((priority) => filters.priorityId === 'all' || priority.id === filters.priorityId);
  const priorityRows = await Promise.all(priorities.map((priority) => (
    loadAllPriorityRows(priority, filters.schoolMatcher)
  )));
  const unconfiguredRows = filters.slaStatus === 'missing-deadline'
    ? await loadUnconfiguredPriorityRows(references)
    : [];
  return addSlaToRows([...priorityRows.flat(), ...unconfiguredRows], references, filters.owner, filters.slaStatus);
}

async function loadSummary(priorities: readonly Priority[], schoolMatcher: SchoolSearchMatcher) {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const prioritiesById = new Map(priorities.map((priority) => [priority.id, priority]));
  const prioritiesByKey = new Map(priorities.map((priority) => [normalizeTicketText(priority.key), priority]));
  const now = Date.now();
  const summary = { open: 0, critical: 0, high: 0, breached: 0, missingModifiedDates: [] as string[] };
  for (let offset = 0; ; offset += STATUS_SCAN_SIZE) {
    const { data, error } = await client.from('tickets')
      .select('case_id,priority_id,priority_key,status_raw,slm_raw,created_at,modified_at,last_uploaded_at,school_id,school_no_raw,manual_resolved')
      .order('id')
      .range(offset, offset + STATUS_SCAN_SIZE - 1);
    if (error) throw error;
    const rows = data ?? [];
    for (const ticket of rows) {
      if (!isOpenTicketStatus(ticket.status_raw, ticket.manual_resolved)
        || (schoolMatcher && !schoolMatcher(ticket))) continue;
      summary.open += 1;
      const priority = ticket.priority_id
        ? prioritiesById.get(ticket.priority_id)
        : prioritiesByKey.get(normalizeTicketText(ticket.priority_key));
      if (!priority) continue;
      if (priority.is_critical) summary.critical += 1;
      if (normalizeTicketText(priority.key) === normalizeTicketText('مرتفع')) summary.high += 1;
      const { basis, deadlineAt } = resolveTicketSlaWindow({ ...ticket, id: ticket.case_id }, priority.resolve_hours);
      if (basis === 'missing-modified-date') summary.missingModifiedDates.push(ticket.case_id);
      else if (basis !== 'platform' && deadlineAt.getTime() <= now) summary.breached += 1;
    }
    if (rows.length < STATUS_SCAN_SIZE) return summary;
  }
}

function priorityTone(priority: Priority | undefined): string {
  if (!priority) return 'bg-slate-100 text-slate-700';
  if (priority.is_critical) return 'bg-rose-100 text-rose-800';
  const key = normalizeTicketText(priority.key);
  if (key === normalizeTicketText('مرتفع')) return 'bg-amber-100 text-amber-900';
  if (key === normalizeTicketText('متوسط')) return 'bg-sky-100 text-sky-800';
  return 'bg-emerald-100 text-emerald-800';
}

function slaTone(status: OpenTicketPage['tickets'][number]['slaStatus']): string {
  if (status === 'مخترق') return 'bg-rose-100 text-rose-800';
  if (status === 'تحذير' || status === MISSING_MODIFIED_DATE_STATUS) return 'bg-amber-100 text-amber-900';
  if (status === 'مهلة غير معرفة') return 'bg-slate-100 text-slate-700';
  return 'bg-emerald-100 text-emerald-800';
}

function remainingLabel(
  remaining: OpenTicketPage['tickets'][number]['remainingTime'],
  formatNumber: (value: number) => string,
): string {
  const sign = remaining.isNegative ? '−' : '';
  return `${sign}${formatNumber(remaining.hours)} س ${formatNumber(remaining.minutes)} د`;
}

function stickyColumnOffset(label: OpenTicketColumn, columns: readonly OpenTicketColumn[]): number | null {
  if (label !== 'الوقت المتبقي وحالة SLA' && label !== 'حالة SLM') return null;
  const index = columns.indexOf(label);
  return columns.slice(index + 1).reduce((offset, column) => (
    column === 'الوقت المتبقي وحالة SLA' || column === 'حالة SLM'
      ? offset + OPEN_TICKET_COLUMN_WIDTHS[column]
      : offset
  ), 0);
}

function ticketLayerDisplayText(ticket: TicketRow, mappings: References['layerMappings']): string {
  const layer3Mapping = ticket.layer3_key
    ? mappings.find(({ kind, raw_key }) => kind === 'layer3' && raw_key === ticket.layer3_key)
    : undefined;
  const layer2Mapping = ticket.layer2_key
    ? mappings.find(({ kind, raw_key }) => kind === 'layer2' && raw_key === ticket.layer2_key)
    : undefined;
  return layer3Mapping?.display_text
    || layer2Mapping?.display_text
    || ticket.layer3_raw
    || ticket.layer3_key
    || ticket.layer2_raw
    || ticket.layer2_key
    || '—';
}

export function OpenTicketsPage() {
  const { formatDateTime, formatNumber } = useDisplayFormat();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const canManageTicketSettings = usePermission('tickets.settings');
  const [page, setPage] = useState(0);
  const [priorityId, setPriorityId] = useState('all');
  const [owner, setOwner] = useState('all');
  const initialSlaStatus = searchParams.get('sla');
  const [slaStatus, setSlaStatus] = useState<'all' | 'at-risk' | 'تحذير' | 'مخترق' | 'missing-deadline' | typeof MISSING_MODIFIED_DATE_STATUS>(
    initialSlaStatus === 'warning' ? 'تحذير'
      : initialSlaStatus === 'breached' ? 'مخترق'
        : initialSlaStatus === 'at-risk' ? 'at-risk'
          : initialSlaStatus === 'missing-deadline' ? 'missing-deadline'
          : initialSlaStatus === 'missing-modified-date' ? MISSING_MODIFIED_DATE_STATUS
          : 'all',
  );
  const [schoolSearch, setSchoolSearch] = useState('');
  const [debouncedSchoolSearch, setDebouncedSchoolSearch] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const [columnUserId, setColumnUserId] = useState<string | null>(null);
  const [columnSettings, setColumnSettings] = useState<OpenTicketColumnSetting[]>(defaultOpenTicketColumnSettings);
  const [columnsLoadedForUser, setColumnsLoadedForUser] = useState<string | null>(null);
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [columnPreferenceError, setColumnPreferenceError] = useState('');
  const [manualResolutionTickets, setManualResolutionTickets] = useState<Array<{ id: string; caseId: string }>>([]);
  const [selectedTickets, setSelectedTickets] = useState<Array<{ id: string; caseId: string }>>([]);
  const [manualResolutionPending, setManualResolutionPending] = useState(false);
  const [manualResolutionError, setManualResolutionError] = useState('');
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        console.error('تعذر التحقق من المستخدم لحفظ تفضيلات الأعمدة.', error);
        setColumnPreferenceError('تعذر تحميل تفضيلات الأعمدة الخاصة بالمستخدم.');
        return;
      }
      if (active) setColumnUserId(data.session?.user.id ?? null);
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!columnUserId) return;
    const storageKey = `${COLUMN_STORAGE_PREFIX}${columnUserId}`;
    try {
      const saved = window.localStorage.getItem(storageKey);
      setColumnSettings(saved
        ? normalizeOpenTicketColumnSettings(JSON.parse(saved) as unknown)
        : defaultOpenTicketColumnSettings());
      setColumnPreferenceError('');
    } catch (error) {
      console.error('تعذر قراءة تفضيلات أعمدة البلاغات المفتوحة.', error);
      setColumnSettings(defaultOpenTicketColumnSettings());
      setColumnPreferenceError('تعذر قراءة تفضيلات الأعمدة المحفوظة؛ تُعرض الإعدادات الافتراضية.');
    }
    setColumnsLoadedForUser(columnUserId);
  }, [columnUserId]);
  useEffect(() => {
    if (!columnUserId || columnsLoadedForUser !== columnUserId) return;
    try {
      window.localStorage.setItem(
        `${COLUMN_STORAGE_PREFIX}${columnUserId}`,
        JSON.stringify(columnSettings),
      );
      setColumnPreferenceError('');
    } catch (error) {
      console.error('تعذر حفظ تفضيلات أعمدة البلاغات المفتوحة.', error);
      setColumnPreferenceError('تعذر حفظ تفضيلات الأعمدة في هذا المتصفح.');
    }
  }, [columnSettings, columnUserId, columnsLoadedForUser]);
  const referencesQuery = useQuery({
    queryKey: ['open-ticket-references'],
    queryFn: loadReferences,
    staleTime: 5 * 60 * 1000,
  });
  const references = referencesQuery.data;
  const schoolMatcher = useMemo(() => createTicketSchoolSearchMatcher(
    references?.schools ?? [],
    debouncedSchoolSearch,
  ), [references?.schools, debouncedSchoolSearch]);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSchoolSearch(schoolSearch.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [schoolSearch]);
  const pageQuery = useQuery({
    queryKey: ['open-tickets-page', page, priorityId, owner, slaStatus, debouncedSchoolSearch, referencesQuery.dataUpdatedAt],
    queryFn: () => loadOpenTicketPage(references!, { page, priorityId, owner, slaStatus, schoolMatcher }),
    enabled: Boolean(references),
    refetchInterval: 60_000,
  });
  const summaryQuery = useQuery({
    queryKey: ['open-tickets-summary', debouncedSchoolSearch, referencesQuery.dataUpdatedAt],
    queryFn: () => loadSummary(references!.priorities, schoolMatcher),
    enabled: Boolean(references),
    refetchInterval: 60_000,
  });
  const ownerOptions = useMemo(() => {
    if (!references) return [];
    const names = references.currentSupervisors.flatMap((assignment) => [
      assignment.maintenance_supervisor_name,
      assignment.cleaning_supervisor_name,
    ]).filter((name): name is string => Boolean(name?.trim()));
    const responsibilities = new Set([
      ...references.categories.map(({ responsibility }) => responsibility),
      ...references.layerMappings.map(({ responsibility_override }) => responsibility_override),
    ]);
    if (responsibilities.has('contractor_safety')) names.push(TICKET_RESPONSIBLE_LABELS.contractor_safety);
    if (responsibilities.has('contractor_elevators')) names.push(TICKET_RESPONSIBLE_LABELS.contractor_elevators);
    return [...new Set(names)].sort((left, right) => left.localeCompare(right, 'ar'));
  }, [references]);

  function resetPage(update: () => void) {
    update();
    setPage(0);
  }

  function toggleTicketSelection(ticket: TicketRow, checked: boolean) {
    setSelectedTickets((current) => checked
      ? [...current.filter(({ id }) => id !== ticket.id), { id: ticket.id, caseId: ticket.case_id }]
      : current.filter(({ id }) => id !== ticket.id));
  }

  function toggleVisibleTicketSelection() {
    const visibleTickets = pageQuery.data?.tickets.map(({ ticket }) => ticket) ?? [];
    if (visibleTickets.every(({ id }) => selectedTickets.some((selected) => selected.id === id))) {
      setSelectedTickets((current) => current.filter(
        ({ id }) => !visibleTickets.some((ticket) => ticket.id === id),
      ));
      return;
    }
    setSelectedTickets((current) => [
      ...current.filter(({ id }) => !visibleTickets.some((ticket) => ticket.id === id)),
      ...visibleTickets.map(({ id, case_id: caseId }) => ({ id, caseId })),
    ]);
  }

  async function exportFilteredTickets() {
    if (!references || !columnUserId || columnsLoadedForUser !== columnUserId || exporting) return;
    setExporting(true);
    setExportError('');
    setExportNotice('');
    try {
      const tickets = await loadAllFilteredTicketsForExport(references, {
        priorityId,
        owner,
        slaStatus,
        schoolMatcher,
      });
      if (!tickets.length) {
        setExportError('لا توجد بلاغات مطابقة للمرشحات لتصديرها.');
        return;
      }
      const today = new Date();
      const date = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, '0'),
        String(today.getDate()).padStart(2, '0'),
      ].join('-');
      const schoolsById = new Map(references.schools.map((school) => [school.id, school]));
      const prioritiesById = new Map(references.priorities.map((priority) => [priority.id, priority]));
      await exportBrandedXlsx(`البلاغات-المفتوحة-${date}.xlsx`, [{
        name: 'البلاغات المفتوحة',
        title: 'البلاغات المفتوحة',
        columns: [...OPEN_TICKET_EXPORT_COLUMNS],
        rows: tickets.map(({ ticket, assignee, remainingTime, slaStatus, withinByPlatform }) => {
          const priority = prioritiesById.get(ticket.priority_id ?? '')
            ?? references.priorities.find(({ key }) => key === ticket.priority_key);
          const school = schoolsById.get(ticket.school_id ?? '');
          const values: Record<OpenTicketExportColumn, string> = {
            'معرّف البلاغ': ticket.case_id,
            'التاريخ': formatDateTime(ticket.created_at),
            'المدرسة': school?.name || '—',
            'الرقم الوزاري': school?.ministry_no || ticket.school_no_raw || '—',
            'المسؤول': assignee ?? '—',
            'التصنيف': ticketLayerDisplayText(ticket, references.layerMappings),
            'الوصف': ticket.description || '—',
            'الأولوية': priority?.label || ticket.priority_key || '—',
            'الوقت المتبقي': slaStatus === MISSING_MODIFIED_DATE_STATUS || withinByPlatform ? '' : remainingLabel(remainingTime, formatNumber),
            'حالة SLA': slaStatus,
            'حالة SLM': ticket.slm_raw || '—',
          };
          return OPEN_TICKET_EXPORT_COLUMNS.map((column) => values[column]);
        }),
      }]);
      setExportNotice(`تم تصدير ${formatNumber(tickets.length)} بلاغ.`);
    } catch (reason) {
      setExportError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setExporting(false);
    }
  }

  async function submitManualResolution(reason: string) {
    if (!manualResolutionTickets.length || !canManageTicketSettings || manualResolutionPending) return;
    setManualResolutionPending(true);
    setManualResolutionError('');
    try {
      if (manualResolutionTickets.length === 1) {
        await saveTicketManualResolution(manualResolutionTickets[0].id, 'set', reason);
      } else {
        await saveTicketManualResolutions(manualResolutionTickets.map(({ id }) => id), reason);
      }
      const resolvedIds = manualResolutionTickets.map(({ id }) => id);
      setManualResolutionTickets([]);
      setSelectedTickets((current) => current.filter(({ id }) => !resolvedIds.includes(id)));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['open-tickets-page'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-alert'] }),
        queryClient.invalidateQueries({ queryKey: ['ticket-database-import-preview-references'] }),
        queryClient.invalidateQueries({ queryKey: ['ticket-period-analysis'] }),
      ]);
    } catch (reasonError) {
      setManualResolutionError(reasonError instanceof Error ? reasonError.message : String(reasonError));
    } finally {
      setManualResolutionPending(false);
    }
  }

  const queryError = referencesQuery.error ?? pageQuery.error ?? summaryQuery.error;
  const visibleColumns = columnSettings
    .filter(({ visible }) => visible)
    .map(({ label }) => label);
  const tableMinWidth = visibleColumns.reduce((width, label) => width + OPEN_TICKET_COLUMN_WIDTHS[label], 0);
  const visibleTickets = pageQuery.data?.tickets ?? [];
  const allVisibleTicketsSelected = visibleTickets.length > 0
    && visibleTickets.every(({ ticket }) => selectedTickets.some(({ id }) => id === ticket.id));

  return (
    <section dir="rtl" className="space-y-5 font-[Cairo] text-[#21366a]">
      <header>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-[#21366a]">البلاغات المفتوحة</h2>
            <p className="mt-1 text-sm text-slate-600">البلاغات التي لم تُحل بعد، مرتبة حسب أقرب موعد لاختراق المهلة.</p>
          </div>
          <button
            type="button"
            onClick={() => void exportFilteredTickets()}
            disabled={
              !references
              || !columnUserId
              || columnsLoadedForUser !== columnUserId
              || exporting
              || schoolSearch.trim() !== debouncedSchoolSearch
            }
            className="inline-flex items-center gap-2 rounded-lg bg-[#21366a] px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileSpreadsheet size={16} aria-hidden="true" />
            {exporting ? 'جارٍ التصدير…' : 'تصدير Excel'}
          </button>
        </div>
      </header>

      {exportError && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-2 text-sm text-rose-800">{exportError}</p>}
      {exportNotice && <p role="status" className="rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-800">{exportNotice}</p>}
      {columnPreferenceError && <p role="alert" className="rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">{columnPreferenceError}</p>}
      {manualResolutionError && !manualResolutionTickets.length && (
        <p role="alert" className="rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">{manualResolutionError}</p>
      )}

      {queryError && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          تعذر تحميل البلاغات المفتوحة: {queryError instanceof Error ? queryError.message : String(queryError)}
        </div>
      )}

      <TicketModifiedDateAlert caseIds={summaryQuery.data?.missingModifiedDates ?? []} />

      <section aria-label="ملخص البلاغات المفتوحة" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: 'حرجة', value: summaryQuery.data?.critical, className: 'border-rose-200 bg-rose-50 text-rose-800' },
          { label: 'مرتفعة', value: summaryQuery.data?.high, className: 'border-amber-200 bg-amber-50 text-amber-900' },
          { label: 'مخترقة', value: summaryQuery.data?.breached, className: 'border-red-200 bg-red-50 text-red-800' },
          { label: 'إجمالي المفتوح', value: summaryQuery.data?.open, className: 'border-[#21366a]/20 bg-white text-[#21366a]' },
        ].map(({ label, value, className }) => (
          <article key={label} className={`rounded-xl border p-4 shadow-sm ${className}`}>
            <p className="text-sm font-semibold">{label}</p>
            <p className="mt-2 text-3xl font-bold">{value === undefined ? '—' : formatNumber(value)}</p>
          </article>
        ))}
      </section>

      <section aria-label="تصفية البلاغات" className="card grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
        <label className="grid gap-1 text-sm font-semibold">
          الأولوية
          <select value={priorityId} onChange={(event) => resetPage(() => setPriorityId(event.target.value))} className="rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">كل الأولويات</option>
            {references?.priorities.map((priority) => <option key={priority.id} value={priority.id}>{priority.label}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          المسؤول
          <select value={owner} onChange={(event) => resetPage(() => setOwner(event.target.value))} className="rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">كل المسؤولين</option>
            <option value="__unassigned__">بدون مسؤول</option>
            {ownerOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          حالة الاختراق
          <select
            value={slaStatus}
            onChange={(event) => {
              const value = event.target.value as typeof slaStatus;
              resetPage(() => setSlaStatus(value));
              const next = new URLSearchParams(searchParams);
              if (value === 'all') next.delete('sla');
              else next.set('sla', value === 'تحذير' ? 'warning' : value === 'مخترق' ? 'breached' : value === MISSING_MODIFIED_DATE_STATUS ? 'missing-modified-date' : value);
              setSearchParams(next, { replace: true });
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2"
          >
            <option value="all">كل الحالات</option>
            <option value="at-risk">تحذير ومخترق</option>
            <option value="تحذير">تحذير</option>
            <option value="مخترق">مخترق</option>
            <option value="missing-deadline">أولوية بلا مهلة معرفة</option>
            <option value={MISSING_MODIFIED_DATE_STATUS}>{MISSING_MODIFIED_DATE_STATUS}</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          المدرسة
          <input
            type="search"
            value={schoolSearch}
            onChange={(event) => resetPage(() => setSchoolSearch(event.target.value))}
            placeholder="ابحث باسم المدرسة أو رقمها الوزاري"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2"
          />
        </label>
      </section>

      <div className="relative flex justify-start">
        <button
          type="button"
          aria-expanded={columnMenuOpen}
          aria-controls="open-ticket-columns-menu"
          disabled={!columnUserId || columnsLoadedForUser !== columnUserId}
          onClick={() => setColumnMenuOpen((open) => !open)}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-[#21366a] disabled:cursor-not-allowed disabled:opacity-50"
        >
          الأعمدة
        </button>
        {columnMenuOpen && (
          <div
            id="open-ticket-columns-menu"
            role="dialog"
            aria-label="اختيار أعمدة الجدول"
            className="absolute start-0 top-full z-30 mt-2 w-full max-w-md rounded-xl border border-slate-200 bg-white p-4 shadow-xl"
          >
            <div className="max-h-[60vh] space-y-2 overflow-y-auto">
              {columnSettings.map(({ label, visible }, index) => (
                <div key={label} className="flex items-center gap-2 rounded-lg border border-slate-100 p-2">
                  <input
                    type="checkbox"
                    checked={visible}
                    disabled={label === 'البلاغ'}
                    aria-label={`إظهار ${label}`}
                    onChange={(event) => setColumnSettings((current) => current.map((setting) => (
                      setting.label === label
                        ? { ...setting, visible: setting.label === 'البلاغ' || event.target.checked }
                        : setting
                    )))}
                  />
                  <span className="min-w-0 flex-1 text-sm font-semibold">
                    {label}
                    {label === 'البلاغ' && <span className="ms-1 text-xs text-slate-500">(إلزامي)</span>}
                    {label === 'حالة SLM' && <span className="ms-1 text-xs text-slate-500">(اختياري)</span>}
                  </span>
                  <button
                    type="button"
                    aria-label={`تحريك ${label} لأعلى`}
                    disabled={index === 0}
                    onClick={() => setColumnSettings((current) => moveOpenTicketColumn(current, index, -1))}
                    className="rounded p-1 text-[#21366a] disabled:opacity-30"
                  >
                    <ChevronUp size={18} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`تحريك ${label} لأسفل`}
                    disabled={index === columnSettings.length - 1}
                    onClick={() => setColumnSettings((current) => moveOpenTicketColumn(current, index, 1))}
                    className="rounded p-1 text-[#21366a] disabled:opacity-30"
                  >
                    <ChevronDown size={18} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
            <div className="mt-3 flex justify-end border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setColumnSettings(defaultOpenTicketColumnSettings())}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold"
              >
                الافتراضي
              </button>
            </div>
          </div>
        )}
      </div>

      {canManageTicketSettings && selectedTickets.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm font-semibold text-amber-950">
            المحدد: {formatNumber(selectedTickets.length)} بلاغ
          </p>
          <button
            type="button"
            onClick={() => {
              setManualResolutionError('');
              setManualResolutionTickets([...selectedTickets]);
            }}
            className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-bold text-white hover:bg-amber-800"
          >
            استثناء المحدد كحُل فعليًا
          </button>
        </div>
      )}

      {pageQuery.isPending && <div role="status" className="card p-6 text-center text-slate-500">جارٍ تحميل البلاغات…</div>}
      {pageQuery.data && (
        <>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table
              className="ticket-table w-full table-fixed text-sm"
              style={{ minWidth: `${tableMinWidth + (canManageTicketSettings ? 48 : 0)}px` }}
            >
              <colgroup>
                {canManageTicketSettings && <col style={{ width: '48px' }} />}
                {visibleColumns.map((column) => (
                  <col key={column} style={{ width: `${OPEN_TICKET_COLUMN_WIDTHS[column]}px` }} />
                ))}
              </colgroup>
              <thead className="bg-[#21366a] text-white">
                <tr>
                  {canManageTicketSettings && (
                    <th scope="col" className="px-2 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={allVisibleTicketsSelected}
                        disabled={!visibleTickets.length}
                        aria-label="تحديد كل بلاغات الصفحة"
                        onChange={toggleVisibleTicketSelection}
                        className="h-4 w-4 accent-amber-400"
                      />
                    </th>
                  )}
                  {visibleColumns.map((column) => {
                    const offset = stickyColumnOffset(column, visibleColumns);
                    return (
                      <th
                        key={column}
                        scope="col"
                        style={offset === null ? undefined : { left: `${offset}px` }}
                        className={`whitespace-nowrap px-3 py-3 text-right font-semibold ${offset === null ? '' : 'sticky z-20 bg-[#21366a]'}`}
                      >
                        {column}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {pageQuery.data.tickets.map(({ ticket, assignee, remainingTime, slaStatus, renewedAt, withinByPlatform, priorityCheck }) => {
                  const priority = references?.priorities.find((item) => (
                    ticket.priority_id ? item.id === ticket.priority_id : item.key === ticket.priority_key
                  ));
                  const school = references?.schools.find((item) => item.id === ticket.school_id);
                  const classification = ticketLayerDisplayText(ticket, references?.layerMappings ?? []);
                  const directFine = references ? isDirectFineTicket({
                    ...ticket,
                    category_key: resolveTicketLayerCategory(ticket, references.layerMappings, references.categories).categoryKey,
                  }) : false;
                  const cells: Record<OpenTicketColumn, React.ReactNode> = {
                    'البلاغ': (
                      <div className="grid justify-items-start gap-1">
                        <span dir="ltr" className="font-semibold">{ticket.case_id}</span>
                        <span className="text-xs text-slate-500">{formatDateTime(ticket.created_at)}</span>
                        {directFine && (
                          <span title={DIRECT_FINE_HINT} className="inline-flex rounded-full bg-rose-700 px-2.5 py-1 text-xs font-bold text-white">
                            {DIRECT_FINE_LABEL}
                          </span>
                        )}
                        {canManageTicketSettings && (
                          <button
                            type="button"
                            onClick={() => {
                              setManualResolutionError('');
                              setManualResolutionTickets([{ id: ticket.id, caseId: ticket.case_id }]);
                            }}
                            className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            استثناء: حُل فعليًا
                          </button>
                        )}
                      </div>
                    ),
                    'التصنيف والوصف': (
                      <div className="min-w-[220px]">
                        <p className="font-bold text-slate-900">{classification}</p>
                        <p
                          className="mt-1 line-clamp-2 text-sm leading-5 text-slate-700"
                          title={ticket.description || 'لا يوجد وصف'}
                        >
                          {ticket.description || 'لا يوجد وصف'}
                        </p>
                      </div>
                    ),
                    'المدرسة': (
                      <div className="grid justify-items-start gap-1">
                        <span className="font-semibold text-slate-900">{school?.name || '—'}</span>
                        <span className="text-xs text-slate-500">{school?.ministry_no || ticket.school_no_raw || '—'}</span>
                        <span className="inline-flex max-w-full rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                          {assignee || 'غير مسند'}
                        </span>
                      </div>
                    ),
                    'الأولوية': (
                      <div className="grid justify-items-start gap-1">
                        <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${priorityTone(priority)}`}>
                          {priority?.label || ticket.priority_key || '—'}
                        </span>
                        {priorityCheck && (
                          <span className={`mt-1 block rounded-md px-2 py-1 text-xs font-bold ${priorityCheck.type === 'low' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}`}>
                            {priorityCheck.message}
                            {priorityCheck.type === 'low' ? ` · المتوقعة: ${priorityCheck.expectedPriority}` : ''}
                          </span>
                        )}
                      </div>
                    ),
                    'الوقت المتبقي وحالة SLA': (
                      <div className="grid justify-items-start gap-1">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold ${slaTone(slaStatus)}`}>
                        {slaStatus !== 'مهلة غير معرفة' && slaStatus !== MISSING_MODIFIED_DATE_STATUS && !withinByPlatform && (
                          <>
                            <span dir="ltr">{remainingLabel(remainingTime, formatNumber)}</span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span>{slaStatus}</span>
                      </span>
                      {renewedAt && <span className="whitespace-normal text-xs text-slate-500">{withinByPlatform ? 'حسب المنصة، آخر تعديل' : 'مهلة جديدة من التعديل'}: {formatDateTime(renewedAt.toISOString())}</span>}
                      </div>
                    ),
                    'حالة SLM': ticket.slm_raw || '—',
                  };
                  return (
                    <tr key={ticket.id} className="group border-t border-slate-100 align-top hover:bg-slate-50">
                      {canManageTicketSettings && (
                        <td className="px-2 py-3 text-center">
                          <input
                            type="checkbox"
                            checked={selectedTickets.some(({ id }) => id === ticket.id)}
                            aria-label={`تحديد البلاغ ${ticket.case_id}`}
                            onChange={(event) => toggleTicketSelection(ticket, event.target.checked)}
                            className="h-4 w-4 accent-amber-600"
                          />
                        </td>
                      )}
                      {visibleColumns.map((column) => {
                        const offset = stickyColumnOffset(column, visibleColumns);
                        const cellClass = column === 'البلاغ' || column === 'الوقت المتبقي وحالة SLA' || column === 'حالة SLM'
                          ? 'whitespace-nowrap'
                          : 'break-words whitespace-normal';
                        return (
                          <td
                            key={column}
                            style={offset === null ? undefined : { left: `${offset}px` }}
                            className={`px-3 py-3 ${cellClass} ${
                              offset === null ? '' : 'sticky z-10 bg-white group-hover:bg-slate-50'
                            }`}
                          >
                            {cells[column]}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {!pageQuery.data.tickets.length && (
                  <tr><td colSpan={visibleColumns.length + (canManageTicketSettings ? 1 : 0)} className="px-4 py-10 text-center text-slate-500">لا توجد بلاغات مطابقة للمرشحات.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <nav aria-label="صفحات البلاغات" className="flex items-center justify-between gap-3">
            <button type="button" disabled={page === 0 || pageQuery.isFetching} onClick={() => setPage((current) => Math.max(0, current - 1))} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40">
              السابق
            </button>
            <span className="text-sm text-slate-600">الصفحة {formatNumber(page + 1)}</span>
            <button type="button" disabled={!pageQuery.data.hasMore || pageQuery.isFetching} onClick={() => setPage((current) => current + 1)} className="rounded-lg bg-[#21366a] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">
              التالي
            </button>
          </nav>
        </>
      )}
      {manualResolutionTickets.length > 0 && (
        <TicketManualResolutionDialog
          caseId={manualResolutionTickets[0].caseId}
          caseCount={manualResolutionTickets.length}
          action="set"
          pending={manualResolutionPending}
          error={manualResolutionError}
          onClose={() => setManualResolutionTickets([])}
          onSubmit={(reason) => void submitManualResolution(reason)}
        />
      )}
    </section>
  );
}
