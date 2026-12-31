import { Component, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, Save, Settings2, X } from 'lucide-react';
import {
  CartesianGrid,
  Bar,
  BarChart,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { z } from 'zod';
import { getTicketComplianceTone } from '../../domain/ticketCompliance';
import { usePermission } from '../../app/permissionContext';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import {
  analyzeTicketsByPeriod,
  analyzeTicketResponsibilityCompliance,
  analyzeTicketResponsibilityGroups,
  analyzeTopTicketSchools,
  analyzeRepeatedTickets,
  analyzeBreachedTickets,
  analyzeSupervisorTicketLoad,
  calculateMonthlyTicketCompliance,
  calculateWeeklyTicketCompliance,
  analyzeTicketCategoryCompliance,
  analyzeTicketHeatmap,
  analyzeTicketLocationBreakdowns,
  type TicketAnalysisDateRange,
  type MonthlyTicketCompliance,
  type TicketPeriodAnalysis,
  type TicketPeriodRecord,
} from '../../domain/ticketPeriodAnalysis';
import { resolveTicketLayerCategory } from '../../domain/ticketLayerClassification';
import { getTaskResponsibleDetails, getTaskUnassignedReason } from '../../domain/ticketTaskAssignment';
import { resolveTicketResponsible, TICKET_RESPONSIBLE_LABELS } from '../../domain/ticketResponsibility';
import { isOpenTicketStatus, ticketStatusGroup } from '../../domain/ticketImport';
import { normalizeTicketText } from '../../domain/ticketAnalysis';
import { reportSchoolNeighbourhood } from '../../domain/reportSchools';
import { ticketCategoryRowSchema } from '../../domain/ticketDatabaseSchema';
import { loadCurrentSchoolSupervisors } from '../../lib/schoolSupervisors';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { supabase } from '../../lib/supabase';
import { saveTicketManualResolution } from './ticketManualResolution';
import { TicketManualResolutionDialog } from './TicketManualResolutionDialog';
import { exportBrandedXlsx } from '../../lib/brandedXlsx';
import { TablePagination } from '../../components/TablePagination';
import { exportReportPdf } from '../../lib/reportPdf';
import { ReportHeader } from '../../lib/reportKit';
import { AnalysisReportView } from './AnalysisReportView';
import { formatReportDate, formatReportDateTime, formatReportMonth } from '../../lib/reportKit/format';

type PeriodMode = 'day' | 'week' | 'month' | 'custom';
const BATCH_SIZE = 500;

const prioritySchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  sort_order: z.number(),
  receive_hours: z.number(),
  resolve_hours: z.number(),
  warning_pct: z.number(),
});
const layerMappingSchema = z.object({
  kind: z.enum(['layer2', 'layer3']),
  raw_key: z.string(),
  category_id: z.string().nullable(),
  override_category_id: z.string().nullable(),
  responsibility_override: z.enum(['maintenance', 'cleaning', 'contractor_elevators', 'contractor_safety']).nullable(),
});
const ticketPeriodRowSchema = z.object({
  case_id: z.string(),
  priority_key: z.string(),
  priority_id: z.string().nullable(),
  status_raw: z.string(),
  slm_raw: z.string(),
  created_at: z.string(),
  modified_at: z.string().nullable(),
  last_uploaded_at: z.string(),
  layer2_key: z.string().nullable(),
  layer3_key: z.string().nullable(),
  school_id: z.string().nullable(),
  manual_resolved: z.boolean(),
});
const ticketSchoolSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  ministry_no: z.string().nullable(),
  neighbourhood: z.string().nullable(),
  extra: z.record(z.string(), z.unknown()).nullable(),
  building_type: z.string().nullable(),
});
const createdAtRowSchema = z.object({ created_at: z.string() });
const ticketKpiSettingsSchema = z.object({ ticket_kpi_start_date: z.string().nullable() });
const savedCardVisibilitySchema = z.record(z.string(), z.boolean());
const manualResolvedTicketSchema = z.object({
  id: z.string().uuid(),
  case_id: z.string(),
  manual_resolved_reason: z.string(),
  manual_resolved_by: z.string().uuid(),
  manual_resolved_at: z.string(),
  manual_resolved_by_name: z.string(),
});
const MANUAL_RESOLVED_PAGE_SIZE = 50;

class TabErrorBoundary extends Component<
  { children: ReactNode; tabKey: string },
  { hasError: boolean; retryKey: number }
> {
  state = { hasError: false, retryKey: 0 };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Task analysis tab render failed', error, info);
  }

  componentDidUpdate(previousProps: { children: ReactNode; tabKey: string }) {
    if (previousProps.tabKey !== this.props.tabKey && this.state.hasError) {
      this.setState({ hasError: false, retryKey: this.state.retryKey + 1 });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-semibold">تعذر عرض هذا التبويب</p>
          <button
            type="button"
            onClick={() => this.setState((current) => ({
              hasError: false,
              retryKey: current.retryKey + 1,
            }))}
            className="mt-3 rounded-lg border border-rose-300 bg-white px-3 py-2 font-semibold text-rose-800"
          >
            إعادة المحاولة
          </button>
        </div>
      );
    }
    return <div key={this.state.retryKey}>{this.props.children}</div>;
  }
}

function riyadhToday(): string {
  return new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function riyadhIsoDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function dateToUtc(date: string): Date {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('التاريخ المحدد غير صالح.');
  }
  return parsed;
}

function shiftDate(date: string, days: number): string {
  const shifted = dateToUtc(date);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function shiftMonth(date: string, months: number): string {
  const shifted = dateToUtc(date);
  const day = shifted.getUTCDate();
  shifted.setUTCDate(1);
  shifted.setUTCMonth(shifted.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    0,
  )).getUTCDate();
  shifted.setUTCDate(Math.min(day, lastDay));
  return shifted.toISOString().slice(0, 10);
}

function getPresetRange(mode: Exclude<PeriodMode, 'custom'>, anchorDate: string): TicketAnalysisDateRange {
  if (mode === 'day') return { fromDate: anchorDate, toDate: anchorDate };
  if (mode === 'week') {
    const weekday = dateToUtc(anchorDate).getUTCDay();
    const fromDate = shiftDate(anchorDate, -weekday);
    return { fromDate, toDate: shiftDate(fromDate, 6) };
  }

  const date = dateToUtc(anchorDate);
  const fromDate = `${anchorDate.slice(0, 7)}-01`;
  const toDate = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0))
    .toISOString().slice(0, 10);
  return { fromDate, toDate };
}

function getRange(mode: PeriodMode, anchorDate: string, customRange: TicketAnalysisDateRange): TicketAnalysisDateRange | null {
  if (mode !== 'custom') return getPresetRange(mode, anchorDate);
  try {
    dateToUtc(customRange.fromDate);
    dateToUtc(customRange.toDate);
  } catch {
    return null;
  }
  return customRange.fromDate <= customRange.toDate ? customRange : null;
}

function getReferences() {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const client = supabase;
  return Promise.all([
    client.from('ticket_priorities')
      .select('id,key,label,sort_order,receive_hours,resolve_hours,warning_pct')
      .order('sort_order').order('id'),
    client.from('ticket_categories')
      .select(APP_SCHEMA_SELECT.ticketCategories)
      .order('sort_order').order('id'),
    client.from('ticket_layer_map')
      .select('kind,raw_key,category_id,override_category_id,responsibility_override')
      .order('kind').order('raw_key'),
    loadCurrentSchoolSupervisors(),
    client.from('app_settings')
      .select(APP_SCHEMA_SELECT.appSettingsTicketKpi)
      .eq('id', 1)
      .maybeSingle(),
    client.from('schools')
      .select('id,name,ministry_no,neighbourhood,extra,building_type')
      .order('name')
      .range(0, 4999),
    client.from('tickets')
      .select('last_uploaded_at')
      .order('last_uploaded_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]).then(([priorityResult, categoryResult, mappingResult, currentSupervisors, settingsResult, schoolResult, latestUploadResult]) => {
    if (priorityResult.error) throw priorityResult.error;
    if (categoryResult.error) throw categoryResult.error;
    if (mappingResult.error) throw mappingResult.error;
    if (settingsResult.error) throw settingsResult.error;
    if (schoolResult.error) throw schoolResult.error;
    if (latestUploadResult.error) throw latestUploadResult.error;
    const settings = ticketKpiSettingsSchema.safeParse(settingsResult.data);
    return {
      priorities: z.array(prioritySchema).parse(priorityResult.data),
      categories: z.array(ticketCategoryRowSchema).parse(categoryResult.data),
      layerMappings: z.array(layerMappingSchema).parse(mappingResult.data),
      currentSupervisors,
      kpiStartDate: settings.success
        ? settings.data.ticket_kpi_start_date || '2026-10-01'
        : '2026-10-01',
      schools: z.array(ticketSchoolSchema).parse(schoolResult.data ?? []),
      latestTicketUploadAt: typeof latestUploadResult.data?.last_uploaded_at === 'string'
        ? latestUploadResult.data.last_uploaded_at
        : null,
    };
  });
}

type References = Awaited<ReturnType<typeof getReferences>>;

function getRiyadhMonth(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) throw new Error('تاريخ إنشاء أحد البلاغات غير صالح.');
  return new Date(date.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

function getLastDayOfMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber, 0)).toISOString().slice(0, 10);
}

function toRiyadhStart(date: string): string {
  return new Date(`${date}T00:00:00+03:00`).toISOString();
}

function toRiyadhEndExclusive(date: string): string {
  return toRiyadhStart(shiftDate(date, 1));
}

async function loadPeriodAnalysis(
  range: TicketAnalysisDateRange,
  references: References,
): Promise<TicketPeriodAnalysis> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const result: TicketPeriodAnalysis = {
    total: 0,
    open: 0,
    closed: 0,
    breached: 0,
    priorityCounts: Object.fromEntries(references.priorities.map(({ key }) => [key, 0])),
    compliancePercent: null,
  };
  const from = toRiyadhStart(range.fromDate);
  const to = toRiyadhEndExclusive(range.toDate);
  const evaluatedAt = new Date();

  for (let offset = 0; ; offset += BATCH_SIZE) {
    const { data, error } = await supabase.from('tickets')
      .select('case_id,priority_key,priority_id,status_raw,slm_raw,created_at,modified_at,last_uploaded_at,layer2_key,layer3_key,school_id,manual_resolved')
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at')
      .order('case_id')
      .range(offset, offset + BATCH_SIZE - 1);
    if (error) throw error;

    const rows = z.array(ticketPeriodRowSchema).parse(data ?? []);
    if (!rows.length) break;
    const periodRecords: TicketPeriodRecord[] = rows.map((ticket) => {
      const classification = resolveTicketLayerCategory(ticket, references.layerMappings, references.categories);
      return {
        id: ticket.case_id,
        status_raw: ticket.status_raw,
        priority_id: ticket.priority_id,
        priority_key: ticket.priority_key,
        category_key: classification.categoryKey,
        responsibility_override: classification.responsibilityOverride,
        school_id: ticket.school_id,
        created_at: ticket.created_at,
        slm_raw: ticket.slm_raw,
        modified_at: ticket.modified_at,
        last_uploaded_at: ticket.last_uploaded_at,
        manual_resolved: ticket.manual_resolved,
      };
    });
    const batch = analyzeTicketsByPeriod(
      periodRecords,
      range,
      references.priorities,
      references.categories,
      references.currentSupervisors,
      evaluatedAt,
    );
    result.total += batch.total;
    result.open += batch.open;
    result.closed += batch.closed;
    result.breached += batch.breached;
    for (const [priority, count] of Object.entries(batch.priorityCounts)) {
      result.priorityCounts[priority] = (result.priorityCounts[priority] ?? 0) + count;
    }

    if (rows.length < BATCH_SIZE) break;
  }

  result.compliancePercent = result.total
    ? ((result.total - result.breached) / result.total) * 100
    : null;
  return result;
}


interface TaskPeriodTicket extends TicketPeriodRecord {
  caseId: string;
  buildingName: string;
  neighbourhood: string;
  groupStatus: 'open' | 'closed';
  layer2_key: string | null;
  layer3_key: string | null;
}

type TaskTab = 'responsibilities' | 'load' | 'top-schools' | 'repeated' | 'breached' | 'unassigned';
type TaskTableId =
  | 'responsibilities'
  | 'responsible-details'
  | 'load'
  | 'top-schools'
  | 'repeated'
  | 'breached-schools'
  | 'breached-categories'
  | 'unassigned';
type TaskSort = { column: string; direction: 'asc' | 'desc' };

function getTaskTicketCreatedAt(ticket: TaskPeriodTicket): string {
  return ticket.created_at instanceof Date ? ticket.created_at.toISOString() : ticket.created_at;
}

function taskSearchMatches(query: string, values: readonly (string | number | null | undefined)[]): boolean {
  const normalizedQuery = normalizeTicketText(query.trim());
  return !normalizedQuery || values.some((value) => (
    normalizeTicketText(String(value ?? '')).includes(normalizedQuery)
  ));
}

function sortTaskRows<T>(
  rows: readonly T[],
  sort: TaskSort | undefined,
  getValue: (row: T, column: string) => string | number | null | undefined,
): T[] {
  if (!sort) return [...rows];
  return [...rows].sort((left, right) => {
    const a = getValue(left, sort.column);
    const b = getValue(right, sort.column);
    if (a == null && b != null) return 1;
    if (a != null && b == null) return -1;
    if (a == null && b == null) return 0;
    const comparison = typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), 'ar', { numeric: true, sensitivity: 'base' });
    return sort.direction === 'asc' ? comparison : -comparison;
  });
}

function taskSortValue(
  column: string,
  values: Record<string, string | number | null | undefined>,
): string | number | null | undefined {
  return values[column];
}

function SortableTaskHeader({
  label,
  table,
  column,
  sort,
  onSort,
  className = '',
}: {
  label: string;
  table: TaskTableId;
  column: string;
  sort: TaskSort | undefined;
  onSort: (table: TaskTableId, column: string) => void;
  className?: string;
}) {
  const active = sort?.column === column;
  const ariaSort = active
    ? sort.direction === 'asc' ? 'ascending' : 'descending'
    : 'none';
  const alignment = className.includes('task-number') ? 'justify-center text-center' : 'text-start';
  return (
    <th scope="col" aria-sort={ariaSort} className={className}>
      <button
        type="button"
        onClick={() => onSort(table, column)}
        className={`inline-flex w-full items-center gap-1 font-semibold ${alignment}`}
      >
        {label}
        <span aria-hidden="true" className="text-xs opacity-70">
          {active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

function TaskTableSearch({
  value,
  onChange,
  label,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
}) {
  return (
    <label className="grid min-w-56 gap-1 text-sm text-slate-700">
      {label}
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2"
      />
    </label>
  );
}

interface TaskPeriodAnalysisData {
  tickets: TaskPeriodTicket[];
  responsibilities: ReturnType<typeof analyzeTicketResponsibilityCompliance>;
  responsibilityGroups: ReturnType<typeof analyzeTicketResponsibilityGroups>;
  supervisorLoad: ReturnType<typeof analyzeSupervisorTicketLoad>;
  topSchools: ReturnType<typeof analyzeTopTicketSchools>;
  repeated: ReturnType<typeof analyzeRepeatedTickets>;
  breached: ReturnType<typeof analyzeBreachedTickets>;
  weekly: ReturnType<typeof calculateWeeklyTicketCompliance>;
  categoryCompliance: ReturnType<typeof analyzeTicketCategoryCompliance>;
  heatmap: ReturnType<typeof analyzeTicketHeatmap>;
  schoolsBreakdown: ReturnType<typeof analyzeTicketLocationBreakdowns>;
  neighbourhoodsBreakdown: ReturnType<typeof analyzeTicketLocationBreakdowns>;
}

async function loadTaskPeriodAnalysis(
  range: TicketAnalysisDateRange,
  references: References,
): Promise<TaskPeriodAnalysisData> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const from = toRiyadhStart(range.fromDate);
  const to = toRiyadhEndExclusive(range.toDate);
  const tickets: TaskPeriodTicket[] = [];
  const schoolsById = new Map(references.schools.map((school) => [school.id, school]));
  const getSchoolNeighbourhood = (schoolId: string | null): string => {
    if (!schoolId) return 'غير محدد';
    const school = schoolsById.get(schoolId);
    if (!school) return 'غير محدد';
    return reportSchoolNeighbourhood({
      neighbourhood: school.neighbourhood,
      sourceFields: school.extra ?? {},
    }) || 'غير محدد';
  };

  for (let offset = 0; ; offset += BATCH_SIZE) {
    const { data, error } = await supabase.from('tickets')
      .select('id,case_id,priority_key,priority_id,status_raw,slm_raw,created_at,modified_at,last_uploaded_at,layer2_key,layer3_key,school_id,building_name,manual_resolved')
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at')
      .order('case_id')
      .range(offset, offset + BATCH_SIZE - 1);
    if (error) throw error;

    const rows = z.array(ticketPeriodRowSchema.extend({
      id: z.string().uuid(),
      building_name: z.string().nullable(),
    })).parse(data ?? []);
    if (!rows.length) break;
    for (const ticket of rows) {
      const classification = resolveTicketLayerCategory(ticket, references.layerMappings, references.categories);
      tickets.push({
        id: ticket.id,
        caseId: ticket.case_id,
        status_raw: ticket.status_raw,
        priority_id: ticket.priority_id,
        priority_key: ticket.priority_key,
        category_key: classification.categoryKey,
        responsibility_override: classification.responsibilityOverride,
        school_id: ticket.school_id,
        school_name: ticket.building_name,
        created_at: ticket.created_at,
        slm_raw: ticket.slm_raw,
        modified_at: ticket.modified_at,
        last_uploaded_at: ticket.last_uploaded_at,
        manual_resolved: ticket.manual_resolved,
        layer2_key: ticket.layer2_key,
        layer3_key: ticket.layer3_key,
        buildingName: ticket.building_name?.trim() || 'غير مسند',
        neighbourhood: getSchoolNeighbourhood(ticket.school_id),
        school_neighbourhood: getSchoolNeighbourhood(ticket.school_id),
        groupStatus: ticket.manual_resolved || isOpenTicketStatus(ticket.status_raw, ticket.manual_resolved) === false
          ? 'closed'
          : 'open',
      });
    }
    if (rows.length < BATCH_SIZE) break;
  }

  const evaluatedAt = new Date();
  const assignmentsBySchool = new Map(
    references.currentSupervisors.map((assignment) => [assignment.school_id, assignment]),
  );
  const eligibleSchools = references.schools.map((school) => {
    const assignment = assignmentsBySchool.get(school.id);
    return {
      id: school.id,
      sourceFields: {
        ...(school.extra ?? {}),
        'نوع المبنى': school.building_type ?? school.extra?.['نوع المبنى'] ?? null,
      },
      supervisorNames: [
        assignment?.maintenance_supervisor_name,
        assignment?.cleaning_supervisor_name,
      ],
    };
  });
  return {
    tickets,
    responsibilities: analyzeTicketResponsibilityCompliance(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, evaluatedAt,
    ),
    responsibilityGroups: analyzeTicketResponsibilityGroups(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, evaluatedAt,
    ),
    supervisorLoad: analyzeSupervisorTicketLoad(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, evaluatedAt, eligibleSchools,
    ),
    topSchools: analyzeTopTicketSchools(
      tickets, range, references.priorities, references.categories, references.currentSupervisors,
      tickets.map((ticket) => ({ id: ticket.school_id ?? '', name: ticket.school_name?.trim() || '' })).filter(({ id, name }) => id && name),
      evaluatedAt,
    ),
    repeated: analyzeRepeatedTickets(
      tickets, range, references.priorities, references.categories, references.currentSupervisors,
      tickets.map((ticket) => ({ id: ticket.school_id ?? '', name: ticket.school_name?.trim() || '' })).filter(({ id, name }) => id && name),
      30,
      evaluatedAt,
    ),
    breached: analyzeBreachedTickets(
      tickets, range, references.priorities, references.categories, references.currentSupervisors,
      tickets.map((ticket) => ({ id: ticket.school_id ?? '', name: ticket.school_name?.trim() || '' })).filter(({ id, name }) => id && name),
      evaluatedAt,
    ),
    weekly: calculateWeeklyTicketCompliance(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, evaluatedAt,
    ),
    categoryCompliance: analyzeTicketCategoryCompliance(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, evaluatedAt,
    ),
    heatmap: analyzeTicketHeatmap(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, evaluatedAt,
    ),
    schoolsBreakdown: analyzeTicketLocationBreakdowns(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, 'school', evaluatedAt,
    ),
    neighbourhoodsBreakdown: analyzeTicketLocationBreakdowns(
      tickets, range, references.priorities, references.categories, references.currentSupervisors, 'neighbourhood', evaluatedAt,
    ),
  };
}

async function loadMonthlyCompliance(references: References): Promise<MonthlyTicketCompliance[]> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [firstResult, lastResult] = await Promise.all([
    supabase.from('tickets').select('created_at').order('created_at').limit(1),
    supabase.from('tickets').select('created_at').order('created_at', { ascending: false }).limit(1),
  ]);
  if (firstResult.error) throw firstResult.error;
  if (lastResult.error) throw lastResult.error;

  const [first] = z.array(createdAtRowSchema).parse(firstResult.data ?? []);
  const [last] = z.array(createdAtRowSchema).parse(lastResult.data ?? []);
  if (!first || !last) return [];

  const firstMonth = getRiyadhMonth(first.created_at);
  const lastMonth = getRiyadhMonth(last.created_at);
  const range = {
    fromDate: `${firstMonth}-01`,
    toDate: getLastDayOfMonth(lastMonth),
  };
  const countsByMonth = new Map<string, { total: number; breached: number }>();
  const from = toRiyadhStart(range.fromDate);
  const to = toRiyadhEndExclusive(range.toDate);
  const evaluatedAt = new Date();

  for (let offset = 0; ; offset += BATCH_SIZE) {
    const { data, error } = await supabase.from('tickets')
      .select('case_id,priority_key,priority_id,status_raw,slm_raw,created_at,modified_at,last_uploaded_at,layer2_key,layer3_key,school_id,manual_resolved')
      .gte('created_at', from)
      .lt('created_at', to)
      .order('created_at')
      .order('case_id')
      .range(offset, offset + BATCH_SIZE - 1);
    if (error) throw error;

    const rows = z.array(ticketPeriodRowSchema).parse(data ?? []);
    if (!rows.length) break;
    const periodRecords: TicketPeriodRecord[] = rows.map((ticket) => {
      const classification = resolveTicketLayerCategory(ticket, references.layerMappings, references.categories);
      return {
        id: ticket.case_id,
        status_raw: ticket.status_raw,
        priority_id: ticket.priority_id,
        priority_key: ticket.priority_key,
        category_key: classification.categoryKey,
        responsibility_override: classification.responsibilityOverride,
        school_id: ticket.school_id,
        created_at: ticket.created_at,
        slm_raw: ticket.slm_raw,
        modified_at: ticket.modified_at,
        last_uploaded_at: ticket.last_uploaded_at,
        manual_resolved: ticket.manual_resolved,
      };
    });
    const batch = calculateMonthlyTicketCompliance(
      periodRecords,
      range,
      references.priorities,
      references.categories,
      references.currentSupervisors,
      evaluatedAt,
    );
    for (const month of batch) {
      const counts = countsByMonth.get(month.month) ?? { total: 0, breached: 0 };
      counts.total += month.total;
      counts.breached += month.breached;
      countsByMonth.set(month.month, counts);
    }

    if (rows.length < BATCH_SIZE) break;
  }

  return [...countsByMonth].map(([month, counts]) => ({
    month,
    ...counts,
    compliancePercent: counts.total
      ? ((counts.total - counts.breached) / counts.total) * 100
      : null,
  }));
}



async function loadManualResolvedCount(range: TicketAnalysisDateRange): Promise<number> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const { count, error } = await supabase.from('tickets')
    .select('id', { count: 'exact', head: true })
    .eq('manual_resolved', true)
    .gte('created_at', toRiyadhStart(range.fromDate))
    .lt('created_at', toRiyadhEndExclusive(range.toDate));
  if (error) throw error;
  return count ?? 0;
}

async function loadManualResolvedTickets(offset: number, range: TicketAnalysisDateRange) {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const { data, error } = await supabase.rpc('list_manual_resolved_tickets', {
    p_limit: MANUAL_RESOLVED_PAGE_SIZE,
    p_offset: offset,
    p_from: toRiyadhStart(range.fromDate),
    p_to: toRiyadhEndExclusive(range.toDate),
  });
  if (error) throw error;
  return z.array(manualResolvedTicketSchema).parse(data);
}

function formatMonthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  return new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}


export function TicketTaskAnalysisPage() {
  return <TicketPeriodAnalysisPage taskOnly />;
}

export function TicketPeriodAnalysisPage({ taskOnly = false }: { taskOnly?: boolean } = {}) {
  const { formatDateTime, formatNumber } = useDisplayFormat();
  const queryClient = useQueryClient();
  const canManageTicketSettings = usePermission('tickets.settings');
  const today = useMemo(riyadhToday, []);
  const [mode, setMode] = useState<PeriodMode>('month');
  const [anchorDate, setAnchorDate] = useState(today);
  const [customRange, setCustomRange] = useState<TicketAnalysisDateRange>({
    fromDate: today.slice(0, 7) + '-01',
    toDate: getPresetRange('month', today).toDate,
  });
  const [cardVisibility, setCardVisibility] = useState<Record<string, boolean>>({});
  const [draftCardVisibility, setDraftCardVisibility] = useState<Record<string, boolean>>({});
  const [isCustomizingCards, setIsCustomizingCards] = useState(false);
  const [isSavingCards, setIsSavingCards] = useState(false);
  const [isCardLayoutLoading, setIsCardLayoutLoading] = useState(true);
  const [cardLayoutError, setCardLayoutError] = useState('');
  const [manualResolvedListOpen, setManualResolvedListOpen] = useState(false);
  const [manualResolvedPage, setManualResolvedPage] = useState(0);
  const [manualResolutionTicket, setManualResolutionTicket] = useState<{ id: string; caseId: string } | null>(null);
  const [manualResolutionPending, setManualResolutionPending] = useState(false);
  const [manualResolutionError, setManualResolutionError] = useState('');
  const periodPdfRef = useRef<HTMLDivElement>(null);
  const [periodPdfExporting, setPeriodPdfExporting] = useState(false);
  const [periodPdfError, setPeriodPdfError] = useState('');
  const [taskTab, setTaskTab] = useState<TaskTab>('responsibilities');
  const [taskSearches, setTaskSearches] = useState<Partial<Record<TaskTableId, string>>>({});
  const [taskSorts, setTaskSorts] = useState<Partial<Record<TaskTableId, TaskSort>>>({});
  const [selectedResponsible, setSelectedResponsible] = useState<string | null>(null);
  const [topSchoolsSupervisorFilter, setTopSchoolsSupervisorFilter] = useState('all');
  const [repeatedMinimum, setRepeatedMinimum] = useState(3);
  const [repeatedCategoryFilter, setRepeatedCategoryFilter] = useState('all');
  const [repeatedPage, setRepeatedPage] = useState(1);
  const [unassignedPage, setUnassignedPage] = useState(1);
  const [taskExportError, setTaskExportError] = useState('');
  const [ticketList, setTicketList] = useState<{ kind: 'group' | 'category' | 'school' | 'neighbourhood'; key: string; label: string } | null>(null);
  const range = useMemo(() => getRange(mode, anchorDate, customRange), [mode, anchorDate, customRange]);

  const referencesQuery = useQuery({
    queryKey: ['ticket-period-analysis', 'references'],
    queryFn: getReferences,
  });
  const monthlyQuery = useQuery({
    queryKey: ['ticket-period-analysis', 'monthly-compliance'],
    queryFn: () => loadMonthlyCompliance(referencesQuery.data!),
    enabled: Boolean(referencesQuery.data),
  });
  const analysisQuery = useQuery({
    queryKey: ['ticket-period-analysis', range?.fromDate, range?.toDate],
    queryFn: () => loadPeriodAnalysis(range!, referencesQuery.data!),
    enabled: Boolean(range && referencesQuery.data),
  });
  const cumulativeKpiQuery = useQuery({
    queryKey: ['ticket-period-analysis', 'cumulative-kpi', referencesQuery.data?.kpiStartDate, range?.toDate],
    queryFn: async () => {
      const startDate = referencesQuery.data!.kpiStartDate;
      if (startDate > range!.toDate) {
        return { total: 0, breached: 0, compliancePercent: null };
      }
      const analysis = await loadPeriodAnalysis(
        { fromDate: startDate, toDate: range!.toDate },
        referencesQuery.data!,
      );
      return {
        total: analysis.total,
        breached: analysis.breached,
        compliancePercent: analysis.compliancePercent,
      };
    },
    enabled: Boolean(range && referencesQuery.data),
  });
  const taskAnalysisQuery = useQuery({
    queryKey: ['ticket-task-analysis', range?.fromDate, range?.toDate],
    queryFn: () => loadTaskPeriodAnalysis(range!, referencesQuery.data!),
    enabled: Boolean(range && referencesQuery.data),
  });
  const taskAnalysisData = taskAnalysisQuery.data;
  const taskTicketById = useMemo(
    () => new Map((taskAnalysisData?.tickets ?? []).map((ticket) => [ticket.id, ticket])),
    [taskAnalysisData],
  );
  const taskUnassignedRows = useMemo(() => {
    if (!taskAnalysisData || !referencesQuery.data) return [];
    return taskAnalysisData.tickets.flatMap((ticket) => {
      const reason = getTaskUnassignedReason(ticket, referencesQuery.data!);
      return reason ? [{ ticket, reason }] : [];
    });
  }, [taskAnalysisData, referencesQuery.data]);
  const taskResponsibleRoles = useMemo(() => {
    const roles = new Map<string, string>();
    if (!taskAnalysisData || !referencesQuery.data) return roles;
    for (const ticket of taskAnalysisData.tickets) {
      const details = getTaskResponsibleDetails(ticket, referencesQuery.data);
      if (!roles.has(details.name)) roles.set(details.name, details.role);
    }
    return roles;
  }, [taskAnalysisData, referencesQuery.data]);
  const leastCompliantResponsible = useMemo(() => {
    const responsibilities = taskAnalysisData?.responsibilities ?? [];
    return responsibilities.reduce<TaskPeriodAnalysisData['responsibilities'][number] | null>((least, item) => {
      if (item.responsible === 'غير مسند' || item.compliancePercent === null) return least;
      return !least || item.compliancePercent < (least.compliancePercent ?? Infinity) ? item : least;
    }, null);
  }, [taskAnalysisData]);
  const mostReportedSchool = useMemo(() => (
    taskAnalysisData?.topSchools
      .filter((item) => item.schoolId !== null && item.schoolName !== 'غير مسند')
      .reduce<NonNullable<typeof taskAnalysisData>['topSchools'][number] | null>((most, item) => (
        !most || item.count > most.count ? item : most
      ), null) ?? null
  ), [taskAnalysisData]);
  const repeatedSchoolCount = useMemo(() => (
    new Set((taskAnalysisData?.repeated ?? [])
      .filter((item) => item.schoolId !== null)
      .map((item) => item.schoolId)).size
  ), [taskAnalysisData]);
  const manualResolvedCountQuery = useQuery({
    queryKey: ['ticket-period-analysis', 'manual-resolved-count', range?.fromDate, range?.toDate],
    queryFn: () => loadManualResolvedCount(range!),
    enabled: Boolean(range),
  });
  const manualResolvedListQuery = useQuery({
    queryKey: ['ticket-period-analysis', 'manual-resolved-list', range?.fromDate, range?.toDate, manualResolvedPage],
    queryFn: () => loadManualResolvedTickets(manualResolvedPage * MANUAL_RESOLVED_PAGE_SIZE, range!),
    enabled: manualResolvedListOpen && Boolean(range),
  });

  useEffect(() => {
    let active = true;
    async function loadCardVisibility() {
      if (!supabase) {
        setIsCardLayoutLoading(false);
        return;
      }
      try {
        const { data: auth, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (!auth.user) throw new Error('انتهت جلسة المستخدم؛ سجّل الدخول ثم أعد المحاولة.');
        const { data: profile, error: profileError } = await supabase.from('profiles')
          .select('prefs')
          .eq('id', auth.user.id)
          .maybeSingle();
        if (profileError) throw profileError;
        const prefs = profile?.prefs;
        const savedLayout = prefs && typeof prefs === 'object' && !Array.isArray(prefs)
          ? (prefs as Record<string, unknown>).ticket_period_analysis_cards
          : undefined;
        const parsed = savedCardVisibilitySchema.safeParse(savedLayout);
        const savedVisibility = parsed.success ? parsed.data : {};
        if (active) {
          setCardVisibility(savedVisibility);
          setDraftCardVisibility(savedVisibility);
        }
      } catch (reason) {
        if (active) {
          setCardLayoutError(`تعذر تحميل تخصيص البطاقات؛ ستظهر كل البطاقات افتراضيًا. ${reason instanceof Error ? reason.message : String(reason)}`);
        }
      } finally {
        if (active) setIsCardLayoutLoading(false);
      }
    }
    void loadCardVisibility();
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (manualResolvedCountQuery.data === undefined) return;
    const lastPage = Math.max(0, Math.ceil(manualResolvedCountQuery.data / MANUAL_RESOLVED_PAGE_SIZE) - 1);
    if (manualResolvedPage > lastPage) setManualResolvedPage(lastPage);
  }, [manualResolvedCountQuery.data, manualResolvedPage]);
  useEffect(() => {
    setRepeatedPage(1);
  }, [repeatedMinimum, taskSearches.repeated, repeatedCategoryFilter, taskTab]);
  useEffect(() => {
    setUnassignedPage(1);
  }, [taskSearches.unassigned, taskTab]);

  function navigatePeriod(direction: -1 | 1) {
    if (mode === 'custom') {
      if (!range) return;
      const length = Math.round(
        (dateToUtc(range.toDate).getTime() - dateToUtc(range.fromDate).getTime()) / 86_400_000,
      ) + 1;
      const fromDate = shiftDate(range.fromDate, direction * length);
      setCustomRange({ fromDate, toDate: shiftDate(fromDate, length - 1) });
      setAnchorDate(fromDate);
      return;
    }

    const next = mode === 'day'
      ? shiftDate(anchorDate, direction)
      : mode === 'week'
        ? shiftDate(anchorDate, direction * 7)
        : shiftMonth(anchorDate, direction);
    setAnchorDate(next);
  }

  function selectMode(nextMode: PeriodMode) {
    const nextToday = riyadhToday();
    setMode(nextMode);
    setAnchorDate(nextToday);
    if (nextMode === 'custom') setCustomRange(getPresetRange('month', nextToday));
  }

  async function saveCardVisibility() {
    setCardLayoutError('');
    setIsSavingCards(true);
    try {
      if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) throw new Error('انتهت جلسة المستخدم؛ سجّل الدخول ثم أعد المحاولة.');
      const { data: profile, error: profileError } = await supabase.from('profiles')
        .select('prefs')
        .eq('id', auth.user.id)
        .maybeSingle();
      if (profileError) throw profileError;
      const prefs = profile?.prefs && typeof profile.prefs === 'object' && !Array.isArray(profile.prefs)
        ? profile.prefs as Record<string, unknown>
        : {};
      const { error: saveError } = await supabase.from('profiles')
        .update({ prefs: { ...prefs, ticket_period_analysis_cards: draftCardVisibility } })
        .eq('id', auth.user.id);
      if (saveError) throw saveError;
      setCardVisibility(draftCardVisibility);
      setIsCustomizingCards(false);
    } catch (reason) {
      setCardLayoutError(reason instanceof Error ? reason.message : 'تعذر حفظ تخصيص البطاقات.');
    } finally {
      setIsSavingCards(false);
    }
  }

  async function submitManualResolutionCancellation(reason: string) {
    if (!manualResolutionTicket || !canManageTicketSettings || manualResolutionPending) return;
    setManualResolutionPending(true);
    setManualResolutionError('');
    try {
      await saveTicketManualResolution(manualResolutionTicket.id, 'clear', reason);
      setManualResolutionTicket(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ticket-period-analysis', 'manual-resolved-count'] }),
        queryClient.invalidateQueries({ queryKey: ['ticket-period-analysis', 'manual-resolved-list'] }),
        queryClient.invalidateQueries({ queryKey: ['ticket-period-analysis', 'monthly-compliance'] }),
        queryClient.invalidateQueries({ queryKey: ['ticket-period-analysis', range?.fromDate, range?.toDate] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-page'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-summary'] }),
      ]);
    } catch (reasonError) {
      setManualResolutionError(reasonError instanceof Error ? reasonError.message : String(reasonError));
    } finally {
      setManualResolutionPending(false);
    }
  }

  const periodLabel = range
    ? range.fromDate === range.toDate
      ? range.fromDate
      : `${range.fromDate} — ${range.toDate}`
    : 'يرجى اختيار فترة صحيحة';

  const pdfMonthlyRows = (monthlyQuery.data ?? []).filter((item) => item.total > 0).slice(-3);
  const pdfCurrentMonth = getRiyadhMonth(new Date().toISOString());
  const pdfBreachedSchools = [...(taskAnalysisData?.schoolsBreakdown ?? [])]
    .filter((item) => item.name !== 'غير مسند' && item.breached > 0)
    .sort((a, b) => b.breached - a.breached || b.breachPercent - a.breachPercent || b.total - a.total)
    .slice(0, 5);
  const schoolDirectoryById = new Map((referencesQuery.data?.schools ?? []).map((school) => [school.id, school]));
  const ministryNumbersBySchoolName = new Map<string, string | null>();
  const schoolIdsByName = new Map<string, string | null>();
  for (const ticket of taskAnalysisData?.tickets ?? []) {
    if (!ticket.school_id || ticket.buildingName === 'غير مسند') continue;
    const key = normalizeTicketText(ticket.buildingName);
    const ministryNumber = schoolDirectoryById.get(ticket.school_id)?.ministry_no?.trim() || null;
    if (!ministryNumbersBySchoolName.has(key)) {
      ministryNumbersBySchoolName.set(key, ministryNumber);
      schoolIdsByName.set(key, ticket.school_id);
    } else {
      if (ministryNumbersBySchoolName.get(key) !== ministryNumber) {
        ministryNumbersBySchoolName.set(key, null);
      }
      if (schoolIdsByName.get(key) !== ticket.school_id) {
        schoolIdsByName.set(key, null);
      }
    }
  }
  const schoolSupervisorCounts = new Map<string, Map<string, number>>();
  if (taskAnalysisData && referencesQuery.data) {
    for (const ticket of taskAnalysisData.tickets) {
      if (!ticket.school_id) continue;
      const { name, role } = getTaskResponsibleDetails(ticket, referencesQuery.data);
      if (role !== 'مشرف صيانة' && role !== 'مشرف نظافة') continue;
      const supervisorsForSchool = schoolSupervisorCounts.get(ticket.school_id) ?? new Map<string, number>();
      supervisorsForSchool.set(name, (supervisorsForSchool.get(name) ?? 0) + 1);
      schoolSupervisorCounts.set(ticket.school_id, supervisorsForSchool);
    }
  }
  const pdfBreachedSchoolsWithMinistryNumber = pdfBreachedSchools.map((school) => {
    const schoolId = schoolIdsByName.get(normalizeTicketText(school.name));
    const supervisors = schoolId ? schoolSupervisorCounts.get(schoolId) : undefined;
    const supervisorName = supervisors
      ? [...supervisors.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ar'))[0]?.[0]
      : null;
    return {
      ...school,
      ministryNumber: ministryNumbersBySchoolName.get(normalizeTicketText(school.name)) ?? null,
      supervisorName: supervisorName ?? null,
    };
  });
  const pdfBreachedNeighbourhoods = [...(taskAnalysisData?.neighbourhoodsBreakdown ?? [])]
    .filter((item) => item.name !== 'غير محدد' && item.breached > 0)
    .sort((a, b) => b.breached - a.breached || b.breachPercent - a.breachPercent || b.total - a.total)
    .slice(0, 5);
  const pdfSupervisorCards = (taskAnalysisData?.supervisorLoad ?? [])
    .map((load) => {
      const responsibility = taskAnalysisData?.responsibilities.find(
        (item) => item.responsible === load.supervisor,
      );
      const supervisorRole = referencesQuery.data?.currentSupervisors.some(
        (assignment) => assignment.maintenance_supervisor_name?.trim() === load.supervisor,
      )
        ? 'maintenance'
        : referencesQuery.data?.currentSupervisors.some(
            (assignment) => assignment.cleaning_supervisor_name?.trim() === load.supervisor,
          )
          ? 'cleaning'
          : 'other';
      return {
        name: load.supervisor,
        ticketsPerSchool: load.ticketsPerSchool,
        total: responsibility?.total ?? load.ticketCount,
        breached: responsibility?.breached ?? 0,
        role: load.supervisor === TICKET_RESPONSIBLE_LABELS.contractor_safety
          || load.supervisor === TICKET_RESPONSIBLE_LABELS.contractor_elevators
          || load.supervisor === 'غير مسند'
          ? 'other'
          : supervisorRole,
      };
    })
    .filter(({ role }) => role !== 'other')
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'ar'));
  const pdfPriorityCount = (label: string): number => {
    const normalizedLabel = normalizeTicketText(label);
    const configuredPriority = referencesQuery.data?.priorities.find((priority) => (
      normalizeTicketText(priority.key) === normalizedLabel
      || normalizeTicketText(priority.label) === normalizedLabel
    ));
    if (configuredPriority) {
      return analysisQuery.data?.priorityCounts[configuredPriority.key] ?? 0;
    }
    return Object.entries(analysisQuery.data?.priorityCounts ?? {})
      .find(([key]) => normalizeTicketText(key) === normalizedLabel)?.[1] ?? 0;
  };
  const pdfPriorityMetrics = ['حرج', 'مرتفع', 'متوسط', 'منخفض'].map((label) => {
    const count = pdfPriorityCount(label);
    const share = analysisQuery.data?.total
      ? (count / analysisQuery.data.total) * 100
      : 0;
    return {
      label,
      count,
      hint: `${formatNumber(Number(share.toFixed(1)))}% من الإجمالي`,
    };
  });
  const pdfResponsibilityGroups = taskAnalysisData?.responsibilityGroups ?? [];
  const pdfPeriodMetrics = analysisQuery.data ? [
    {
      label: 'المغلق',
      value: formatNumber(analysisQuery.data.closed),
      hint: 'عولجت خلال الفترة',
      tone: 'green',
    },
    {
      label: 'المفتوح',
      value: formatNumber(analysisQuery.data.open),
      hint: analysisQuery.data.open === 0 ? 'لا بلاغات معلّقة' : 'بلاغات لا تزال مفتوحة',
      tone: 'amber',
    },
    ...pdfPriorityMetrics.map((metric, index) => ({
      ...metric,
      value: formatNumber(metric.count),
      tone: ['red', 'orange', 'blue', 'green'][index],
    })),
  ] : [];
  const reportTitle = range && mode === 'month'
    ? formatReportMonth(range.fromDate.slice(0, 7))
    : range
      ? `${formatReportDate(range.fromDate)} إلى ${formatReportDate(range.toDate)}`
      : periodLabel;
  const reportSubtitle = `مدارس الرياض · من ${range ? formatReportDate(range.fromDate) : ''} إلى ${range ? formatReportDate(range.toDate) : ''}`;
  const reportUpdatedAt = referencesQuery.data?.latestTicketUploadAt
    ? formatReportDateTime(referencesQuery.data.latestTicketUploadAt)
    : 'غير متاح';
  const reportGroups = pdfResponsibilityGroups.map((group) => ({
    ...group,
    description: group.id === 'contractor_safety'
      ? 'أمن وسلامة'
      : group.id === 'contractor_elevators'
        ? 'المصاعد'
        : group.id === 'maintenance' || group.id === 'cleaning'
          ? `${formatNumber(group.supervisorCount)} مشرفين`
          : undefined,
  }));
  const reportSupervisorGroups = [
    { id: 'maintenance', label: 'مشرفو الصيانة', rows: pdfSupervisorCards.filter((item) => item.role === 'maintenance') },
    { id: 'cleaning', label: 'مشرفو النظافة', rows: pdfSupervisorCards.filter((item) => item.role === 'cleaning') },
  ];
  const ticketListRows = useMemo(() => {
    if (!ticketList || !taskAnalysisData || !referencesQuery.data) return [];
    const references = referencesQuery.data;
    return taskAnalysisData.tickets.filter((ticket) => {
      if (ticketStatusGroup(ticket.status_raw) === 'cancelled') return false;
      if (ticketList.kind === 'category') return ticket.category_key === ticketList.key;
      if (ticketList.kind === 'school') return ticket.buildingName === ticketList.key;
      if (ticketList.kind === 'neighbourhood') return ticket.neighbourhood === ticketList.key;
      const details = resolveTicketResponsible(ticket, references.categories, references.currentSupervisors);
      const groupId = details.responsibility === 'none' || details.responsible === 'غير مسند'
        ? 'unassigned'
        : details.responsibility;
      return groupId === ticketList.key;
    });
  }, [ticketList, taskAnalysisData, referencesQuery.data]);
  const customizableCards = [
    { id: 'section-summary', label: 'ملخص الأداء والمؤشرات' },
    { id: 'section-supervisors', label: 'المشرفون' },
    { id: 'section-trend', label: 'اتجاه الالتزام' },
    { id: 'section-categories', label: 'تحليل الفئات' },
    { id: 'section-timing', label: 'تراكم اليوم والساعة' },
    { id: 'section-schools', label: 'المدارس والأحياء' },
  ];

  function getTaskSearch(table: TaskTableId): string {
    return taskSearches[table] ?? '';
  }

  function updateTaskSearch(table: TaskTableId, value: string) {
    setTaskSearches((current) => ({ ...current, [table]: value }));
  }

  function toggleTaskSort(table: TaskTableId, column: string) {
    setTaskSorts((current) => {
      const previous = current[table];
      return {
        ...current,
        [table]: {
          column,
          direction: previous?.column === column && previous.direction === 'asc' ? 'desc' : 'asc',
        },
      };
    });
  }

  function getRepeatedTicketDates(item: { ticketIds: string[] }): string {
    return item.ticketIds
      .map((id) => taskTicketById.get(id))
      .filter((ticket): ticket is TaskPeriodTicket => Boolean(ticket))
      .map((ticket) => riyadhIsoDate(getTaskTicketCreatedAt(ticket)))
      .filter(Boolean)
      .join('، ');
  }

  function getFilteredRepeatedRows() {
    if (!taskAnalysisQuery.data) return [];
    return taskAnalysisQuery.data.repeated.filter((item) =>
      item.count >= repeatedMinimum
      && (repeatedCategoryFilter === 'all' || item.category === repeatedCategoryFilter)
      && taskSearchMatches(getTaskSearch('repeated'), [
        item.schoolName,
        item.category,
        item.count,
        getRepeatedTicketDates(item),
      ]));
  }

  async function exportTaskTab() {
    if (!taskAnalysisQuery.data) return;
    setTaskExportError('');
    try {
      const periodSuffix = periodLabel.replace(/[/:]/g, '-');
      if (taskTab === 'responsibilities') {
        await exportBrandedXlsx(`task-responsibility-compliance-${periodSuffix}.xlsx`, [{
          name: 'الالتزام',
          title: `التزام المسؤولين — ${periodLabel}`,
          columns: ['الاسم', 'الدور', 'الإجمالي', 'المخترق', 'نسبة الالتزام'],
          rows: [...taskAnalysisQuery.data.responsibilities].sort((a, b) => (a.compliancePercent ?? -1) - (b.compliancePercent ?? -1)).map((item) => {
            const sample = taskAnalysisQuery.data.tickets.find((ticket) =>
              getTaskResponsibleDetails(ticket, referencesQuery.data!).name === item.responsible);
            const role = sample
              ? getTaskResponsibleDetails(sample, referencesQuery.data!).role
              : 'غير مسند';
            return [item.responsible, role, item.total, item.breached, item.compliancePercent === null ? 'لا توجد بيانات' : `${Number(item.compliancePercent.toFixed(1))}%`];
          }),
        }]);
      } else if (taskTab === 'load') {
        await exportBrandedXlsx(`supervisor-ticket-load-${periodSuffix}.xlsx`, [{
          name: 'حمل المشرفين',
          title: `حمل المشرفين — ${periodLabel}`,
          columns: ['المشرف', 'عدد المدارس', 'عدد البلاغات', 'البلاغات لكل مدرسة'],
          rows: taskAnalysisQuery.data.supervisorLoad.map((item) => [
            item.supervisor,
            item.schoolCount,
            item.ticketCount,
            item.ticketsPerSchool === null ? '—' : Number(item.ticketsPerSchool.toFixed(1)),
          ]),
        }]);
      } else if (taskTab === 'top-schools') {
        const filtered = taskAnalysisQuery.data.topSchools
          .filter((item) => topSchoolsSupervisorFilter === 'all' || item.supervisor === topSchoolsSupervisorFilter)
          .slice(0, 20);
        await exportBrandedXlsx(`top-task-schools-${periodSuffix}.xlsx`, [{
          name: 'أعلى المدارس',
          title: `أعلى المدارس بلاغات — ${periodLabel}`,
          columns: ['المدرسة', 'المشرف', 'عدد البلاغات'],
          rows: filtered.map((item) => [item.schoolName, item.supervisor, item.count]),
        }]);
      } else if (taskTab === 'repeated') {
        const filteredRepeated = getFilteredRepeatedRows();
        await exportBrandedXlsx(`repeated-task-tickets-${periodSuffix}.xlsx`, [{
          name: 'البلاغات المتكررة',
          title: `البلاغات المتكررة — ${periodLabel}`,
          columns: ['المدرسة', 'الفئة', 'عدد التكرار', 'تواريخ البلاغات'],
          rows: filteredRepeated.map((item) => [
            item.schoolName,
            item.category,
            item.count,
            getRepeatedTicketDates(item),
          ]),
        }]);
      } else if (taskTab === 'breached') {
        await exportBrandedXlsx(`breached-task-tickets-${periodSuffix}.xlsx`, [
          {
            name: 'حسب المدرسة',
            title: `البلاغات المخترقة حسب المدرسة — ${periodLabel}`,
            columns: ['المدرسة', 'عدد المخترقة'],
            rows: taskAnalysisQuery.data.breached.bySchool.map((item) => [item.schoolName, item.count]),
          },
          {
            name: 'حسب الفئة',
            title: `البلاغات المخترقة حسب الفئة — ${periodLabel}`,
            columns: ['الفئة', 'عدد المخترقة'],
            rows: taskAnalysisQuery.data.breached.byCategory.map((item) => [item.category, item.count]),
          },
        ]);
      } else if (taskTab === 'unassigned') {
        await exportBrandedXlsx(`unassigned-task-tickets-${periodSuffix}.xlsx`, [{
          name: 'غير مسند',
          title: `البلاغات غير المسندة — ${periodLabel}`,
          columns: ['معرّف البلاغ', 'المدرسة', 'التصنيف / نص الطبقة', 'سبب عدم الإسناد', 'التاريخ'],
          rows: taskUnassignedRows.map(({ ticket, reason }) => [
            ticket.caseId,
            ticket.buildingName,
            ticket.layer3_key || ticket.layer2_key || ticket.category_key,
            reason,
            formatDateTime(getTaskTicketCreatedAt(ticket)),
          ]),
        }]);
      }
    } catch (reason) {
      setTaskExportError(reason instanceof Error ? reason.message : 'تعذر تصدير البيانات.');
    }
  }

  async function exportPeriodPdf() {
    if (!periodPdfRef.current || periodPdfExporting || !range) return;
    if (!taskOnly && (
      !analysisQuery.data
      || !taskAnalysisData
      || !monthlyQuery.data
      || manualResolvedCountQuery.data === undefined
      || (!cumulativeKpiQuery.data && !cumulativeKpiQuery.error)
    )) {
      setPeriodPdfError('لا يمكن تصدير التقرير قبل اكتمال تحميل بيانات الفترة.');
      return;
    }
    setPeriodPdfExporting(true);
    setPeriodPdfError('');
    try {
      const periodSuffix = periodLabel.replace(/[/:]/g, '-');
      await exportReportPdf(
        periodPdfRef.current,
        `${taskOnly ? 'تحليل-المهام' : 'تحليل-البلاغات'}-${periodSuffix}.pdf`,
        ['header', 'cards', 'table'],
        {
          singleLongPage: true,
          sectionOrder: taskOnly
            ? []
            : ['header', 'cards', 'supervisors', 'trend', 'compliance', 'categories', 'timing', 'breached-schools', 'breached-neighbourhoods'],
          sideBySideSectionGroups: taskOnly
            ? []
            : [['trend', 'compliance'], ['breached-schools', 'breached-neighbourhoods']],
          latinNumerals: !taskOnly,
        },
      );
    } catch (reason) {
      setPeriodPdfError(reason instanceof Error ? reason.message : 'تعذر تصدير التحليل إلى PDF.');
    } finally {
      setPeriodPdfExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{taskOnly ? 'تحليل المهام' : 'تحليل البلاغات'}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {taskOnly
              ? 'تحليل الالتزام وحمل المسؤولين حسب فترة تاريخ إنشاء البلاغات.'
              : 'تحليل البلاغات المحفوظة حسب تاريخ الإنشاء بتوقيت الرياض.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!taskOnly && <button
            type="button"
            disabled={!analysisQuery.data || isSavingCards || isCardLayoutLoading}
            onClick={() => {
              setDraftCardVisibility({ ...cardVisibility });
              setIsCustomizingCards((current) => !current);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-brand-800 disabled:opacity-50"
          >
            <Settings2 className="h-4 w-4" aria-hidden="true" />
            {isCustomizingCards ? 'إغلاق التخصيص' : 'تخصيص الأقسام'}
          </button>}
          {!taskOnly && (
            <button
              type="button"
              onClick={() => {
                setManualResolvedPage(0);
                setManualResolvedListOpen(true);
              }}
              aria-haspopup="dialog"
              className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900"
            >
              مستثنى يدويًا
              <span className="rounded-full bg-white px-2 text-xs" dir="ltr">
                {manualResolvedCountQuery.data === undefined ? '—' : formatNumber(manualResolvedCountQuery.data)}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={periodPdfExporting || (taskOnly
              ? !taskAnalysisQuery.data
              : !analysisQuery.data || !taskAnalysisData || !monthlyQuery.data || manualResolvedCountQuery.data === undefined)}
            onClick={() => void exportPeriodPdf()}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {periodPdfExporting ? 'جارٍ تصدير PDF…' : 'تصدير PDF'}
          </button>
        </div>
      </header>

      {!taskOnly && (
        <nav
          aria-label="تنقل أقسام تحليل البلاغات"
          className="no-print sticky top-2 z-20 flex snap-x gap-2 overflow-x-auto rounded-xl border border-slate-200 bg-white/95 p-2 shadow-sm backdrop-blur"
        >
          {[
            ['section-summary', 'الملخص'],
            ['section-supervisors', 'المشرفون'],
            ['section-trend', 'الاتجاه'],
            ['section-categories', 'الفئات'],
            ['section-timing', 'التوقيت'],
            ['section-schools', 'المدارس'],
          ].map(([id, label]) => cardVisibility[id] !== false && (
            <a
              key={id}
              href={`#${id}`}
              className="snap-start whitespace-nowrap rounded-lg px-3 py-2 text-sm font-bold text-slate-600 transition hover:bg-brand-50 hover:text-brand-800"
            >
              {label}
            </a>
          ))}
        </nav>
      )}

      {isCustomizingCards && (
        <section className="card space-y-3 p-4" aria-label="تخصيص الأقسام">
          <h2 className="font-semibold text-slate-900">إظهار الأقسام</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {customizableCards.map(({ id, label }) => (
              <label key={id} className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={draftCardVisibility[id] !== false}
                  onChange={(event) => setDraftCardVisibility((current) => ({
                    ...current,
                    [id]: event.target.checked,
                  }))}
                  className="h-4 w-4 accent-brand-700"
                />
                {label}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void saveCardVisibility()}
              disabled={isSavingCards}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {isSavingCards ? 'جارٍ الحفظ…' : 'حفظ التخصيص'}
            </button>
            <button
              type="button"
              onClick={() => setIsCustomizingCards(false)}
              disabled={isSavingCards}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              إلغاء
            </button>
          </div>
        </section>
      )}
      {cardLayoutError && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{cardLayoutError}</p>
      )}
      {manualResolvedCountQuery.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تحميل عدد البلاغات المستثناة: {manualResolvedCountQuery.error.message}
        </p>
      )}
      {manualResolutionError && !manualResolutionTicket && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{manualResolutionError}</p>
      )}

      <section className="card space-y-4 p-4" aria-label="اختيار فترة التحليل">
        <div className="flex flex-wrap items-center gap-2">
          {([
            ['day', 'يوم'],
            ['week', 'أسبوع'],
            ['month', 'شهر'],
            ['custom', 'مخصص'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => selectMode(value)}
              aria-pressed={mode === value}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${
                mode === value ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
          {mode === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-sm text-slate-600">
                من
                <input
                  type="date"
                  dir="ltr"
                  value={customRange.fromDate}
                  onChange={(event) => setCustomRange((current) => ({ ...current, fromDate: event.target.value }))}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-slate-800"
                />
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                إلى
                <input
                  type="date"
                  dir="ltr"
                  value={customRange.toDate}
                  onChange={(event) => setCustomRange((current) => ({ ...current, toDate: event.target.value }))}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-slate-800"
                />
              </label>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <p className="text-sm font-medium text-slate-700" dir="ltr">{periodLabel}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              aria-label="الفترة السابقة"
              onClick={() => navigatePeriod(-1)}
              disabled={mode === 'custom' && !range}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              aria-label="الفترة التالية"
              onClick={() => navigatePeriod(1)}
              disabled={mode === 'custom' && !range}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {mode === 'custom' && !range && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          اختر تاريخي بداية ونهاية صحيحين، على أن تكون البداية قبل النهاية أو مساوية لها.
        </p>
      )}
      {referencesQuery.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تحميل إعدادات تحليل البلاغات: {referencesQuery.error.message}
        </p>
      )}
      {analysisQuery.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تحميل تحليل البلاغات: {analysisQuery.error.message}
        </p>
      )}
      {range && (
        (referencesQuery.isPending && !referencesQuery.error)
        || (referencesQuery.data && analysisQuery.isPending)
      ) && (
        <p role="status" className="text-sm text-slate-500">جارٍ تحميل وتحليل البلاغات…</p>
      )}
      {!taskOnly && analysisQuery.data && taskAnalysisData && (
        <AnalysisReportView
          ref={periodPdfRef}
          kicker="تقرير تحليل البلاغات"
          title={reportTitle}
          subtitle={reportSubtitle}
          updatedAt={reportUpdatedAt}
          total={analysisQuery.data.total}
          breached={analysisQuery.data.breached}
          compliancePercent={analysisQuery.data.compliancePercent}
          groups={reportGroups}
          metrics={pdfPeriodMetrics}
          supervisorGroups={reportSupervisorGroups}
          monthlyRows={pdfMonthlyRows}
          kpiStartMonth={referencesQuery.data?.kpiStartDate.slice(0, 7) ?? '2026-10'}
          currentMonth={pdfCurrentMonth}
          kpiStartDateLabel={referencesQuery.data?.kpiStartDate
            ? formatReportDate(referencesQuery.data.kpiStartDate)
            : 'بداية الاحتساب'}
          cumulativeValue={cumulativeKpiQuery.data?.compliancePercent === null || !cumulativeKpiQuery.data
            ? '—'
            : `${formatNumber(Number(cumulativeKpiQuery.data.compliancePercent.toFixed(1)))}%`}
          cumulativeError={cumulativeKpiQuery.error?.message}
          categories={taskAnalysisData.categoryCompliance}
          heatmap={taskAnalysisData.heatmap}
          breachedSchools={pdfBreachedSchoolsWithMinistryNumber}
          breachedNeighbourhoods={pdfBreachedNeighbourhoods}
          visibility={cardVisibility}
          formatNumber={formatNumber}
          formatMonth={formatMonthLabel}
          onGroupSelect={(group) => setTicketList({ kind: 'group', key: group.id, label: group.label })}
          onSupervisorSelect={(name) => setSelectedResponsible(name)}
          onCategorySelect={(category) => setTicketList({ kind: 'category', key: category, label: `الفئة: ${category}` })}
          onSchoolSelect={(name) => setTicketList({ kind: 'school', key: name, label: name })}
          onNeighbourhoodSelect={(name) => setTicketList({ kind: 'neighbourhood', key: name, label: `حي ${name}` })}
        />
      )}
      {taskOnly && taskAnalysisQuery.data && (
        <section className="card space-y-4 p-4" aria-label="تحليل المهام">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900">تحليل المهام</h2>
              <p className="mt-1 text-sm text-slate-600">الفترة: <span dir="ltr">{periodLabel}</span></p>
            </div>
            <button
              type="button"
              onClick={() => void exportTaskTab()}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-brand-800"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              تصدير Excel
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="ملخص تحليل المهام">
            <button
              type="button"
              onClick={() => {
                setTaskTab('responsibilities');
                updateTaskSearch('responsibilities', leastCompliantResponsible?.responsible ?? '');
              }}
              className="flex min-h-28 flex-col justify-between rounded-xl border border-rose-100 bg-rose-50 p-4 text-start transition hover:ring-2 hover:ring-rose-300"
            >
              <span className="text-sm font-semibold text-rose-900">أقل مسؤول التزامًا</span>
              <span className="line-clamp-2 text-lg font-bold text-slate-900">{leastCompliantResponsible?.responsible ?? '—'}</span>
              <span className="text-xs text-slate-600">
                {leastCompliantResponsible?.compliancePercent === null || !leastCompliantResponsible
                  ? 'لا توجد بيانات'
                  : `نسبة الالتزام ${formatNumber(Number(leastCompliantResponsible.compliancePercent.toFixed(1)))}٪`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTaskTab('top-schools');
                setTopSchoolsSupervisorFilter('all');
                updateTaskSearch('top-schools', mostReportedSchool?.schoolName ?? '');
              }}
              className="flex min-h-28 flex-col justify-between rounded-xl border border-blue-100 bg-blue-50 p-4 text-start transition hover:ring-2 hover:ring-blue-300"
            >
              <span className="text-sm font-semibold text-blue-900">أكثر مدرسة بلاغات</span>
              <span className="line-clamp-2 text-lg font-bold text-slate-900">{mostReportedSchool?.schoolName ?? '—'}</span>
              <span className="text-xs text-slate-600">
                {mostReportedSchool ? `${formatNumber(mostReportedSchool.count)} بلاغ` : 'لا توجد بيانات'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTaskTab('repeated');
                setRepeatedMinimum(2);
                setRepeatedCategoryFilter('all');
                updateTaskSearch('repeated', '');
              }}
              className="flex min-h-28 flex-col justify-between rounded-xl border border-amber-100 bg-amber-50 p-4 text-start transition hover:ring-2 hover:ring-amber-300"
            >
              <span className="text-sm font-semibold text-amber-900">مدارس ذات بلاغات متكررة</span>
              <span className="text-2xl font-bold text-slate-900">{formatNumber(repeatedSchoolCount)}</span>
              <span className="text-xs text-slate-600">مدرسة لديها بلاغان متشابهان أو أكثر</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTaskTab('unassigned');
                updateTaskSearch('unassigned', '');
              }}
              className="flex min-h-28 flex-col justify-between rounded-xl border border-violet-100 bg-violet-50 p-4 text-start transition hover:ring-2 hover:ring-violet-300"
            >
              <span className="text-sm font-semibold text-violet-900">البلاغات غير المسندة</span>
              <span className="text-2xl font-bold text-slate-900">{formatNumber(taskUnassignedRows.length)}</span>
              <span className="text-xs text-slate-600">مدرسة بلا مشرف، نص طبقة غير مربوط، أو فئة بلا مسؤول</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setTaskTab('responsibilities')}
                aria-pressed={taskTab === 'responsibilities'}
                className={`rounded-md px-4 py-2 text-sm font-semibold ${taskTab === 'responsibilities' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'}`}
              >
                الالتزام والمسؤولون
              </button>
              <button
                type="button"
                onClick={() => setTaskTab('load')}
                aria-pressed={taskTab === 'load'}
                className={`rounded-md px-4 py-2 text-sm font-semibold ${taskTab === 'load' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'}`}
              >
                حمل المشرفين
              </button>
              <button
                type="button"
                onClick={() => setTaskTab('top-schools')}
                aria-pressed={taskTab === 'top-schools'}
                className={`rounded-md px-4 py-2 text-sm font-semibold ${taskTab === 'top-schools' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'}`}
              >
                أعلى المدارس بلاغات
              </button>
              <button
                type="button"
                onClick={() => setTaskTab('repeated')}
                aria-pressed={taskTab === 'repeated'}
                className={`rounded-md px-4 py-2 text-sm font-semibold ${taskTab === 'repeated' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'}`}
              >
                البلاغات المتكررة
              </button>
              <button
                type="button"
                onClick={() => setTaskTab('breached')}
                aria-pressed={taskTab === 'breached'}
                className={`rounded-md px-4 py-2 text-sm font-semibold ${taskTab === 'breached' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'}`}
              >
                المخترقة
              </button>
              <button
                type="button"
                onClick={() => setTaskTab('unassigned')}
                aria-pressed={taskTab === 'unassigned'}
                className={`rounded-md px-4 py-2 text-sm font-semibold ${taskTab === 'unassigned' ? 'bg-white text-brand-800 shadow-sm' : 'text-slate-600'}`}
              >
                غير مسند
              </button>
            </div>
          </div>

          <TabErrorBoundary tabKey={taskTab}>
          {taskTab === 'responsibilities' ? (
            (() => {
              const getRole = (responsible: string) => taskResponsibleRoles.get(responsible) ?? 'غير مسند';
              const filtered = [...taskAnalysisQuery.data.responsibilities]
                .sort((a, b) => (a.compliancePercent ?? -1) - (b.compliancePercent ?? -1))
                .filter((item) => taskSearchMatches(getTaskSearch('responsibilities'), [
                  item.responsible,
                  getRole(item.responsible),
                  item.total,
                  item.breached,
                  item.compliancePercent,
                ]));
              const rows = sortTaskRows(filtered, taskSorts.responsibilities, (item, column) => taskSortValue(column, {
                responsible: item.responsible,
                role: getRole(item.responsible),
                total: item.total,
                breached: item.breached,
                compliance: item.compliancePercent,
              }));
              return (
                <div className="space-y-3">
                  <TaskTableSearch
                    value={getTaskSearch('responsibilities')}
                    onChange={(value) => updateTaskSearch('responsibilities', value)}
                    label="بحث في الالتزام والمسؤولين"
                    placeholder="الاسم أو الدور أو العدد"
                  />
                  {rows.length ? (
                  <div className="min-w-0 overflow-x-auto">
                    <table className="ticket-table task-analysis-table min-w-[980px] text-sm">
                      <colgroup>
                        <col className="task-name-column" />
                        <col className="task-role-column" />
                        <col className="task-number-column" />
                        <col className="task-number-column" />
                        <col className="task-progress-column" />
                      </colgroup>
                      <thead>
                        <tr>
                          <SortableTaskHeader label="الاسم" table="responsibilities" column="responsible" sort={taskSorts.responsibilities} onSort={toggleTaskSort} className="p-3 text-start" />
                          <SortableTaskHeader label="الدور" table="responsibilities" column="role" sort={taskSorts.responsibilities} onSort={toggleTaskSort} className="p-3 text-start" />
                          <SortableTaskHeader label="الإجمالي" table="responsibilities" column="total" sort={taskSorts.responsibilities} onSort={toggleTaskSort} className="task-number p-3" />
                          <SortableTaskHeader label="المخترق" table="responsibilities" column="breached" sort={taskSorts.responsibilities} onSort={toggleTaskSort} className="task-number p-3" />
                          <SortableTaskHeader label="نسبة الالتزام" table="responsibilities" column="compliance" sort={taskSorts.responsibilities} onSort={toggleTaskSort} className="p-3 text-start" />
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((item) => {
                          const role = getRole(item.responsible);
                          const compliance = item.compliancePercent ?? 0;
                          const tone = getTicketComplianceTone(item.compliancePercent);
                          const barColor = tone === 'good' ? '#16a34a' : tone === 'warning' ? '#d97706' : '#e11d48';
                          return (
                            <tr
                              key={item.responsible}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedResponsible(item.responsible)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') setSelectedResponsible(item.responsible);
                              }}
                              className="cursor-pointer border-t border-slate-100 hover:bg-brand-50"
                            >
                              <td className="p-3 font-semibold text-slate-900">{item.responsible}</td>
                              <td className="p-3 text-slate-600">{role}</td>
                              <td className="task-number p-3">{formatNumber(item.total)}</td>
                              <td className="task-number p-3 text-rose-700">{formatNumber(item.breached)}</td>
                              <td className="p-3">
                                <div className="flex items-center gap-2">
                                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
                                    <div className="h-full rounded-full" style={{ width: `${compliance}%`, backgroundColor: barColor }} />
                                  </div>
                                  <span className="w-16 text-center font-semibold tabular-nums" dir="ltr">
                                    {formatNumber(Number(compliance.toFixed(1)))}٪
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  ) : <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                  {getTaskSearch('responsibilities') ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد بلاغات في هذه الفترة.'}
                  </p>}
                </div>
              );
            })()
          ) : taskTab === 'load' ? (
            (() => {
              const rows = sortTaskRows(
                taskAnalysisQuery.data.supervisorLoad.filter((item) => taskSearchMatches(
                  getTaskSearch('load'),
                  [item.supervisor, item.schoolCount, item.ticketCount, item.ticketsPerSchool],
                )),
                taskSorts.load,
                (item, column) => taskSortValue(column, {
                  supervisor: item.supervisor,
                  schools: item.schoolCount,
                  tickets: item.ticketCount,
                  average: item.ticketsPerSchool,
                }),
              );
              return taskAnalysisQuery.data.supervisorLoad.length ? (
              <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
                <div className="min-w-0 space-y-3">
                  <TaskTableSearch
                    value={getTaskSearch('load')}
                    onChange={(value) => updateTaskSearch('load', value)}
                    label="بحث في حمل المشرفين"
                    placeholder="اسم المشرف أو العدد"
                  />
                  {rows.length ? <div className="min-w-0 overflow-x-auto">
                  <table className="ticket-table task-analysis-table min-w-[720px] text-sm">
                    <colgroup>
                      <col className="task-supervisor-column" />
                      <col className="task-number-column" />
                      <col className="task-number-column" />
                      <col className="task-average-column" />
                    </colgroup>
                    <thead>
                      <tr>
                        <SortableTaskHeader label="المشرف" table="load" column="supervisor" sort={taskSorts.load} onSort={toggleTaskSort} className="p-3 text-start" />
                        <SortableTaskHeader label="عدد المدارس" table="load" column="schools" sort={taskSorts.load} onSort={toggleTaskSort} className="task-number p-3" />
                        <SortableTaskHeader label="عدد البلاغات" table="load" column="tickets" sort={taskSorts.load} onSort={toggleTaskSort} className="task-number p-3" />
                        <SortableTaskHeader label="البلاغات لكل مدرسة" table="load" column="average" sort={taskSorts.load} onSort={toggleTaskSort} className="task-number p-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((item) => (
                        <tr
                          key={item.supervisor}
                          role="button"
                          tabIndex={0}
                          onClick={() => setSelectedResponsible(item.supervisor)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') setSelectedResponsible(item.supervisor);
                          }}
                          className="cursor-pointer border-t border-slate-100 hover:bg-brand-50"
                        >
                          <td className="p-3 font-semibold text-slate-900">{item.supervisor}</td>
                          <td className="task-number p-3">{formatNumber(item.schoolCount)}</td>
                          <td className="task-number p-3">{formatNumber(item.ticketCount)}</td>
                          <td className="task-number p-3">
                            {item.ticketsPerSchool === null
                              ? '—'
                              : `${formatNumber(Number(item.ticketsPerSchool.toFixed(1)))} بلاغًا/مدرسة`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div> : <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">لا توجد نتائج مطابقة للبحث.</p>}
                </div>
                {(() => {
                  const chartData = taskAnalysisQuery.data.supervisorLoad.filter((item) =>
                    item.supervisor !== TICKET_RESPONSIBLE_LABELS.contractor_safety
                    && item.supervisor !== TICKET_RESPONSIBLE_LABELS.contractor_elevators
                    && item.supervisor !== 'غير مسند');
                  return chartData.length ? (
                    <div
                      className="w-full min-w-0"
                      style={{ height: Math.max(220, chartData.length * 56) }}
                      dir="ltr"
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={chartData}
                          layout="vertical"
                          margin={{ top: 8, right: 48, bottom: 8, left: 8 }}
                        >
                          <CartesianGrid stroke="#e2e8f0" strokeDasharray="4 4" horizontal={false} />
                          <XAxis
                            type="number"
                            allowDecimals={false}
                            tick={{ fontSize: 12, fill: '#475569' }}
                            tickLine={false}
                            axisLine={{ stroke: '#cbd5e1' }}
                          />
                          <YAxis
                            type="category"
                            dataKey="supervisor"
                            width={150}
                            tick={{ fontSize: 12, fill: '#475569' }}
                            tickLine={false}
                            axisLine={false}
                          />
                          <Tooltip
                            formatter={(value: number) => [formatNumber(value), 'عدد البلاغات']}
                          />
                          <Bar
                            dataKey="ticketCount"
                            name="عدد البلاغات"
                            fill="#2563eb"
                            radius={[0, 4, 4, 0]}
                            isAnimationActive={false}
                          >
                            <LabelList
                              dataKey="ticketCount"
                              position="right"
                              formatter={(value: number) => formatNumber(value)}
                              style={{ fill: '#1e3a8a', fontSize: 12, fontWeight: 700 }}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  ) : (
                    <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                      لا توجد بيانات مشرفين للعرض في الرسم.
                    </p>
                  );
                })()}
              </div>
              ) : (
              <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">لا توجد بيانات حمل للمشرفين في هذه الفترة.</p>
              );
            })()
          ) : taskTab === 'top-schools' ? (
            (() => {
              const supervisorOptions = Array.from(new Set(
                taskAnalysisQuery.data.topSchools.map((item) => item.supervisor),
              ));
              const filtered = taskAnalysisQuery.data.topSchools
                .filter((item) => topSchoolsSupervisorFilter === 'all' || item.supervisor === topSchoolsSupervisorFilter)
                .filter((item) => taskSearchMatches(getTaskSearch('top-schools'), [
                  item.schoolName,
                  item.supervisor,
                  item.count,
                ]));
              const rows = sortTaskRows(filtered, taskSorts['top-schools'], (item, column) => taskSortValue(column, {
                rank: item.count,
                school: item.schoolName,
                supervisor: item.supervisor,
                count: item.count,
              })).slice(0, 20);
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-end gap-3">
                    <label className="grid gap-1 text-sm text-slate-700">
                      المشرف
                      <select
                        value={topSchoolsSupervisorFilter}
                        onChange={(event) => setTopSchoolsSupervisorFilter(event.target.value)}
                        className="rounded-lg border border-slate-300 px-3 py-2"
                      >
                        <option value="all">كل المشرفين</option>
                        {supervisorOptions.map((name) => (
                          <option key={name} value={name}>{name}</option>
                        ))}
                      </select>
                    </label>
                    <TaskTableSearch
                      value={getTaskSearch('top-schools')}
                      onChange={(value) => updateTaskSearch('top-schools', value)}
                      label="بحث في المدارس"
                      placeholder="اسم المدرسة أو المشرف"
                    />
                  </div>
                  {rows.length ? (
                    <div className="min-w-0 overflow-x-auto">
                      <table className="ticket-table task-analysis-table min-w-[760px] text-sm">
                        <colgroup>
                          <col className="task-rank-column" />
                          <col className="task-school-column" />
                          <col className="task-top-supervisor-column" />
                          <col className="task-number-column" />
                        </colgroup>
                        <thead>
                          <tr>
                            <SortableTaskHeader label="الترتيب" table="top-schools" column="rank" sort={taskSorts['top-schools']} onSort={toggleTaskSort} className="task-number p-3" />
                            <SortableTaskHeader label="المدرسة" table="top-schools" column="school" sort={taskSorts['top-schools']} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="المشرف" table="top-schools" column="supervisor" sort={taskSorts['top-schools']} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="عدد البلاغات" table="top-schools" column="count" sort={taskSorts['top-schools']} onSort={toggleTaskSort} className="task-number p-3" />
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((item, index) => (
                            <tr key={`${item.schoolId ?? 'unassigned'}-${item.schoolName}`} className="border-t border-slate-100">
                              <td className="task-number p-3">{formatNumber(index + 1)}</td>
                              <td className="p-3 font-semibold text-slate-900">{item.schoolName}</td>
                              <td className="p-3">{item.supervisor}</td>
                              <td className="task-number p-3">{formatNumber(item.count)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">لا توجد مدارس مطابقة للبحث والفلتر في هذه الفترة.</p>
                  )}
                </div>
              );
            })()
          ) : taskTab === 'repeated' ? (
            (() => {
              const filteredRepeated = sortTaskRows(
                getFilteredRepeatedRows(),
                taskSorts.repeated,
                (item, column) => taskSortValue(column, {
                  school: item.schoolName,
                  category: item.category,
                  count: item.count,
                  dates: getRepeatedTicketDates(item),
                }),
              );
              const categories = Array.from(new Set(taskAnalysisQuery.data.repeated.map((item) => item.category)))
                .sort((a, b) => a.localeCompare(b, 'ar'));
              const pageSize = 25;
              const pageCount = Math.max(1, Math.ceil(filteredRepeated.length / pageSize));
              const currentPage = Math.min(repeatedPage, pageCount);
              const pagedRepeated = filteredRepeated.slice((currentPage - 1) * pageSize, currentPage * pageSize);
              return (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-end gap-3 rounded-lg bg-slate-50 p-3">
                    <label className="grid gap-1 text-sm text-slate-700">
                      الحد الأدنى للتكرار
                      <select
                        value={repeatedMinimum}
                        onChange={(event) => setRepeatedMinimum(Number(event.target.value))}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                      >
                        {[2, 3, 4, 5].map((value) => (
                          <option key={value} value={value}>{formatNumber(value)}</option>
                        ))}
                      </select>
                    </label>
                    <TaskTableSearch
                      value={getTaskSearch('repeated')}
                      onChange={(value) => updateTaskSearch('repeated', value)}
                      label="بحث في البلاغات المتكررة"
                      placeholder="اسم المدرسة أو الفئة أو التاريخ"
                    />
                    <label className="grid min-w-48 gap-1 text-sm text-slate-700">
                      الفئة
                      <select
                        value={repeatedCategoryFilter}
                        onChange={(event) => setRepeatedCategoryFilter(event.target.value)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                      >
                        <option value="all">كل الفئات</option>
                        {categories.map((category) => (
                          <option key={category} value={category}>{category}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {pagedRepeated.length ? (
                    <>
                      <div className="min-w-0 overflow-x-auto">
                        <table className="ticket-table task-analysis-table min-w-[980px] table-fixed text-sm">
                          <colgroup>
                            <col className="task-repeated-school-column" />
                            <col className="task-repeated-category-column" />
                            <col className="task-number-column" />
                            <col className="task-dates-column" />
                          </colgroup>
                          <thead>
                            <tr>
                              <SortableTaskHeader label="المدرسة" table="repeated" column="school" sort={taskSorts.repeated} onSort={toggleTaskSort} className="p-3 text-start" />
                              <SortableTaskHeader label="الفئة" table="repeated" column="category" sort={taskSorts.repeated} onSort={toggleTaskSort} className="p-3 text-start" />
                              <SortableTaskHeader label="عدد التكرار" table="repeated" column="count" sort={taskSorts.repeated} onSort={toggleTaskSort} className="task-number p-3" />
                              <SortableTaskHeader label="التواريخ" table="repeated" column="dates" sort={taskSorts.repeated} onSort={toggleTaskSort} className="p-3 text-start" />
                            </tr>
                          </thead>
                          <tbody>
                            {pagedRepeated.map((item) => (
                              <tr key={`${item.schoolId ?? 'unassigned'}-${item.category}-${item.ticketIds.join('-')}`} className="border-t border-slate-100 align-top">
                                <td className="p-3 font-semibold text-slate-900 break-words">{item.schoolName}</td>
                                <td className="p-3 break-words">{item.category}</td>
                                <td className="task-number p-3">{formatNumber(item.count)}</td>
                                <td className="p-3" dir="ltr">
                                  {getRepeatedTicketDates(item)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <TablePagination
                        label="البلاغات المتكررة"
                        totalRows={filteredRepeated.length}
                        pageSize={pageSize}
                        currentPage={currentPage}
                        pageCount={pageCount}
                        onPageChange={setRepeatedPage}
                        formatNumber={formatNumber}
                      />
                    </>
                  ) : (
                    <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">لا توجد بلاغات متكررة مطابقة للفلاتر.</p>
                  )}
                </div>
              );
            })()
          ) : taskTab === 'breached' ? (
            (() => {
              const schoolRows = sortTaskRows(
                taskAnalysisQuery.data.breached.bySchool.filter((item) => taskSearchMatches(
                  getTaskSearch('breached-schools'),
                  [item.schoolName, item.count],
                )),
                taskSorts['breached-schools'],
                (item, column) => taskSortValue(column, { school: item.schoolName, count: item.count }),
              );
              const categoryRows = sortTaskRows(
                taskAnalysisQuery.data.breached.byCategory.filter((item) => taskSearchMatches(
                  getTaskSearch('breached-categories'),
                  [item.category, item.count],
                )),
                taskSorts['breached-categories'],
                (item, column) => taskSortValue(column, { category: item.category, count: item.count }),
              );
              return (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="space-y-3">
                    <h3 className="font-semibold text-slate-900">حسب المدرسة</h3>
                    <TaskTableSearch
                      value={getTaskSearch('breached-schools')}
                      onChange={(value) => updateTaskSearch('breached-schools', value)}
                      label="بحث في المدارس المخترقة"
                      placeholder="اسم المدرسة"
                    />
                    {schoolRows.length ? (
                      <div className="min-w-0 overflow-x-auto">
                        <table className="ticket-table task-analysis-table min-w-[420px] text-sm">
                          <colgroup><col className="task-flex-column" /><col className="task-number-column" /></colgroup>
                          <thead><tr>
                            <SortableTaskHeader label="المدرسة" table="breached-schools" column="school" sort={taskSorts['breached-schools']} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="العدد" table="breached-schools" column="count" sort={taskSorts['breached-schools']} onSort={toggleTaskSort} className="task-number p-3" />
                          </tr></thead>
                          <tbody>
                            {schoolRows.map((item) => (
                              <tr key={`${item.schoolId ?? 'unassigned'}-${item.schoolName}`} className="border-t border-slate-100">
                                <td className="p-3">{item.schoolName}</td><td className="task-number p-3 text-rose-700">{formatNumber(item.count)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">لا توجد نتائج مطابقة.</p>}
                  </div>
                  <div className="space-y-3">
                    <h3 className="font-semibold text-slate-900">حسب الفئة</h3>
                    <TaskTableSearch
                      value={getTaskSearch('breached-categories')}
                      onChange={(value) => updateTaskSearch('breached-categories', value)}
                      label="بحث في الفئات المخترقة"
                      placeholder="اسم الفئة"
                    />
                    {categoryRows.length ? (
                      <div className="min-w-0 overflow-x-auto">
                        <table className="ticket-table task-analysis-table min-w-[420px] text-sm">
                          <colgroup><col className="task-flex-column" /><col className="task-number-column" /></colgroup>
                          <thead><tr>
                            <SortableTaskHeader label="الفئة" table="breached-categories" column="category" sort={taskSorts['breached-categories']} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="العدد" table="breached-categories" column="count" sort={taskSorts['breached-categories']} onSort={toggleTaskSort} className="task-number p-3" />
                          </tr></thead>
                          <tbody>
                            {categoryRows.map((item) => (
                              <tr key={item.category} className="border-t border-slate-100">
                                <td className="p-3">{item.category}</td><td className="task-number p-3 text-rose-700">{formatNumber(item.count)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">لا توجد نتائج مطابقة.</p>}
                  </div>
                </div>
              );
            })()
          ) : (
            (() => {
              const filtered = taskUnassignedRows.filter(({ ticket, reason }) => taskSearchMatches(
                getTaskSearch('unassigned'),
                [
                  ticket.caseId,
                  ticket.buildingName,
                  ticket.layer3_key || ticket.layer2_key || ticket.category_key,
                  ticket.category_key,
                  reason,
                  getTaskTicketCreatedAt(ticket),
                ],
              ));
              const rows = sortTaskRows(filtered, taskSorts.unassigned, (item, column) => taskSortValue(column, {
                caseId: item.ticket.caseId,
                school: item.ticket.buildingName,
                layer: item.ticket.layer3_key || item.ticket.layer2_key || item.ticket.category_key,
                reason: item.reason,
                created: getTaskTicketCreatedAt(item.ticket),
              }));
              const pageSize = 25;
              const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
              const currentPage = Math.min(unassignedPage, pageCount);
              const pagedRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
              return (
                <div className="space-y-3">
                  <p className="text-sm text-slate-600">عدد البلاغات غير المسندة: {formatNumber(taskUnassignedRows.length)}</p>
                  <TaskTableSearch
                    value={getTaskSearch('unassigned')}
                    onChange={(value) => updateTaskSearch('unassigned', value)}
                    label="بحث في البلاغات غير المسندة"
                    placeholder="المعرّف أو المدرسة أو نص الطبقة أو السبب"
                  />
                  {pagedRows.length ? (
                    <>
                      <div className="min-w-0 overflow-x-auto">
                        <table className="ticket-table task-analysis-table min-w-[960px] text-sm">
                          <colgroup>
                            <col className="task-number-column" />
                            <col className="task-school-column" />
                            <col className="task-flex-column" />
                            <col className="task-flex-column" />
                            <col className="task-dates-column" />
                          </colgroup>
                          <thead><tr>
                            <SortableTaskHeader label="معرّف البلاغ" table="unassigned" column="caseId" sort={taskSorts.unassigned} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="المدرسة" table="unassigned" column="school" sort={taskSorts.unassigned} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="التصنيف / نص الطبقة" table="unassigned" column="layer" sort={taskSorts.unassigned} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="سبب عدم الإسناد" table="unassigned" column="reason" sort={taskSorts.unassigned} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="التاريخ" table="unassigned" column="created" sort={taskSorts.unassigned} onSort={toggleTaskSort} className="p-3 text-start" />
                          </tr></thead>
                          <tbody>
                            {pagedRows.map(({ ticket, reason }) => (
                              <tr key={ticket.id} className="border-t border-slate-100 align-top">
                                <td className="whitespace-nowrap p-3" dir="ltr">{ticket.caseId}</td>
                                <td className="p-3 break-words">{ticket.buildingName}</td>
                                <td className="p-3 break-words">{ticket.layer3_key || ticket.layer2_key || ticket.category_key}</td>
                                <td className="p-3"><span className="inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">{reason}</span></td>
                                <td className="whitespace-nowrap p-3">{formatDateTime(getTaskTicketCreatedAt(ticket))}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <TablePagination
                        label="البلاغات غير المسندة"
                        totalRows={rows.length}
                        pageSize={pageSize}
                        currentPage={currentPage}
                        pageCount={pageCount}
                        onPageChange={setUnassignedPage}
                        formatNumber={formatNumber}
                      />
                    </>
                  ) : (
                    <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                      {taskSearches.unassigned ? 'لا توجد نتائج مطابقة للبحث.' : 'لا توجد بلاغات غير مسندة في هذه الفترة.'}
                    </p>
                  )}
                </div>
              );
            })()
          )}
          </TabErrorBoundary>
        </section>
      )}
      {taskOnly && taskExportError && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تصدير تحليل المهام: {taskExportError}
        </p>
      )}
      {taskOnly && taskAnalysisQuery.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تحميل تحليل المهام: {taskAnalysisQuery.error.message}
        </p>
      )}
      {taskOnly && taskAnalysisQuery.isPending && referencesQuery.data && (
        <p role="status" className="text-sm text-slate-500">جارٍ تحميل تحليل المهام…</p>
      )}
      {selectedResponsible && taskAnalysisQuery.data && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-slate-950/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="responsible-tickets-title" className="max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
              <div>
                <h2 id="responsible-tickets-title" className="text-lg font-bold text-slate-900">بلاغات المسؤول</h2>
                <p className="mt-1 text-sm text-slate-600">{selectedResponsible}</p>
              </div>
              <button type="button" onClick={() => setSelectedResponsible(null)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700">
                إغلاق
              </button>
            </div>
            <div className="max-h-[calc(90vh-76px)] overflow-auto p-4">
              {(() => {
                const responsibleTickets = sortTaskRows(
                  taskAnalysisQuery.data.tickets.filter((ticket) =>
                    getTaskResponsibleDetails(ticket, referencesQuery.data!).name === selectedResponsible
                    && taskSearchMatches(getTaskSearch('responsible-details'), [
                      ticket.caseId,
                      ticket.buildingName,
                      ticket.priority_key,
                      ticket.manual_resolved ? 'مغلق مستثنى يدويًا' : ticket.status_raw,
                    ])),
                  taskSorts['responsible-details'],
                  (ticket, column) => taskSortValue(column, {
                    caseId: ticket.caseId,
                    school: ticket.buildingName,
                    priority: ticket.priority_key,
                    status: ticket.manual_resolved ? 'مغلق — مستثنى يدويًا' : ticket.status_raw,
                  }),
                );
                return responsibleTickets.length ? (
                  <div className="space-y-3">
                    <TaskTableSearch
                      value={getTaskSearch('responsible-details')}
                      onChange={(value) => updateTaskSearch('responsible-details', value)}
                      label="بحث في بلاغات المسؤول"
                      placeholder="معرّف البلاغ أو المدرسة أو الحالة"
                    />
                    <div className="overflow-x-auto">
                      <table className="ticket-table min-w-full text-sm">
                        <thead>
                          <tr>
                            <SortableTaskHeader label="المعرّف" table="responsible-details" column="caseId" sort={taskSorts['responsible-details']} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="المدرسة" table="responsible-details" column="school" sort={taskSorts['responsible-details']} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="الأولوية" table="responsible-details" column="priority" sort={taskSorts['responsible-details']} onSort={toggleTaskSort} className="p-3 text-start" />
                            <SortableTaskHeader label="الحالة" table="responsible-details" column="status" sort={taskSorts['responsible-details']} onSort={toggleTaskSort} className="p-3 text-start" />
                          </tr>
                        </thead>
                        <tbody>
                          {responsibleTickets.map((ticket) => (
                            <tr key={ticket.id} className="border-t border-slate-100">
                              <td className="whitespace-nowrap p-3" dir="ltr">{ticket.caseId}</td>
                              <td className="p-3">{ticket.buildingName}</td>
                              <td className="p-3">{ticket.priority_key || 'غير محدد'}</td>
                              <td className="p-3">{ticket.manual_resolved ? 'مغلق — مستثنى يدويًا' : ticket.status_raw}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <TaskTableSearch
                      value={getTaskSearch('responsible-details')}
                      onChange={(value) => updateTaskSearch('responsible-details', value)}
                      label="بحث في بلاغات المسؤول"
                      placeholder="معرّف البلاغ أو المدرسة أو الحالة"
                    />
                    <p className="py-8 text-center text-sm text-slate-500">
                      لا توجد بلاغات مطابقة لهذا المسؤول في الفترة المحددة.
                    </p>
                  </div>
                );
              })()}
            </div>
          </section>
        </div>
      )}
      {manualResolvedListOpen && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-slate-950/40 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="manual-resolved-list-title"
            className="max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-xl bg-white shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 p-4">
              <div>
                <h2 id="manual-resolved-list-title" className="text-lg font-bold text-slate-900">البلاغات المستثناة يدويًا</h2>
                <p className="mt-1 text-sm text-slate-600">
                  الإجمالي: {manualResolvedCountQuery.data === undefined ? '—' : formatNumber(manualResolvedCountQuery.data)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualResolvedListOpen(false)}
                aria-label="إغلاق قائمة البلاغات المستثناة"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700"
              >
                إغلاق
              </button>
            </div>
            <div className="max-h-[calc(90vh-76px)] overflow-auto p-4">
              {manualResolvedListQuery.isPending && (
                <p role="status" className="py-8 text-center text-sm text-slate-500">جارٍ تحميل القائمة…</p>
              )}
              {manualResolvedListQuery.error && (
                <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
                  تعذر تحميل القائمة: {manualResolvedListQuery.error.message}
                </p>
              )}
              {manualResolvedListQuery.data && (
                <>
                  {manualResolvedListQuery.data.length ? (
                    <div className="overflow-x-auto">
                      <table className="ticket-table min-w-full text-start text-sm">
                        <thead>
                          <tr>
                            <th className="whitespace-nowrap p-3">معرّف البلاغ</th>
                            <th className="p-3">السبب</th>
                            <th className="whitespace-nowrap p-3">من</th>
                            <th className="whitespace-nowrap p-3">متى</th>
                            {canManageTicketSettings && <th className="whitespace-nowrap p-3">إجراء</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {manualResolvedListQuery.data.map((ticket) => (
                            <tr key={ticket.id} className="border-t border-slate-100 align-top">
                              <td className="whitespace-nowrap p-3" dir="ltr">{ticket.case_id}</td>
                              <td className="min-w-64 whitespace-pre-wrap p-3">{ticket.manual_resolved_reason}</td>
                              <td className="whitespace-nowrap p-3">{ticket.manual_resolved_by_name}</td>
                              <td className="whitespace-nowrap p-3">{formatDateTime(ticket.manual_resolved_at)}</td>
                              {canManageTicketSettings && (
                                <td className="p-3">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setManualResolutionError('');
                                      setManualResolutionTicket({ id: ticket.id, caseId: ticket.case_id });
                                    }}
                                    className="rounded border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                                  >
                                    إلغاء الاستثناء
                                  </button>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="py-8 text-center text-sm text-slate-500">لا توجد بلاغات مستثناة حاليًا.</p>
                  )}
                  {manualResolvedCountQuery.data !== undefined
                    && manualResolvedCountQuery.data > MANUAL_RESOLVED_PAGE_SIZE && (
                      <nav aria-label="صفحات البلاغات المستثناة" className="mt-4 flex items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={manualResolvedPage === 0 || manualResolvedListQuery.isFetching}
                          onClick={() => setManualResolvedPage((current) => Math.max(0, current - 1))}
                          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-40"
                        >
                          السابق
                        </button>
                        <span className="text-sm text-slate-600">الصفحة {formatNumber(manualResolvedPage + 1)}</span>
                        <button
                          type="button"
                          disabled={
                            (manualResolvedPage + 1) * MANUAL_RESOLVED_PAGE_SIZE >= manualResolvedCountQuery.data
                            || manualResolvedListQuery.isFetching
                          }
                          onClick={() => setManualResolvedPage((current) => current + 1)}
                          className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                        >
                          التالي
                        </button>
                      </nav>
                    )}
                </>
              )}
            </div>
          </section>
        </div>
      )}
      {!taskOnly && ticketList && taskAnalysisData && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-slate-950/40 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="ticket-list-title" className="max-h-[90vh] w-full max-w-5xl overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h2 id="ticket-list-title" className="font-bold text-slate-900">بلاغات {ticketList.label}</h2>
                <p className="mt-1 text-xs text-slate-500">
                  الفترة: <span dir="ltr">{periodLabel}</span> · العدد: {formatNumber(ticketListRows.length)}
                </p>
              </div>
              <button type="button" onClick={() => setTicketList(null)} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100" aria-label="إغلاق">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[72vh] overflow-auto p-4">
              {ticketListRows.length ? (
                <table className="min-w-[760px] w-full text-sm">
                  <thead className="bg-slate-50 text-slate-700">
                    <tr>
                      <th className="p-3 text-start">المعرّف</th>
                      <th className="p-3 text-start">المدرسة</th>
                      <th className="p-3 text-start">الفئة</th>
                      <th className="p-3 text-start">الأولوية</th>
                      <th className="p-3 text-start">الحالة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ticketListRows.map((ticket) => (
                      <tr key={ticket.id} className="border-t border-slate-100">
                        <td className="p-3" dir="ltr">{ticket.caseId}</td>
                        <td className="p-3">{ticket.buildingName}</td>
                        <td className="p-3">{ticket.category_key || 'غير مصنف'}</td>
                        <td className="p-3">{ticket.priority_key || 'غير محدد'}</td>
                        <td className="p-3">{ticket.manual_resolved ? 'مغلق — مستثنى يدويًا' : ticket.status_raw}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">لا توجد بلاغات مطابقة في الفترة.</p>
              )}
            </div>
          </section>
        </div>
      )}
      {manualResolutionTicket && (
        <TicketManualResolutionDialog
          caseId={manualResolutionTicket.caseId}
          action="clear"
          pending={manualResolutionPending}
          error={manualResolutionError}
          onClose={() => setManualResolutionTicket(null)}
          onSubmit={(reason) => void submitManualResolutionCancellation(reason)}
        />
      )}
      {periodPdfError && (
        <p role="alert" className="no-print rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{periodPdfError}</p>
      )}
      {taskOnly && (
      <div ref={periodPdfRef} dir="rtl" className="ticket-period-pdf-export" lang="ar">
        <section data-section-id="header" className="report-section-wrapper ticket-period-pdf-header-section tar-section tar-header-section">
          <ReportHeader
            kicker="تقرير تحليل المهام"
            title={range && mode === 'month'
              ? formatReportMonth(range.fromDate.slice(0, 7))
              : range
                ? `${formatReportDate(range.fromDate)} إلى ${formatReportDate(range.toDate)}`
                : periodLabel}
            subtitle={`مدارس الرياض · من ${range ? formatReportDate(range.fromDate) : ''} إلى ${range ? formatReportDate(range.toDate) : ''}`}
            updatedAt={referencesQuery.data?.latestTicketUploadAt
              ? formatReportDateTime(referencesQuery.data.latestTicketUploadAt)
              : 'غير متاح'}
          />
        </section>

        {taskOnly && taskAnalysisQuery.data && (
          <section data-section-id="table" className="ticket-period-pdf-section">
            <h2>{taskTab === 'responsibilities'
              ? 'الالتزام والمسؤولون'
              : taskTab === 'load'
                ? 'حمل المشرفين'
                : taskTab === 'top-schools'
                  ? 'أعلى المدارس بلاغات'
                  : taskTab === 'repeated'
                    ? 'البلاغات المتكررة'
                  : taskTab === 'unassigned'
                    ? 'البلاغات غير المسندة'
                    : 'البلاغات المخترقة'}</h2>
            {taskTab === 'responsibilities' && taskAnalysisQuery.data.responsibilities.length > 0 && (
              <table>
                <thead><tr><th>الاسم</th><th>الدور</th><th>الإجمالي</th><th>المخترق</th><th>نسبة الالتزام</th></tr></thead>
                <tbody>{[...taskAnalysisQuery.data.responsibilities].sort((a, b) => (a.compliancePercent ?? -1) - (b.compliancePercent ?? -1)).map((item) => {
                  const sample = taskAnalysisQuery.data.tickets.find((ticket) =>
                    getTaskResponsibleDetails(ticket, referencesQuery.data!).name === item.responsible);
                  return <tr key={item.responsible}><td>{item.responsible}</td><td>{sample ? getTaskResponsibleDetails(sample, referencesQuery.data!).role : 'غير مسند'}</td><td>{formatNumber(item.total)}</td><td>{formatNumber(item.breached)}</td><td>{item.compliancePercent === null ? '—' : `${formatNumber(Number(item.compliancePercent.toFixed(1)))}٪`}</td></tr>;
                })}</tbody>
              </table>
            )}
            {taskTab === 'load' && taskAnalysisQuery.data.supervisorLoad.length > 0 && (
              <table>
                <thead><tr><th>المشرف</th><th>عدد المدارس</th><th>عدد البلاغات</th><th>البلاغات لكل مدرسة</th></tr></thead>
                <tbody>{taskAnalysisQuery.data.supervisorLoad.map((item) => (
                  <tr key={item.supervisor}><td>{item.supervisor}</td><td>{formatNumber(item.schoolCount)}</td><td>{formatNumber(item.ticketCount)}</td><td>{item.ticketsPerSchool === null ? '—' : formatNumber(Number(item.ticketsPerSchool.toFixed(1)))}</td></tr>
                ))}</tbody>
              </table>
            )}
            {taskTab === 'top-schools' && (() => {
              const filtered = taskAnalysisQuery.data.topSchools
                .filter((item) => topSchoolsSupervisorFilter === 'all' || item.supervisor === topSchoolsSupervisorFilter)
                .slice(0, 20);
              return filtered.length ? (
                <table>
                  <thead><tr><th>الترتيب</th><th>المدرسة</th><th>المشرف</th><th>عدد البلاغات</th></tr></thead>
                  <tbody>{filtered.map((item, index) => (
                    <tr key={`${item.schoolId ?? 'unassigned'}-${item.schoolName}`}><td>{formatNumber(index + 1)}</td><td>{item.schoolName}</td><td>{item.supervisor}</td><td>{formatNumber(item.count)}</td></tr>
                  ))}</tbody>
                </table>
              ) : null;
            })()}
            {taskTab === 'repeated' && (() => {
              const filtered = getFilteredRepeatedRows();
              return filtered.length ? (
                <table>
                  <thead><tr><th>المدرسة</th><th>الفئة</th><th>عدد التكرار</th><th>التواريخ</th></tr></thead>
                  <tbody>{filtered.map((item) => (
                    <tr key={`${item.schoolId ?? 'unassigned'}-${item.category}-${item.ticketIds.join('-')}`}><td>{item.schoolName}</td><td>{item.category}</td><td>{formatNumber(item.count)}</td><td dir="ltr">{getRepeatedTicketDates(item)}</td></tr>
                  ))}</tbody>
                </table>
              ) : null;
            })()}
            {taskTab === 'breached' && (
              <div className="ticket-period-pdf-two-tables">
                {taskAnalysisQuery.data.breached.bySchool.length > 0 && (
                  <table><thead><tr><th>المدرسة</th><th>العدد</th></tr></thead><tbody>{taskAnalysisQuery.data.breached.bySchool.map((item) => (
                    <tr key={item.schoolId ?? item.schoolName}><td>{item.schoolName}</td><td>{formatNumber(item.count)}</td></tr>
                  ))}</tbody></table>
                )}
                {taskAnalysisQuery.data.breached.byCategory.length > 0 && (
                  <table><thead><tr><th>الفئة</th><th>العدد</th></tr></thead><tbody>{taskAnalysisQuery.data.breached.byCategory.map((item) => (
                    <tr key={item.category}><td>{item.category}</td><td>{formatNumber(item.count)}</td></tr>
                  ))}</tbody></table>
                )}
              </div>
            )}
            {taskTab === 'unassigned' && taskUnassignedRows.length > 0 && (
              <table>
                <thead><tr><th>معرّف البلاغ</th><th>المدرسة</th><th>التصنيف / نص الطبقة</th><th>سبب عدم الإسناد</th><th>التاريخ</th></tr></thead>
                <tbody>{taskUnassignedRows.map(({ ticket, reason }) => (
                  <tr key={ticket.id}>
                    <td dir="ltr">{ticket.caseId}</td>
                    <td>{ticket.buildingName}</td>
                    <td>{ticket.layer3_key || ticket.layer2_key || ticket.category_key}</td>
                    <td>{reason}</td>
                    <td dir="ltr">{formatDateTime(getTaskTicketCreatedAt(ticket))}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </section>
        )}
      </div>
      )}
    </div>
  );
}
