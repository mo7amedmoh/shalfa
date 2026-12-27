import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileSpreadsheet, RefreshCw } from 'lucide-react';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import { TablePagination } from '../../components/TablePagination';
import {
  alarmCoverageStatus, alarmTypeStatus, boxesStatus, componentStatus, countFacet, daysBetween, expiryStatus,
  fireSafetyTone, hasExtinguisherNotes, matchesSchoolSearch, refillStatus, REFILLED, SUPPRESSION_AVAILABLE,
  suppressionStatus, type FireSafetyDate, type FireSafetyTone, type FireSystemRow, type FireVisitRow,
} from '../../domain/fireSafety';
import type { UserProfile } from '../../lib/auth';
import { exportBrandedXlsx } from '../../lib/brandedXlsx';
import {
  loadFireSafetySnapshot, loadFireSafetySources, syncFireSafety, type FireSafetySources,
} from '../../lib/fireSafetySync';

const PAGE_SIZE = 25;
const TABS = [
  { key: 'systems', label: 'حالة أنظمة المدارس' },
  { key: 'extinguishers', label: 'حالة الطفايات' },
  { key: 'boxes', label: 'حالة صناديق الحريق' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

const BAR_TONES: Record<FireSafetyTone, string> = {
  good: 'bg-emerald-600', warn: 'bg-amber-500', bad: 'bg-rose-600', neutral: 'bg-slate-400',
};
const PILL_TONES: Record<FireSafetyTone, string> = {
  good: 'bg-emerald-100 text-emerald-800',
  warn: 'bg-amber-100 text-amber-900',
  bad: 'bg-rose-100 text-rose-800',
  neutral: 'bg-slate-100 text-slate-700',
};
const VALUE_TONES: Record<FireSafetyTone, string> = {
  good: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-rose-700', neutral: 'text-slate-900',
};

type Facet<Row> = { key: string; title: string; read: (row: Row) => string };
type Card = { label: string; count: number; tone: FireSafetyTone; filter?: [string, string] };
type Column<Row> = {
  label: string;
  sort: (row: Row) => string | number | null;
  text: (row: Row) => string | number;
  cell?: (row: Row) => ReactNode;
};
type Totals = { title: string; items: Array<{ label: string; value: number; tone: FireSafetyTone }> };

function riyadhToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Riyadh' }).format(new Date());
}

function StatusPill({ status }: { status: string }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${PILL_TONES[fireSafetyTone(status)]}`}>
      {status}
    </span>
  );
}

export function FireSafetyPage({ profile }: { profile: UserProfile | null }) {
  const { formatNumber, formatDate, formatDateTime } = useDisplayFormat();
  const [tab, setTab] = useState<TabKey>('systems');
  const snapshot = useQuery({ queryKey: ['fire-safety-snapshot'], queryFn: loadFireSafetySnapshot });
  const canSync = profile?.role === 'admin' || profile?.role === 'project_manager';
  const today = riyadhToday();
  const data = snapshot.data;

  const originalText = (date: FireSafetyDate) => (/^\d{4}-\d{2}-\d{2}$/.test(date.original) ? formatDate(date.original) : date.original);
  const dateText = (date: FireSafetyDate) => {
    if (date.status === 'missing') return '—';
    const shown = date.value ? formatDate(date.value) : originalText(date);
    if (date.status === 'corrected') return `${shown} (مصحّح، في الشيت ${originalText(date)})`;
    return date.status === 'review' ? `${shown} (يحتاج مراجعة)` : shown;
  };
  const dateCell = (date: FireSafetyDate) => (
    <div className="grid justify-items-start gap-1">
      <span className="whitespace-nowrap">{date.value ? formatDate(date.value) : originalText(date) || '—'}</span>
      {date.status === 'corrected' && (
        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-900" title="كان اليوم والشهر مقلوبين في الشيت">
          مصحّح · في الشيت {originalText(date)}
        </span>
      )}
      {date.status === 'review' && (
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900" title="قد يكون اليوم والشهر مقلوبين أو التاريخ غير صحيح في الشيت">
          يحتاج مراجعة
        </span>
      )}
    </div>
  );
  const numberText = (value: number | null) => (value === null ? '—' : formatNumber(value));

  const systemFacets: Facet<FireSystemRow>[] = [
    { key: 'alarm', title: 'نوع نظام الإنذار', read: (row) => alarmTypeStatus(row.alarmType) },
    { key: 'coverage', title: 'تغطية نظام الإنذار', read: (row) => alarmCoverageStatus(row.alarmCoverage) },
    { key: 'suppression', title: 'توفر نظام الإطفاء', read: suppressionStatus },
    { key: 'pumps', title: 'مضخات الحريق', read: (row) => componentStatus(row.pumps) },
    { key: 'boxes', title: 'صناديق الإطفاء', read: (row) => componentStatus(row.boxes) },
    { key: 'pipes', title: 'شبكة المواسير', read: (row) => componentStatus(row.pipes) },
    { key: 'maintenance', title: 'موعد صيانة الطفايات القادم', read: (row) => expiryStatus(row.nextMaintenance.value, today) },
    { key: 'notes', title: 'ملاحظات على الطفايات', read: (row) => (hasExtinguisherNotes(row.extinguisherNotes) ? 'نعم' : 'لا') },
  ];
  const visitFacets: Facet<FireVisitRow>[] = [
    { key: 'expiry', title: 'صلاحية الطفايات', read: (row) => expiryStatus(row.expiresAt.value, today) },
    { key: 'refill', title: 'تعبئة الطفايات', read: refillStatus },
  ];
  const boxFacets: Facet<FireVisitRow>[] = [
    { key: 'state', title: 'حالة صناديق الحريق', read: boxesStatus },
  ];

  const count = <Row,>(rows: readonly Row[], test: (row: Row) => boolean) => rows.filter(test).length;
  const sum = (read: (row: FireVisitRow) => number | null) => (data?.visits ?? []).reduce((total, row) => total + (read(row) ?? 0), 0);
  const statusColumn = <Row,>(label: string, read: (row: Row) => string): Column<Row> => ({
    label, sort: read, text: read, cell: (row) => <StatusPill status={read(row)} />,
  });
  const dateColumn = <Row,>(label: string, read: (row: Row) => FireSafetyDate): Column<Row> => ({
    label, sort: (row) => read(row).value, text: (row) => dateText(read(row)), cell: (row) => dateCell(read(row)),
  });
  const numberColumn = <Row,>(label: string, read: (row: Row) => number | null): Column<Row> => ({
    label, sort: read, text: (row) => read(row) ?? '—', cell: (row) => numberText(read(row)),
  });
  const schoolColumn = <Row extends { schoolName: string }>(): Column<Row> => ({
    label: 'المدرسة', sort: (row) => row.schoolName, text: (row) => row.schoolName,
    cell: (row) => <span className="font-semibold text-slate-900">{row.schoolName}</span>,
  });

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-brand-900">السلامة من الحريق</h2>
          <p className="mt-1 text-sm text-slate-600">
            {data
              ? `آخر مزامنة: ${formatDateTime(data.synced_at)} · المدارس في التقرير: ${formatNumber(data.systems.length)} · في كشف الزيارة: ${formatNumber(data.visits.length)}`
              : 'أنظمة الإنذار والإطفاء والطفايات وصناديق الحريق في المدارس.'}
          </p>
        </div>
      </header>

      {canSync && <SyncPanel />}

      {snapshot.isPending && <p role="status" className="card p-6 text-center text-sm text-slate-500">جارٍ تحميل بيانات السلامة…</p>}
      {snapshot.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800">تعذر تحميل بيانات السلامة: {snapshot.error.message}</p>
      )}
      {!snapshot.isPending && !snapshot.error && !data && (
        <p className="card p-6 text-center text-sm text-slate-600">
          {canSync ? 'لا توجد بيانات بعد. أدخل رابطي الشيتين ثم اضغط «مزامنة الآن».' : 'لا توجد بيانات بعد. تظهر هنا بعد أول مزامنة من مدير النظام أو مدير المشروع.'}
        </p>
      )}

      {data && (
        <>
          <div role="group" aria-label="أقسام السلامة من الحريق" className="flex flex-wrap gap-2">
            {TABS.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
                className={`rounded-lg border px-4 py-2 text-sm font-bold ${tab === key ? 'border-brand-800 bg-brand-800 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'systems' && (
            <SafetySection
              key="systems"
              name="أنظمة-المدارس"
              rows={data.systems}
              facets={systemFacets}
              cards={[
                { label: 'المدارس / المواقع', count: data.systems.length, tone: 'neutral' },
                { label: 'مدارس يتوفر بها نظام إطفاء', count: count(data.systems, (row) => suppressionStatus(row) === SUPPRESSION_AVAILABLE), tone: 'good', filter: ['suppression', SUPPRESSION_AVAILABLE] },
                { label: 'بلا نظام إنذار', count: count(data.systems, (row) => alarmTypeStatus(row.alarmType) === 'لا يوجد نظام'), tone: 'bad', filter: ['alarm', 'لا يوجد نظام'] },
                { label: 'مدارس بها ملاحظات على الطفايات', count: count(data.systems, (row) => hasExtinguisherNotes(row.extinguisherNotes)), tone: 'warn', filter: ['notes', 'نعم'] },
              ]}
              columns={[
                { label: 'الرقم الوزاري', sort: (row) => row.ministryNo, text: (row) => row.ministryNo || '—' },
                schoolColumn<FireSystemRow>(),
                numberColumn('الطفايات', (row: FireSystemRow) => row.extinguisherCount),
                dateColumn('الصيانة القادمة', (row: FireSystemRow) => row.nextMaintenance),
                { label: 'ملاحظات الطفايات', sort: (row) => row.extinguisherNotes, text: (row) => (hasExtinguisherNotes(row.extinguisherNotes) ? 'نعم' : 'لا') },
                statusColumn('نوع الإنذار', (row: FireSystemRow) => alarmTypeStatus(row.alarmType)),
                statusColumn('تغطية الإنذار', (row: FireSystemRow) => alarmCoverageStatus(row.alarmCoverage)),
                statusColumn('المضخات', (row: FireSystemRow) => componentStatus(row.pumps)),
                statusColumn('صناديق الإطفاء', (row: FireSystemRow) => componentStatus(row.boxes)),
                statusColumn('المواسير', (row: FireSystemRow) => componentStatus(row.pipes)),
              ]}
              note="تُعد المدرسة بلا نظام إطفاء إذا سُجّل «لا يوجد نظام» للمضخات والمواسير معًا. تواريخ الصيانة معروضة كما وردت، والملتبس منها معلَّم «يحتاج مراجعة»."
            />
          )}
          {tab === 'extinguishers' && (
            <SafetySection
              key="extinguishers"
              name="الطفايات"
              rows={data.visits}
              facets={visitFacets}
              totals={{
                title: 'إجمالي الطفايات حسب النوع',
                items: [
                  { label: 'بودرة', value: sum((row) => row.powder), tone: 'neutral' },
                  { label: 'CO2', value: sum((row) => row.co2), tone: 'neutral' },
                  { label: 'FM200', value: sum((row) => row.fm200), tone: 'neutral' },
                ],
              }}
              cards={[
                { label: 'مدارس في الكشف', count: data.visits.length, tone: 'neutral' },
                { label: 'مدارس تمت تعبئة الطفايات بها', count: count(data.visits, (row) => refillStatus(row) === REFILLED), tone: 'good', filter: ['refill', REFILLED] },
                { label: 'مدارس لم تتم تعبئة الطفايات بها', count: count(data.visits, (row) => refillStatus(row) !== REFILLED), tone: 'warn', filter: ['refill', 'لم تتم التعبئة'] },
              ]}
              columns={[
                numberColumn('#', (row: FireVisitRow) => row.sequence),
                schoolColumn<FireVisitRow>(),
                numberColumn('CO2', (row: FireVisitRow) => row.co2),
                numberColumn('FM200', (row: FireVisitRow) => row.fm200),
                numberColumn('بودرة', (row: FireVisitRow) => row.powder),
                dateColumn('آخر فحص / تعبئة', (row: FireVisitRow) => row.checkedAt),
                dateColumn('نهاية الصلاحية', (row: FireVisitRow) => row.expiresAt),
                numberColumn('الأيام المتبقية', (row: FireVisitRow) => (row.expiresAt.value ? daysBetween(today, row.expiresAt.value) : null)),
                statusColumn('الحالة', (row: FireVisitRow) => expiryStatus(row.expiresAt.value, today)),
              ]}
              note="«تمت التعبئة»: المدارس المسجلة لها أعداد طفايات في الكشف، والمدارس بلا أعداد تاريخها لزيارة سابقة. يُصحَّح التاريخ المقلوب فقط إذا أعطى التصحيح صلاحية ستة أشهر، ويظهر معه التاريخ الأصلي."
            />
          )}
          {tab === 'boxes' && (
            <SafetySection
              key="boxes"
              name="صناديق-الحريق"
              rows={data.visits}
              facets={boxFacets}
              totals={{
                title: 'إجمالي صناديق الحريق',
                items: [
                  { label: 'تعمل', value: sum((row) => row.boxesWorking), tone: 'good' },
                  { label: 'لا تعمل', value: sum((row) => row.boxesFaulty), tone: 'bad' },
                ],
              }}
              cards={[
                { label: 'مدارس في الكشف', count: data.visits.length, tone: 'neutral' },
                { label: 'مدارس كل صناديقها تعمل', count: count(data.visits, (row) => boxesStatus(row) === 'كلها تعمل'), tone: 'good', filter: ['state', 'كلها تعمل'] },
                { label: 'مدارس بها صناديق لا تعمل', count: count(data.visits, (row) => boxesStatus(row) === 'يوجد معطل'), tone: 'bad', filter: ['state', 'يوجد معطل'] },
                { label: 'مدارس جاري العمل على صناديقها', count: count(data.visits, (row) => boxesStatus(row) === 'جاري العمل عليها'), tone: 'warn', filter: ['state', 'جاري العمل عليها'] },
              ]}
              columns={[
                numberColumn('#', (row: FireVisitRow) => row.sequence),
                schoolColumn<FireVisitRow>(),
                numberColumn('صناديق تعمل', (row: FireVisitRow) => row.boxesWorking),
                numberColumn('لا تعمل', (row: FireVisitRow) => row.boxesFaulty),
                statusColumn('الحالة', boxesStatus),
                dateColumn('آخر فحص', (row: FireVisitRow) => row.checkedAt),
              ]}
              note="بيانات الصناديق من كشف زيارة الطفايات."
            />
          )}
        </>
      )}
    </div>
  );
}

function SafetySection<Row extends { sequence: number; schoolName: string; ministryNo?: string }>({
  name, rows, facets, totals, cards, columns, note,
}: {
  name: string;
  rows: readonly Row[];
  facets: readonly Facet<Row>[];
  totals?: Totals;
  cards: readonly Card[];
  columns: readonly Column<Row>[];
  note: string;
}) {
  const { formatNumber } = useDisplayFormat();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ label: string; descending: boolean } | null>(null);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const activeFilters = Object.entries(filters);
  const filtered = rows.filter((row) => matchesSchoolSearch(row, search)
    && activeFilters.every(([key, value]) => facets.find((facet) => facet.key === key)?.read(row) === value));
  const sortColumn = sort && columns.find(({ label }) => label === sort.label);
  const sorted = sortColumn
    ? [...filtered].sort((left, right) => {
      const a = sortColumn.sort(left);
      const b = sortColumn.sort(right);
      if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
      const order = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ar', { numeric: true });
      return sort.descending ? -order : order;
    })
    : filtered;
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = sorted.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const totalsMax = Math.max(1, ...(totals?.items.map(({ value }) => value) ?? []));

  function toggleFilter(key: string, value: string) {
    setPage(1);
    setFilters((current) => {
      const next = { ...current };
      if (next[key] === value) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  function clearFilters() {
    setPage(1);
    setFilters({});
    setSearch('');
  }

  async function exportRows() {
    setExporting(true);
    setExportError('');
    try {
      await exportBrandedXlsx(`السلامة-من-الحريق-${name}-${riyadhToday()}.xlsx`, [{
        name: name.replaceAll('-', ' '),
        title: `السلامة من الحريق: ${name.replaceAll('-', ' ')}`,
        columns: columns.map(({ label }) => label),
        rows: sorted.map((row) => columns.map((column) => column.text(row))),
      }]);
    } catch (reason) {
      setExportError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => {
          const active = card.filter ? filters[card.filter[0]] === card.filter[1] : !activeFilters.length;
          return (
            <button
              key={card.label}
              type="button"
              aria-pressed={active}
              onClick={() => (card.filter ? toggleFilter(...card.filter) : clearFilters())}
              className={`card p-4 text-start ${active ? 'ring-2 ring-brand-700' : 'hover:bg-slate-50'}`}
            >
              <span className={`block text-3xl font-bold ${VALUE_TONES[card.tone]}`}>{formatNumber(card.count)}</span>
              <span className="mt-1 block text-sm text-slate-600">{card.label}</span>
            </button>
          );
        })}
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {facets.map((facet) => (
          <section key={facet.key} className="card p-4">
            <h3 className="mb-3 font-bold text-slate-900">{facet.title}</h3>
            <div className="grid gap-1">
              {countFacet(rows, facet.read).map(({ label, count, percent }) => {
                const active = filters[facet.key] === label;
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleFilter(facet.key, label)}
                    className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5.5rem] items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm ${active ? 'bg-brand-100' : 'hover:bg-slate-50'}`}
                  >
                    <span className="text-slate-800">{label}</span>
                    <span className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                      <span className={`block h-full rounded-full ${BAR_TONES[fireSafetyTone(label)]}`} style={{ width: `${(count / rows.length) * 100}%` }} />
                    </span>
                    <span className="whitespace-nowrap text-end text-slate-600">{formatNumber(count)} ({formatNumber(percent)}%)</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        {totals && (
          <section className="card p-4">
            <h3 className="mb-3 font-bold text-slate-900">{totals.title}</h3>
            <div className="grid gap-1">
              {totals.items.map(({ label, value, tone }) => (
                <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5.5rem] items-center gap-2 px-2 py-1.5 text-sm">
                  <span className="text-slate-800">{label}</span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-slate-100">
                    <span className={`block h-full rounded-full ${tone === 'neutral' ? 'bg-brand-600' : BAR_TONES[tone]}`} style={{ width: `${(value / totalsMax) * 100}%` }} />
                  </span>
                  <span className="text-end text-slate-600">{formatNumber(value)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      <section aria-label="تفاصيل المدارس" className="card space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="font-bold text-slate-900">تفاصيل المدارس</h3>
          <input
            type="search"
            aria-label="بحث باسم المدرسة"
            placeholder="ابحث باسم المدرسة"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm sm:max-w-xs"
          />
          <button type="button" onClick={clearFilters} disabled={!activeFilters.length && !search} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-40">
            مسح الفلاتر
          </button>
          <span className="text-sm text-slate-600">{formatNumber(filtered.length)} من {formatNumber(rows.length)}</span>
          <button
            type="button"
            onClick={() => void exportRows()}
            disabled={exporting || !sorted.length}
            className="ms-auto inline-flex items-center gap-2 rounded-lg bg-brand-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
          >
            <FileSpreadsheet size={16} aria-hidden="true" />
            {exporting ? 'جارٍ التصدير…' : `تصدير Excel (${formatNumber(sorted.length)})`}
          </button>
        </div>
        {exportError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{exportError}</p>}
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="ticket-table w-full text-sm">
            <thead className="bg-[#21366a] text-white">
              <tr>
                {columns.map(({ label }) => {
                  const active = sort?.label === label;
                  return (
                    <th key={label} scope="col" aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'} className="whitespace-nowrap px-3 py-3 text-right font-semibold">
                      <button type="button" onClick={() => setSort({ label, descending: active ? !sort.descending : false })} className="font-semibold">
                        {label}{active && (sort.descending ? ' ↓' : ' ↑')}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.sequence} className="border-t border-slate-100 align-top">
                  {columns.map((column) => (
                    <td key={column.label} className="px-3 py-3">{column.cell ? column.cell(row) : column.text(row)}</td>
                  ))}
                </tr>
              ))}
              {!pageRows.length && (
                <tr><td colSpan={columns.length} className="px-4 py-10 text-center text-slate-500">لا توجد مدارس مطابقة للفلاتر.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          label="تفاصيل المدارس"
          totalRows={sorted.length}
          pageSize={PAGE_SIZE}
          currentPage={currentPage}
          pageCount={pageCount}
          onPageChange={setPage}
          formatNumber={(value) => formatNumber(value)}
        />
        <p className="text-xs leading-6 text-slate-500">{note} اضغط على أي بطاقة أو شريط للتصفية، وعلى رأس العمود للترتيب.</p>
      </section>
    </div>
  );
}

function SyncPanel() {
  const queryClient = useQueryClient();
  const { formatNumber } = useDisplayFormat();
  const sources = useQuery({ queryKey: ['fire-safety-sources'], queryFn: loadFireSafetySources });
  const [values, setValues] = useState<FireSafetySources>({ systems_url: '', visits_url: '' });
  const [editing, setEditing] = useState(false);
  const saved = sources.data ?? null;
  useEffect(() => {
    if (saved) setValues(saved);
  }, [saved]);
  const sync = useMutation({
    mutationFn: () => syncFireSafety(values),
    onSuccess: async () => {
      setEditing(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['fire-safety-snapshot'] }),
        queryClient.invalidateQueries({ queryKey: ['fire-safety-sources'] }),
      ]);
    },
  });
  const showLinks = editing || (sources.isSuccess && !saved);
  const field = (key: keyof FireSafetySources, label: string) => (
    <label className="grid min-w-0 gap-1 text-sm font-semibold">
      {label}
      <input
        type="url"
        dir="ltr"
        value={values[key]}
        onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
        placeholder="https://docs.google.com/spreadsheets/d/…"
        className="w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal"
      />
    </label>
  );

  return (
    <section aria-label="المزامنة من Google Sheet" className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => sync.mutate()}
          disabled={sync.isPending || !values.systems_url.trim() || !values.visits_url.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          <RefreshCw size={16} aria-hidden="true" /> {sync.isPending ? 'جارٍ المزامنة…' : 'مزامنة الآن'}
        </button>
        {saved && (
          <button type="button" aria-expanded={editing} onClick={() => setEditing((current) => !current)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold">
            روابط الشيتين
          </button>
        )}
        <span className="text-sm text-slate-600">تُحفظ كل مزامنة كنسخة مستقلة، ولا يتغير الشيت.</span>
      </div>
      {showLinks && (
        <div className="grid gap-3 md:grid-cols-2">
          {field('systems_url', 'رابط تقرير الأمن والسلامة (الأنظمة)')}
          {field('visits_url', 'رابط كشف زيارة الطفايات والصناديق')}
        </div>
      )}
      {sources.error && <p role="alert" className="text-sm text-rose-800">تعذر تحميل روابط المصدر: {sources.error.message}</p>}
      {sync.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذرت المزامنة: {sync.error.message}</p>}
      {sync.data && (
        <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          اكتملت المزامنة: {formatNumber(sync.data.systems)} مدرسة في التقرير و{formatNumber(sync.data.visits)} في كشف الزيارة.
        </p>
      )}
    </section>
  );
}
