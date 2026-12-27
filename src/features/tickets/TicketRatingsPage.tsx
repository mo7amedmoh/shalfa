import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, FileSpreadsheet, FileText, Image as ImageIcon, Save, Upload } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { z } from 'zod';
import { usePermission } from '../../app/permissionContext';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import { formatArabicCount } from '../../domain/arabicCount';
import {
  analyzeTicketRatings, dominantRatingSchool, LOW_RATING_MAX, parseRatingRows, RATING_LABELS, ratingOutreach,
  RATINGS_ZONE, type ParsedRatingFile, type RatingAnalysis, type RatingSchool, type SupervisorRatings,
} from '../../domain/ticketRatings';
import { shortPersonName } from '../../domain/ticketReportPresentation';
import { exportBrandedXlsx } from '../../lib/brandedXlsx';
import { loadCurrentSchoolSupervisors } from '../../lib/schoolSupervisors';
import { fetchAllPages, supabase } from '../../lib/supabase';
import {
  deleteRatingReport, loadRatingReportFile, loadRatingReports, saveRatingReport, type RatingReport as SavedReport,
} from '../../lib/ticketRatingReports';
import { exportReportImage, exportReportPdf } from '../../lib/reportPdf';
import {
  chartNameLines, RATED_COLOR, RATING_FILLS, RESPONSIBILITY_NOTE, SCHOOL_FORMS, supervisorPanels, SCHOOLS_COLOR, TICKET_FORMS,
} from './ticketRatingPresentation';
import { TicketRatingsReport } from './TicketRatingsReport';
import { readTicketSpreadsheetRows } from './ticketSpreadsheet';

type UploadedFile = { name: string; parsed: ParsedRatingFile; readAt?: string };
const DRAFT_KEY = ['ticket-ratings-draft'];
const REPORTS_KEY = ['ticket-rating-reports'];
const VIEWS = [
  { key: 'never', label: 'لم تقيّم أي بلاغ', test: (school: RatingSchool) => school.rated === 0 },
  { key: 'partial', label: 'قيّمت بعض بلاغاتها', test: (school: RatingSchool) => school.rated > 0 && school.unrated > 0 },
  { key: 'complete', label: 'قيّمت كل بلاغاتها', test: (school: RatingSchool) => school.unrated === 0 },
] as const;
type ViewKey = (typeof VIEWS)[number]['key'];

const schoolRowsSchema = z.array(z.object({
  id: z.string(), name: z.string().nullable(), ministry_no: z.string().nullable(),
}));
const shortNamesSchema = z.array(z.object({ id: z.string(), short_name: z.string().nullable() }));

async function loadRatingReferences() {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const [schoolRows, current] = await Promise.all([
    fetchAllPages<unknown>((from, to) => client.from('schools').select('id,name,ministry_no').order('id').range(from, to)),
    loadCurrentSchoolSupervisors(),
  ]);
  const ids = [...new Set(current.flatMap((row) => [row.maintenance_supervisor_id, row.cleaning_supervisor_id].filter((id) => id !== null)))];
  // Roles that cannot read employees get no rows here; they see the first two words of the full name.
  const { data } = await client.from('employees').select('id,short_name').in('id', ids);
  const shortNames = new Map(shortNamesSchema.parse(data ?? []).map((row) => [row.id, row.short_name?.trim()]));
  const currentBySchool = new Map(current.map((row) => [row.school_id, row]));
  const supervisor = (id: string | null = null, fullName: string | null = null) => {
    const name = (id && shortNames.get(id)) || (fullName?.trim() ? shortPersonName(fullName) : '');
    return name ? { id, name } : null;
  };
  return schoolRowsSchema.parse(schoolRows).map((school) => {
    const assigned = currentBySchool.get(school.id);
    return {
      ministryNo: school.ministry_no,
      name: school.name,
      maintenance: supervisor(assigned?.maintenance_supervisor_id, assigned?.maintenance_supervisor_name),
      cleaning: supervisor(assigned?.cleaning_supervisor_id, assigned?.cleaning_supervisor_name),
    };
  });
}

const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

export function TicketRatingsPage() {
  const queryClient = useQueryClient();
  const { formatNumber, formatDateTime } = useDisplayFormat();
  const canSave = usePermission('tickets.import');
  const fileInput = useRef<HTMLInputElement>(null);
  const [isReading, setIsReading] = useState(false);
  const [fileError, setFileError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // An uploaded sheet is a preview until it is saved. It lives in the query cache
  // so it survives moving between pages in the same session.
  const draft = useQuery<UploadedFile | null>({
    queryKey: DRAFT_KEY, queryFn: () => null, enabled: false, staleTime: Infinity, gcTime: Infinity,
  }).data ?? null;
  const reports = useQuery({ queryKey: REPORTS_KEY, queryFn: loadRatingReports });
  const saved = draft ? null : reports.data?.find(({ id }) => id === selectedId) ?? reports.data?.[0] ?? null;
  const savedFile = useQuery({
    queryKey: ['ticket-rating-report', saved?.id],
    queryFn: () => loadRatingReportFile(saved!.id),
    enabled: saved !== null,
    staleTime: Infinity,
  });
  const file: UploadedFile | null = useMemo(
    () => draft ?? (saved && savedFile.data ? { name: saved.file_name, parsed: savedFile.data } : null),
    [draft, saved, savedFile.data],
  );
  const references = useQuery({ queryKey: ['ticket-ratings-references'], queryFn: loadRatingReferences });
  const analysis = useMemo(
    () => (file && references.data ? analyzeTicketRatings(file.parsed.tickets, references.data) : null),
    [file, references.data],
  );
  const save = useMutation({
    mutationFn: async () => {
      if (!draft || !analysis) throw new Error('لا يوجد تحليل جاهز للحفظ.');
      return saveRatingReport(draft.name, draft.parsed, analysis);
    },
    onSuccess: async (id) => {
      await queryClient.invalidateQueries({ queryKey: REPORTS_KEY });
      setSelectedId(id);
      queryClient.setQueryData<UploadedFile | null>(DRAFT_KEY, null);
    },
  });
  const samePeriod = draft && analysis?.firstDate
    ? reports.data?.find((report) => report.first_date === analysis.firstDate && report.last_date === analysis.lastDate)
    : undefined;

  async function onFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    setIsReading(true);
    setFileError('');
    try {
      const parsed = parseRatingRows(await readTicketSpreadsheetRows(selected));
      save.reset();
      queryClient.setQueryData<UploadedFile>(DRAFT_KEY, { name: selected.name, parsed, readAt: new Date().toISOString() });
    } catch (reason) {
      setFileError(errorText(reason));
    } finally {
      setIsReading(false);
    }
  }

  const excluded = file?.parsed.excludedStatuses ?? [];
  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-2xl font-bold text-brand-900">متابعة التقييمات</h2>
        <p className="mt-1 text-sm text-slate-600">تقييم المدارس للبلاغات عند كل مشرف ومقاول في {RATINGS_ZONE}.</p>
      </header>

      <section aria-label="رفع شيت البلاغات" className="card flex flex-wrap items-center gap-4 p-5">
        <input
          ref={fileInput}
          className="sr-only"
          type="file"
          accept=".xlsx,.xls,.csv"
          tabIndex={-1}
          aria-label="اختيار شيت البلاغات"
          onChange={(event) => void onFileSelected(event)}
        />
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={isReading || save.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          <Upload size={16} aria-hidden="true" />
          {isReading ? 'جارٍ قراءة الملف…' : file ? 'رفع شيت آخر' : 'رفع شيت البلاغات'}
        </button>
        {file ? (
          <div className="min-w-0 flex-1 text-sm leading-6 text-slate-600">
            <p className="break-words font-semibold text-slate-900">{file.name}</p>
            {saved && <p>حُفظ في {formatDateTime(saved.uploaded_at)}</p>}
            <p>
              {formatNumber(file.parsed.totalRows)} صف في الملف · {formatNumber(file.parsed.tickets.length)} داخل التحليل
              {' · '}{formatNumber(file.parsed.otherZones)} خارج {RATINGS_ZONE}
              {excluded.map(({ status, count }) => ` · ${formatNumber(count)} مستبعد (${status})`)}
              {file.parsed.duplicates > 0 && ` · ${formatNumber(file.parsed.duplicates)} رقم بلاغ مكرر`}
            </p>
            {file.parsed.invalidRatings > 0 && (
              <p className="font-semibold text-amber-800">
                {formatNumber(file.parsed.invalidRatings)} خلية تقييم ليست رقمًا من 1 إلى 5، وحُسبت غير مقيّمة.
              </p>
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-600">ملف Excel بأعمدة: رقم البلاغ، الحالة، Zone / المحافظة، الرقم الوزاري، المدرسة، التقييم.</p>
        )}
        {draft && (
          <div className="flex w-full flex-wrap items-center gap-3 border-t border-slate-200 pt-4">
            {canSave && (
              <button
                type="button"
                onClick={() => save.mutate()}
                disabled={save.isPending || !analysis?.tickets.length}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                <Save size={16} aria-hidden="true" />
                {save.isPending ? 'جارٍ الحفظ…' : 'حفظ التقرير للفريق'}
              </button>
            )}
            <button
              type="button"
              onClick={() => queryClient.setQueryData<UploadedFile | null>(DRAFT_KEY, null)}
              disabled={save.isPending}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
            >
              إلغاء المعاينة
            </button>
            <p className="text-sm text-slate-600">
              {canSave ? 'هذه معاينة لا يراها غيرك حتى تحفظها.' : 'هذه معاينة لك فقط؛ الحفظ يحتاج صلاحية استيراد البلاغات.'}
              {samePeriod && canSave && ` يوجد تقرير محفوظ لنفس الفترة (${formatDateTime(samePeriod.uploaded_at)})، وسيبقى مع التقرير الجديد.`}
            </p>
          </div>
        )}
        {save.error && <p role="alert" className="w-full rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذر حفظ التقرير: {errorText(save.error)}</p>}
        {fileError && <p role="alert" className="w-full rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذرت قراءة الملف: {fileError}</p>}
      </section>

      {references.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800">تعذر تحميل المدارس والمشرفين: {errorText(references.error)}</p>
      )}
      {(reports.error || savedFile.error) && (
        <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800">تعذر تحميل التقارير المحفوظة: {errorText(reports.error ?? savedFile.error)}</p>
      )}
      {saved && savedFile.isPending && <p role="status" className="card p-6 text-center text-sm text-slate-500">جارٍ تحميل التقرير…</p>}
      {file && references.isPending && <p role="status" className="card p-6 text-center text-sm text-slate-500">جارٍ ربط المدارس بالمشرفين…</p>}
      {analysis && !analysis.tickets.length && (
        <p className="card p-6 text-center text-sm text-slate-600">لا توجد بلاغات في {RATINGS_ZONE} داخل هذا الملف بعد استبعاد الحالات.</p>
      )}
      {analysis && analysis.tickets.length > 0 && <RatingReport key={saved?.id ?? file?.name} analysis={analysis} updatedAt={saved?.uploaded_at ?? draft?.readAt ?? ''} />}
      {reports.data && reports.data.length > 0 && (
        <SavedReports
          reports={reports.data}
          currentId={saved?.id ?? null}
          disabled={draft !== null}
          onOpen={(id) => { setSelectedId(id); window.scrollTo({ top: 0 }); }}
        />
      )}
    </div>
  );
}

function SavedReports({ reports, currentId, disabled, onOpen }: {
  reports: readonly SavedReport[];
  currentId: string | null;
  disabled: boolean;
  onOpen: (id: string) => void;
}) {
  const { formatNumber, formatDate, formatDateTime } = useDisplayFormat();
  const queryClient = useQueryClient();
  const canDelete = usePermission('tickets.settings');
  const [deleting, setDeleting] = useState<SavedReport | null>(null);
  const remove = useMutation({
    mutationFn: (report: SavedReport) => deleteRatingReport(report.id),
    onSuccess: async (_, report) => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: REPORTS_KEY });
      queryClient.removeQueries({ queryKey: ['ticket-rating-report', report.id] });
    },
  });
  const periodText = (report: SavedReport) => (report.first_date && report.last_date
    ? `${formatDate(report.first_date)} إلى ${formatDate(report.last_date)}`
    : report.file_name);
  return (
    <section className="card p-5">
      <h3 className="font-bold text-slate-900">التقارير المحفوظة ومقارنة الفترات</h3>
      {disabled && <p className="mt-1 text-xs text-slate-500">احفظ المعاينة أو ألغها لفتح تقرير محفوظ.</p>}
      <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
        <table className="ticket-table w-full text-sm">
          <thead className="bg-[#21366a] text-white">
            <tr>
              {['الفترة', 'البلاغات', 'مقيّمة', 'نسبة التقييم', 'متوسط التقييم', 'مدارس لم تقيّم أي بلاغ', 'تاريخ الحفظ', 'التقرير'].map((label) => (
                <th key={label} scope="col" className="whitespace-nowrap px-3 py-3 text-right font-semibold">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {reports.map((report) => {
              const { summary } = report;
              const isCurrent = report.id === currentId;
              return (
                <tr key={report.id} className={`border-t border-slate-100 ${isCurrent ? 'bg-brand-50' : ''}`}>
                  <th scope="row" className="whitespace-nowrap px-3 py-3 text-right font-semibold text-slate-900">
                    {periodText(report)}
                  </th>
                  <td className="px-3 py-3">{formatNumber(summary.tickets)}</td>
                  <td className="px-3 py-3">{formatNumber(summary.rated)}</td>
                  <td className="px-3 py-3">{formatNumber(Math.round(summary.ratedPercent * 10) / 10)}%</td>
                  <td className="px-3 py-3">{summary.average === null ? '—' : formatNumber(summary.average.toFixed(2))}</td>
                  <td className="px-3 py-3">{formatNumber(summary.schoolsNeverRated)} من {formatNumber(summary.schools)}</td>
                  <td className="whitespace-nowrap px-3 py-3">{formatDateTime(report.uploaded_at)}</td>
                  <td className="whitespace-nowrap px-3 py-3">
                    {isCurrent ? <span className="font-semibold text-slate-600">معروض الآن</span> : (
                      <button type="button" onClick={() => onOpen(report.id)} disabled={disabled} className="font-bold text-brand-700 underline disabled:opacity-40">فتح</button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => { remove.reset(); setDeleting(report); }}
                        aria-label={`حذف تقرير ${periodText(report)}، المحفوظ في ${formatDateTime(report.uploaded_at)}`}
                        className="ms-4 font-bold text-rose-700 underline"
                      >
                        حذف
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {deleting && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4">
          <div role="alertdialog" aria-modal="true" aria-labelledby="rating-delete-title" className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl">
            <h4 id="rating-delete-title" className="text-lg font-bold text-rose-800">حذف تقرير {periodText(deleting)}</h4>
            <p className="mt-3 text-sm leading-7 text-slate-700">
              الملف: {deleting.file_name}، حُفظ في {formatDateTime(deleting.uploaded_at)}، وفيه {formatArabicCount(deleting.summary.tickets, formatNumber, TICKET_FORMS)}.
              سيختفي التقرير عند كل الفريق ولا يمكن استرجاعه من التطبيق، وتبقى نسخة كاملة منه في سجل التدقيق. قاعدة بيانات البلاغات لا تتأثر.
            </p>
            {remove.error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذر حذف التقرير: {errorText(remove.error)}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" autoFocus onClick={() => setDeleting(null)} disabled={remove.isPending} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">رجوع</button>
              <button type="button" onClick={() => remove.mutate(deleting)} disabled={remove.isPending} className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                {remove.isPending ? 'جارٍ الحذف…' : 'حذف التقرير'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function RatingReport({ analysis, updatedAt }: { analysis: RatingAnalysis; updatedAt: string }) {
  const { formatNumber, formatDate, formatDateTime } = useDisplayFormat();
  const pdfRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState<'pdf' | 'image' | 'excel' | null>(null);
  const [exportError, setExportError] = useState('');
  const { summary } = analysis;
  const percent = (value: number) => `${formatNumber(Math.round(value * 10) / 10)}%`;
  const average = (value: number | null) => (value === null ? '—' : formatNumber(value.toFixed(2)));
  const lowTickets = analysis.tickets.filter(({ rating }) => rating !== null && rating <= LOW_RATING_MAX);
  const unknownSchools = analysis.schools.filter(({ known }) => !known);

  const fileBase = `متابعة-التقييمات-${analysis.lastDate ?? new Date().toISOString().slice(0, 10)}`;
  const period = analysis.firstDate && analysis.lastDate
    ? `${formatDate(analysis.firstDate)} إلى ${formatDate(analysis.lastDate)}`
    : 'متابعة التقييمات';
  const reportProps = { analysis, period, updatedAt: updatedAt ? formatDateTime(updatedAt) : '—', formatNumber };

  async function runExport(kind: 'pdf' | 'image' | 'excel') {
    setExporting(kind);
    setExportError('');
    try {
      if (kind === 'pdf') await exportReportPdf(pdfRef.current!, `${fileBase}.pdf`, [], { singleLongPage: true, latinNumerals: true });
      else if (kind === 'image') await exportReportImage(imageRef.current!, `${fileBase}-مختصر.png`);
      else await exportExcel();
    } catch (reason) {
      setExportError(errorText(reason));
    } finally {
      setExporting(null);
    }
  }

  async function exportExcel() {
    const round = (value: number | null) => (value === null ? '—' : Math.round(value * 100) / 100);
    await exportBrandedXlsx(`${fileBase}.xlsx`, [
      {
        name: 'المشرفون',
        title: 'متابعة التقييمات حسب المشرف',
        columns: ['المسؤول', 'الدور', 'البلاغات', 'بلاغات مقيّمة', 'بلاغات غير مقيّمة', 'نسبة التقييم %', 'متوسط التقييم', 'المدارس', 'مدارس قيّمت', 'مدارس لديها بلاغات غير مقيّمة', 'مدارس لم تقيّم أي بلاغ'],
        rows: analysis.supervisors.map((row) => [
          row.name, row.role, row.tickets, row.rated, row.unrated, round(row.ratedPercent), round(row.average),
          row.schools, row.schoolsWithRated, row.schoolsWithUnrated, row.schoolsNeverRated,
        ]),
      },
      {
        name: 'المدارس',
        title: 'متابعة التقييمات حسب المدرسة',
        columns: ['المسؤول', 'الرقم الوزاري', 'المدرسة', 'الحالة', 'البلاغات', 'مقيّمة', 'غير مقيّمة', 'متوسط التقييم'],
        rows: [...analysis.responsibleSchools]
          .sort((left, right) => left.supervisorName.localeCompare(right.supervisorName, 'ar'))
          .map((school) => [
            school.supervisorName, school.ministryNo, school.name, VIEWS.find(({ test }) => test(school))?.label ?? '',
            school.tickets, school.rated, school.unrated, round(school.average),
          ]),
      },
      {
        name: 'البلاغات',
        title: 'البلاغات وتقييماتها',
        columns: ['رقم البلاغ', 'تاريخ الإنشاء', 'المسؤول', 'الدور', 'الرقم الوزاري', 'المدرسة', 'التصنيف', 'الحالة', 'التقييم', 'الوصف'],
        rows: analysis.tickets.map((ticket) => [
          ticket.caseId, ticket.createdAt, ticket.supervisorName, ticket.role, ticket.ministryNo, ticket.schoolName,
          ticket.category, ticket.status, ticket.rating ?? 'لم يقيّم', ticket.description,
        ]),
      },
    ]);
  }

  const cards = [
    { label: 'نسبة البلاغات المقيّمة', value: percent(summary.ratedPercent), detail: `${formatNumber(summary.rated)} من ${formatNumber(summary.tickets)}` },
    { label: 'متوسط التقييم من 5', value: average(summary.average), detail: `${formatNumber(summary.satisfied)} تقييم راضي أو راضي جدا` },
    { label: 'مدارس قيّمت', value: formatNumber(summary.schoolsWithRated), detail: `من ${formatArabicCount(summary.schools, formatNumber, SCHOOL_FORMS)} لديها بلاغات` },
    { label: 'مدارس لم تقيّم أي بلاغ', value: formatNumber(summary.schoolsNeverRated), detail: `${formatArabicCount(summary.unrated, formatNumber, TICKET_FORMS)} بلا تقييم في كل المدارس` },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-700">
          {analysis.firstDate && analysis.lastDate && `بلاغات الفترة من ${formatDate(analysis.firstDate)} إلى ${formatDate(analysis.lastDate)}`}
        </p>
        <div className="flex flex-wrap gap-2">
          {([
            { kind: 'pdf', label: 'تصدير PDF', Icon: FileText },
            { kind: 'image', label: 'صورة مختصرة', Icon: ImageIcon },
            { kind: 'excel', label: 'تصدير Excel', Icon: FileSpreadsheet },
          ] as const).map(({ kind, label, Icon }) => (
            <button
              key={kind}
              type="button"
              onClick={() => void runExport(kind)}
              disabled={exporting !== null}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              <Icon size={16} aria-hidden="true" />
              {exporting === kind ? 'جارٍ التصدير…' : label}
            </button>
          ))}
        </div>
      </div>
      <div hidden>
        <TicketRatingsReport ref={pdfRef} {...reportProps} />
        <TicketRatingsReport ref={imageRef} {...reportProps} compact />
      </div>
      {exportError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{exportError}</p>}
      {unknownSchools.length > 0 && (
        <p className="rounded-lg bg-amber-50 p-4 text-sm leading-6 text-amber-900">
          أرقام وزارية غير موجودة في قاعدة المدارس، وتظهر تحت «غير مسند»: {unknownSchools.map(({ name, ministryNo }) => `${name} (${ministryNo || 'بلا رقم'})`).join('، ')}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, value, detail }) => (
          <div key={label} className="card p-4">
            <p className="text-sm text-slate-600">{label}</p>
            <p className="mt-1 text-3xl font-bold text-brand-900">{value}</p>
            <p className="mt-1 text-xs text-slate-500">{detail}</p>
          </div>
        ))}
      </div>

      <Insights analysis={analysis} percent={percent} />

      <SupervisorChart
        title="المدارس التي قيّمت"
        supervisors={analysis.supervisors}
        ticketsLabel="عدد البلاغات المقيّمة"
        schoolsLabel="المدارس المقيّمة"
        read={(row) => ({ tickets: row.rated, schools: row.schoolsWithRated })}
      />
      <SupervisorChart
        title="المدارس التي لم تقيّم"
        note="المدرسة التي قيّمت بعض بلاغاتها فقط تُحسب في رسمي «قيّمت» و«لم تقيّم»."
        supervisors={analysis.supervisors}
        ticketsLabel="عدد البلاغات غير المقيّمة"
        schoolsLabel="المدارس غير المقيّمة"
        read={(row) => ({ tickets: row.unrated, schools: row.schoolsWithUnrated })}
      />

      <SchoolNames analysis={analysis} />

      <section className="card p-5">
        <h3 className="mb-4 font-bold text-slate-900">مقارنة المشرفين والمقاولين</h3>
        <p className="-mt-3 mb-4 text-xs text-slate-500">{RESPONSIBILITY_NOTE}</p>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="ticket-table w-full text-sm">
            <thead className="bg-[#21366a] text-white">
              <tr>
                {['المسؤول', 'البلاغات', 'مقيّمة', 'غير مقيّمة', 'نسبة التقييم', 'متوسط التقييم', 'المدارس', 'لم تقيّم أي بلاغ'].map((label) => (
                  <th key={label} scope="col" className="whitespace-nowrap px-3 py-3 text-right font-semibold">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {analysis.supervisors.map((row) => (
                <tr key={row.key} className="border-t border-slate-100">
                  <th scope="row" className="whitespace-nowrap px-3 py-3 text-right font-semibold text-slate-900">{row.name}{row.role !== row.name && <span className="block text-xs font-normal text-slate-500">{row.role}</span>}</th>
                  <td className="px-3 py-3">{formatNumber(row.tickets)}</td>
                  <td className="px-3 py-3">{formatNumber(row.rated)}</td>
                  <td className="px-3 py-3">{formatNumber(row.unrated)}</td>
                  <td className="px-3 py-3">
                    {row.tickets ? (
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-20 overflow-hidden rounded-full bg-slate-100">
                          <span className="block h-full rounded-full" style={{ width: `${row.ratedPercent}%`, background: RATED_COLOR }} />
                        </span>
                        {percent(row.ratedPercent)}
                      </span>
                    ) : 'لا بلاغات'}
                  </td>
                  <td className="px-3 py-3">{average(row.average)}</td>
                  <td className="px-3 py-3">{formatNumber(row.schools)}</td>
                  <td className="px-3 py-3">{formatNumber(row.schoolsNeverRated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card p-5">
          <h3 className="mb-3 font-bold text-slate-900">توزيع التقييمات</h3>
          <div className="grid gap-3">
            {analysis.distribution.map(({ rating, label, count }) => (
              <div key={rating} className="grid grid-cols-[7.5rem_minmax(0,1fr)_5.5rem] items-center gap-2 text-sm">
                <span className="text-slate-800">{formatNumber(rating)} · {label}</span>
                <span className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                  <span className="block h-full rounded-full" style={{ width: `${summary.rated ? (count / summary.rated) * 100 : 0}%`, background: RATING_FILLS[rating] }} />
                </span>
                <span className="whitespace-nowrap text-end text-slate-600">{formatNumber(count)} ({percent(summary.rated ? (count / summary.rated) * 100 : 0)})</span>
              </div>
            ))}
          </div>
        </section>
        <section className="card p-5">
          <h3 className="mb-3 font-bold text-slate-900">نسبة التقييم حسب تصنيف البلاغ</h3>
          <div className="grid gap-3">
            {analysis.categories.map((category) => (
              <div key={category.name} className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_6.5rem] items-center gap-2 text-sm">
                <span className="text-slate-800">{category.name}</span>
                <span className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                  <span className="block h-full rounded-full" style={{ width: `${category.ratedPercent}%`, background: RATED_COLOR }} />
                </span>
                <span className="whitespace-nowrap text-end text-slate-600">{percent(category.ratedPercent)} ({formatNumber(category.rated)}/{formatNumber(category.tickets)})</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {lowTickets.length > 0 && (
        <section className="card p-5">
          <h3 className="mb-3 font-bold text-slate-900">تقييمات منخفضة تحتاج متابعة</h3>
          <ul className="divide-y divide-slate-100">
            {lowTickets.map((ticket) => (
              <li key={ticket.caseId} className="py-3 text-sm leading-6">
                <p className="font-semibold text-slate-900">{ticket.schoolName} · {ticket.supervisorName}</p>
                <p className="text-rose-800">{formatNumber(ticket.rating ?? 0)} من 5 ({RATING_LABELS[ticket.rating ?? 0]}) · {ticket.category} · {ticket.caseId}</p>
                <p className="text-slate-600">{ticket.description}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Insights({ analysis, percent }: { analysis: RatingAnalysis; percent: (value: number) => string }) {
  const { formatNumber } = useDisplayFormat();
  const { summary } = analysis;
  const active = analysis.supervisors.filter(({ assigned, tickets }) => assigned && tickets > 0);
  const byRate = [...active].sort((left, right) => right.ratedPercent - left.ratedPercent);
  const best = byRate[0];
  const without = active.filter(({ rated }) => rated === 0);
  const outreach = ratingOutreach(analysis);
  const dominant = dominantRatingSchool(analysis);
  const tickets = (count: number) => formatArabicCount(count, formatNumber, TICKET_FORMS);

  const items = [
    best && best.rated > 0 && byRate.length > 1
      ? `أعلى نسبة تقييم عند ${byRate.filter(({ ratedPercent }) => ratedPercent === best.ratedPercent).map(({ name }) => name).join(' و')}: ${percent(best.ratedPercent)}، والمتوسط العام ${percent(summary.ratedPercent)}.`
      : null,
    without.length ? `بلا أي تقييم: ${without.map(({ name, tickets: count }) => `${name} (${tickets(count)})`).join('، ')}.` : null,
    outreach.tickets
      ? `أولوية التواصل: ${outreach.schools.map(({ name, pendingWith, unrated }) => `${name} (${formatNumber(unrated)}، ${pendingWith.join(' و')})`).join('، ')}. تقييم بلاغاتها المتبقية (${formatNumber(outreach.tickets)}) يرفع النسبة من ${percent(summary.ratedPercent)} إلى ${percent(outreach.percentAfter)}.`
      : null,
    dominant ? `${percent(dominant.percent)} من التقييمات جاءت من مدرسة واحدة: ${dominant.school.name}، فالمتوسط متأثر برأيها أكثر من غيرها.` : null,
    summary.rated > 0 && summary.low === 0 ? 'لا توجد تقييمات منخفضة (1 أو 2) في هذه الفترة.' : null,
  ].filter((item): item is string => item !== null);

  return (
    <section className="card p-5">
      <h3 className="mb-2 font-bold text-slate-900">أهم الملاحظات</h3>
      <ul className="list-disc space-y-1.5 ps-5 text-sm leading-7 text-slate-700">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </section>
  );
}

function NameTick({ x = 0, y = 0, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  return (
    <text x={x} y={y + 6} textAnchor="middle" fontSize="12" fill="#334155">
      {chartNameLines(payload?.value ?? '').map((line, index) => <tspan key={line} x={x} dy={index ? 15 : 8}>{line}</tspan>)}
    </text>
  );
}

function SupervisorChart({
  title, note, supervisors, ticketsLabel, schoolsLabel, read,
}: {
  title: string;
  note?: string;
  supervisors: readonly SupervisorRatings[];
  ticketsLabel: string;
  schoolsLabel: string;
  read: (row: SupervisorRatings) => { tickets: number; schools: number };
}) {
  const { formatNumber } = useDisplayFormat();
  // One scale for both panels, so their columns can be compared.
  const maximum = Math.max(1, ...supervisors.map((row) => read(row).tickets));
  const label = { position: 'top' as const, fontSize: 13, fontWeight: 700, fill: '#334155', formatter: (value: number) => formatNumber(value) };
  return (
    <section className="card p-5">
      <h3 className="font-bold text-slate-900">{title}</h3>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
      {supervisorPanels(supervisors).map((panel) => (
        <div key={panel.title} className="mt-4">
          <h4 className="text-sm font-semibold text-slate-600">{panel.title}</h4>
          {panel.rows.some((row) => read(row).tickets > 0) ? (
            <div className="mt-3 overflow-x-auto overflow-y-hidden">
              <div className="h-72" style={{ minWidth: panel.rows.length * 84 }} dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={panel.rows.map((row) => ({ name: row.name, ...read(row) }))} barGap={2} barCategoryGap="28%" margin={{ top: 24, right: 8, bottom: 0, left: 8 }}>
                    <CartesianGrid stroke="#eef1f6" vertical={false} />
                    <XAxis dataKey="name" reversed interval={0} height={42} tick={<NameTick />} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} />
                    <YAxis hide allowDecimals={false} domain={[0, maximum]} />
                    <Tooltip
                      cursor={{ fill: '#f1f3f9' }}
                      contentStyle={{ direction: 'rtl', textAlign: 'right', borderRadius: 10, borderColor: '#e2e7f2', fontSize: 13 }}
                      itemStyle={{ color: '#334155' }}
                      formatter={(value) => formatNumber(Number(value))}
                    />
                    <Legend iconType="square" iconSize={11} formatter={(value) => <span className="mx-1 text-sm text-slate-700">{value}</span>} />
                    <Bar dataKey="schools" name={schoolsLabel} fill={SCHOOLS_COLOR} maxBarSize={26} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      <LabelList dataKey="schools" {...label} />
                    </Bar>
                    <Bar dataKey="tickets" name={ticketsLabel} fill={RATED_COLOR} maxBarSize={26} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      <LabelList dataKey="tickets" {...label} />
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : <p className="mt-2 text-sm text-slate-700">{ticketsLabel}: {formatNumber(0)} عند الجميع.</p>}
        </div>
      ))}
    </section>
  );
}

function SchoolNames({ analysis }: { analysis: RatingAnalysis }) {
  const { formatNumber } = useDisplayFormat();
  const [view, setView] = useState<ViewKey>('never');
  const [copied, setCopied] = useState('');
  const [copyError, setCopyError] = useState('');
  const selected = VIEWS.find(({ key }) => key === view) ?? VIEWS[0];
  const groups = analysis.supervisors
    .map((supervisor) => ({
      supervisor,
      schools: analysis.responsibleSchools.filter((school) => school.supervisorKey === supervisor.key && selected.test(school)),
    }))
    .filter(({ schools }) => schools.length > 0);

  async function copyNames(key: string, name: string, schools: readonly RatingSchool[]) {
    setCopyError('');
    try {
      await navigator.clipboard.writeText([
        `${name}: مدارس ${selected.label}`,
        ...schools.map((school, index) => `${index + 1}. ${school.name} (${school.ministryNo})`),
      ].join('\n'));
      setCopied(key);
      window.setTimeout(() => setCopied(''), 2000);
    } catch {
      setCopyError('تعذر النسخ من المتصفح.');
    }
  }

  return (
    <section className="card p-5">
      <h3 className="mb-3 font-bold text-slate-900">أسماء المدارس عند كل مشرف ومقاول</h3>
      <p className="-mt-2 mb-3 text-xs text-slate-500">{RESPONSIBILITY_NOTE}</p>
      <div role="group" aria-label="حالة تقييم المدارس" className="mb-4 flex flex-wrap gap-2">
        {VIEWS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={view === key}
            onClick={() => setView(key)}
            className={`rounded-lg border px-3 py-2 text-sm font-bold ${view === key ? 'border-brand-800 bg-brand-800 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {copyError && <p role="alert" className="mb-3 text-sm text-rose-800">{copyError}</p>}
      {!groups.length && <p className="py-6 text-center text-sm text-slate-500">لا توجد مدارس في هذه الحالة.</p>}
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-3">
        {groups.map(({ supervisor, schools }) => (
          <div key={supervisor.key}>
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <h4 className="font-bold text-brand-900">{supervisor.name} <span className="font-normal text-slate-500">({formatNumber(schools.length)})</span>{supervisor.role !== supervisor.name && <span className="block text-xs font-normal text-slate-500">{supervisor.role}</span>}</h4>
              <button
                type="button"
                onClick={() => void copyNames(supervisor.key, supervisor.name, schools)}
                aria-label={`نسخ مدارس ${supervisor.name}`}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                {copied === supervisor.key ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied === supervisor.key ? 'تم النسخ' : 'نسخ'}
              </button>
            </div>
            <ul className="divide-y divide-slate-100 text-sm">
              {schools.map((school) => (
                <li key={school.key} className="flex items-start justify-between gap-3 py-2">
                  <span className="text-slate-800">{school.name} <span className="whitespace-nowrap text-xs text-slate-500">{school.ministryNo}</span></span>
                  <span className="whitespace-nowrap text-xs leading-6 text-slate-500">
                    {view === 'partial'
                      ? `${formatNumber(school.unrated)} متبقٍ من ${formatNumber(school.tickets)}`
                      : formatArabicCount(school.tickets, formatNumber, TICKET_FORMS)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
