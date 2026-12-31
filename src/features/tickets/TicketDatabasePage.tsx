import { useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FileSpreadsheet, Save, Upload } from 'lucide-react';
import { z } from 'zod';
import { usePermission } from '../../app/permissionContext';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import {
  buildTicketDatabaseStats,
  buildTicketImportPreview,
  type TicketImportPreview,
} from '../../domain/ticketImportPreview';
import { parseTicketRows, type ParsedTicketImport } from '../../domain/ticketImport';
import {
  ticketDatabaseRowSchema,
  ticketLayerMapRowSchema,
  ticketPriorityRowSchema,
} from '../../domain/ticketDatabaseSchema';
import {
  buildTicketUpsertRows,
  TicketImportSaveError,
  upsertTicketRowsInBatches,
} from '../../domain/ticketImportSave';
import { saveTicketManualResolution } from './ticketManualResolution';
import { TicketModifiedDateAlert } from './TicketModifiedDateAlert';
import { TicketManualResolutionDialog } from './TicketManualResolutionDialog';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { readTicketSpreadsheetRows } from './ticketSpreadsheet';
import { TicketDatabaseBrowser } from './TicketDatabaseBrowser';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const allowedFileExtension = /\.(csv|xls|xlsx)$/i;

const schoolSchema = z.object({
  id: z.string(),
  ministry_key: z.string().nullable(),
  plan_scope: z.boolean().nullable(),
});

async function loadTicketPreviewReferences() {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [ticketRows, schoolRows, priorityRows, layerRows] = await Promise.all([
    fetchAllPages<unknown>((from, to) => client.from('tickets')
      .select(APP_SCHEMA_SELECT.ticketDatabasePreview)
      .order('case_id').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('schools')
      .select('id,ministry_key,plan_scope')
      .order('id').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_priorities')
      .select(APP_SCHEMA_SELECT.ticketPriorities).order('key').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_layer_map')
      .select(APP_SCHEMA_SELECT.ticketLayerMap).order('kind').order('raw_key').range(from, to)),
  ]);
  return {
    tickets: z.array(ticketDatabaseRowSchema).parse(ticketRows),
    schools: z.array(schoolSchema).parse(schoolRows).map((school) => ({
      ...school,
      ministry_key: school.ministry_key ?? '',
      plan_scope: school.plan_scope ?? false,
    })),
    priorities: z.array(ticketPriorityRowSchema).parse(priorityRows),
    layerMappings: z.array(ticketLayerMapRowSchema).parse(layerRows),
  };
}

async function parseSpreadsheet(file: File): Promise<ParsedTicketImport> {
  return parseTicketRows(await readTicketSpreadsheetRows(file));
}

function rejectionReasonLabel(reason: string): string {
  if (reason === 'missing_case_id') return 'معرّف البلاغ مفقود';
  if (reason === 'invalid_created_at') return 'تاريخ الإنشاء غير صالح';
  return reason;
}

function formatPreviewDate(value: string | null, formatDateTime: (value: string) => string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateTime(value);
}

function PreviewTable({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <details className="card overflow-hidden">
      <summary className="cursor-pointer px-4 py-3 font-semibold text-slate-800">
        {title} <span className="ms-2 text-sm font-normal text-slate-500">({count})</span>
      </summary>
      {count > 0 && <div className="overflow-x-auto border-t border-slate-100">{children}</div>}
    </details>
  );
}

export function TicketDatabasePage() {
  const { formatDateTime, formatNumber } = useDisplayFormat();
  const queryClient = useQueryClient();
  const canImport = usePermission('tickets.import');
  const canManageTicketSettings = usePermission('tickets.settings');
  const fileInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<TicketImportPreview | null>(null);
  const [fileNames, setFileNames] = useState<string[]>([]);
  const [fileError, setFileError] = useState('');
  const [isReading, setIsReading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [manualResolutionTicket, setManualResolutionTicket] = useState<{ id: string; caseId: string } | null>(null);
  const [manualResolutionPending, setManualResolutionPending] = useState(false);
  const [manualResolutionError, setManualResolutionError] = useState('');
  const [saveSummary, setSaveSummary] = useState<{ newCount: number; updatedCount: number; rejectedCount: number; partial: boolean } | null>(null);
  const [hasSaved, setHasSaved] = useState(false);
  const referencesQuery = useQuery({
    queryKey: ['ticket-database-import-preview-references'],
    queryFn: loadTicketPreviewReferences,
    staleTime: 60_000,
  });
  const databaseStats = useMemo(() => {
    const data = referencesQuery.data;
    return data ? buildTicketDatabaseStats(data) : null;
  }, [referencesQuery.data]);
  const manuallyResolvedTickets = referencesQuery.data?.tickets
    .filter((ticket) => ticket.manual_resolved)
    .sort((left, right) => (right.manual_resolved_at ?? '').localeCompare(left.manual_resolved_at ?? '')) ?? [];

  async function refreshTicketViews() {
    const [refreshed] = await Promise.all([
      referencesQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: ['unmapped-ticket-layers'] }),
      queryClient.invalidateQueries({ queryKey: ['ticket-layer-settings'] }),
      queryClient.invalidateQueries({ queryKey: ['open-ticket-references'] }),
      queryClient.invalidateQueries({ queryKey: ['open-tickets-page'] }),
      queryClient.invalidateQueries({ queryKey: ['open-tickets-summary'] }),
      queryClient.invalidateQueries({ queryKey: ['ticket-period-analysis'] }),
    ]);
    return refreshed;
  }

  async function submitManualResolution(reason: string) {
    if (!manualResolutionTicket || !canManageTicketSettings || manualResolutionPending) return;
    setManualResolutionPending(true);
    setManualResolutionError('');
    try {
      await saveTicketManualResolution(manualResolutionTicket.id, 'clear', reason);
      setManualResolutionTicket(null);
      const refreshed = await refreshTicketViews();
      if (refreshed.error) {
        setManualResolutionError(`تم إلغاء الاستثناء، لكن تعذر تحديث بيانات الصفحة: ${refreshed.error.message}`);
      }
    } catch (reasonError) {
      setManualResolutionError(reasonError instanceof Error ? reasonError.message : String(reasonError));
    } finally {
      setManualResolutionPending(false);
    }
  }

  async function onFilesSelected(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    setFileError('');
    setSaveError('');
    setSaveSummary(null);
    setHasSaved(false);
    setPreview(null);
    setFileNames([]);
    if (!files.length) return;
    if (files.some((file) => !allowedFileExtension.test(file.name))) {
      setFileError('اختر ملفات Excel أو CSV فقط.');
      return;
    }
    const oversizedFile = files.find((file) => file.size > MAX_FILE_SIZE);
    if (oversizedFile) {
      setFileError(`حجم الملف «${oversizedFile.name}» يتجاوز الحد الأقصى وهو 10MB.`);
      return;
    }
    if (!referencesQuery.data) {
      setFileError('بيانات قاعدة البلاغات غير جاهزة للمعاينة.');
      return;
    }

    setIsReading(true);
    try {
      const parsedFiles = await Promise.all(files.map(async (file) => {
        try {
          return await parseSpreadsheet(file);
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : 'تعذر تحليل الملف.';
          throw new Error(`${file.name}: ${message}`);
        }
      }));
      const parsed: ParsedTicketImport = {
        tickets: parsedFiles.flatMap(({ tickets }) => tickets),
        rejectedRows: parsedFiles.flatMap(({ rejectedRows }) => rejectedRows),
        modifiedColumnMissing: parsedFiles.some(({ modifiedColumnMissing }) => modifiedColumnMissing),
      };
      setPreview(buildTicketImportPreview({
        existingTickets: referencesQuery.data.tickets,
        schools: referencesQuery.data.schools,
        priorities: referencesQuery.data.priorities,
        layerMappings: referencesQuery.data.layerMappings,
        parsed,
      }));
      setFileNames(files.map(({ name }) => name));
    } catch (reason) {
      setFileError(reason instanceof Error ? reason.message : 'تعذر تحليل الملفات.');
    } finally {
      setIsReading(false);
    }
  }

  async function savePreview() {
    if (!canImport || !preview || isSaving || hasSaved) return;
    const client = supabase;
    if (!client) {
      setSaveError('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
      return;
    }

    const rows = buildTicketUpsertRows(
      [...preview.newRows, ...preview.updatedRows],
      new Date().toISOString(),
    );
    if (!rows.length) {
      setSaveError('لا توجد بلاغات جديدة أو محدّثة لحفظها.');
      return;
    }

    setIsSaving(true);
    setSaveError('');
    try {
      await upsertTicketRowsInBatches(rows, async (batch) => {
        const { error } = await client.from('tickets')
          .upsert([...batch], { onConflict: 'case_id' });
        return { error };
      });
      setSaveSummary({
        newCount: preview.newRows.length,
        updatedCount: preview.updatedRows.length,
        rejectedCount: preview.rejectedRows.length,
        partial: false,
      });
      setHasSaved(true);
      const refreshed = await refreshTicketViews();
      if (refreshed.error) {
        setSaveError(`تم الحفظ، لكن تعذر تحديث الإحصائيات: ${refreshed.error.message}`);
      }
    } catch (reason) {
      const savedRecords = reason instanceof TicketImportSaveError ? reason.savedRecords : 0;
      const refreshed = await refreshTicketViews();
      const refreshFailure = refreshed.error
        ? ` وتعذر تحديث الإحصائيات: ${refreshed.error.message}`
        : '';
      if (savedRecords > 0) {
        const newCount = Math.min(savedRecords, preview.newRows.length);
        setSaveSummary({
          newCount,
          updatedCount: Math.max(0, savedRecords - newCount),
          rejectedCount: preview.rejectedRows.length,
          partial: true,
        });
        setSaveError(`${reason instanceof Error ? reason.message : String(reason)}${refreshFailure}`);
      } else {
        setSaveError(`${reason instanceof Error ? reason.message : String(reason)}${refreshFailure}`);
      }
    } finally {
      setIsSaving(false);
    }
  }

  const counts = preview
    ? [
        { label: 'إجمالي الصفوف', count: preview.totalRows, style: 'bg-slate-50 text-slate-800' },
        { label: 'جديد', count: preview.newRows.length, style: 'bg-emerald-50 text-emerald-800' },
        { label: 'محدّث', count: preview.updatedRows.length, style: 'bg-amber-50 text-amber-800' },
        { label: 'بدون تغيير', count: preview.unchangedRows.length, style: 'bg-sky-50 text-sky-800' },
        { label: 'مرفوض', count: preview.rejectedRows.length, style: 'bg-rose-50 text-rose-800' },
      ]
    : [];

  return (
    <div className="space-y-5">
      <header>
        <h1 className="text-2xl font-bold text-slate-900">قاعدة بيانات البلاغات</h1>
        <p className="mt-1 text-sm text-slate-600">إضافة البلاغات من ملفات Excel، وعرض البلاغات المخزنة وتصفيتها وتصديرها وحذفها.</p>
      </header>

      {manualResolutionError && !manualResolutionTicket && (
        <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {manualResolutionError}
        </p>
      )}

      <section className="card space-y-4 p-5">
        <div className="flex items-start gap-3">
          <FileSpreadsheet className="mt-1 h-5 w-5 shrink-0 text-brand-700" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-slate-900">إضافة البلاغات</h2>
            <p className="mt-1 text-sm text-slate-600">يمكن اختيار أكثر من ملف Excel أو CSV، بحد أقصى 10MB لكل ملف.</p>
          </div>
          {canImport && (
            <button
              type="button"
              className="btn-primary shrink-0"
              onClick={() => fileInput.current?.click()}
              disabled={isReading || isSaving || referencesQuery.isPending || Boolean(referencesQuery.error)}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              {isReading ? 'جارٍ التحليل…' : 'اختيار ملفات'}
            </button>
          )}
          <input
            ref={fileInput}
            className="sr-only"
            type="file"
            accept=".xlsx,.xls,.csv"
            multiple
            onChange={onFilesSelected}
            aria-label="اختيار ملفات البلاغات"
            disabled={!canImport || isReading || isSaving || referencesQuery.isPending || Boolean(referencesQuery.error)}
          />
        </div>

        {referencesQuery.isPending && <p role="status" className="text-sm text-slate-500">جارٍ تحميل بيانات المقارنة…</p>}
        {referencesQuery.error && (
          <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
            تعذر تحميل بيانات المقارنة: {referencesQuery.error.message}
          </p>
        )}
        {!canImport && (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">تحتاج إلى صلاحية استيراد البلاغات لاختيار الملفات وعرض المعاينة.</p>
        )}
        {fileError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{fileError}</p>}
        {fileNames.length > 0 && (
          <p className="text-sm text-slate-600">الملفات: {fileNames.join('، ')}</p>
        )}
        <p className="border-t border-slate-100 pt-3 text-xs text-slate-500">المعاينة لا تحفظ الملفات ولا تكتب أي تغييرات في قاعدة البيانات حتى تضغط «حفظ البلاغات».</p>
      </section>

      {preview && (
        <>
          <section aria-label="ملخص المعاينة" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {counts.map(({ label, count, style }) => (
              <article key={label} className={`rounded-xl p-4 ${style}`}>
                <p className="text-sm">{label}</p>
                <p className="mt-1 text-2xl font-bold">{formatNumber(count)}</p>
              </article>
            ))}
          </section>

          <TicketModifiedDateAlert caseIds={preview.missingModifiedDates} source={preview.modifiedColumnMissing ? 'file-without-column' : 'file'} />

          {canImport && (
            <section className="card space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-slate-700">
                  سيُحفظ {formatNumber(preview.newRows.length + preview.updatedRows.length)} بلاغًا جديدًا أو محدّثًا؛ لن تُحفظ الصفوف بدون تغيير أو المرفوضة.
                </p>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={savePreview}
                  disabled={isSaving || hasSaved || preview.newRows.length + preview.updatedRows.length === 0}
                >
                  <Save className="h-4 w-4" aria-hidden="true" />
                  {isSaving ? 'جارٍ الحفظ…' : hasSaved ? 'تم الحفظ' : 'حفظ البلاغات'}
                </button>
              </div>
              {saveSummary && (
                <p role="status" className={`rounded-lg p-3 text-sm ${saveSummary.partial ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'}`}>
                  {saveSummary.partial ? 'تم حفظ جزء من الدفعات: ' : 'ملخص الحفظ: '}
                  جديد {formatNumber(saveSummary.newCount)}، محدّث {formatNumber(saveSummary.updatedCount)}، مرفوض {formatNumber(saveSummary.rejectedCount)}.
                </p>
              )}
              {saveError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{saveError}</p>}
            </section>
          )}

          <section className="card space-y-3 p-5">
            <h2 className="font-semibold text-slate-900">الفترة الزمنية</h2>
            <p className="text-sm text-slate-700">
              الملف: {preview.fileDateRange
                ? `${formatPreviewDate(preview.fileDateRange.first, formatDateTime)} — ${formatPreviewDate(preview.fileDateRange.last, formatDateTime)}`
                : 'لا توجد تواريخ إنشاء صالحة'}
            </p>
            <p className="text-sm text-slate-700">
              أحدث تاريخ إنشاء في قاعدة البيانات: {formatPreviewDate(preview.latestDatabaseDate, formatDateTime)}
            </p>
            {preview.fileIsOlder && (
              <p role="alert" className="flex items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                الملف أقدم من أحدث بلاغ مسجل في قاعدة البيانات.
              </p>
            )}
          </section>

          <div className="space-y-3">
            <PreviewTable title="البلاغات الجديدة" count={preview.newRows.length}>
              <table className="min-w-full text-start text-sm">
                <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">رقم البلاغ</th><th className="p-3">تاريخ الإنشاء</th><th className="p-3">الأولوية</th><th className="p-3">رقم المدرسة</th></tr></thead>
                <tbody>{preview.newRows.map(({ ticket }) => <tr key={ticket.case_id} className="border-t border-slate-100"><td className="p-3">{ticket.case_id}</td><td className="p-3">{formatPreviewDate(ticket.created_at, formatDateTime)}</td><td className="p-3">{ticket.priority_key || '—'}</td><td className="p-3">{ticket.school_no_raw || '—'}</td></tr>)}</tbody>
              </table>
            </PreviewTable>

            <PreviewTable title="البلاغات المحدّثة" count={preview.updatedRows.length}>
              <table className="min-w-full text-start text-sm">
                <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">رقم البلاغ</th><th className="p-3">الحقول المختلفة</th></tr></thead>
                <tbody>{preview.updatedRows.map(({ ticket, changes }) => <tr key={ticket.case_id} className="border-t border-slate-100"><td className="p-3">{ticket.case_id}</td><td className="p-3">{changes.join('، ')}</td></tr>)}</tbody>
              </table>
            </PreviewTable>

            <PreviewTable title="البلاغات بدون تغيير" count={preview.unchangedRows.length}>
              <table className="min-w-full text-start text-sm">
                <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">رقم البلاغ</th><th className="p-3">تاريخ الإنشاء</th></tr></thead>
                <tbody>{preview.unchangedRows.map(({ ticket }) => <tr key={ticket.case_id} className="border-t border-slate-100"><td className="p-3">{ticket.case_id}</td><td className="p-3">{formatPreviewDate(ticket.created_at, formatDateTime)}</td></tr>)}</tbody>
              </table>
            </PreviewTable>

            <PreviewTable title="الصفوف المرفوضة وأسبابها" count={preview.rejectedRows.length}>
              <table className="min-w-full text-start text-sm">
                <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">رقم الصف</th><th className="p-3">رقم البلاغ</th><th className="p-3">سبب الرفض</th></tr></thead>
                <tbody>{preview.rejectedRows.map((row, index) => <tr key={`${row.sourceRow}-${index}`} className="border-t border-slate-100"><td className="p-3">{formatNumber(row.sourceRow)}</td><td className="p-3">{row.case_id || '—'}</td><td className="p-3">{row.reasons.map(rejectionReasonLabel).join('، ')}</td></tr>)}</tbody>
              </table>
            </PreviewTable>
          </div>

          {preview.unknownStatuses.length > 0 && (
            <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              يحتوي الملف على حالات جديدة غير معروفة؛ ستُعامل كمفتوحة حتى تُراجع.
            </p>
          )}
          <section className="grid gap-4 lg:grid-cols-4">
            <ValueCountTable title="حالات غير معروفة (تُحتسب مفتوحة)" headers={['الحالة', 'العدد']} rows={preview.unknownStatuses.map(({ value, count }) => [value, formatNumber(count)])} />
            <ValueCountTable title="المدارس غير المطابقة" headers={['الرقم الخام', 'العدد']} rows={preview.unmatchedSchools.map(({ value, count }) => [value, formatNumber(count)])} />
            <ValueCountTable title="أولويات غير معرّفة" headers={['الأولوية', 'العدد']} rows={preview.unknownPriorities.map(({ value, count }) => [value, formatNumber(count)])} />
            <ValueCountTable title="طبقات غير معرّفة" headers={['الطبقة', 'القيمة', 'العدد']} rows={preview.unknownLayers.map(({ value, kind, count }) => [kind === 'layer2' ? 'الطبقة 2' : 'الطبقة 3', value, formatNumber(count)])} />
          </section>
        </>
      )}
      {databaseStats && (
        <>
          {!preview && <TicketModifiedDateAlert caseIds={databaseStats.missingModifiedDates} />}
          <section aria-label="إحصائيات قاعدة البلاغات" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[
              { label: 'إجمالي البلاغات', value: formatNumber(databaseStats.total) },
              { label: 'البلاغات المفتوحة', value: formatNumber(databaseStats.open) },
              { label: 'آخر رفع', value: formatPreviewDate(databaseStats.lastUploadAt, formatDateTime) },
              { label: 'أقدم تاريخ إنشاء', value: formatPreviewDate(databaseStats.oldestCreatedAt, formatDateTime) },
              { label: 'أحدث تاريخ إنشاء', value: formatPreviewDate(databaseStats.newestCreatedAt, formatDateTime) },
            ].map(({ label, value }) => (
              <article key={label} className="card p-4">
                <p className="text-sm text-slate-600">{label}</p>
                <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
              </article>
            ))}
          </section>
          {canManageTicketSettings && (
            <section className="card overflow-hidden">
              <h2 className="p-4 font-semibold text-slate-900">
                البلاغات المستثناة كحُلّت فعليًا
                <span className="ms-2 text-sm font-normal text-slate-500">({formatNumber(manuallyResolvedTickets.length)})</span>
              </h2>
              {manuallyResolvedTickets.length ? (
                <div className="overflow-x-auto border-t border-slate-100">
                  <table className="min-w-full text-start text-sm">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="p-3">رقم البلاغ</th>
                        <th className="p-3">سبب الاستثناء</th>
                        <th className="p-3">وقت الاستثناء</th>
                        <th className="p-3">الإجراء</th>
                      </tr>
                    </thead>
                    <tbody>
                      {manuallyResolvedTickets.map((ticket) => (
                        <tr key={ticket.id} className="border-t border-slate-100">
                          <td className="p-3" dir="ltr">{ticket.case_id}</td>
                          <td className="max-w-xl whitespace-pre-wrap p-3">{ticket.manual_resolved_reason}</td>
                          <td className="whitespace-nowrap p-3">
                            {ticket.manual_resolved_at ? formatDateTime(ticket.manual_resolved_at) : '—'}
                          </td>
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
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-500">لا توجد بلاغات مستثناة حاليًا.</p>
              )}
            </section>
          )}
          {databaseStats.unknownStatuses.length > 0 && (
            <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              ظهرت حالات بلاغات جديدة غير معروفة؛ ستُعامل كمفتوحة حتى تُراجع.
            </p>
          )}
          <section className="grid gap-4 lg:grid-cols-3">
            <ValueCountTable title="حالات غير معروفة في القاعدة (تُحتسب مفتوحة)" headers={['الحالة', 'العدد']} rows={databaseStats.unknownStatuses.map(({ value, count }) => [value, formatNumber(count)])} />
            <ValueCountTable title="أولويات غير معرّفة في القاعدة" headers={['الأولوية', 'العدد']} rows={databaseStats.unknownPriorities.map(({ value, count }) => [value, formatNumber(count)])} />
            <ValueCountTable title="طبقات غير معرّفة في القاعدة" headers={['الطبقة', 'القيمة', 'العدد']} rows={databaseStats.unknownLayers.map(({ value, kind, count }) => [kind === 'layer2' ? 'الطبقة 2' : 'الطبقة 3', value, formatNumber(count)])} />
          </section>
        </>
      )}

      {referencesQuery.data && (
        <TicketDatabaseBrowser
          tickets={referencesQuery.data.tickets}
          canDelete={canManageTicketSettings}
          onDeleted={async () => {
            const refreshed = await refreshTicketViews();
            if (refreshed.error) throw new Error(`تم الحذف، لكن تعذر تحديث بيانات الصفحة: ${refreshed.error.message}`);
          }}
        />
      )}

      {manualResolutionTicket && (
        <TicketManualResolutionDialog
          caseId={manualResolutionTicket.caseId}
          action="clear"
          pending={manualResolutionPending}
          error={manualResolutionError}
          onClose={() => setManualResolutionTicket(null)}
          onSubmit={(reason) => void submitManualResolution(reason)}
        />
      )}
    </div>
  );
}

function ValueCountTable({ title, headers, rows }: { title: string; headers: string[]; rows: string[][] }) {
  return (
    <section className="card overflow-hidden">
      <h2 className="p-4 font-semibold text-slate-900">{title} <span className="text-sm font-normal text-slate-500">({rows.length})</span></h2>
      {rows.length ? (
        <div className="overflow-x-auto border-t border-slate-100">
          <table className="min-w-full text-start text-sm">
            <thead className="bg-slate-50 text-slate-600"><tr>{headers.map((header) => <th key={header} className="p-3">{header}</th>)}</tr></thead>
            <tbody>{rows.map((row, index) => <tr key={`${row.join('|')}-${index}`} className="border-t border-slate-100">{row.map((value, cellIndex) => <td key={`${cellIndex}-${value}`} className="p-3">{value || '—'}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-500">لا توجد قيم.</p>}
    </section>
  );
}
