import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, FileSpreadsheet, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import { TablePagination } from '../../components/TablePagination';
import { ticketCategoryRowSchema } from '../../domain/ticketDatabaseSchema';
import {
  buildTicketBrowserRows,
  DEFAULT_TICKET_BROWSER_FILTERS,
  defaultTicketBrowserColumnSettings,
  defaultTicketBrowserDisplayColumnSettings,
  filterTicketBrowserRows,
  moveTicketBrowserColumn,
  normalizeTicketBrowserColumnSettings,
  normalizeTicketBrowserDisplayColumnSettings,
  ticketBrowserCellText,
  TICKET_BROWSER_COLUMNS,
  TICKET_BROWSER_COMPLIANCE_LABELS,
  TICKET_BROWSER_STATUS_LABELS,
  type ColumnSetting,
  type StoredTicketInput,
  type TicketBrowserColumnSetting,
  type TicketBrowserCompliance,
  type TicketBrowserDisplayColumn,
  type TicketBrowserDisplayColumnSetting,
  type TicketBrowserRow,
  type TicketBrowserFilters,
  type TicketBrowserStatus,
} from '../../domain/ticketDatabaseBrowser';
import { normalizeTicketText } from '../../domain/ticketAnalysis';
import { DIRECT_FINE_HINT, DIRECT_FINE_LABEL } from '../../domain/ticketDirectFine';
import { exportBrandedXlsx } from '../../lib/brandedXlsx';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { loadCurrentSchoolSupervisors } from '../../lib/schoolSupervisors';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { TicketDeleteDialog } from './TicketDeleteDialog';

const PAGE_SIZE = 25;
const EXPORT_COLUMN_STORAGE_KEY = 'shalfa:ticket-database:columns:v1';
const DISPLAY_COLUMN_STORAGE_KEY = 'shalfa:ticket-database:display-columns:v1';
const DISPLAY_COLUMN_WIDTHS: Record<TicketBrowserDisplayColumn, number> = {
  'البلاغ': 170,
  'التصنيف والوصف': 340,
  'المدرسة': 235,
  'الأولوية': 110,
  'الحالة والالتزام': 150,
  'الحل': 165,
  'حالة SLM': 150,
};
const NOWRAP_DISPLAY_COLUMNS = new Set<TicketBrowserDisplayColumn>(['البلاغ', 'الحالة والالتزام', 'الحل', 'حالة SLM']);

const prioritySchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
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
  neighbourhood: z.string().nullable(),
});

async function loadBrowserReferences() {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [priorityRows, categoryRows, layerRows, schoolRows, currentSupervisors] = await Promise.all([
    fetchAllPages<unknown>((from, to) => client.from('ticket_priorities')
      .select('id,key,label,receive_hours,resolve_hours,warning_pct').order('sort_order').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_categories')
      .select(APP_SCHEMA_SELECT.ticketCategories).order('sort_order').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_layer_map')
      .select('kind,raw_key,display_text,category_id,override_category_id,responsibility_override')
      .order('kind').order('raw_key').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('schools')
      .select('id,name,ministry_no,neighbourhood').order('id').range(from, to)),
    loadCurrentSchoolSupervisors(),
  ]);
  return {
    priorities: z.array(prioritySchema).parse(priorityRows),
    categories: z.array(ticketCategoryRowSchema).parse(categoryRows),
    layerMappings: z.array(layerMappingSchema).parse(layerRows),
    schools: z.array(schoolSchema).parse(schoolRows),
    currentSupervisors,
  };
}

function readSaved<T>(key: string, normalize: (value: unknown) => T, fallback: () => T): T {
  try {
    const saved = window.localStorage.getItem(key);
    return saved ? normalize(JSON.parse(saved) as unknown) : fallback();
  } catch {
    return fallback();
  }
}

function priorityTone(label: string): string {
  const key = normalizeTicketText(label);
  if (key === normalizeTicketText('حرج')) return 'bg-rose-100 text-rose-800';
  if (key === normalizeTicketText('مرتفع')) return 'bg-amber-100 text-amber-900';
  if (key === normalizeTicketText('متوسط')) return 'bg-sky-100 text-sky-800';
  if (key === normalizeTicketText('منخفض')) return 'bg-emerald-100 text-emerald-800';
  return 'bg-slate-100 text-slate-700';
}

function ColumnMenu<T extends string>({
  id,
  label,
  note,
  settings,
  required,
  onChange,
  onReset,
  footer,
}: {
  id: string;
  label: string;
  note: string;
  settings: ColumnSetting<T>[];
  required: T;
  onChange: (next: ColumnSetting<T>[]) => void;
  onReset: () => void;
  footer?: ReactNode;
}) {
  return (
    <div
      id={id}
      role="dialog"
      aria-label={label}
      className="absolute start-0 top-full z-30 mt-2 w-80 max-w-[90vw] rounded-xl border border-slate-200 bg-white p-4 shadow-xl"
    >
      <p className="mb-2 text-xs text-slate-500">{note}</p>
      <div className="max-h-[55vh] space-y-1.5 overflow-y-auto">
        {settings.map(({ label: column, visible }, index) => (
          <div key={column} className="flex items-center gap-2 rounded-lg border border-slate-100 px-2 py-1.5">
            <input
              type="checkbox"
              checked={visible}
              disabled={column === required}
              aria-label={`إظهار ${column}`}
              onChange={(event) => onChange(settings.map((setting) => (
                setting.label === column ? { ...setting, visible: column === required || event.target.checked } : setting
              )))}
            />
            <span className="min-w-0 flex-1 text-sm font-semibold">
              {column}
              {column === required && <span className="ms-1 text-xs text-slate-500">(إلزامي)</span>}
            </span>
            <button
              type="button"
              aria-label={`تحريك ${column} لأعلى`}
              disabled={index === 0}
              onClick={() => onChange(moveTicketBrowserColumn(settings, index, -1))}
              className="rounded p-0.5 text-[#21366a] disabled:opacity-30"
            >
              <ChevronUp size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label={`تحريك ${column} لأسفل`}
              disabled={index === settings.length - 1}
              onClick={() => onChange(moveTicketBrowserColumn(settings, index, 1))}
              className="rounded p-0.5 text-[#21366a] disabled:opacity-30"
            >
              <ChevronDown size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onChange(settings.map((setting) => ({ ...setting, visible: true })))}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold"
          >
            تحديد الكل
          </button>
          <button type="button" onClick={onReset} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold">
            الافتراضي
          </button>
        </div>
        {footer}
      </div>
    </div>
  );
}

function statusTone(status: TicketBrowserStatus): string {
  if (status === 'open') return 'bg-amber-100 text-amber-900';
  if (status === 'cancelled') return 'bg-slate-100 text-slate-600';
  if (status === 'manual') return 'bg-violet-100 text-violet-800';
  return 'bg-emerald-100 text-emerald-800';
}

function complianceTone(compliance: TicketBrowserCompliance): string {
  if (compliance === 'breached') return 'bg-rose-100 text-rose-800';
  if (compliance === 'warning' || compliance === 'missing-modified-date') return 'bg-amber-100 text-amber-900';
  if (compliance === 'within') return 'bg-emerald-100 text-emerald-800';
  return 'bg-slate-100 text-slate-600';
}

function todayStamp(): string {
  const today = new Date();
  return [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
}

export function TicketDatabaseBrowser({
  tickets,
  canDelete = false,
  onDeleted,
}: {
  tickets: readonly StoredTicketInput[];
  canDelete?: boolean;
  onDeleted?: () => Promise<void>;
}) {
  const { formatDateTime, formatNumber } = useDisplayFormat();
  const [filters, setFilters] = useState<TicketBrowserFilters>(DEFAULT_TICKET_BROWSER_FILTERS);
  const [textInputs, setTextInputs] = useState({ school: '', search: '' });
  const [page, setPage] = useState(1);
  const [displaySettings, setDisplaySettings] = useState<TicketBrowserDisplayColumnSetting[]>(() => readSaved(
    DISPLAY_COLUMN_STORAGE_KEY, normalizeTicketBrowserDisplayColumnSettings, defaultTicketBrowserDisplayColumnSettings,
  ));
  const [exportSettings, setExportSettings] = useState<TicketBrowserColumnSetting[]>(() => readSaved(
    EXPORT_COLUMN_STORAGE_KEY, normalizeTicketBrowserColumnSettings, defaultTicketBrowserColumnSettings,
  ));
  const [openMenu, setOpenMenu] = useState<'display' | 'export' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportMessage, setExportMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const referencesQuery = useQuery({
    queryKey: ['ticket-database-browser-references'],
    queryFn: loadBrowserReferences,
    staleTime: 5 * 60 * 1000,
  });
  const references = referencesQuery.data;

  useEffect(() => {
    try {
      window.localStorage.setItem(DISPLAY_COLUMN_STORAGE_KEY, JSON.stringify(displaySettings));
      window.localStorage.setItem(EXPORT_COLUMN_STORAGE_KEY, JSON.stringify(exportSettings));
    } catch {
      // Storage may be unavailable; the choice still applies for this visit.
    }
  }, [displaySettings, exportSettings]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) => ({ ...current, school: textInputs.school.trim(), search: textInputs.search.trim() }));
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [textInputs]);

  const rows = useMemo(
    () => (references ? buildTicketBrowserRows(tickets, references) : []),
    [tickets, references],
  );
  const filteredRows = useMemo(() => filterTicketBrowserRows(rows, filters), [rows, filters]);
  const directFineCount = useMemo(
    () => filterTicketBrowserRows(rows, { ...filters, directFineOnly: true }).length,
    [rows, filters],
  );
  const responsibleOptions = useMemo(
    () => [...new Set(rows.map(({ responsible }) => responsible))].sort((left, right) => left.localeCompare(right, 'ar')),
    [rows],
  );
  const priorityOptions = useMemo(
    () => [...new Set(rows.map(({ priorityLabel }) => priorityLabel).filter(Boolean))],
    [rows],
  );
  const categoryOptions = useMemo(() => {
    const used = new Set(rows.map(({ categoryKey }) => categoryKey));
    return (references?.categories ?? []).filter(({ key }) => used.has(key));
  }, [rows, references]);

  const visibleColumns = displaySettings.filter(({ visible }) => visible).map(({ label }) => label);
  const exportColumns = exportSettings.filter(({ visible }) => visible).map(({ label }) => label);
  const tableMinWidth = visibleColumns.reduce((width, column) => width + DISPLAY_COLUMN_WIDTHS[column], 0);
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filteredRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const breachedCount = filteredRows.filter(({ compliance }) => compliance === 'breached').length;
  const textFormat = { dateTime: formatDateTime, number: (value: number) => formatNumber(value) };
  const existingIds = useMemo(() => new Set(tickets.map(({ id }) => id)), [tickets]);
  const selectedRows = rows.filter(({ ticket }) => selectedIds.has(ticket.id) && existingIds.has(ticket.id));
  const allPageSelected = pageRows.length > 0 && pageRows.every(({ ticket }) => selectedIds.has(ticket.id));
  const allFilteredSelected = filteredRows.length > 0 && filteredRows.every(({ ticket }) => selectedIds.has(ticket.id));
  const hasFilters = JSON.stringify(filters) !== JSON.stringify(DEFAULT_TICKET_BROWSER_FILTERS);

  function updateFilter<K extends keyof TicketBrowserFilters>(key: K, value: TicketBrowserFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  function resetFilters() {
    setFilters(DEFAULT_TICKET_BROWSER_FILTERS);
    setTextInputs({ school: '', search: '' });
    setPage(1);
  }

  async function exportRows() {
    if (exporting || !filteredRows.length) return;
    setExporting(true);
    setExportMessage(null);
    try {
      await exportBrandedXlsx(`قاعدة-البلاغات-${todayStamp()}.xlsx`, [{
        name: 'البلاغات',
        title: 'قاعدة بيانات البلاغات',
        columns: [...exportColumns],
        rows: filteredRows.map((row) => exportColumns.map((column) => ticketBrowserCellText(row, column, textFormat) || '—')),
      }]);
      setOpenMenu(null);
      setExportMessage({ tone: 'ok', text: `تم تصدير ${formatNumber(filteredRows.length)} بلاغ بـ ${formatNumber(exportColumns.length)} عمود.` });
    } catch (reason) {
      setExportMessage({ tone: 'error', text: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      setExporting(false);
    }
  }

  function toggleSelection(ids: readonly string[], checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function deleteSelected(reason: string) {
    const client = supabase;
    if (!client || deletePending || !selectedRows.length) return;
    setDeletePending(true);
    setDeleteError('');
    try {
      await exportBrandedXlsx(`نسخة-احتياطية-بلاغات-محذوفة-${todayStamp()}.xlsx`, [{
        name: 'البلاغات المحذوفة',
        title: 'نسخة احتياطية قبل حذف البلاغات',
        columns: [...TICKET_BROWSER_COLUMNS, 'المعرّف الداخلي'],
        rows: selectedRows.map((row) => [
          ...TICKET_BROWSER_COLUMNS.map((column) => ticketBrowserCellText(row, column, textFormat) || '—'),
          row.ticket.id,
        ]),
      }]);
      const { data, error } = await client.rpc('delete_tickets', {
        p_ticket_ids: selectedRows.map(({ ticket }) => ticket.id),
        p_reason: reason,
      });
      if (error) throw new Error(error.message);
      setDeleteOpen(false);
      setSelectedIds(new Set());
      setExportMessage({ tone: 'ok', text: `تم حذف ${formatNumber(Number(data ?? selectedRows.length))} بلاغ، ونُزّلت نسخة احتياطية منها.` });
      await onDeleted?.();
    } catch (reasonError) {
      setDeleteError(reasonError instanceof Error ? reasonError.message : String(reasonError));
    } finally {
      setDeletePending(false);
    }
  }

  function renderCell(row: TicketBrowserRow, column: TicketBrowserDisplayColumn): ReactNode {
    const { ticket } = row;
    switch (column) {
      case 'البلاغ':
        return (
          <div className="grid justify-items-start gap-1">
            <span dir="ltr" className="font-semibold">{ticket.case_id}</span>
            <span className="text-xs text-slate-500">{formatDateTime(ticket.created_at)}</span>
            {row.directFine && (
              <span title={DIRECT_FINE_HINT} className="inline-flex rounded-full bg-rose-700 px-2.5 py-1 text-xs font-bold text-white">
                {DIRECT_FINE_LABEL}
              </span>
            )}
          </div>
        );
      case 'التصنيف والوصف':
        return (
          <div className="min-w-[220px]">
            <p className="font-bold text-slate-900">{row.classification || '—'}</p>
            <p className="text-xs text-slate-500">{row.categoryLabel}</p>
            <p className="mt-1 line-clamp-2 text-sm leading-5 text-slate-700" title={ticket.description || 'لا يوجد وصف'}>
              {ticket.description || 'لا يوجد وصف'}
            </p>
          </div>
        );
      case 'المدرسة':
        return (
          <div className="grid justify-items-start gap-1">
            <span className="font-semibold text-slate-900">{row.schoolName || '—'}</span>
            <span className="text-xs text-slate-500">
              {row.ministryNo || '—'}{row.neighbourhood ? ` · ${row.neighbourhood}` : ''}
            </span>
            <span className="inline-flex max-w-full rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700" title={row.responsibleRole}>
              {row.responsible}
            </span>
          </div>
        );
      case 'الأولوية':
        return (
          <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${priorityTone(row.priorityLabel)}`}>
            {row.priorityLabel || '—'}
          </span>
        );
      case 'الحالة والالتزام':
        return (
          <div className="grid justify-items-start gap-1">
            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${statusTone(row.status)}`}>
              {TICKET_BROWSER_STATUS_LABELS[row.status]}
            </span>
            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${complianceTone(row.compliance)}`}>
              {TICKET_BROWSER_COMPLIANCE_LABELS[row.compliance]}
            </span>
          </div>
        );
      case 'الحل':
        return ticket.resolved_at ? (
          <div className="grid justify-items-start gap-1">
            <span>{formatDateTime(ticket.resolved_at)}</span>
            {row.resolutionHours !== null && (
              <span className="text-xs text-slate-500">خلال {formatNumber(row.resolutionHours)} ساعة</span>
            )}
          </div>
        ) : '—';
      case 'حالة SLM':
        return ticket.slm_raw || '—';
    }
  }

  return (
    <section aria-label="البلاغات المخزنة" className="card space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-900">البلاغات المخزنة</h2>
          <p className="mt-1 text-sm text-slate-600">
            كل البلاغات في القاعدة مع حالتها والتزامها والمسؤول عنها، بنفس قواعد التحليل.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <button
              type="button"
              aria-expanded={openMenu === 'display'}
              aria-controls="ticket-database-display-columns"
              onClick={() => setOpenMenu((menu) => (menu === 'display' ? null : 'display'))}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-[#21366a]"
            >
              الأعمدة
            </button>
            {openMenu === 'display' && (
              <ColumnMenu
                id="ticket-database-display-columns"
                label="اختيار أعمدة الجدول"
                note="الأعمدة الظاهرة في الجدول وترتيبها."
                settings={displaySettings}
                required="البلاغ"
                onChange={setDisplaySettings}
                onReset={() => setDisplaySettings(defaultTicketBrowserDisplayColumnSettings())}
              />
            )}
          </div>
          <div className="relative">
            <button
              type="button"
              aria-expanded={openMenu === 'export'}
              aria-controls="ticket-database-export-columns"
              disabled={!filteredRows.length}
              onClick={() => setOpenMenu((menu) => (menu === 'export' ? null : 'export'))}
              className="inline-flex items-center gap-2 rounded-lg bg-[#21366a] px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileSpreadsheet size={16} aria-hidden="true" />
              تصدير Excel ({formatNumber(filteredRows.length)})
            </button>
            {openMenu === 'export' && (
              <ColumnMenu
                id="ticket-database-export-columns"
                label="أعمدة ملف التصدير"
                note="اختر أعمدة ملف Excel ورتّبها. يُصدَّر كل ما يطابق الفلاتر الحالية."
                settings={exportSettings}
                required="معرّف البلاغ"
                onChange={setExportSettings}
                onReset={() => setExportSettings(defaultTicketBrowserColumnSettings())}
                footer={(
                  <button
                    type="button"
                    onClick={() => void exportRows()}
                    disabled={exporting}
                    className="rounded-lg bg-[#21366a] px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {exporting ? 'جارٍ التصدير…' : `تصدير (${formatNumber(exportColumns.length)} عمود)`}
                  </button>
                )}
              />
            )}
          </div>
        </div>
      </div>

      {exportMessage && (
        <p role={exportMessage.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg px-4 py-2 text-sm ${exportMessage.tone === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>
          {exportMessage.text}
        </p>
      )}

      <div aria-label="تصفية البلاغات المخزنة" role="group" className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          من تاريخ
          <input type="date" value={filters.fromDate} max={filters.toDate || undefined} onChange={(event) => updateFilter('fromDate', event.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          إلى تاريخ
          <input type="date" value={filters.toDate} min={filters.fromDate || undefined} onChange={(event) => updateFilter('toDate', event.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          الحالة
          <select value={filters.status} onChange={(event) => updateFilter('status', event.target.value as TicketBrowserFilters['status'])} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">كل الحالات</option>
            <option value="not-cancelled">الكل عدا الملغى</option>
            {(Object.keys(TICKET_BROWSER_STATUS_LABELS) as TicketBrowserStatus[]).map((status) => (
              <option key={status} value={status}>{TICKET_BROWSER_STATUS_LABELS[status]}</option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          الالتزام
          <select value={filters.compliance} onChange={(event) => updateFilter('compliance', event.target.value as TicketBrowserFilters['compliance'])} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">الكل</option>
            {(Object.keys(TICKET_BROWSER_COMPLIANCE_LABELS) as TicketBrowserCompliance[]).map((compliance) => (
              <option key={compliance} value={compliance}>{TICKET_BROWSER_COMPLIANCE_LABELS[compliance]}</option>
            ))}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          المسؤول
          <select value={filters.responsible} onChange={(event) => updateFilter('responsible', event.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">كل المسؤولين</option>
            {responsibleOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          الأولوية
          <select value={filters.priority} onChange={(event) => updateFilter('priority', event.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">كل الأولويات</option>
            {priorityOptions.map((label) => <option key={label} value={label}>{label}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          الفئة
          <select value={filters.category} onChange={(event) => updateFilter('category', event.target.value)} className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2">
            <option value="all">كل الفئات</option>
            {categoryOptions.map(({ key, label }) => <option key={key} value={key}>{label || key}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold">
          المدرسة أو الحي
          <input type="search" value={textInputs.school} onChange={(event) => setTextInputs((current) => ({ ...current, school: event.target.value }))} placeholder="الاسم أو الرقم الوزاري أو الحي" className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" />
        </label>
        <label className="grid min-w-0 gap-1 text-sm font-semibold sm:col-span-2 lg:col-span-3">
          بحث
          <input type="search" value={textInputs.search} onChange={(event) => setTextInputs((current) => ({ ...current, search: event.target.value }))} placeholder="رقم البلاغ أو نص الوصف أو التصنيف" className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2" />
        </label>
        <div className="flex items-end">
          <button type="button" onClick={resetFilters} disabled={!hasFilters && !textInputs.school && !textInputs.search} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-40">
            مسح الفلاتر
          </button>
        </div>
      </div>

      {referencesQuery.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تحميل بيانات التصنيف: {referencesQuery.error instanceof Error ? referencesQuery.error.message : String(referencesQuery.error)}
        </p>
      )}
      {referencesQuery.isPending && <p role="status" className="p-4 text-center text-sm text-slate-500">جارٍ تجهيز البلاغات…</p>}

      {references && (
        <>
          <button
            type="button"
            aria-pressed={filters.directFineOnly}
            title={DIRECT_FINE_HINT}
            onClick={() => updateFilter('directFineOnly', !filters.directFineOnly)}
            className={`rounded-full border px-4 py-2 text-sm font-bold ${filters.directFineOnly
              ? 'border-rose-700 bg-rose-700 text-white'
              : 'border-rose-300 bg-white text-rose-800 hover:bg-rose-50'}`}
          >
            الغرامات المباشرة ({formatNumber(directFineCount)})
          </button>
          <p className="text-sm text-slate-600">
            النتائج: <strong className="text-slate-900">{formatNumber(filteredRows.length)}</strong> بلاغ
            {' · '}المخترق: <strong className="text-rose-700">{formatNumber(breachedCount)}</strong>
          </p>
          {canDelete && selectedRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3">
              <p className="text-sm font-semibold text-rose-950">
                المحدد: {formatNumber(selectedRows.length)} بلاغ
                {!allFilteredSelected && (
                  <button
                    type="button"
                    onClick={() => toggleSelection(filteredRows.map(({ ticket }) => ticket.id), true)}
                    className="ms-3 text-sm font-semibold text-[#21366a] underline"
                  >
                    تحديد كل النتائج ({formatNumber(filteredRows.length)})
                  </button>
                )}
                <button type="button" onClick={() => setSelectedIds(new Set())} className="ms-3 text-sm font-semibold text-slate-600 underline">
                  إلغاء التحديد
                </button>
              </p>
              <button
                type="button"
                onClick={() => {
                  setDeleteError('');
                  setDeleteOpen(true);
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white hover:bg-rose-800"
              >
                <Trash2 size={16} aria-hidden="true" />
                حذف المحدد
              </button>
            </div>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="ticket-table w-full table-fixed text-sm" style={{ minWidth: `${tableMinWidth + (canDelete ? 48 : 0)}px` }}>
              <colgroup>
                {canDelete && <col style={{ width: '48px' }} />}
                {visibleColumns.map((column) => <col key={column} style={{ width: `${DISPLAY_COLUMN_WIDTHS[column]}px` }} />)}
              </colgroup>
              <thead className="bg-[#21366a] text-white">
                <tr>
                  {canDelete && (
                    <th scope="col" className="px-2 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        disabled={!pageRows.length}
                        aria-label="تحديد كل بلاغات الصفحة"
                        onChange={(event) => toggleSelection(pageRows.map(({ ticket }) => ticket.id), event.target.checked)}
                        className="h-4 w-4 accent-rose-400"
                      />
                    </th>
                  )}
                  {visibleColumns.map((column) => (
                    <th key={column} scope="col" className="whitespace-nowrap px-3 py-3 text-right font-semibold">{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.ticket.id} className={`border-t border-slate-100 align-top hover:bg-slate-50 ${selectedIds.has(row.ticket.id) ? 'bg-rose-50/60' : ''}`}>
                    {canDelete && (
                      <td className="px-2 py-3 text-center">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(row.ticket.id)}
                          aria-label={`تحديد البلاغ ${row.ticket.case_id}`}
                          onChange={(event) => toggleSelection([row.ticket.id], event.target.checked)}
                          className="h-4 w-4 accent-rose-600"
                        />
                      </td>
                    )}
                    {visibleColumns.map((column) => (
                      <td key={column} className={`px-3 py-3 ${NOWRAP_DISPLAY_COLUMNS.has(column) ? 'whitespace-nowrap' : 'break-words whitespace-normal'}`}>
                        {renderCell(row, column)}
                      </td>
                    ))}
                  </tr>
                ))}
                {!pageRows.length && (
                  <tr><td colSpan={visibleColumns.length + (canDelete ? 1 : 0)} className="px-4 py-10 text-center text-slate-500">لا توجد بلاغات مطابقة للفلاتر.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            label="البلاغات المخزنة"
            totalRows={filteredRows.length}
            pageSize={PAGE_SIZE}
            currentPage={currentPage}
            pageCount={pageCount}
            onPageChange={setPage}
            formatNumber={(value) => formatNumber(value)}
          />
        </>
      )}
      {deleteOpen && (
        <TicketDeleteDialog
          count={selectedRows.length}
          pending={deletePending}
          error={deleteError}
          formatNumber={(value) => formatNumber(value)}
          onClose={() => setDeleteOpen(false)}
          onSubmit={(reason) => void deleteSelected(reason)}
        />
      )}
    </section>
  );
}
