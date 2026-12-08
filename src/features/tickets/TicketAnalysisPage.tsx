import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Download, FileSpreadsheet, Settings, X } from 'lucide-react';
import { z } from 'zod';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import {
  BarRow,
  ReportHeader,
  ReportCard,
  ReportMetricGrid,
  ReportPage,
  ReportPercentDonut,
  ScorePill,
  ReportTable,
} from '../../lib/reportKit';
import {
  analyzeTickets,
  attachSchoolSupervisors,
  buildTicketSlaTrend,
  countTicketDataWarnings,
  deduplicateTicketRecords,
  filterTicketRecordsByCreatedMonth,
  normalizeTicketSchoolNumber,
  normalizeTicketText,
  parseTicketRows,
  type TicketAnalysis,
  type TicketDataWarnings,
  type TicketRecord,
  type TicketSlaTrendPoint,
  type TicketSchoolSupervisorSource,
} from '../../domain/ticketAnalysis';
import { resolveTicketLayerCategory, type TicketLayerCategoryMapping } from '../../domain/ticketLayerClassification';
import { resolveTicketResponsible, TICKET_RESPONSIBLE_LABELS } from '../../domain/ticketResponsibility';
import { ticketCategoryRowSchema } from '../../domain/ticketDatabaseSchema';
import { ticketKpiSnapshotFromAnalysis } from '../../domain/ticketKpiSnapshot';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { schoolPersonDefault } from '../../domain/imports';
import { exportReportPdf } from '../../lib/reportPdf';
import { formatReportDate, formatReportMonth } from '../../lib/reportKit/format';
import { loadCurrentSchoolSupervisors, loadSheetSupervisorFallback } from '../../lib/schoolSupervisors';
import { readTicketSpreadsheetRows } from './ticketSpreadsheet';
import {
  defaultTicketReportLayout,
  getTicketReportLayout,
  normalizeTicketReportLayout,
  ticketReportSections,
  type TicketReportLayoutItem,
  type TicketReportSectionId,
} from './ticketReportLayout';
import { checkTicketPriority, loadTicketPriorityRules, type TicketPriorityCheck } from '../../domain/ticketPriorityRules';
import { getTicketComplianceTone } from '../../domain/ticketCompliance';

interface TicketReportData {
  analyzedAt: Date;
  analysis: TicketAnalysis;
  supervisorGroups: {
    maintenance: TicketAnalysis['supervisors'];
    cleaning: TicketAnalysis['supervisors'];
    other: TicketAnalysis['supervisors'];
  };
  warnings: TicketDataWarnings;
  priorityAudit: Array<{
    id: string;
    description: string;
    priority: string;
    schoolName: string;
    check: Exclude<TicketPriorityCheck, null>;
  }>;
  slaTrend: TicketSlaTrendPoint[];
  currentMonth: string;
  filesCount: number;
  unmatchedSupervisorTickets: number;
  supervisorLookupUnavailable: boolean;
}

const schoolSupervisorSchema = z.object({
  id: z.string().uuid(),
  ministry_number: z.string(),
  ministry_key: z.string().nullable(),
  neighbourhood: z.string().nullable(),
  source_fields: z.record(z.string(), z.unknown()).nullable(),
  building_type: z.string().nullable(),
});
const manualResolvedTicketSchema = z.object({ case_id: z.string() });
type TicketReportCategory = z.infer<typeof ticketCategoryRowSchema>;
const ticketLayerResponsibilitySchema = z.object({
  kind: z.enum(['layer2', 'layer3']),
  raw_key: z.string(),
  category_id: z.string().nullable(),
  override_category_id: z.string().nullable(),
  responsibility_override: z.enum(['maintenance', 'cleaning', 'contractor_elevators', 'contractor_safety']).nullable(),
});

async function loadTicketResponsibilitySettings(): Promise<{
  categories: TicketReportCategory[];
  layerMappings: TicketLayerCategoryMapping[];
}> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const client = supabase;
  const [categoryRows, layerRows] = await Promise.all([
    fetchAllPages<unknown>((from, to) => client.from('ticket_categories')
      .select(APP_SCHEMA_SELECT.ticketCategories)
      .order('sort_order').order('id').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_layer_map')
      .select('kind,raw_key,category_id,override_category_id,responsibility_override')
      .order('kind').order('raw_key').range(from, to)),
  ]);
  return {
    categories: z.array(ticketCategoryRowSchema).parse(categoryRows),
    layerMappings: z.array(ticketLayerResponsibilitySchema).parse(layerRows),
  };
}

async function loadSchoolSupervisorSources(): Promise<{ schools: TicketSchoolSupervisorSource[]; useSheetFallback: boolean }> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const schoolRows: z.infer<typeof schoolSupervisorSchema>[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('schools')
      .select(APP_SCHEMA_SELECT.schoolsTicketSupervisors)
      .order('ministry_no')
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = z.array(schoolSupervisorSchema).parse(data);
    schoolRows.push(...page);
    if (page.length < pageSize) break;
  }
  const [currentSupervisors, useSheetFallback] = await Promise.all([
    loadCurrentSchoolSupervisors(schoolRows.map((school) => school.id)),
    loadSheetSupervisorFallback(),
  ]);
  const assignments = new Map(currentSupervisors.map((assignment) => [assignment.school_id, assignment]));
  return {
    schools: schoolRows.map((school) => ({
      id: school.id,
      ministryNumber: school.ministry_number,
      ministryKey: school.ministry_key,
      neighbourhood: school.neighbourhood,
      sourceFields: school.source_fields,
      buildingType: school.building_type,
      currentSupervisor: assignments.get(school.id) ?? null,
    })),
    useSheetFallback,
  };
}

async function parseSpreadsheet(file: File) {
  return parseTicketRows(await readTicketSpreadsheetRows(file));
}

async function loadManualResolvedTicketIds(caseIds: readonly string[]): Promise<Set<string>> {
  const uniqueIds = [...new Set(caseIds)];
  if (!uniqueIds.length) return new Set();
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');

  const manuallyResolvedIds = new Set<string>();
  const batchSize = 250;
  for (let offset = 0; offset < uniqueIds.length; offset += batchSize) {
    const batch = uniqueIds.slice(offset, offset + batchSize);
    const { data, error } = await supabase.from('tickets')
      .select('case_id')
      .eq('manual_resolved', true)
      .in('case_id', batch);
    if (error) throw error;
    z.array(manualResolvedTicketSchema).parse(data)
      .forEach(({ case_id }) => manuallyResolvedIds.add(case_id));
  }
  return manuallyResolvedIds;
}

function currentUtcMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function buildSupervisorGroups(
  tickets: readonly TicketRecord[],
  schoolSources: readonly TicketSchoolSupervisorSource[],
  categories: readonly TicketReportCategory[],
  layerMappings: readonly TicketLayerCategoryMapping[],
  manuallyExcludedIds: ReadonlySet<string>,
  useSheetFallback: boolean,
): TicketReportData['supervisorGroups'] {
  const maintenancePrefix = 'صيانة: ';
  const cleaningPrefix = 'نظافة: ';
  const schoolByNumber = new Map<string, TicketSchoolSupervisorSource>();
  const ambiguousNumbers = new Set<string>();
  for (const school of schoolSources) {
    for (const rawNumber of [school.ministryNumber, school.ministryKey]) {
      const number = normalizeTicketSchoolNumber(rawNumber);
      if (!number || ambiguousNumbers.has(number)) continue;
      const existing = schoolByNumber.get(number);
      if (existing && existing.id !== school.id) {
        schoolByNumber.delete(number);
        ambiguousNumbers.add(number);
      } else {
        schoolByNumber.set(number, school);
      }
    }
  }

  const currentSupervisors = schoolSources.flatMap((school) => (
    school.currentSupervisor ? [school.currentSupervisor] : []
  ));
  const classifiedTickets = tickets.map((ticket) => {
    const category = resolveTicketLayerCategory({
      layer2_key: ticket.categoryGroupRaw || null,
      layer3_key: ticket.categoryRaw || null,
    }, layerMappings, categories);
    const schoolId = schoolByNumber.get(normalizeTicketSchoolNumber(ticket.schoolNumber))?.id ?? null;
    const sheetSupervisor = ticket.supervisor.trim();
    const hasSheetSupervisor = sheetSupervisor
      && !['غير مسند', 'غير محدد', 'غير معين', 'بدون مشرف'].includes(normalizeTicketText(sheetSupervisor));
    const responsible = resolveTicketResponsible({
      id: ticket.id,
      category_key: category.categoryKey,
      responsibility_override: category.responsibilityOverride,
      school_id: schoolId,
      fallbackSupervisor: hasSheetSupervisor ? sheetSupervisor : null,
    }, categories, currentSupervisors);
    const supervisor = responsible.responsibility === 'maintenance' && responsible.assignee
      ? `${maintenancePrefix}${responsible.assignee}`
      : responsible.responsibility === 'cleaning' && responsible.assignee
        ? `${cleaningPrefix}${responsible.assignee}`
        : responsible.responsible;
    return { ticket: { ...ticket, supervisor }, schoolId, supervisor, responsibility: responsible.responsibility };
  });

  const contractorSchoolIds = new Map<'contractor_safety' | 'contractor_elevators', Set<string>>([
    ['contractor_safety', new Set()],
    ['contractor_elevators', new Set()],
  ]);
  const unassignedSchoolIds = new Set<string>();
  for (const { schoolId, supervisor, responsibility } of classifiedTickets) {
    if (!schoolId) continue;
    if (responsibility === 'contractor_safety' || responsibility === 'contractor_elevators') {
      contractorSchoolIds.get(responsibility)!.add(schoolId);
    }
    if (supervisor === 'غير مسند') unassignedSchoolIds.add(schoolId);
  }

  const eligibleSchools = schoolSources.map((school) => {
    const sourceFields = {
      ...(school.sourceFields ?? {}),
      'نوع المبنى': school.buildingType ?? school.sourceFields?.['نوع المبنى'] ?? null,
    };
    const maintenanceName = schoolPersonDefault(
      { source_fields: sourceFields },
      'supervisor',
      'maintenance',
      school.currentSupervisor,
      useSheetFallback,
    );
    const cleaningName = schoolPersonDefault(
      { source_fields: sourceFields },
      'supervisor',
      'cleaning',
      school.currentSupervisor,
      useSheetFallback,
    );
    const supervisorNames = [
      maintenanceName ? `${maintenancePrefix}${maintenanceName}` : '',
      cleaningName ? `${cleaningPrefix}${cleaningName}` : '',
      ...(school.id && contractorSchoolIds.get('contractor_safety')?.has(school.id)
        ? [TICKET_RESPONSIBLE_LABELS.contractor_safety]
        : []),
      ...(school.id && contractorSchoolIds.get('contractor_elevators')?.has(school.id)
        ? [TICKET_RESPONSIBLE_LABELS.contractor_elevators]
        : []),
      ...(school.id && unassignedSchoolIds.has(school.id) ? ['غير مسند'] : []),
    ].filter(Boolean);
    return { id: school.id ?? '', sourceFields, supervisorNames };
  });
  const analysis = analyzeTickets(
    classifiedTickets.map(({ ticket }) => ticket),
    true,
    manuallyExcludedIds,
    eligibleSchools,
  );
  const maintenance = analysis.supervisors
    .filter(({ kind, name }) => kind === 'supervisor' && name.startsWith(maintenancePrefix))
    .map((row) => ({ ...row, name: row.name.slice(maintenancePrefix.length) }));
  const cleaning = analysis.supervisors
    .filter(({ kind, name }) => kind === 'supervisor' && name.startsWith(cleaningPrefix))
    .map((row) => ({ ...row, name: row.name.slice(cleaningPrefix.length) }));
  const other = analysis.supervisors.filter(({ kind }) => kind !== 'supervisor');
  return { maintenance, cleaning, other };
}

async function analyzeSpreadsheets(
  files: readonly File[],
  schoolSources: readonly TicketSchoolSupervisorSource[],
  categories: readonly TicketReportCategory[],
  layerMappings: readonly TicketLayerCategoryMapping[],
  supervisorLookupUnavailable: boolean,
  useSheetFallback: boolean,
): Promise<TicketReportData> {
  if (!files.length) throw new Error('اختر ملفًا واحدًا على الأقل.');
  if (!categories.length) throw new Error('لا توجد إعدادات لمسؤوليات فئات البلاغات في قاعدة البيانات.');
  const parsedFiles = await Promise.all(files.map(async (file) => {
    try {
      return await parseSpreadsheet(file);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'تعذر تحليل الملف.';
      throw new Error(`${file.name}: ${message}`);
    }
  }));
  const allTickets = deduplicateTicketRecords(parsedFiles.flatMap(({ tickets }) => tickets));
  const tickets = attachSchoolSupervisors(allTickets, schoolSources, useSheetFallback);
  const currentMonth = currentUtcMonth();
  const currentTickets = filterTicketRecordsByCreatedMonth(tickets, currentMonth);
  const eligibleSchools = schoolSources.map((school) => {
    const sourceFields = {
      ...(school.sourceFields ?? {}),
      'نوع المبنى': school.buildingType ?? school.sourceFields?.['نوع المبنى'] ?? null,
    };
    const supervisorName = schoolPersonDefault(
      { source_fields: sourceFields },
      'supervisor',
      'maintenance',
      school.currentSupervisor,
      useSheetFallback,
    );
    return {
      id: school.id ?? '',
      sourceFields,
      supervisorNames: [supervisorName],
    };
  });
  const [priorityRules, manuallyExcludedIds] = await Promise.all([
    loadTicketPriorityRules(),
    loadManualResolvedTicketIds(currentTickets.map((ticket) => ticket.id)),
  ]);
  const supervisorGroups = buildSupervisorGroups(
    currentTickets,
    schoolSources,
    categories,
    layerMappings,
    manuallyExcludedIds,
    useSheetFallback,
  );
  const unmatchedSupervisorTickets = supervisorGroups.other
    .filter(({ kind }) => kind === 'unassigned')
    .reduce((sum, supervisor) => sum + supervisor.total, 0);
  return {
    analyzedAt: new Date(),
    supervisorGroups,
    analysis: analyzeTickets(
      currentTickets,
      currentTickets.some((ticket) => Boolean(ticket.supervisor)),
      manuallyExcludedIds,
      eligibleSchools,
    ),
    warnings: countTicketDataWarnings(currentTickets),
    slaTrend: buildTicketSlaTrend(tickets, currentMonth),
    priorityAudit: currentTickets.flatMap((ticket) => {
      const check = checkTicketPriority(ticket.description, ticket.priority, priorityRules);
      return check ? [{
        id: ticket.id,
        description: ticket.description,
        priority: ticket.priority,
        schoolName: ticket.schoolName,
        check,
      }] : [];
    }),
    currentMonth,
    filesCount: files.length,
    unmatchedSupervisorTickets,
    supervisorLookupUnavailable,
  };
}

export function TicketAnalysisPage() {
  const { formatDate, formatNumber } = useDisplayFormat();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const reportElement = useRef<HTMLDivElement>(null);
  const schoolSourcesQuery = useQuery({
    queryKey: ['ticket-analysis-school-supervisors'],
    queryFn: loadSchoolSupervisorSources,
    staleTime: 5 * 60 * 1000,
  });
  const responsibilitySettingsQuery = useQuery({
    queryKey: ['ticket-analysis-responsibility-settings'],
    queryFn: loadTicketResponsibilitySettings,
    staleTime: 5 * 60 * 1000,
  });
  const [report, setReport] = useState<TicketReportData | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [layout, setLayout] = useState<TicketReportLayoutItem[]>([...defaultTicketReportLayout]);
  const [draftLayout, setDraftLayout] = useState<TicketReportLayoutItem[]>([...defaultTicketReportLayout]);
  const [customizing, setCustomizing] = useState(false);
  const [isSavingLayout, setIsSavingLayout] = useState(false);
  const [error, setError] = useState('');
  const [snapshotMessage, setSnapshotMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [pdfError, setPdfError] = useState('');
  const [layoutError, setLayoutError] = useState('');

  useEffect(() => {
    let active = true;
    async function loadLayout() {
      if (!supabase) return;
      try {
        const { data: auth, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (!auth.user) return;
        const { data: profile, error: profileError } = await supabase.from('profiles')
          .select('prefs')
          .eq('id', auth.user.id)
          .maybeSingle();
        if (profileError) throw profileError;
        const prefs = profile?.prefs;
        const savedLayout = prefs && typeof prefs === 'object' && !Array.isArray(prefs)
          ? (prefs as Record<string, unknown>).ticket_analysis_report_layout
          : undefined;
        const next = normalizeTicketReportLayout(savedLayout);
        if (active) {
          setLayout(next);
          setDraftLayout(next);
        }
      } catch {
        if (active) setLayoutError('تعذر تحميل تخصيص التقرير؛ ستُستخدم الأقسام الافتراضية.');
      }
    }
    void loadLayout();
    return () => { active = false; };
  }, []);

  async function onFilesSelected(files: readonly File[]) {
    setError('');
    setSnapshotMessage(null);
    setPdfError('');
    setReport(null);
    setIsAnalyzing(true);
    try {
      const nextReport = await analyzeSpreadsheets(
        files,
        schoolSourcesQuery.data?.schools ?? [],
        responsibilitySettingsQuery.data?.categories ?? [],
        responsibilitySettingsQuery.data?.layerMappings ?? [],
        Boolean(schoolSourcesQuery.error),
        schoolSourcesQuery.data?.useSheetFallback ?? true,
      );
      setReport(nextReport);
      const snapshot = ticketKpiSnapshotFromAnalysis(nextReport.analysis);
      if (!snapshot) {
        setSnapshotMessage({
          text: 'لم تُحدّث مؤشرات لوحة التحكم: لا تتوفر قيم رقمية صحيحة وغير سالبة للمؤشرات الأربعة.',
          isError: false,
        });
      } else {
        try {
          if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
          const { error: saveError } = await supabase.from('report_kpi_snapshots').insert(snapshot);
          if (saveError) throw saveError;
          await queryClient.invalidateQueries({ queryKey: ['latest-report-kpi-snapshot'] });
          setSnapshotMessage({ text: 'تم تحديث مؤشرات لوحة التحكم', isError: false });
        } catch (saveError) {
          console.error('Ticket analysis KPI snapshot save failed', saveError);
          setSnapshotMessage({
            text: `اكتمل التحليل، لكن تعذر حفظ مؤشرات لوحة التحكم: ${saveError instanceof Error ? saveError.message : String(saveError)}`,
            isError: true,
          });
        }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'تعذر تحليل ملف البلاغات.');
    } finally {
      setIsAnalyzing(false);
    }
  }

  function onUpload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    if (files.length) void onFilesSelected(files);
  }

  function onExportPdf() {
    if (!reportElement.current || !report || isExporting) return;
    setPdfError('');
    setIsExporting(true);
    void exportReportPdf(reportElement.current, 'تقرير-تحليل-البلاغات.pdf', undefined, {
      singleLongPage: true,
      excludedSelectors: ['[data-ticket-pdf-exclude="true"]'],
      latinNumerals: true,
    })
      .catch((reason: unknown) => {
        setPdfError(reason instanceof Error ? reason.message : 'تعذر تصدير التقرير إلى PDF.');
      })
      .finally(() => setIsExporting(false));
  }

  async function onSaveLayout() {
    setLayoutError('');
    setIsSavingLayout(true);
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
        .update({ prefs: { ...prefs, ticket_analysis_report_layout: draftLayout } })
        .eq('id', auth.user.id);
      if (saveError) throw saveError;
      setLayout(draftLayout);
      setCustomizing(false);
    } catch (reason) {
      setLayoutError(reason instanceof Error ? reason.message : 'تعذر حفظ تخصيص التقرير.');
    } finally {
      setIsSavingLayout(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-5">
      <section className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm text-slate-500">رفع ملف البلاغات وتحليل الحالة والمهلة والمدارس والفئات والتكرار</p>
          <h2 className="mt-1 text-2xl font-bold text-brand-900">تحليل البلاغات</h2>
        </div>
      </section>

      <section className={`no-print card grid min-w-0 gap-4 p-4 sm:items-center ${report ? 'sm:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
        <div className="min-w-0">
          <h3 className="font-bold text-brand-900">ملفات البلاغات</h3>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-500">
            يدعم رفع عدة ملفات Excel وCSV. يعرض التقرير بلاغات الشهر الحالي ويستخدم الأشهر السابقة لمقارنة SLA. تتم المعالجة محليًا في المتصفح.
          </p>
          <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3">
            <label className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm font-bold text-brand-800 transition hover:bg-brand-100 focus-within:ring-2 focus-within:ring-brand-500 ${isAnalyzing || schoolSourcesQuery.isLoading || responsibilitySettingsQuery.isLoading ? 'pointer-events-none opacity-50' : ''}`}>
              <input
                ref={fileInput}
                type="file"
                accept=".xlsx,.xls,.csv"
                multiple
                aria-label="رفع ملفات البلاغات"
                disabled={isAnalyzing || schoolSourcesQuery.isLoading || responsibilitySettingsQuery.isLoading}
                onChange={onUpload}
                className="sr-only"
              />
              <FileSpreadsheet size={16} />
              {report ? 'اختيار ملفات أخرى' : 'اختيار ملفات'}
            </label>
            <span className="min-w-0 text-xs leading-5 text-slate-500">
              {report
                ? `عدد الملفات التي تم تحليلها: ${formatNumber(report.filesCount)}`
                : 'Excel أو CSV · يمكن اختيار عدة ملفات'}
            </span>
          </div>
        </div>
        {report && (
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <button
                type="button"
                onClick={() => { setDraftLayout(layout); setCustomizing(true); }}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold text-brand-800"
              >
                <Settings size={16} />
                تخصيص التقرير
              </button>
              <button
                type="button"
                onClick={onExportPdf}
                disabled={isExporting}
                className="inline-flex items-center gap-2 rounded-lg bg-brand-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                <Download size={16} />
                {isExporting ? 'جارٍ التصدير…' : 'تصدير PDF'}
              </button>
          </div>
        )}
        {(schoolSourcesQuery.isLoading || schoolSourcesQuery.error || responsibilitySettingsQuery.isLoading || responsibilitySettingsQuery.error || (layoutError && !customizing) || isAnalyzing || error || snapshotMessage || pdfError) && (
          <div className={`grid min-w-0 gap-2 border-t border-slate-100 pt-3 ${report ? 'sm:col-span-2' : ''}`}>
            {schoolSourcesQuery.isLoading && <p role="status" className="text-sm text-brand-800">جارٍ تحميل بيانات المباني لمطابقة المشرفين…</p>}
            {schoolSourcesQuery.error && <p role="alert" className="text-sm text-amber-800">تعذر تحميل المشرفين من قاعدة بيانات المباني؛ سيُستخدم عمود المشرف في الملف إن وُجد.</p>}
            {responsibilitySettingsQuery.isLoading && <p role="status" className="text-sm text-brand-800">جارٍ تحميل إعدادات مسؤولية فئات البلاغات…</p>}
            {responsibilitySettingsQuery.error && <p role="alert" className="text-sm text-amber-800">تعذر تحميل مسؤوليات الفئات؛ لن يمكن إنشاء تحليل المشرفين حتى تتوفر الإعدادات.</p>}
            {layoutError && !customizing && <p role="alert" className="text-sm text-amber-800">{layoutError}</p>}
            {isAnalyzing && <p role="status" className="text-sm text-brand-800">جارٍ تحليل الملفات…</p>}
            {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
            {snapshotMessage && <p role={snapshotMessage.isError ? 'alert' : 'status'} className={`rounded-lg p-3 text-sm ${snapshotMessage.isError ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{snapshotMessage.text}</p>}
            {pdfError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{pdfError}</p>}
          </div>
        )}
      </section>

      {!report && !isAnalyzing && !error && (
        <section className="card grid justify-items-center gap-2 p-8 text-center text-slate-500">
          <FileSpreadsheet size={28} className="text-brand-600" />
          <p className="font-semibold">ارفع ملفًا أو أكثر من ملفات البلاغات لعرض التحليل.</p>
          <p className="text-xs">تقتصر مؤشرات البلاغات على الشهر الحالي، مع رسم نسبة اختراق SLA شهريًا عبر الأشهر المتاحة.</p>
        </section>
      )}

      {report && (
        <TicketReport
          reportRef={reportElement}
          report={report}
          formatDate={formatDate}
          formatNumber={formatNumber}
          layout={layout}
        />
      )}
      {customizing && (
        <TicketReportCustomization
          layout={draftLayout}
          setLayout={setDraftLayout}
          isSaving={isSavingLayout}
          error={layoutError}
          onClose={() => setCustomizing(false)}
          onSave={() => void onSaveLayout()}
          onReset={() => setDraftLayout([...defaultTicketReportLayout])}
        />
      )}
    </div>
  );
}

function TicketReport({
  reportRef,
  report,
  formatDate,
  formatNumber,
  layout,
}: {
  reportRef: RefObject<HTMLDivElement>;
  report: TicketReportData;
  formatDate: (value: string) => string;
  formatNumber: (value: string | number) => string;
  layout: readonly TicketReportLayoutItem[];
}) {
  const analysis = report.analysis;
  const qualityWarnings = useMemo(() => [
    ['معرّف البلاغ', report.warnings.missingIdentifiers],
    ['الأولوية', report.warnings.missingPriorities],
    ['الحالة', report.warnings.missingStatuses],
    ['حالة SLA', report.warnings.missingSlaStatuses],
    ['الفئة', report.warnings.missingCategories],
    ['المدرسة', report.warnings.missingSchools],
    ['تاريخ الإنشاء الفارغ', report.warnings.missingCreatedDates],
    ['تاريخ الإنشاء غير الصالح', report.warnings.invalidCreatedDates],
  ].filter(([, count]) => Number(count) > 0), [report.warnings]);
  const period = analysis.firstCreatedAt && analysis.lastCreatedAt
    ? analysis.firstCreatedAt.toDateString() === analysis.lastCreatedAt.toDateString()
      ? formatDate(analysis.firstCreatedAt.toISOString().slice(0, 10))
      : `${formatDate(analysis.firstCreatedAt.toISOString().slice(0, 10))} – ${formatDate(analysis.lastCreatedAt.toISOString().slice(0, 10))}`
    : 'التواريخ غير متاحة';
  const periodTitle = analysis.firstCreatedAt
    && analysis.lastCreatedAt
    && analysis.firstCreatedAt.toISOString().slice(0, 7) === analysis.lastCreatedAt.toISOString().slice(0, 7)
    ? formatReportMonth(report.currentMonth)
    : period;
  const sectionContent: Record<TicketReportSectionId, ReactNode> = {
    header: (
      <ReportHeader
        kicker="تقرير تحليل البلاغات"
        title={periodTitle}
        subtitle={analysis.firstCreatedAt && analysis.lastCreatedAt
          ? `مدارس الرياض · من ${formatReportDate(analysis.firstCreatedAt)} إلى ${formatReportDate(analysis.lastCreatedAt)}`
          : 'مدارس الرياض'}
        updatedAt={formatReportDate(report.analyzedAt)}
      />
    ),
    summary: (
      <>
        <ReportCard title="مؤشرات الفترة">
          <ReportMetricGrid className="ticket-report-metrics mb-3" cards={[
            {
              label: 'نسبة الالتزام',
              value: formatPercent(analysis.sla.compliancePercent, formatNumber),
              tone: 'green',
              content: (
                <ReportPercentDonut
                  size="small"
                  value={analysis.sla.compliancePercent ?? 0}
                  label=""
                  formatValue={() => formatPercent(analysis.sla.compliancePercent, formatNumber)}
                />
              ),
            },
            { label: 'إجمالي البلاغات', value: formatNumber(analysis.total), tone: 'blue' },
            { label: 'المغلقة', value: formatNumber(analysis.resolved), tone: 'green' },
            { label: 'المخترقة', value: formatNumber(analysis.sla.breached), tone: 'red' },
            { label: 'المفتوحة', value: formatNumber(analysis.open), tone: 'amber' },
          ]} />
        </ReportCard>

        <ReportCard
          title="الحالة والالتزام بالمهلة"
          description="توزيع البلاغات ومؤشرات الالتزام بـSLA. يشمل الالتزام حالات التحذير، ويستثني البلاغات المستثناة يدويًا."
        >
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-bold text-brand-900">حالة البلاغات</h3>
              <div className="table-scroll">
                <ReportTable className="ticket-table w-full text-xs">
                  <thead>
                    <tr>
                      <th className="p-2 text-start">الحالة</th>
                      <th className="p-2 text-center">الإجمالي</th>
                      <th className="p-2 text-center">محلولة</th>
                      <th className="p-2 text-center">مفتوحة</th>
                      <th className="p-2 text-center">ملغاة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.statuses.map((status) => (
                      <tr key={status.label} className="border-t border-slate-100">
                        <th className="p-2 text-start font-semibold text-slate-700">{status.label}</th>
                        <td className="p-2 text-center">{formatNumber(status.count)}</td>
                        <td className="p-2 text-center text-emerald-700">{formatNumber(status.resolved)}</td>
                        <td className="p-2 text-center text-amber-700">{formatNumber(status.open)}</td>
                        <td className="p-2 text-center text-rose-700">{formatNumber(status.cancelled)}</td>
                      </tr>
                    ))}
                  </tbody>
                </ReportTable>
              </div>
            </div>
            <div className="grid min-w-0 content-start gap-4">
              <div>
                <h3 className="mb-2 text-sm font-bold text-brand-900">تفاصيل الالتزام بالمهلة</h3>
                <div className="report-donut-key">
                  <div className="ticket-sla-key-within"><i /> ضمن المهلة <b>{formatNumber(analysis.sla.within + analysis.sla.warning)}</b></div>
                  <div className="ticket-sla-key-breached"><i /> مخترق <b>{formatNumber(analysis.sla.breached)}</b></div>
                  <div data-ticket-pdf-exclude="true" className="ticket-sla-key-manual"><i /> مستثنى يدويًا <b>{formatNumber(analysis.sla.manuallyExcluded)}</b></div>
                  <small>من إجمالي {formatNumber(analysis.sla.assessed)} بلاغ خاضع للمهلة</small>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <MiniMetric label="متوسط زمن الحل" value={analysis.averageResolutionHours === null ? 'غير متاح' : `${formatNumber(analysis.averageResolutionHours.toFixed(1))} ساعة`} />
                  <MiniMetric label="محلولة بتاريخين صالحين" value={formatNumber(analysis.resolvedWithDuration)} />
                </div>
              </div>
            </div>
          </div>
          <section className="mt-4">
            <h3 className="mb-2 text-sm font-bold text-brand-900">قواعد مطابقة الأولوية</h3>
            {report.priorityAudit.length ? (
              <div className="table-scroll">
                <ReportTable className="ticket-table w-full text-xs">
                  <thead>
                    <tr>
                      <th className="p-2 text-start">معرّف البلاغ</th>
                      <th className="p-2 text-start">المدرسة</th>
                      <th className="p-2 text-start">الأولوية الحالية</th>
                      <th className="p-2 text-start">الوصف</th>
                      <th className="p-2 text-start">التحقق</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.priorityAudit.map((item) => (
                      <tr key={item.id} className="border-t border-slate-100">
                        <td className="p-2 font-semibold" dir="ltr">{item.id}</td>
                        <td className="p-2">{item.schoolName}</td>
                        <td className="p-2">{item.priority}</td>
                        <td className="max-w-xs p-2">{item.description || '—'}</td>
                        <td className={`p-2 font-bold ${item.check.type === 'low' ? 'text-amber-800' : 'text-slate-700'}`}>
                          {item.check.message}
                          {item.check.type === 'low' ? ` · المتوقعة: ${item.check.expectedPriority}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </ReportTable>
              </div>
            ) : (
              <p className="text-xs text-slate-500">لا توجد بلاغات تحتاج مراجعة وفق قواعد الأولوية الحالية.</p>
            )}
          </section>
          {qualityWarnings.length > 0 && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <h3 className="mb-1 font-bold">تنبيهات جودة البيانات</h3>
              <p>{qualityWarnings.map(([label, count]) => `${label}: ${formatNumber(Number(count))}`).join(' · ')}</p>
            </div>
          )}
        </ReportCard>
        <TicketPrioritySummary priorities={analysis.priorities} total={analysis.total} formatNumber={formatNumber} />
      </>
    ),
    'sla-trend': (
      <ReportCard
        title="نسبة اختراق SLA شهريًا"
        description="نسبة البلاغات المخترقة من حالات SLA المعروفة في كل شهر؛ لا تشمل الحالات غير المحددة."
      >
        {report.slaTrend.length ? (
          <TicketSlaChart points={report.slaTrend} currentMonth={report.currentMonth} formatNumber={formatNumber} />
        ) : (
          <p className="report-empty text-sm">لا توجد بيانات SLM مؤرخة لإنشاء الرسم.</p>
        )}
      </ReportCard>
    ),
    supervisors: (
      <div className="grid gap-3">
        {report.supervisorLookupUnavailable && (
          <p className="no-print mb-3 text-xs text-amber-800">تعذر تحميل بيانات المدارس والمشرفين؛ ستظهر البلاغات التي تتطلب مشرفًا ضمن غير مسند.</p>
        )}
        {report.unmatchedSupervisorTickets > 0 && (
          <p className="no-print mb-3 text-xs text-amber-800">
            لم يُحدد مشرف لـ {formatNumber(report.unmatchedSupervisorTickets)} بلاغًا.
          </p>
        )}
        <TicketSupervisorCards groups={report.supervisorGroups} formatNumber={formatNumber} />
      </div>
    ),
    schools: (
      <div className="ticket-breach-panels">
        <ReportCard
          title="أعلى المدارس اختراقًا"
          description="الشريط الأحمر يوضح عدد البلاغات المخترقة نسبيًا؛ الرقم يعرض المخترق / إجمالي البلاغات."
        >
          <TicketBreachList rows={analysis.schoolsByBreach} formatNumber={formatNumber} showSchoolNumber />
        </ReportCard>
        <ReportCard
          title="أعلى الأحياء اختراقًا"
          description="الشريط الأحمر يوضح عدد البلاغات المخترقة نسبيًا؛ الرقم يعرض المخترق / إجمالي البلاغات."
        >
          <TicketBreachList rows={analysis.neighbourhoodsByBreach} formatNumber={formatNumber} />
        </ReportCard>
      </div>
    ),
    categories: (
      <ReportCard
        title="تصنيف البلاغات"
        description="توزيع البلاغات بحسب الطبقتين الثانية والثالثة من تصنيف الفئات."
      >
        <div className="ticket-category-columns">
          {analysis.categoryGroupAvailable ? (
            <TicketCategoryBreakdown title="الطبقة الثانية للفئة" items={analysis.categoryGroups} formatNumber={formatNumber} />
          ) : (
            <div className="rounded-xl bg-slate-50 p-4">
              <h3 className="mb-2 text-sm font-bold text-brand-900">الطبقة الثانية للفئة</h3>
              <p className="report-empty text-xs leading-6">الملف لا يتضمن هذا التصنيف؛ يعرض التقرير الطبقة الثالثة المتاحة.</p>
            </div>
          )}
          <TicketCategoryBreakdown title="الطبقة الثالثة للفئة" items={analysis.categories} formatNumber={formatNumber} />
        </div>
      </ReportCard>
    ),
    repeats: (
      <ReportCard
        title="البلاغات المتكررة"
        description="يُعد البلاغ متكررًا عند اجتماع المدرسة نفسها والفئة نفسها (الطبقة الثالثة) في بلاغين أو أكثر."
      >
        <ReportMetricGrid cards={[
          { label: 'مدارس بها تكرار', value: formatNumber(analysis.repeats.schools), tone: '' },
          { label: 'مجموعات متكررة', value: formatNumber(analysis.repeats.groups), tone: 'amber' },
          { label: 'بلاغات ضمن التكرار', value: formatNumber(analysis.repeats.tickets), tone: 'red' },
          { label: 'بلاغات إضافية مكررة', value: formatNumber(analysis.repeats.additionalTickets), tone: '' },
          { label: 'المفتوحة ضمن التكرار', value: formatNumber(analysis.repeats.openTickets), tone: 'amber' },
        ]} />
        {analysis.repeats.top.length > 0 ? (
          <div className="mt-5 table-scroll">
            <ReportTable className="ticket-table w-full text-xs">
              <thead>
                <tr>
                  <th className="p-2 text-start">المدرسة</th>
                  <th className="p-2 text-start">الفئة (الطبقة 3)</th>
                  {analysis.hasSupervisorData && <th className="p-2 text-start">المشرف</th>}
                  <th className="p-2 text-center">عدد التكرار</th>
                  <th className="p-2 text-center">مفتوح</th>
                </tr>
              </thead>
              <tbody>
                {analysis.repeats.top.map((repeat, index) => (
                  <tr key={`${repeat.schoolName}-${repeat.category}-${index}`} className="border-t border-slate-100">
                    <td className="p-2 font-semibold">{repeat.schoolName}</td>
                    <td className="p-2">{repeat.category}</td>
                    {analysis.hasSupervisorData && <td className="p-2">{repeat.supervisor || 'غير محدد'}</td>}
                    <td className="p-2 text-center font-bold text-rose-700">{formatNumber(repeat.count)}</td>
                    <td className="p-2 text-center">{formatNumber(repeat.open)}</td>
                  </tr>
                ))}
              </tbody>
            </ReportTable>
          </div>
        ) : (
          <p className="report-empty mt-4 text-sm">لا توجد مجموعات متكررة حسب المدرسة والفئة في هذا الملف.</p>
        )}
      </ReportCard>
    ),
  };

  return (
    <ReportPage ref={reportRef} className="min-w-0" dir="rtl">
      {getTicketReportLayout(layout).map(({ id }) => (
        <div key={id} data-section-id={id} className="report-section-wrapper ticket-analysis-report-section">
          {sectionContent[id]}
        </div>
      ))}
    </ReportPage>
  );
}

function TicketSlaChart({
  points,
  currentMonth,
  formatNumber,
}: {
  points: readonly TicketSlaTrendPoint[];
  currentMonth: string;
  formatNumber: (value: string | number) => string;
}) {
  const left = 110;
  const right = 900;
  const top = 60;
  const bottom = 260;
  const lastIndex = points.length - 1;
  const xForIndex = (index: number) => points.length === 1
    ? (left + right) / 2
    : right - ((right - left) * index) / lastIndex;
  const yForValue = (value: number) => bottom - ((bottom - top) * value) / 100;
  const maxBreached = Math.max(...points.map(({ breached }) => breached), 1);
  const barWidth = Math.min(44, (right - left) / Math.max(points.length, 1) * 0.55);
  const complianceFor = (point: TicketSlaTrendPoint) => (
    point.monthlyBreachPercent === null ? null : 100 - point.monthlyBreachPercent
  );
  const linePath = () => {
    let activeSegment = false;
    return points.map((point, index) => {
      const value = complianceFor(point);
      if (value === null) {
        activeSegment = false;
        return '';
      }
      const command = activeSegment ? 'L' : 'M';
      activeSegment = true;
      return `${command} ${xForIndex(index)} ${yForValue(value)}`;
    }).filter(Boolean).join(' ');
  };
  const tickCount = Math.min(6, points.length);
  const tickIndices = [...new Set(Array.from({ length: tickCount }, (_, index) => (
    Math.round((lastIndex * index) / Math.max(1, tickCount - 1))
  )))];
  const currentIndex = points.findIndex(({ month }) => month === currentMonth);
  const currentX = currentIndex < 0 ? null : xForIndex(currentIndex);
  const currentCompliance = currentIndex < 0 ? null : complianceFor(points[currentIndex]);
  const currentComplianceLabel = currentCompliance === null ? '—' : `${formatNumber(currentCompliance.toFixed(1))}%`;
  const pillWidth = 250;
  const pillX = currentX === null
    ? null
    : Math.min(right - pillWidth, Math.max(left, currentX - pillWidth / 2));
  const yTicks = [0, 25, 50, 75, 100];

  return (
    <>
      <div className="report-legend report-chart-legend ticket-sla-legend">
        <span><i className="navy" /> نسبة الالتزام</span>
        <span><i className="red" /> عدد البلاغات المخترقة</span>
      </div>
      <svg
        className="report-line-chart ticket-sla-svg"
        viewBox="0 0 1000 310"
        preserveAspectRatio="none"
        role="img"
        aria-label="نسبة الالتزام وعدد البلاغات المخترقة شهريًا"
      >
        <g fill="none" stroke="#e5eaf2" strokeWidth="1">
          {yTicks.map((tick) => {
            const y = yForValue(tick);
            return <line key={tick} x1={left} y1={y} x2={right} y2={y} />;
          })}
        </g>
        {points.map((point, index) => {
          const x = xForIndex(index);
          const barHeight = (point.breached / maxBreached) * (bottom - top);
          return (
            <rect
              key={`breached-${point.month}`}
              x={x - barWidth / 2}
              y={bottom - barHeight}
              width={barWidth}
              height={barHeight}
              rx="3"
              fill="#c0392b"
              opacity="0.82"
            >
              <title>{`${formatMonthLabel(point.month)} · ${formatNumber(point.breached)} بلاغ مخترق من ${formatNumber(point.assessed)}`}</title>
            </rect>
          );
        })}
        <path d={linePath()} fill="none" stroke="#21366a" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((point, index) => {
          const compliance = complianceFor(point);
          return compliance === null ? null : (
            <circle key={`compliance-${point.month}`} cx={xForIndex(index)} cy={yForValue(compliance)} r="4" fill="#21366a">
              <title>{`${formatMonthLabel(point.month)} · نسبة الالتزام ${formatNumber(compliance.toFixed(1))}%`}</title>
            </circle>
          );
        })}
        {currentX !== null && pillX !== null && (
          <>
            <line x1={currentX} y1="42" x2={currentX} y2={bottom} fill="none" stroke="#b7c1d3" strokeWidth="1.5" strokeDasharray="4 4" />
            <rect x={pillX} y="2" width={pillWidth} height="38" rx="19" fill="#21366a" />
            <text x={pillX + pillWidth / 2} y="27" textAnchor="middle" direction="rtl" fill="#ffffff" fontSize="16" fontFamily="Cairo, sans-serif">
              <tspan>التزام الشهر الحالي: </tspan>
              <tspan direction="ltr" style={{ unicodeBidi: 'isolate' }}>{currentComplianceLabel}</tspan>
            </text>
          </>
        )}
        {yTicks.map((tick) => {
          const y = yForValue(tick);
          return (
            <text key={`label-${tick}`} x="88" y={y + 6} textAnchor="end" fill="#68728a" fontSize="16" fontFamily="Cairo, sans-serif">
              {formatNumber(tick)}%
            </text>
          );
        })}
        {points.map((point, index) => {
          const x = xForIndex(index);
          const barHeight = (point.breached / maxBreached) * (bottom - top);
          return (
            <text
              key={`breached-count-${point.month}`}
              x={x}
              y={Math.max(top - 6, bottom - barHeight - 8)}
              textAnchor="middle"
              fill="#c0392b"
              fontSize="14"
              fontWeight="700"
              fontFamily="Cairo, sans-serif"
            >
              {formatNumber(point.breached)}
            </text>
          );
        })}
        {tickIndices.map((index) => (
          <text key={points[index].month} x={xForIndex(index)} y="294" textAnchor="middle" fill="#68728a" fontSize="16" fontFamily="Cairo, sans-serif">
            {formatMonthLabel(points[index].month)}
          </text>
        ))}
      </svg>
    </>
  );
}

function TicketReportCustomization({
  layout,
  setLayout,
  isSaving,
  error,
  onClose,
  onSave,
  onReset,
}: {
  layout: TicketReportLayoutItem[];
  setLayout: (value: TicketReportLayoutItem[]) => void;
  isSaving: boolean;
  error: string;
  onClose: () => void;
  onSave: () => void;
  onReset: () => void;
}) {
  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= layout.length) return;
    const next = [...layout];
    [next[index], next[target]] = [next[target], next[index]];
    setLayout(next);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/30" role="dialog" aria-label="تخصيص التقرير">
      <aside className="ms-auto flex h-full w-full max-w-md flex-col bg-white p-5 shadow-xl" dir="rtl">
        <header className="flex items-center justify-between border-b pb-4">
          <h2 className="text-lg font-bold">تخصيص التقرير</h2>
          <button type="button" onClick={onClose} aria-label="إغلاق"><X /></button>
        </header>
        <div className="grid gap-3 overflow-y-auto py-5">
          {layout.map((item, index) => {
            const section = ticketReportSections.find((candidate) => candidate.id === item.id);
            return (
              <div key={item.id} className="flex items-center gap-2 rounded-lg border p-3">
                <input
                  type="checkbox"
                  checked={item.visible}
                  aria-label={`إظهار ${section?.title ?? item.id}`}
                  onChange={(event) => setLayout(layout.map((entry) => (
                    entry.id === item.id ? { ...entry, visible: event.target.checked } : entry
                  )))}
                />
                <span className="flex-1 font-semibold">{section?.title}</span>
                <button type="button" onClick={() => move(index, -1)} aria-label="تحريك لأعلى"><ChevronUp size={17} /></button>
                <button type="button" onClick={() => move(index, 1)} aria-label="تحريك لأسفل"><ChevronDown size={17} /></button>
              </div>
            );
          })}
        </div>
        {error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        <div className="mt-auto flex gap-2 border-t pt-4">
          <button
            type="button"
            className="flex-1 rounded-lg bg-brand-700 px-4 py-2 font-bold text-white disabled:opacity-50"
            disabled={isSaving}
            onClick={onSave}
          >
            {isSaving ? 'جارٍ الحفظ…' : 'حفظ'}
          </button>
          <button type="button" className="rounded-lg border px-4 py-2" onClick={onReset}>إعادة الافتراضي</button>
        </div>
      </aside>
    </div>
  );
}

function MiniMetric({ label, value, tone = 'text-slate-800' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 p-2">
      <span className="text-slate-500">{label}</span>
      <strong className={`shrink-0 ${tone}`}>{value}</strong>
    </div>
  );
}

const ticketPriorityLevels = [
  { label: 'حرج', aliases: ['حرج', 'عاجل', 'critical', 'emergency'], tone: 'critical' },
  { label: 'مرتفع', aliases: ['مرتفع', 'عالي', 'high'], tone: 'high' },
  { label: 'متوسط', aliases: ['متوسط', 'medium'], tone: 'medium' },
  { label: 'منخفض', aliases: ['منخفض', 'low'], tone: 'low' },
] as const;

function TicketPrioritySummary({
  priorities,
  total,
  formatNumber,
}: {
  priorities: TicketAnalysis['priorities'];
  total: number;
  formatNumber: (value: string | number) => string;
}) {
  return (
    <ReportCard title="توزيع الأولويات">
      {ticketPriorityLevels.map((level) => {
        const count = priorities
          .filter(({ label }) => {
            const normalized = normalizeTicketText(label);
            return level.aliases.some((alias) => normalized.includes(normalizeTicketText(alias)));
          })
          .reduce((sum, item) => sum + item.count, 0);
        const percent = total ? (count / total) * 100 : 0;
        return (
          <BarRow
            key={level.label}
            name={level.label}
            barPercent={percent}
            barTone={level.tone}
            value={`${formatNumber(count)} · ${formatNumber(percent.toFixed(1))}٪`}
          />
        );
      })}
    </ReportCard>
  );
}

function TicketCategoryBreakdown({
  title,
  items,
  formatNumber,
}: {
  title: string;
  items: TicketAnalysis['categories'];
  formatNumber: (value: string | number) => string;
}) {
  return (
    <div className="ticket-category-breakdown">
      <h3>{title}</h3>
      {items.length ? (
        <div className="ticket-category-list">
          {items.map((item) => {
            const compliantPercent = item.count
              ? ((item.withinSla + item.warningSla) / item.count) * 100
              : 0;
            const breachedPercent = item.count ? (item.breachedSla / item.count) * 100 : 0;
            return (
              <BarRow
                key={item.label}
                layout="category"
                name={item.label}
                donePercent={compliantPercent}
                latePercent={breachedPercent}
                barLabel={`${item.label}: ${formatNumber(item.withinSla + item.warningSla)} ضمن المهلة، ${formatNumber(item.breachedSla)} مخترق`}
                value={`${formatNumber(item.count)} · ${formatNumber(item.breachedSla)}`}
                score={
                  <ScorePill tone={getTicketComplianceTone(item.compliancePercent)} className="ticket-compliance-disc">
                    {formatPercent(item.compliancePercent, formatNumber)}
                  </ScorePill>
                }
              />
            );
          })}
        </div>
      ) : (
        <p className="report-empty text-xs">لا توجد بيانات مصنفة.</p>
      )}
    </div>
  );
}

function TicketSupervisorCards({
  groups,
  formatNumber,
}: {
  groups: TicketReportData['supervisorGroups'];
  formatNumber: (value: string | number) => string;
}) {
  const renderRows = (supervisors: TicketAnalysis['supervisors']) => supervisors.length ? (
    supervisors.map((supervisor) => {
      const assessed = supervisor.withinSla + supervisor.warningSla + supervisor.breachedSla;
      const compliantPercent = assessed
        ? ((supervisor.withinSla + supervisor.warningSla) / assessed) * 100
        : 0;
      const breachedPercent = assessed ? (supervisor.breachedSla / assessed) * 100 : 0;
      return (
        <BarRow
          key={`${supervisor.kind}-${supervisor.name}`}
          layout="category"
          name={supervisor.name}
          nameDescription={`${formatNumber(supervisor.schoolCount)} مدرسة · ${supervisor.ticketsPerSchool === null
            ? '—'
            : formatNumber(supervisor.ticketsPerSchool.toFixed(1))} بلاغ/مدرسة`}
          donePercent={compliantPercent}
          latePercent={breachedPercent}
          barLabel={`${formatNumber(supervisor.withinSla + supervisor.warningSla)} ملتزم، ${formatNumber(supervisor.breachedSla)} مخترق`}
          value={`${formatNumber(supervisor.total)} · ${formatNumber(supervisor.breachedSla)}`}
          score={
            <ScorePill tone={getTicketComplianceTone(supervisor.compliancePercent)} className="ticket-compliance-disc">
              {formatPercent(supervisor.compliancePercent, formatNumber)}
            </ScorePill>
          }
        />
      );
    })
  ) : <p className="report-empty text-xs">لا توجد بيانات.</p>;
  return (
    <div className="ticket-supervisor-grid">
      <ReportCard title="مشرفو الصيانة">{renderRows(groups.maintenance)}</ReportCard>
      <ReportCard title="مشرفو النظافة">{renderRows(groups.cleaning)}</ReportCard>
      <ReportCard title="المقاولان وغير مسند" className="md:col-span-2">{renderRows(groups.other)}</ReportCard>
    </div>
  );
}

function TicketBreachList({
  rows,
  formatNumber,
  showSchoolNumber = false,
}: {
  rows: TicketAnalysis['schoolsByBreach'];
  formatNumber: (value: string | number) => string;
  showSchoolNumber?: boolean;
}) {
  if (!rows.length) return <p className="report-empty text-xs">لا توجد بلاغات مخترقة في البيانات.</p>;
  const maxBreaches = Math.max(...rows.map((row) => row.breachedSla), 1);
  return (
    <div className="ticket-breach-list">
      {rows.map((row) => (
        <BarRow
          key={row.key}
          layout="breach"
          name={row.label}
          nameDescription={showSchoolNumber && row.schoolNumber ? row.schoolNumber : undefined}
          breachPercent={(row.breachedSla / maxBreaches) * 100}
          barLabel={`${row.label}: ${formatNumber(row.breachedSla)} مخترق من ${formatNumber(row.total)}`}
          value={`${formatNumber(row.breachedSla)} / ${formatNumber(row.total)}`}
        />
      ))}
    </div>
  );
}

function formatPercent(value: number | null, formatNumber: (value: string | number) => string): string {
  return value === null ? '—' : `${formatNumber(value.toFixed(1))}%`;
}

function formatMonthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return month;
  return date.toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

