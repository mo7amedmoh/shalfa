import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Download, Printer, Settings, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import {
  buildPlanReportView,
  filterPlanReportActionRows,
  filterPlanReportRows,
  reportSupervisorForPlanRow,
  type ReportActionFilter,
  type ReportAxisFilter,
  type ReportPlanRow,
} from '../../domain/planReport';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { loadXlsx } from '../../lib/xlsx';
import { exportReportPdf } from '../../lib/reportPdf';
import { ReportPage } from '../../lib/reportKit';
import { excludeIneligibleSupervisor } from '../../domain/schoolSupervisors';
import { isSupervisorEligibleEmployee } from '../../domain/workforce';
import { loadCurrentSchoolSupervisors, loadSheetSupervisorFallback } from '../../lib/schoolSupervisors';
import { getPlanSectionDisplayName, isPlanTypeSectionActive, planSectionStatusKey, type PlanSection } from '../../domain/planSections';
import { usePlanSections } from '../../lib/usePlanSections';
import { useReportData } from './reportData';
import { defaultReportLayout, getReportLayout, normalizeReportLayout, reportSections, type ReportLayoutItem } from './reportSections';

const planHeaderSchema = z.object({ id: z.string().uuid(), plan_type: z.enum(['maintenance', 'cleaning', 'elevators', 'security_safety']), month: z.string(), late_by_planned_date: z.boolean() });
const reportRowSchema = z.object({
  id: z.string().uuid(), plan_id: z.string().uuid(), school_id: z.string().uuid(), planned_date: z.string(), updated_at: z.string().nullable().optional(), visited: z.boolean(), visited_date: z.string().nullable(), report_done: z.boolean(), report_done_date: z.string().nullable(),
  engineer_id: z.string().uuid().nullable(), engineer_name: z.string().nullable(), supervisor_id: z.string().uuid().nullable(), supervisor_name: z.string().nullable(), contractor_name: z.string().nullable(),
  school: z.object({
    name: z.string(),
    ministry_no: z.string(),
    neighbourhood: z.string().nullable(),
    source_fields: z.record(z.string(), z.unknown()),
  }).nullable(),
});
const employeeSchema = z.object({
  id: z.string().uuid(),
  full_name: z.string(),
  category: z.string(),
  job_title: z.string().nullable(),
});
const gatekeeperNameSchema = z.object({ full_name: z.string() });
const cleanerSchema = z.object({ school_id: z.string().uuid() });
type LoadedReport = { current: ReportPlanRow[]; previous: ReportPlanRow[] };
const axes = ['maintenance', 'cleaning', 'elevators', 'security_safety'] as const;
const EMPTY_ROWS: ReportPlanRow[] = [];
const EMPTY_SECTIONS: PlanSection[] = [];

function monthNow() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`; }
function todayLocal() { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function previousMonth(month: string) { const date = new Date(`${month}-01T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() - 1); return date.toISOString().slice(0, 7); }
function initialReportMonth(value: string | null): string {
  if (!value || !/^\d{4}-\d{2}$/.test(value)) return monthNow();
  const parsed = new Date(`${value}-01T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 7) === value ? value : monthNow();
}
function initialReportAxis(value: string | null): ReportAxisFilter {
  return value === 'maintenance' || value === 'cleaning' || value === 'elevators' || value === 'security_safety'
    ? value
    : 'all';
}
function reportActionFilter(value: string | null): ReportActionFilter {
  return value === 'late-visits' || value === 'visit-no-report' || value === 'below-expected' ? value : null;
}

async function fetchMonthRows(month: string, sections: readonly PlanSection[]): Promise<ReportPlanRow[]> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const { data: plansData, error: plansError } = await supabase.from('monthly_plans').select(APP_SCHEMA_SELECT.monthlyReportPlanHeaders).eq('month', `${month}-01`).eq('is_active', true);
  if (plansError) throw plansError;
  const plans = z.array(planHeaderSchema).parse(plansData)
    .filter((plan) => isPlanTypeSectionActive('monthly', plan.plan_type, sections));
  if (!plans.length) return [];
  const rawRows = await fetchAllPages((from, to) => supabase!.from('monthly_plan_rows')
    .select(APP_SCHEMA_SELECT.monthlyReportPlanRows)
    .in('plan_id', plans.map((plan) => plan.id))
    .order('planned_date')
    .order('id')
    .range(from, to));
  const rows = z.array(reportRowSchema).parse(rawRows);
  const schoolIds = [...new Set(rows.map((row) => row.school_id))];
  const [cleaners, currentSupervisors, useSheetFallback, gatekeeperRows] = await Promise.all([
    schoolIds.length ? supabase.from('cleaner_assignments').select(APP_SCHEMA_SELECT.cleanerAssignmentSchool).in('school_id', schoolIds) : Promise.resolve({ data: [], error: null }),
    loadCurrentSchoolSupervisors(schoolIds),
    loadSheetSupervisorFallback(),
    fetchAllPages((from, to) => supabase!.from('gatekeepers').select('full_name').order('id').range(from, to)),
  ]);
  if (cleaners.error) throw cleaners.error;
  const ids = [...new Set([
    ...rows.flatMap((row) => [row.engineer_id, row.supervisor_id].filter((id): id is string => Boolean(id))),
    ...currentSupervisors.flatMap((assignment) => [
      assignment.maintenance_supervisor_id,
      assignment.cleaning_supervisor_id,
    ].filter((id): id is string => Boolean(id))),
  ])];
  const employees = ids.length
    ? await supabase.from('employees').select('id,full_name,category,job_title').in('id', ids)
    : { data: [], error: null };
  if (employees.error) throw employees.error;
  const parsedEmployees = z.array(employeeSchema).parse(employees.data);
  const employeeById = new Map(parsedEmployees.map((employee) => [employee.id, employee]));
  const names = new Map(parsedEmployees.map((employee) => [employee.id, employee.full_name]));
  const excludedSupervisorNames = [
    ...z.array(gatekeeperNameSchema).parse(gatekeeperRows).map(({ full_name }) => full_name),
    ...parsedEmployees
      .filter((employee) => !isSupervisorEligibleEmployee({
        category: employee.category,
        jobTitle: employee.job_title,
      }))
      .map(({ full_name }) => full_name),
  ];
  const supervisorsBySchool = new Map(currentSupervisors.map((assignment) => [assignment.school_id, assignment]));
  const cleanerIds = new Set(z.array(cleanerSchema).parse(cleaners.data).map((row) => row.school_id));
  return rows.map((row) => {
    const plan = plans.find((item) => item.id === row.plan_id)!;
    const resolvedSupervisor = reportSupervisorForPlanRow({
      planType: plan.plan_type,
      supervisorId: row.supervisor_id,
      supervisorName: row.supervisor_id ? names.get(row.supervisor_id) ?? row.supervisor_name : row.supervisor_name,
      currentSupervisor: supervisorsBySchool.get(row.school_id),
      schoolSourceFields: row.school?.source_fields,
      useSheetFallback,
    });
    const supervisor = excludeIneligibleSupervisor(resolvedSupervisor, {
      employeeById,
      excludedSupervisorNames,
    });
    return {
      id: row.id, planId: row.plan_id, lateByPlannedDate: plan.late_by_planned_date, month, planType: plan.plan_type, plannedDate: row.planned_date, visited: row.visited, visitedDate: row.visited_date, reportDone: row.report_done, reportCompletedDate: row.report_done_date, updatedAt: row.updated_at ?? null,
      engineerId: row.engineer_id, engineerName: row.engineer_id ? names.get(row.engineer_id) ?? row.engineer_name : row.engineer_name, supervisorId: supervisor.supervisorId, supervisorName: supervisor.supervisorName, contractorName: row.contractor_name,
      schoolId: row.school_id, schoolName: row.school?.name ?? 'مدرسة غير معروفة', ministryNumber: row.school?.ministry_no ?? '', neighbourhood: row.school?.neighbourhood ?? 'غير محدد', hasCleaner: cleanerIds.has(row.school_id),
    };
  });
}
async function loadReport(month: string, sections: readonly PlanSection[]): Promise<LoadedReport> {
  const [current, previous] = await Promise.all([
    fetchMonthRows(month, sections),
    fetchMonthRows(previousMonth(month), sections),
  ]);
  return { current, previous };
}
async function exportWorkbook(view: ReturnType<typeof buildPlanReportView>) {
  const XLSX = await loadXlsx();
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['المؤشر', 'القيمة'], ...view.cards.map((card) => [card.label, card.value])]), 'ملخص');
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['الخدمة', 'المخطط', 'تمت الزيارة', 'تم الرفع'], ...view.axes.map((axis) => [axis.label, axis.planned, axis.visited, axis.reportsDone])]), 'الخدمات');
  XLSX.writeFile(book, 'تقرير-الخطة-الشهرية.xlsx');
}

export function MonthlyReportPage({ fixture }: { fixture?: LoadedReport } = {}) {
  const { formatNumber } = useDisplayFormat();
  const planSections = usePlanSections();
  const sections = planSections.data ?? EMPTY_SECTIONS;
  const sectionStatus = planSectionStatusKey(sections);
  const axisOptions: Array<{ value: ReportAxisFilter; label: string }> = [
    { value: 'all', label: 'جميع الخدمات' },
    ...axes.filter((value) => isPlanTypeSectionActive('monthly', value, sections))
      .map((value) => ({ value, label: getPlanSectionDisplayName(value, sections) })),
  ];
  const [searchParams] = useSearchParams();
  const [month, setMonth] = useState(() => initialReportMonth(searchParams.get('month')));
  const [asOf, setAsOf] = useState(todayLocal);
  const [axis, setAxis] = useState<ReportAxisFilter>(() => initialReportAxis(searchParams.get('service')));
  const [engineerId, setEngineerId] = useState('');
  const [supervisorId, setSupervisorId] = useState(() => searchParams.get('supervisor') ?? '');
  const [neighbourhood, setNeighbourhood] = useState('');
  const actionFilter = reportActionFilter(searchParams.get('action'));
  const reportElementRef = useRef<HTMLDivElement>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [layout, setLayout] = useState<ReportLayoutItem[]>([...defaultReportLayout]);
  const [draftLayout, setDraftLayout] = useState<ReportLayoutItem[]>([...defaultReportLayout]);
  const [customizing, setCustomizing] = useState(false);
  const effectiveAxis = axis !== 'all' && !isPlanTypeSectionActive('monthly', axis, sections) ? 'all' : axis;
  const report = useQuery({
    queryKey: ['monthly-report', month, Boolean(fixture), sectionStatus],
    queryFn: () => {
      if (planSections.error && !fixture) throw planSections.error;
      return fixture ?? loadReport(month, sections);
    },
    enabled: Boolean(fixture) || !planSections.isLoading,
  });
  const rows = report.data?.current ?? EMPTY_ROWS;
  const visibleRows = useMemo(
    () => rows.filter((row) => isPlanTypeSectionActive('monthly', row.planType, sections)),
    [rows, sections],
  );
  const filtered = useMemo(() => filterPlanReportActionRows(
    filterPlanReportRows(visibleRows, { month, axis: effectiveAxis, engineerId, supervisorId, neighbourhood }),
    actionFilter,
    asOf,
  ), [visibleRows, month, effectiveAxis, engineerId, supervisorId, neighbourhood, actionFilter, asOf]);
  const previous = useMemo(() => actionFilter
    ? []
    : filterPlanReportRows((report.data?.previous ?? []).filter((row) => isPlanTypeSectionActive('monthly', row.planType, sections)), { month: previousMonth(month), axis: effectiveAxis, engineerId, supervisorId, neighbourhood }),
  [report.data, month, effectiveAxis, engineerId, supervisorId, neighbourhood, actionFilter, sections]);
  const view = useMemo(() => {
    const reportView = buildPlanReportView(filtered, month, asOf, previous);
    return {
      ...reportView,
      axes: reportView.axes.map((item) => ({ ...item, label: getPlanSectionDisplayName(item.axis, sections) })),
      lateItems: reportView.lateItems.map((item) => ({ ...item, axis: getPlanSectionDisplayName(item.planType, sections) })),
    };
  }, [filtered, month, asOf, previous, sections]);
  const data = useReportData(view, filtered, month, asOf, formatNumber, sections);
  useEffect(() => {
    let active = true;
    void supabase?.auth.getUser().then(async ({ data: auth }) => {
      if (!auth.user) return;
      const { data: profile } = await supabase!.from('profiles').select('prefs').eq('id', auth.user.id).maybeSingle();
      const next = normalizeReportLayout((profile?.prefs as { report_layout?: unknown } | null)?.report_layout);
      if (active) { setLayout(next); setDraftLayout(next); }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const element = reportElementRef.current;
    if (!element) return;
    const height = element.scrollHeight;
    const pageHeightPx = ((297 - 16) / 25.4) * 96;
    const pageWidthPx = ((210 - 16) / 25.4) * 96;
    const scale = Math.min(1, pageHeightPx / Math.max(height, 1), pageWidthPx / 1100);
    element.style.setProperty('--report-print-scale', String(scale));
    element.style.setProperty('--report-print-height', `${height}px`);
  }, [data]);
  const engineers = uniqueOptions(visibleRows, 'engineerId', 'engineerName');
  const supervisors = uniqueOptions(visibleRows.filter((row) => row.planType === 'maintenance'), 'supervisorId', 'supervisorName');
  const neighbourhoods = [...new Set(visibleRows.map((row) => row.neighbourhood))].sort((a, b) => a.localeCompare(b, 'ar'));
  return <div className="monthly-report-print report-shell min-w-0" dir="rtl">
    <FilterBar {...{ month, setMonth, asOf, setAsOf, axis: effectiveAxis, setAxis, axisOptions, engineerId, setEngineerId, supervisorId, setSupervisorId, neighbourhood, setNeighbourhood, engineers, supervisors, neighbourhoods }} onExcel={() => void exportWorkbook(view)} onPrint={() => window.print()} onCustomize={() => { setDraftLayout(layout); setCustomizing(true); }} onPdf={() => {
      if (!reportElementRef.current || isExporting) return;
      setIsExporting(true);
      setPdfError('');
      void exportReportPdf(reportElementRef.current, `تقرير-متابعة-الخطة-${month.slice(0, 4)}-${month.slice(5, 7)}.pdf`, undefined, {
        singleLongPage: true,
        sideBySideSectionGroups: [['supervisors', 'cleaning-supervisors']],
      })
        .catch((error: unknown) => setPdfError(error instanceof Error ? error.message : 'تعذر تصدير التقرير إلى PDF.'))
        .finally(() => setIsExporting(false));
    }} isExporting={isExporting} />
    {pdfError && <p role="status" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{pdfError}</p>}
    {actionFilter && <div role="status" className="card flex flex-wrap items-center justify-between gap-2 p-3 text-sm text-brand-900">
      <span>
        {actionFilter === 'late-visits'
          ? 'قائمة الزيارات التي فاتها موعدها'
          : actionFilter === 'below-expected'
            ? 'الزيارات غير المنجزة ضمن العجز عن المتوقع'
            : 'قائمة الزيارات المنفذة دون تقرير'} · {filtered.length}
      </span>
      <Link to={`/plans/report?month=${month}&service=${axis}`} className="font-bold underline">إزالة تصفية الإجراء</Link>
    </div>}
    {report.error && <StateBox tone="error">تعذر تحميل التقرير: {report.error.message}</StateBox>}
    {report.isLoading && <StateBox>جارٍ تحميل التقرير…</StateBox>}
    {!report.isLoading && !report.error && !rows.length && <StateBox>لا توجد خطط شهرية مسجلة لهذا الشهر.</StateBox>}
    {!report.isLoading && !report.error && rows.length > 0 && <ReportPage ref={reportElementRef}>{getReportLayout(layout).map(({ id, component: Section }) => <div key={id} data-section-id={id} className="report-section-wrapper"><Section {...data} /></div>)}</ReportPage>}
    {customizing && <ReportCustomization layout={draftLayout} setLayout={setDraftLayout} onClose={() => setCustomizing(false)} onSave={async () => {
      const user = (await supabase?.auth.getUser())?.data.user;
      if (user && supabase) {
        const { data: profile } = await supabase.from('profiles').select('prefs').eq('id', user.id).maybeSingle();
        const prefs = (profile?.prefs && typeof profile.prefs === 'object') ? profile.prefs : {};
        const { error: saveError } = await supabase.from('profiles').update({ prefs: { ...prefs, report_layout: draftLayout } }).eq('id', user.id);
        if (saveError) throw saveError;
      }
      setLayout(draftLayout); setCustomizing(false);
    }} />}
  </div>;
}

function uniqueOptions(rows: ReportPlanRow[], idKey: 'engineerId' | 'supervisorId', nameKey: 'engineerName' | 'supervisorName') {
  return [...new Map(rows.filter((row) => row[idKey] || (idKey === 'supervisorId' && row[nameKey]))
    .map((row) => {
      const id = row[idKey] ?? `name:${row[nameKey] ?? ''}`;
      return [id, { id, name: row[nameKey] ?? 'غير محدد' }] as const;
    })).values()].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}
function FilterBar(p: { month: string; setMonth: (value: string) => void; asOf: string; setAsOf: (value: string) => void; axis: ReportAxisFilter; setAxis: (value: ReportAxisFilter) => void; axisOptions: Array<{ value: ReportAxisFilter; label: string }>; engineerId: string; setEngineerId: (value: string) => void; supervisorId: string; setSupervisorId: (value: string) => void; neighbourhood: string; setNeighbourhood: (value: string) => void; engineers: { id: string; name: string }[]; supervisors: { id: string; name: string }[]; neighbourhoods: string[]; onExcel: () => void; onPrint: () => void; onCustomize: () => void; onPdf: () => void; isExporting: boolean }) {
  return <section className="no-print report-filter-bar"><label>الشهر<input type="month" value={p.month} onChange={(event) => p.setMonth(event.target.value)} /></label><label>كما في<input type="date" value={p.asOf} onChange={(event) => p.setAsOf(event.target.value)} /></label><Select label="الخدمة" value={p.axis} options={p.axisOptions} onChange={(value) => p.setAxis(value as ReportAxisFilter)} /><Select label="المهندس" value={p.engineerId} options={p.engineers.map((item) => ({ value: item.id, label: item.name }))} onChange={p.setEngineerId} empty="كل المهندسين" /><Select label="المشرف" value={p.supervisorId} options={p.supervisors.map((item) => ({ value: item.id, label: item.name }))} onChange={p.setSupervisorId} empty="كل المشرفين" /><Select label="الحي" value={p.neighbourhood} options={p.neighbourhoods.map((item) => ({ value: item, label: item }))} onChange={p.setNeighbourhood} empty="كل الأحياء" /><div className="filter-actions"><button type="button" onClick={p.onCustomize}><Settings size={15} /> تخصيص التقرير</button><button type="button" onClick={p.onExcel}><Download size={15} /> Excel</button><button type="button" className="primary" disabled={p.isExporting} onClick={p.onPdf}><Download size={15} /> {p.isExporting ? 'جارٍ التصدير…' : 'تصدير PDF'}</button><button type="button" onClick={p.onPrint}><Printer size={15} /> طباعة</button></div></section>;
}
function Select({ label, value, options, onChange, empty }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; empty?: string }) { return <label>{label}<select value={value} onChange={(event) => onChange(event.target.value)}>{empty && <option value="">{empty}</option>}{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>; }
function ReportCustomization({ layout, setLayout, onClose, onSave }: { layout: ReportLayoutItem[]; setLayout: (value: ReportLayoutItem[]) => void; onClose: () => void; onSave: () => Promise<void> }) {
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= layout.length) return;
    const next = [...layout]; [next[index], next[target]] = [next[target], next[index]]; setLayout(next);
  };
  return <div className="fixed inset-0 z-50 bg-slate-900/30" role="dialog" aria-label="تخصيص التقرير"><aside className="ms-auto flex h-full w-full max-w-md flex-col bg-white p-5 shadow-xl" dir="rtl">
    <header className="flex items-center justify-between border-b pb-4"><h2 className="text-lg font-bold">تخصيص التقرير</h2><button type="button" onClick={onClose} aria-label="إغلاق"><X /></button></header>
    <div className="grid gap-3 overflow-y-auto py-5">{layout.map((item, index) => {
      const section = reportSections.find((candidate) => candidate.id === item.id);
      return <div key={item.id} className="flex items-center gap-2 rounded-lg border p-3"><input type="checkbox" checked={item.visible} onChange={(event) => setLayout(layout.map((entry) => entry.id === item.id ? { ...entry, visible: event.target.checked } : entry))} /><span className="flex-1 font-semibold">{section?.title}</span><button type="button" onClick={() => move(index, -1)} aria-label="تحريك لأعلى"><ChevronUp size={17} /></button><button type="button" onClick={() => move(index, 1)} aria-label="تحريك لأسفل"><ChevronDown size={17} /></button></div>;
    })}</div>
    <div className="mt-auto flex gap-2 border-t pt-4"><button type="button" className="primary flex-1 rounded-lg bg-brand-700 px-4 py-2 font-bold text-white" onClick={() => void onSave()}>حفظ</button><button type="button" className="rounded-lg border px-4 py-2" onClick={() => setLayout([...defaultReportLayout])}>إعادة الافتراضي</button></div>
  </aside></div>;
}
function StateBox({ children, tone = 'neutral' }: { children: ReactNode; tone?: string }) { return <div className={`state-box ${tone}`}>{children}</div>; }
