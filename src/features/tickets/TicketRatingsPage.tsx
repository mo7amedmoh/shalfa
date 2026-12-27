import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, FileSpreadsheet, Upload } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { z } from 'zod';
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
import { readTicketSpreadsheetRows } from './ticketSpreadsheet';

type UploadedFile = { name: string; parsed: ParsedRatingFile };
const FILE_KEY = ['ticket-ratings-file'];
const TICKETS_COLOR = '#d97706';
const SCHOOLS_COLOR = '#3a5cb0';
const RATING_COLORS: Record<number, string> = {
  5: 'bg-emerald-600', 4: 'bg-emerald-500', 3: 'bg-slate-400', 2: 'bg-amber-500', 1: 'bg-rose-600',
};
const TICKET_FORMS = { one: 'بلاغ', two: 'بلاغ', few: 'بلاغات', many: 'بلاغًا' };
const SCHOOL_FORMS = { one: 'مدرسة', two: 'مدرسة', few: 'مدارس', many: 'مدرسة' };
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
  const ids = [...new Set(current.flatMap((row) => row.maintenance_supervisor_id ?? []))];
  // Roles that cannot read employees get no rows here; they see the first two words of the full name.
  const { data } = await client.from('employees').select('id,short_name').in('id', ids);
  const shortNames = new Map(shortNamesSchema.parse(data ?? []).map((row) => [row.id, row.short_name?.trim()]));
  const currentBySchool = new Map(current.map((row) => [row.school_id, row]));
  return schoolRowsSchema.parse(schoolRows).map((school) => {
    const assigned = currentBySchool.get(school.id);
    const supervisorId = assigned?.maintenance_supervisor_id ?? null;
    const fullName = assigned?.maintenance_supervisor_name?.trim();
    return {
      ministryNo: school.ministry_no,
      name: school.name,
      supervisorId,
      supervisorName: (supervisorId && shortNames.get(supervisorId)) || (fullName ? shortPersonName(fullName) : null),
    };
  });
}

const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

export function TicketRatingsPage() {
  const queryClient = useQueryClient();
  const { formatNumber } = useDisplayFormat();
  const fileInput = useRef<HTMLInputElement>(null);
  const [isReading, setIsReading] = useState(false);
  const [fileError, setFileError] = useState('');
  // Kept in the query cache so the analysis survives moving between pages in the same session.
  const file = useQuery<UploadedFile | null>({
    queryKey: FILE_KEY, queryFn: () => null, enabled: false, staleTime: Infinity, gcTime: Infinity,
  }).data;
  const references = useQuery({ queryKey: ['ticket-ratings-references'], queryFn: loadRatingReferences });
  const analysis = useMemo(
    () => (file && references.data ? analyzeTicketRatings(file.parsed.tickets, references.data) : null),
    [file, references.data],
  );

  async function onFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    event.target.value = '';
    if (!selected) return;
    setIsReading(true);
    setFileError('');
    try {
      const parsed = parseRatingRows(await readTicketSpreadsheetRows(selected));
      queryClient.setQueryData<UploadedFile>(FILE_KEY, { name: selected.name, parsed });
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
        <p className="mt-1 text-sm text-slate-600">تقييم المدارس للبلاغات عند كل مشرف صيانة في {RATINGS_ZONE}.</p>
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
          disabled={isReading}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          <Upload size={16} aria-hidden="true" />
          {isReading ? 'جارٍ قراءة الملف…' : file ? 'رفع شيت آخر' : 'رفع شيت البلاغات'}
        </button>
        {file ? (
          <div className="min-w-0 flex-1 text-sm leading-6 text-slate-600">
            <p className="break-words font-semibold text-slate-900">{file.name}</p>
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
        {fileError && <p role="alert" className="w-full rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذرت قراءة الملف: {fileError}</p>}
      </section>

      {references.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800">تعذر تحميل المدارس والمشرفين: {errorText(references.error)}</p>
      )}
      {file && references.isPending && <p role="status" className="card p-6 text-center text-sm text-slate-500">جارٍ ربط المدارس بالمشرفين…</p>}
      {analysis && !analysis.tickets.length && (
        <p className="card p-6 text-center text-sm text-slate-600">لا توجد بلاغات في {RATINGS_ZONE} داخل هذا الملف بعد استبعاد الحالات.</p>
      )}
      {analysis && analysis.tickets.length > 0 && <RatingReport key={file?.name} analysis={analysis} />}
    </div>
  );
}

function RatingReport({ analysis }: { analysis: RatingAnalysis }) {
  const { formatNumber, formatDate } = useDisplayFormat();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const { summary } = analysis;
  const percent = (value: number) => `${formatNumber(Math.round(value * 10) / 10)}%`;
  const average = (value: number | null) => (value === null ? '—' : formatNumber(value.toFixed(2)));
  const lowTickets = analysis.tickets.filter(({ rating }) => rating !== null && rating <= LOW_RATING_MAX);
  const unknownSchools = analysis.schools.filter(({ known }) => !known);

  async function exportReport() {
    setExporting(true);
    setExportError('');
    const round = (value: number | null) => (value === null ? '—' : Math.round(value * 100) / 100);
    try {
      await exportBrandedXlsx(`متابعة-التقييمات-${analysis.lastDate ?? new Date().toISOString().slice(0, 10)}.xlsx`, [
        {
          name: 'المشرفون',
          title: 'متابعة التقييمات حسب المشرف',
          columns: ['المشرف', 'البلاغات', 'بلاغات مقيّمة', 'بلاغات غير مقيّمة', 'نسبة التقييم %', 'متوسط التقييم', 'المدارس', 'مدارس قيّمت', 'مدارس لديها بلاغات غير مقيّمة', 'مدارس لم تقيّم أي بلاغ'],
          rows: analysis.supervisors.map((row) => [
            row.name, row.tickets, row.rated, row.unrated, round(row.ratedPercent), round(row.average),
            row.schools, row.schoolsWithRated, row.schoolsWithUnrated, row.schoolsNeverRated,
          ]),
        },
        {
          name: 'المدارس',
          title: 'متابعة التقييمات حسب المدرسة',
          columns: ['المشرف', 'الرقم الوزاري', 'المدرسة', 'الحالة', 'البلاغات', 'مقيّمة', 'غير مقيّمة', 'متوسط التقييم'],
          rows: [...analysis.schools]
            .sort((left, right) => left.supervisorName.localeCompare(right.supervisorName, 'ar'))
            .map((school) => [
              school.supervisorName, school.ministryNo, school.name, VIEWS.find(({ test }) => test(school))?.label ?? '',
              school.tickets, school.rated, school.unrated, round(school.average),
            ]),
        },
        {
          name: 'البلاغات',
          title: 'البلاغات وتقييماتها',
          columns: ['رقم البلاغ', 'تاريخ الإنشاء', 'المشرف', 'الرقم الوزاري', 'المدرسة', 'التصنيف', 'الحالة', 'التقييم', 'الوصف'],
          rows: analysis.tickets.map((ticket) => [
            ticket.caseId, ticket.createdAt, ticket.supervisorName, ticket.ministryNo, ticket.schoolName,
            ticket.category, ticket.status, ticket.rating ?? 'لم يقيّم', ticket.description,
          ]),
        },
      ]);
    } catch (reason) {
      setExportError(errorText(reason));
    } finally {
      setExporting(false);
    }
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
        <button
          type="button"
          onClick={() => void exportReport()}
          disabled={exporting}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          <FileSpreadsheet size={16} aria-hidden="true" />
          {exporting ? 'جارٍ التصدير…' : 'تصدير Excel'}
        </button>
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
        note="المدرسة التي قيّمت بعض بلاغاتها فقط تُحسب في الرسمين."
        supervisors={analysis.supervisors}
        ticketsLabel="عدد البلاغات غير المقيّمة"
        schoolsLabel="المدارس غير المقيّمة"
        read={(row) => ({ tickets: row.unrated, schools: row.schoolsWithUnrated })}
      />

      <SchoolNames analysis={analysis} />

      <section className="card p-5">
        <h3 className="mb-4 font-bold text-slate-900">مقارنة المشرفين</h3>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="ticket-table w-full text-sm">
            <thead className="bg-[#21366a] text-white">
              <tr>
                {['المشرف', 'البلاغات', 'مقيّمة', 'غير مقيّمة', 'نسبة التقييم', 'متوسط التقييم', 'المدارس', 'لم تقيّم أي بلاغ'].map((label) => (
                  <th key={label} scope="col" className="whitespace-nowrap px-3 py-3 text-right font-semibold">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {analysis.supervisors.map((row) => (
                <tr key={row.key} className="border-t border-slate-100">
                  <th scope="row" className="whitespace-nowrap px-3 py-3 text-right font-semibold text-slate-900">{row.name}</th>
                  <td className="px-3 py-3">{formatNumber(row.tickets)}</td>
                  <td className="px-3 py-3">{formatNumber(row.rated)}</td>
                  <td className="px-3 py-3">{formatNumber(row.unrated)}</td>
                  <td className="px-3 py-3">
                    {row.tickets ? (
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-20 overflow-hidden rounded-full bg-slate-100">
                          <span className="block h-full rounded-full" style={{ width: `${row.ratedPercent}%`, background: TICKETS_COLOR }} />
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
                  <span className={`block h-full rounded-full ${RATING_COLORS[rating]}`} style={{ width: `${summary.rated ? (count / summary.rated) * 100 : 0}%` }} />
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
                  <span className="block h-full rounded-full" style={{ width: `${category.ratedPercent}%`, background: TICKETS_COLOR }} />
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
  const active = analysis.supervisors.filter(({ key, tickets }) => key && tickets > 0);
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
      ? `أولوية التواصل: ${outreach.schools.map(({ name, supervisorName, unrated }) => `${name} (${formatNumber(unrated)}، ${supervisorName})`).join('، ')}. تقييم بلاغاتها المتبقية (${formatNumber(outreach.tickets)}) يرفع النسبة من ${percent(summary.ratedPercent)} إلى ${percent(outreach.percentAfter)}.`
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
  const data = supervisors.map((row) => ({ name: row.name, ...read(row) }));
  const label = { position: 'top' as const, fontSize: 13, fontWeight: 700, fill: '#334155', formatter: (value: number) => formatNumber(value) };
  return (
    <section className="card p-5">
      <h3 className="font-bold text-slate-900">{title}</h3>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
      <div className="mt-3 overflow-x-auto overflow-y-hidden">
        <div className="h-72" style={{ minWidth: supervisors.length * 84 }} dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 24, right: 8, bottom: 0, left: 8 }}>
              <CartesianGrid stroke="#eef1f6" vertical={false} />
              <XAxis dataKey="name" reversed interval={0} tick={{ fontSize: 12, fill: '#334155' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} />
              <YAxis hide allowDecimals={false} />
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
              <Bar dataKey="tickets" name={ticketsLabel} fill={TICKETS_COLOR} maxBarSize={26} radius={[4, 4, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="tickets" {...label} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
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
      schools: analysis.schools.filter((school) => school.supervisorKey === supervisor.key && selected.test(school)),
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
      <h3 className="mb-3 font-bold text-slate-900">أسماء المدارس عند كل مشرف</h3>
      <div role="group" aria-label="حالة تقييم المدارس" className="mb-4 flex flex-wrap gap-2">
        {VIEWS.map(({ key, label, test }) => (
          <button
            key={key}
            type="button"
            aria-pressed={view === key}
            onClick={() => setView(key)}
            className={`rounded-lg border px-3 py-2 text-sm font-bold ${view === key ? 'border-brand-800 bg-brand-800 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
          >
            {label} ({formatNumber(analysis.schools.filter(test).length)})
          </button>
        ))}
      </div>
      {copyError && <p role="alert" className="mb-3 text-sm text-rose-800">{copyError}</p>}
      {!groups.length && <p className="py-6 text-center text-sm text-slate-500">لا توجد مدارس في هذه الحالة.</p>}
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2 xl:grid-cols-3">
        {groups.map(({ supervisor, schools }) => (
          <div key={supervisor.key}>
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <h4 className="font-bold text-brand-900">{supervisor.name} <span className="font-normal text-slate-500">({formatNumber(schools.length)})</span></h4>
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
