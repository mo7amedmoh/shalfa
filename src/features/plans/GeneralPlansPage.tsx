import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { z } from 'zod';
import { Download } from 'lucide-react';
import { loadXlsx } from '../../lib/xlsx';
import { exportBrandedXlsx } from '../../lib/brandedXlsx';
import { summarizeGeneralPlanProgress } from '../../domain/generalPlans';
import { eligibleSchoolIds, type PlanEligibilityConfig } from '../../domain/planEligibility';
import type { GeneralPlanType } from '../../domain/types';
import { useDisplayFormat } from '../../app/useDisplayFormat';
import { usePermission } from '../../app/permissionContext';
import type { UserProfile } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { loadActivePlanIds } from '../../lib/activePlanIds';
import { usePlanSections } from '../../lib/usePlanSections';
import { planSectionStatusKey, type PlanSection } from '../../domain/planSections';
import { ImportWizardLauncher } from '../imports/ImportWizard';
import { GeneralPlanBulkUpdates } from './GeneralPlanBulkUpdates';

const planTypes = ['gardening', 'landscaping', 'sewage_waste', 'water_supply', 'tank_washing', 'pest_control', 'annual_readiness'] as const;
const planLabels: Record<GeneralPlanType, string> = {
  gardening: 'البستنة',
  landscaping: 'التنسيق',
  sewage_waste: 'نزح مخلفات الصرف الصحي',
  water_supply: 'توريد المياه',
  tank_washing: 'غسيل الخزانات',
  pest_control: 'مكافحة الآفات ورش المبيدات',
  annual_readiness: 'خطط الاستعداد السنوية',
};
const eligibilitySchema = z.object({
  buildingTypeHeader: z.string(),
  independentBuildingValues: z.array(z.string()),
  primarySharedValues: z.array(z.string()),
  elevatorContractorHeader: z.string(),
  noElevatorValues: z.array(z.string()),
});
const sourceSchoolSchema = z.object({
  id: z.string().uuid(),
  school_name: z.string(),
  ministry_number: z.string(),
  source_fields: z.record(z.string(), z.unknown()),
});
const rowSchema = z.object({
  id: z.string().uuid(),
  plan_id: z.string().uuid(),
  school_id: z.string().uuid(),
  planned_date: z.string().nullable(),
  status: z.enum(['planned', 'in_progress', 'done', 'cancelled']),
  execution_date: z.string().nullable(),
  report_done: z.boolean(),
  report_done_date: z.string().nullable(),
  notes: z.string().nullable(),
  contractor_name: z.string().nullable(),
  school: z.object({ school_name: z.string(), ministry_number: z.string() }).nullable(),
});
type GeneralRow = Omit<z.infer<typeof rowSchema>, 'status'> & { status: 'pending' | 'in_progress' | 'complete' | 'cancelled'; completed_at: string | null };
type CandidateData = { schools: z.infer<typeof sourceSchoolSchema>[]; eligibility: PlanEligibilityConfig | null };

async function loadCandidates(): Promise<CandidateData> {
  if (!supabase) return { schools: [], eligibility: null };
  const [schoolsResult, configResult] = await Promise.all([
    supabase.from('schools').select(APP_SCHEMA_SELECT.schoolsBasic).order('name'),
    supabase.from('app_config').select(APP_SCHEMA_SELECT.appConfigValue).eq('key', 'plan_eligibility').maybeSingle(),
  ]);
  if (schoolsResult.error) throw schoolsResult.error;
  if (configResult.error) throw configResult.error;
  const eligibility = configResult.data ? eligibilitySchema.parse(configResult.data.value) : null;
  return { schools: z.array(sourceSchoolSchema).parse(schoolsResult.data), eligibility };
}

async function loadGeneralRows(type: GeneralPlanType, sections: readonly PlanSection[]): Promise<GeneralRow[]> {
  if (!supabase) return [];
  const activePlanIds = await loadActivePlanIds('general_plans', sections);
  if (!activePlanIds.length) return [];
  const dbType = type === 'sewage_waste' ? 'sewage_removal' : type;
  const { data: plans, error: plansError } = await supabase.from('general_plans')
    .select(APP_SCHEMA_SELECT.generalPlanId)
    .in('id', activePlanIds)
    .eq('plan_type', dbType);
  if (plansError) throw plansError;
  const planIds = plans.map(({ id }) => id);
  if (!planIds.length) return [];
  const { data, error } = await supabase
    .from('general_plan_rows')
    .select(APP_SCHEMA_SELECT.generalPlanRows)
    .in('plan_id', planIds)
    .order('planned_date', { ascending: false });
  if (error) throw error;
  return z.array(rowSchema).parse(data).map((row) => ({
    ...row,
    status: row.status === 'done' ? 'complete' : row.status === 'in_progress' ? 'in_progress' : row.status === 'cancelled' ? 'cancelled' : 'pending',
    completed_at: row.execution_date,
  }));
}

export function GeneralPlansPage({ profile }: { profile: UserProfile | null }) {
  const { type } = useParams();
  const planType = planTypes.find((candidate) => candidate === type);
  const queryClient = useQueryClient();
  const { formatNumber } = useDisplayFormat();
  const today = new Date();
  const [plannedDate, setPlannedDate] = useState(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedRowIds, setSelectedRowIds] = useState<string[]>([]);
  const [exportingPlan, setExportingPlan] = useState(false);
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const planSections = usePlanSections();
  const sections = planSections.data ?? [];
  const sectionStatus = planSectionStatusKey(sections);
  const schools = useQuery({ queryKey: ['schools-for-general-plans'], queryFn: loadCandidates, enabled: Boolean(planType) });
  const rows = useQuery({
    queryKey: ['general-plan-rows', planType, sectionStatus],
    queryFn: () => {
      if (planSections.error) throw planSections.error;
      return planType ? loadGeneralRows(planType, sections) : Promise.resolve([]);
    },
    enabled: Boolean(planType) && !planSections.isLoading,
  });
  useEffect(() => setSelectedRowIds([]), [planType]);
  const canManage = usePermission('plans.create_delete');
  const canBulkUpdate = usePermission('plans.bulk_update_general');
  const localToday = () => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const eligibleIds = useMemo(() => {
    if (!schools.data?.eligibility || !planType) return [];
    return eligibleSchoolIds(
      schools.data.schools.map((school) => ({ id: school.id, sourceFields: school.source_fields })),
      planType,
      schools.data.eligibility,
    );
  }, [schools.data, planType]);
  const filteredSchools = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    const eligible = new Set(eligibleIds);
    return (schools.data?.schools ?? []).filter((school) => eligible.has(school.id) &&
      `${school.school_name} ${school.ministry_number}`.toLocaleLowerCase().includes(query),
    );
  }, [schools.data, eligibleIds, search]);

  const createRows = useMutation({
    mutationFn: async () => {
      if (!supabase || !profile || !planType) throw new Error('يلزم تسجيل الدخول واختيار نوع الخطة.');
      if (!canManage) throw new Error('لا تملك صلاحية إدارة الخطط العامة.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) {
        throw new Error('أدخل تاريخاً صالحاً.');
      }
      if (selectedIds.length === 0 || selectedIds.some((id) => !eligibleIds.includes(id))) throw new Error('اختر مدرسة مؤهلة واحدة على الأقل.');
      const { data: plan, error: planError } = await supabase.from('general_plans')
        .upsert({ plan_type: planType === 'sewage_waste' ? 'sewage_removal' : planType, year: Number(plannedDate.slice(0, 4)) }, { onConflict: 'plan_type,year' })
        .select('id,is_active')
        .single();
      if (planError) throw planError;
      if (!plan.is_active) throw new Error('الخطة غير مفعّلة ولا يمكن إضافة سجلات إليها.');
      const { error } = await supabase.from('general_plan_rows').insert(
        selectedIds.map((schoolId) => ({
          plan_id: plan.id,
          school_id: schoolId,
          planned_date: plannedDate,
          status: 'planned',
        })),
      );
      if (error) throw error;
    },
    onSuccess: async () => {
      setSelectedIds([]);
      setMessage('تمت إضافة المدارس إلى الخطة.');
      await queryClient.invalidateQueries({ queryKey: ['general-plan-rows', planType] });
    },
    onError: (error: Error) => setMessage(`تعذرت إضافة الخطة: ${error.message}`),
  });

  const updateRow = useMutation({
    mutationFn: async ({ row, status, notes, reportDone }: { row: GeneralRow; status: GeneralRow['status']; notes: string; reportDone: boolean }) => {
      if (!supabase) throw new Error('يلزم إعداد Supabase.');
      if (!canBulkUpdate) throw new Error('لا تملك صلاحية التحديث الجماعي للخطط العامة.');
      const parsedNotes = z.string().max(2000).safeParse(notes);
      if (!parsedNotes.success) throw new Error('يجب ألا تتجاوز الملاحظات 2000 خانة.');
      const { error } = await supabase.from('general_plan_rows').update({
        status: status === 'complete' ? 'done' : status === 'pending' ? 'planned' : status,
        execution_date: status === 'complete' ? localToday() : null,
        report_done: reportDone,
        report_done_date: reportDone ? row.report_done_date ?? localToday() : null,
        notes: notes.trim() || null,
      }).eq('id', row.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage('تم تحديث حالة التنفيذ.');
      await queryClient.invalidateQueries({ queryKey: ['general-plan-rows', planType] });
    },
    onError: (error: Error) => setMessage(`تعذر تحديث التنفيذ: ${error.message}`),
  });

  const deletePlan = useMutation({
    mutationFn: async ({ rowsOnly, rowId }: { rowsOnly?: boolean; rowId?: string }) => {
      if (!supabase || !profile || !canManage) throw new Error('لا تملك صلاحية الحذف.');
      if (rowId) {
        if (window.prompt('اكتب حذف لتأكيد حذف هذا الصف.') !== 'حذف') throw new Error('لم يتم تأكيد الحذف.');
        const { error } = await supabase.from('general_plan_rows').delete().eq('id', rowId);
        if (error) throw error;
        return;
      }
      const dbType = planType === 'sewage_waste' ? 'sewage_removal' : planType;
      const { data: plansToDelete, error: plansError } = await supabase.from('general_plans').select('id').eq('plan_type', dbType);
      if (plansError) throw plansError;
      const ids = (plansToDelete ?? []).map((item) => item.id);
      const currentRows = (rows.data ?? []);
      const visited = currentRows.filter((row) => row.execution_date).length;
      const reports = currentRows.filter((row) => row.report_done).length;
      const answer = window.prompt(`سيتم حذف ${currentRows.length} صفاً، ${visited} زيارة، ${reports} تقريراً. اكتب حذف للتأكيد.`);
      if (answer !== 'حذف') throw new Error('لم يتم تأكيد الحذف.');
      const XLSX = await loadXlsx();
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(currentRows), 'نسخة احتياطية');
      XLSX.writeFile(book, `نسخة-خطة-${planType}.xlsx`);
      if (ids.length) {
        const { error } = await supabase.from('general_plan_rows').delete().in('plan_id', ids);
        if (error) throw error;
        if (!rowsOnly) {
          const { error: deletePlansError } = await supabase.from('general_plans').delete().in('id', ids);
          if (deletePlansError) throw deletePlansError;
        }
      }
    },
    onSuccess: async () => {
      setMessage('تم الحذف وتحديث الصفحة.');
      await queryClient.invalidateQueries({ queryKey: ['general-plan-rows', planType] });
    },
    onError: (error: Error) => setMessage(error.message),
  });

  if (!planType) return <section className="card p-6 text-center">نوع الخطة غير معروف.</section>;
  const progress = summarizeGeneralPlanProgress((rows.data ?? []).map((row) => row.status === 'cancelled' ? 'pending' : row.status));
  const { complete: completeCount, total: totalCount } = progress;
  const bulkRows = (rows.data ?? []).map((row) => ({
    id: row.id,
    planId: row.plan_id,
    schoolName: row.school?.school_name ?? row.school_id,
    ministryNumber: row.school?.ministry_number ?? '',
    status: row.status === 'complete' ? 'done' as const : row.status === 'pending' ? 'planned' as const : row.status,
    executionDate: row.completed_at,
    reportDone: row.report_done,
    reportDoneDate: row.report_done_date,
  }));
  const selectedBulkRows = bulkRows.filter((row) => selectedRowIds.includes(row.id));
  const allRowIds = (rows.data ?? []).map((row) => row.id);
  const allRowsSelected = allRowIds.length > 0 && allRowIds.every((id) => selectedRowIds.includes(id));
  const exportPlan = async () => {
    if (!planType || !rows.data?.length || exportingPlan) return;
    setExportingPlan(true);
    setMessage('');
    try {
      await exportBrandedXlsx(`خطة-${planLabels[planType]}.xlsx`, [{
        name: 'الخطة',
        title: `خطة ${planLabels[planType]}`,
        columns: [
          'الرقم الوزاري', 'اسم المدرسة', 'التاريخ المخطط', 'المقاول',
          'حالة التنفيذ', 'تاريخ الإنجاز', 'حالة التقرير', 'تاريخ إنجاز التقرير', 'الملاحظات',
        ],
        rows: rows.data.map((row) => [
          row.school?.ministry_number ?? '',
          row.school?.school_name ?? row.school_id,
          row.planned_date ?? '',
          row.contractor_name ?? '',
          row.status === 'complete' ? 'مكتمل' : row.status === 'in_progress' ? 'جارٍ' : row.status === 'cancelled' ? 'ملغى' : 'لم يبدأ',
          row.completed_at ?? '',
          row.report_done ? 'تم إنجاز التقرير' : 'لم ينجز',
          row.report_done_date ?? '',
          row.notes ?? '',
        ]),
      }]);
    } catch (error) {
      setMessage(`تعذر تصدير الخطة: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExportingPlan(false);
    }
  };

  return (
    <div className="grid gap-5">
      <section className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-slate-500">الخطط العامة · متابعة التنفيذ</p><h2 className="mt-1 text-2xl font-bold text-brand-900">{planLabels[planType]}</h2></div><div className="flex flex-wrap gap-2"><ImportWizardLauncher target={{ kind: 'general', planType }} profile={profile} />{canManage && <><button type="button" onClick={() => deletePlan.mutate({ rowsOnly: true })} className="rounded-lg border border-rose-300 px-3 py-2 text-sm text-rose-800">مسح صفوف الخطة</button><button type="button" onClick={() => deletePlan.mutate({ rowsOnly: false })} className="rounded-lg bg-rose-700 px-3 py-2 text-sm text-white">حذف الخطة</button></>}</div></section>
      {(schools.error || rows.error) && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">تعذر تحميل بيانات الخطة أو المدارس.</div>}
      <section className="card grid gap-4 p-5">
        <div><h3 className="font-bold">إضافة مدارس إلى الخطة</h3><p className="mt-1 text-sm text-slate-500">تُستثنى المباني المشتركة الملحقة. اختر مدرسة مؤهلة وحدد تاريخ التنفيذ المخطط.</p></div>
        {!schools.isLoading && !schools.data?.eligibility && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">اضبط قواعد أهلية المدارس أولاً.</p>}
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <label className="grid gap-1 text-sm font-semibold">تاريخ التنفيذ<input type="date" value={plannedDate} onChange={(event) => setPlannedDate(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" /></label>
          <label className="grid gap-1 text-sm font-semibold">بحث مدرسة<input value={search} onChange={(event) => setSearch(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" placeholder="الاسم أو الرقم الوزاري" /></label>
          <button type="button" disabled={!selectedIds.length || !canManage || createRows.isPending} onClick={() => createRows.mutate()} className="self-end rounded-lg bg-brand-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">إضافة المحدد ({selectedIds.length})</button>
        </div>
        {schools.isLoading ? <p role="status">جارٍ تحميل المدارس…</p> : filteredSchools.length === 0 ? <p className="text-sm text-slate-500">لا توجد مدارس مطابقة.</p> : (
          <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 p-3">
            {filteredSchools.map((school) => <label key={school.id} className="flex items-center gap-2 py-1.5 text-sm">
              <input type="checkbox" checked={selectedIds.includes(school.id)} onChange={(event) => setSelectedIds((ids) => event.target.checked ? [...ids, school.id] : ids.filter((id) => id !== school.id))} />
              <span>{school.school_name}</span><span className="text-slate-400">{school.ministry_number}</span>
            </label>)}
          </div>
        )}
        {!canManage && <p className="text-xs text-slate-500">تعديل الخطط العامة متاح للإدارة ومهندس المنطقة.</p>}
        {message && <p role="status" className="text-sm text-slate-700">{message}</p>}
      </section>

      <section className="card grid gap-4 p-5">
        <div>
          <h3 className="font-bold">لوحة الإنجاز</h3>
          <p className="mt-1 text-sm text-slate-500">المكتمل: {formatNumber(completeCount)} من {formatNumber(totalCount)} · جارٍ: {formatNumber(progress.inProgress)} · لم يبدأ: {formatNumber(progress.pending)}</p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="نسبة إنجاز الخطة" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.completionPercent}>
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${progress.completionPercent}%` }} />
          </div>
          <p className="mt-1 text-xs text-slate-500">{formatNumber(progress.completionPercent.toFixed(1))}% إنجاز</p>
        </div>
        {rows.isLoading ? <p role="status">جارٍ تحميل السجلات…</p> : totalCount === 0 ? <p className="rounded-lg bg-slate-50 p-5 text-center text-sm text-slate-500">لا توجد مهام مسجلة لهذه الخطة.</p> : (
          <>
            <GeneralPlanBulkUpdates
              rows={bulkRows}
              allSchools={(schools.data?.schools ?? []).map((school) => ({
                id: school.id,
                schoolName: school.school_name,
                ministryNumber: school.ministry_number,
              }))}
              selectedRows={selectedBulkRows}
              disabled={!canBulkUpdate}
              onUpdated={() => queryClient.invalidateQueries({ queryKey: ['general-plan-rows', planType] }).then(() => undefined)}
              onClearSelected={() => setSelectedRowIds([])}
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void exportPlan()}
                disabled={!rows.data?.length || exportingPlan}
                className="inline-flex items-center gap-2 rounded-lg border border-brand-700 px-3 py-2 text-sm font-semibold text-brand-800 disabled:opacity-50"
              >
                <Download size={16} aria-hidden="true" />
                {exportingPlan ? 'جارٍ التصدير…' : 'تصدير Excel'}
              </button>
            </div>
            <div className="table-scroll general-plan-table-scroll"><table className="general-plan-table">
              <thead><tr>
                <th><input type="checkbox" aria-label="تحديد جميع صفوف الخطة" checked={allRowsSelected} onChange={(event) => setSelectedRowIds(event.target.checked ? allRowIds : [])} disabled={!canBulkUpdate} /></th>
                <th>المدرسة</th><th>التاريخ المخطط</th><th>المقاول</th><th>حالة التنفيذ</th><th>تاريخ الإنجاز</th><th>حالة التقرير</th><th>تاريخ إنجاز التقرير</th><th>الملاحظات</th><th>إجراء</th>
              </tr></thead>
              <tbody>{(rows.data ?? []).map((row) => <GeneralPlanRow
                key={row.id}
                row={row}
                selected={selectedRowIds.includes(row.id)}
                onSelect={(checked) => setSelectedRowIds((current) => checked
                  ? [...current, row.id]
                  : current.filter((id) => id !== row.id))}
                onSave={(status, notes, reportDone) => updateRow.mutate({ row, status, notes, reportDone })}
                onDelete={() => deletePlan.mutate({ rowId: row.id })}
                disabled={!canBulkUpdate || updateRow.isPending}
              />)}</tbody>
            </table></div>
          </>
        )}
      </section>
    </div>
  );
}

function GeneralPlanRow({ row, selected, onSelect, onSave, onDelete, disabled }: { row: GeneralRow; selected: boolean; onSelect: (checked: boolean) => void; onSave: (status: GeneralRow['status'], notes: string, reportDone: boolean) => void; onDelete?: () => void; disabled: boolean }) {
  const [status, setStatus] = useState(row.status);
  const [notes, setNotes] = useState(row.notes ?? '');
  const [reportDone, setReportDone] = useState(row.report_done);
  useEffect(() => setReportDone(row.report_done), [row.report_done]);
  return <tr>
    <td><input type="checkbox" aria-label={`تحديد ${row.school?.school_name ?? row.school_id}`} checked={selected} onChange={(event) => onSelect(event.target.checked)} disabled={disabled} /></td>
    <td>{row.school?.school_name ?? row.school_id}<small className="block text-xs text-slate-400">{row.school?.ministry_number}</small></td>
    <td>{row.planned_date}</td>
    <td>{row.contractor_name ?? '—'}</td>
    <td><select value={status} onChange={(event) => { if (event.target.value === 'pending' || event.target.value === 'in_progress' || event.target.value === 'complete' || event.target.value === 'cancelled') setStatus(event.target.value); }} disabled={disabled} className="rounded border border-slate-300 px-2 py-1"><option value="pending">لم يبدأ</option><option value="in_progress">جارٍ</option><option value="complete">مكتمل</option><option value="cancelled">ملغى</option></select></td>
    <td>{row.completed_at ?? '—'}</td>
    <td><select value={reportDone ? 'done' : 'pending'} onChange={(event) => setReportDone(event.target.value === 'done')} disabled={disabled} className="rounded border border-slate-300 px-2 py-1"><option value="pending">لم ينجز</option><option value="done">تم إنجاز التقرير</option></select></td>
    <td>{row.report_done_date ?? '—'}</td>
    <td><input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} disabled={disabled} className="max-w-40 rounded border border-slate-300 px-2 py-1" /></td>
    <td><button type="button" onClick={() => onSave(status, notes, reportDone)} disabled={disabled} className="rounded border border-slate-300 px-2 py-1 text-xs disabled:opacity-50">حفظ</button>{onDelete && <button type="button" onClick={onDelete} className="ms-2 text-xs text-rose-700 underline">حذف</button>}</td>
  </tr>;
}
