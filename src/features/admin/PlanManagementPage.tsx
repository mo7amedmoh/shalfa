import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { loadXlsx } from '../../lib/xlsx';
import { assertUniquePlanName, customPlanCreateSchema, customPlanTypeSchema, describeDatabaseError, type CustomPlanType } from '../../domain/customPlans';
import { buildPlanVisibilityGroups, canDeletePlanSection, canManagePlanVisibility, type PlanVisibilityItem } from '../../domain/planVisibility';
import { assertUniquePlanSectionName, planSectionSchema } from '../../domain/planSections';
import type { UserProfile } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import { usePlanSections } from '../../lib/usePlanSections';
import { CustomPlanTypeDialog } from '../plans/CustomPlanTypeDialog';
import { exportAllPlans } from './exportAllPlans';

const typeListSchema = z.array(customPlanTypeSchema);
const sectionDeleteCountsSchema = z.object({
  deleted_rows: z.number().int().nonnegative(),
  deleted_plans: z.number().int().nonnegative(),
});

async function loadTypes(): Promise<CustomPlanType[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('custom_plan_types')
    .select('id,name,cadence,scope,track_visit_report,group_key,created_at,is_active').order('created_at');
  if (error) throw error;
  return typeListSchema.parse(data);
}

export function PlanManagementPage({ profile }: { profile: UserProfile }) {
  const queryClient = useQueryClient();
  const [dialogGroup, setDialogGroup] = useState<'monthly' | 'general' | null>(null);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [exportMessage, setExportMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const [updatingVisibilityId, setUpdatingVisibilityId] = useState<string | null>(null);
  const [renamingSectionKey, setRenamingSectionKey] = useState<string | null>(null);
  const [preparingSectionKey, setPreparingSectionKey] = useState<string | null>(null);
  const [sectionDeleteItem, setSectionDeleteItem] = useState<PlanVisibilityItem | null>(null);
  const [sectionDeleteName, setSectionDeleteName] = useState('');
  const [sectionDeleteBusy, setSectionDeleteBusy] = useState(false);
  const [sectionDeleteError, setSectionDeleteError] = useState('');
  const canManageVisibility = canManagePlanVisibility(profile.role);
  const planSections = usePlanSections();
  const types = useQuery({ queryKey: ['custom-plan-types'], queryFn: loadTypes });

  async function handleExportAllPlans() {
    setExporting(true);
    setExportMessage('جارٍ تحميل جميع الخطط وتجهيز ملف Excel…');
    try {
      const counts = await exportAllPlans();
      setExportMessage(
        `تم التصدير: ${counts.summaryRows} صفًا في ورقة ملخص الخطط، تمثل ${counts.records} سجل خطة.`,
      );
    } catch (error) {
      setExportMessage(`تعذر تصدير الخطط: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExporting(false);
    }
  }

  async function prepareSectionDataDeletion(item: PlanVisibilityItem) {
    setActionError('');
    setMessage('');
    setPreparingSectionKey(item.targetId);
    setExporting(true);
    try {
      if (!canDeletePlanSection(profile.role, item.isActive)) {
        throw new Error('حذف بيانات القسم متاح للأدمن ومدير المشروع للأقسام المعطّلة فقط.');
      }
      await exportAllPlans(item.targetId);
      setMessage(`تم تنزيل نسخة Excel الاحتياطية لقسم «${item.name}».`);
      setSectionDeleteName('');
      setSectionDeleteError('');
      setSectionDeleteItem(item);
    } catch (error) {
      console.error('Plan section backup export failed', error);
      setActionError(`تعذر تجهيز النسخة الاحتياطية لقسم «${item.name}»، ولم تُحذف أي بيانات: ${describeDatabaseError(error)}`);
    } finally {
      setPreparingSectionKey(null);
      setExporting(false);
    }
  }

  async function confirmSectionDataDeletion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const item = sectionDeleteItem;
    if (!item) return;
    if (sectionDeleteName !== item.name) {
      setSectionDeleteError(`اكتب اسم القسم كما يظهر: ${item.name}`);
      return;
    }

    setSectionDeleteError('');
    setSectionDeleteBusy(true);
    try {
      if (!canDeletePlanSection(profile.role, item.isActive)) {
        throw new Error('لا يمكن حذف بيانات قسم مفعّل أو دون صلاحية مناسبة.');
      }
      if (!supabase) throw new Error('يلزم إعداد Supabase.');
      const { data, error } = await supabase.rpc('delete_plan_section_data', { p_key: item.targetId });
      if (error) throw error;
      const counts = sectionDeleteCountsSchema.parse(data);
      setSectionDeleteItem(null);
      setSectionDeleteName('');
      setMessage(`تم حذف ${counts.deleted_rows} صفًا من ${counts.deleted_plans} خطة في قسم «${item.name}».`);
      await queryClient.invalidateQueries();
    } catch (error) {
      console.error('Plan section data deletion failed', error);
      setSectionDeleteError(`تعذر حذف بيانات القسم: ${describeDatabaseError(error)}`);
    } finally {
      setSectionDeleteBusy(false);
    }
  }

  async function updateVisibility(item: PlanVisibilityItem, active: boolean) {
    setActionError('');
    setMessage('');
    setUpdatingVisibilityId(item.id);
    try {
      if (!canManageVisibility) throw new Error('تعديل حالة الخطط متاح للأدمن ومدير المشروع فقط.');
      if (!supabase) throw new Error('يلزم إعداد Supabase.');
      if (item.source === 'section') {
        const { data, error } = await supabase.from('plan_sections')
          .update({ is_active: active }).eq('key', item.targetId).select('key').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('لم يتم العثور على القسم المطلوب.');
      } else {
        const { data, error } = await supabase.from('custom_plan_types')
          .update({ is_active: active }).eq('id', item.targetId).select('id').maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('لم يتم العثور على الخطة المخصصة المطلوبة.');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['plan-sections'] }),
        queryClient.invalidateQueries({ queryKey: ['custom-plan-types'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-settings-hub'] }),
      ]);
      setMessage(`تم ${active ? 'تفعيل' : 'إيقاف'} «${item.name}» بنجاح.`);
    } catch (error) {
      console.error('Plan visibility update failed', error);
      setActionError(`تعذر تحديث حالة «${item.name}»: ${describeDatabaseError(error)}`);
    } finally {
      setUpdatingVisibilityId(null);
    }
  }

  async function renameType(type: CustomPlanType, name: string) {
    setActionError('');
    if (!supabase) throw new Error('يلزم إعداد Supabase.');
    const parsedName = customPlanCreateSchema.shape.name.parse(name);
    const { data: currentTypes, error: listError } = await supabase.from('custom_plan_types').select('id,name');
    if (listError) throw listError;
    assertUniquePlanName(parsedName, currentTypes ?? [], type.id);
    const { data: sections, error: sectionsError } = await supabase.from('plan_sections')
      .select('key,kind,display_name,is_active,sort_order,updated_at');
    if (sectionsError) throw sectionsError;
    assertUniquePlanSectionName(parsedName, planSectionSchema.array().parse(sections), [], undefined);
    const { error } = await supabase.from('custom_plan_types').update({ name: parsedName }).eq('id', type.id);
    if (error) throw error;
    await queryClient.invalidateQueries({ queryKey: ['custom-plan-types'] });
  }

  async function renameSection(key: string, name: string) {
    setActionError('');
    setMessage('');
    setRenamingSectionKey(key);
    try {
      if (!canManageVisibility) throw new Error('إعادة تسمية الأقسام متاحة للأدمن ومدير المشروع فقط.');
      if (!supabase) throw new Error('يلزم إعداد Supabase.');
      const parsedName = customPlanCreateSchema.shape.name.parse(name);
      const [sectionsResult, typesResult] = await Promise.all([
        supabase.from('plan_sections').select('key,kind,display_name,is_active,sort_order,updated_at'),
        supabase.from('custom_plan_types').select('name'),
      ]);
      if (sectionsResult.error) throw sectionsResult.error;
      if (typesResult.error) throw typesResult.error;
      const sections = planSectionSchema.array().parse(sectionsResult.data);
      const uniqueName = assertUniquePlanSectionName(
        parsedName,
        sections,
        (typesResult.data ?? []).map((type) => type.name),
        key,
      );
      const { data, error } = await supabase.from('plan_sections')
        .update({ display_name: uniqueName }).eq('key', key).select('key').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('لم يتم العثور على القسم المطلوب.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['plan-sections'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-settings-hub'] }),
      ]);
    } finally {
      setRenamingSectionKey(null);
    }
  }

  async function deleteType(type: CustomPlanType) {
    if (window.prompt(`اكتب حذف لتأكيد الحذف النهائي للخطة "${type.name}":`) !== 'حذف') return;
    setActionError('');
    try {
      if (!supabase) throw new Error('يلزم إعداد Supabase.');
      const { data: plans, error: plansError } = await supabase.from('custom_plans').select('id,period').eq('type_id', type.id);
      if (plansError) throw plansError;
      const planIds = (plans ?? []).map((plan) => plan.id);
      const { data: rows, error: rowsError } = planIds.length
        ? await supabase.from('custom_plan_rows').select('*').in('plan_id', planIds)
        : { data: [], error: null };
      if (rowsError) throw rowsError;
      const XLSX = await loadXlsx();
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(plans ?? []), 'الفترات');
      XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows ?? []), 'الصفوف');
      XLSX.writeFile(book, `نسخة-احتياطية-${type.name}.xlsx`);
      const { error } = await supabase.from('custom_plan_types').delete().eq('id', type.id);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['custom-plan-types'] });
    } catch (error) {
      console.error('Custom plan deletion failed', error);
      setActionError(`تعذر حذف الخطة: ${describeDatabaseError(error)}`);
    }
  }

  async function checkSchema() {
    if (!supabase) return;
    const { error } = await supabase.from('custom_plan_types').select('id,group_key').limit(1);
    setMessage(error
      ? `فحص المخطط: تنقص أعمدة/تغييرات ترحيل 202611060005_custom_plan_group_and_audit.sql. ${error.message}`
      : 'فحص المخطط: أعمدة الخطط المخصصة موجودة وجاهزة.');
    if (error) console.error('Custom plan schema check failed', error);
  }

  const active = (types.data ?? []).filter((type) => type.is_active);
  const hidden = (types.data ?? []).filter((type) => !type.is_active);
  const visibilityGroups = buildPlanVisibilityGroups(planSections.data ?? [], types.data ?? []);
  const visibilityLoadError = Boolean(planSections.error || types.error);
  return <section className="grid gap-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-sm text-slate-500">الإعدادات</p><h2 className="text-2xl font-bold text-brand-900">إدارة الخطط</h2></div>
      {canManageVisibility && <button type="button" onClick={() => void checkSchema()} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">فحص المخطط</button>}
    </div>
    {message && <p role="status" className="rounded-lg bg-slate-50 p-3 text-sm">{message}</p>}
    {actionError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{actionError}</p>}
    {canManageVisibility && <>
      <section className="card flex flex-wrap items-center justify-between gap-4 p-5">
      <div>
        <h3 className="font-bold">تصدير جميع الخطط</h3>
        <p className="mt-1 text-sm text-slate-500">يشمل الخطط الشهرية والعامة والخطط المخصصة، مع جميع الفترات والسجلات.</p>
        {exportMessage && <p role="status" aria-live="polite" className="mt-2 text-sm text-slate-700">{exportMessage}</p>}
      </div>
      <button
        type="button"
        onClick={() => void handleExportAllPlans()}
        disabled={exporting}
        aria-busy={exporting}
        className="inline-flex items-center gap-2 rounded-lg bg-brand-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
      >
        <Download size={17} aria-hidden="true" />
        {exporting ? 'جارٍ التصدير…' : 'تصدير Excel'}
      </button>
    </section>
    <section className="card grid gap-3 p-5">
      <h3 className="font-bold">إنشاء خطة مخصصة</h3>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setDialogGroup('monthly')} className="rounded-lg border border-brand-200 px-3 py-2 text-sm font-semibold text-brand-800">+ إضافة خطة شهرية</button>
        <button type="button" onClick={() => setDialogGroup('general')} className="rounded-lg border border-brand-200 px-3 py-2 text-sm font-semibold text-brand-800">+ إضافة خطة عامة</button>
      </div>
      </section>
    </>}
    <section className="card grid gap-4 p-5">
      <div>
        <h3 className="font-bold">الخطط الظاهرة</h3>
        <p className="mt-1 text-sm leading-7 text-slate-600">القسم المتوقف يختفي من خطط الزيارات ومتابعة حالة الخطط ولوحة المتابعة لكل المستخدمين. تعطيل القسم لا يحذف البيانات؛ حذفها متاح للأدمن ومدير المشروع بعد تنزيل نسخة احتياطية وتأكيد اسم القسم.</p>
        {!canManageVisibility && <p className="mt-1 text-xs text-slate-500">عرض فقط؛ التعديل متاح للأدمن ومدير المشروع.</p>}
      </div>
      {planSections.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذر تحميل الأقسام الثابتة: {planSections.error.message}</p>}
      {types.error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذر تحميل الخطط المخصصة: {types.error.message}</p>}
      {!visibilityLoadError && (planSections.isLoading || types.isLoading ? <p role="status">جارٍ تحميل الخطط الظاهرة…</p> : (
        <div className="grid gap-5">
          {visibilityGroups.map((group) => (
            <section key={group.kind} className="grid gap-2">
              <h4 className="text-sm font-bold text-brand-800">{group.label}</h4>
              {group.items.map((item) => {
                const disabled = !canManageVisibility || updatingVisibilityId !== null || renamingSectionKey !== null
                  || exporting || preparingSectionKey !== null || sectionDeleteBusy || sectionDeleteItem !== null;
                if (item.source === 'section') {
                  return <PlanSectionItem
                    key={item.id}
                    item={item}
                    canRename={canManageVisibility}
                    canDeleteData={canDeletePlanSection(profile.role, item.isActive)}
                    disabled={disabled}
                    preparingData={preparingSectionKey === item.targetId}
                    deletingData={sectionDeleteBusy && sectionDeleteItem?.targetId === item.targetId}
                    onRename={(name) => renameSection(item.targetId, name)}
                    onToggle={(active) => updateVisibility(item, active)}
                    onDeleteData={() => void prepareSectionDataDeletion(item)}
                  />;
                }
                return <div key={item.id} className="flex items-center justify-between gap-4 border-b border-slate-100 py-3 last:border-0">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800">{item.name}</p>
                    <p className="text-xs text-slate-500">خطة مخصصة</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`text-xs font-semibold ${item.isActive ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {item.isActive ? 'مفعّلة' : 'معطّلة'}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={item.isActive}
                      aria-label={`${item.isActive ? 'إيقاف' : 'تفعيل'} ${item.name}`}
                      disabled={disabled}
                      onClick={() => void updateVisibility(item, !item.isActive)}
                      className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60 ${item.isActive ? 'bg-emerald-600' : 'bg-slate-400'}`}
                    >
                      <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${item.isActive ? 'right-0.5' : 'left-0.5'}`} />
                    </button>
                  </div>
                </div>;
              })}
              {!group.items.length && <p className="text-sm text-slate-500">لا توجد خطط في هذه المجموعة.</p>}
            </section>
          ))}
        </div>
      ))}
    </section>
    {canManageVisibility && <>
      <section className="card grid gap-3 p-5"><h3 className="font-bold">الخطط المفعّلة</h3>
        {active.map((type) => <PlanItem key={type.id} type={type} onRename={(name) => renameType(type, name)} onDelete={() => void deleteType(type)} />)}
        {!active.length && <p className="text-sm text-slate-500">لا توجد خطط مفعّلة.</p>}
      </section>
      <section className="card grid gap-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold">الخطط غير المفعّلة ({hidden.length})</h3>
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showInactive} onChange={(event) => setShowInactive(event.target.checked)} />
            إظهار الخطط غير المفعّلة
          </label>
        </div>
        {showInactive && hidden.map((type) => <PlanItem key={type.id} type={type} onRename={(name) => renameType(type, name)} onDelete={() => void deleteType(type)} />)}
        {showInactive && !hidden.length && <p className="text-sm text-slate-500">لا توجد خطط غير مفعّلة.</p>}
      </section>
      {dialogGroup && <CustomPlanTypeDialog profile={profile} group={dialogGroup} onClose={() => setDialogGroup(null)} />}
    </>}
    {sectionDeleteItem && <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-slate-950/40 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="section-delete-title" className="grid w-full max-w-lg gap-4 rounded-2xl bg-white p-5 shadow-2xl">
        <div>
          <h3 id="section-delete-title" className="text-lg font-bold text-rose-800">حذف بيانات القسم</h3>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            تم تنزيل نسخة Excel الاحتياطية. لتأكيد حذف الخطط وصفوفها، اكتب اسم القسم «{sectionDeleteItem.name}» كما هو.
          </p>
        </div>
        <form onSubmit={(event) => void confirmSectionDataDeletion(event)} className="grid gap-3">
          <label htmlFor="section-delete-name" className="text-sm font-semibold">اسم القسم</label>
          <input
            id="section-delete-name"
            autoFocus
            required
            value={sectionDeleteName}
            onChange={(event) => setSectionDeleteName(event.target.value)}
            disabled={sectionDeleteBusy}
            className="rounded-lg border border-slate-300 px-3 py-2"
          />
          {sectionDeleteError && <p role="alert" className="text-sm text-rose-700">{sectionDeleteError}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => { setSectionDeleteItem(null); setSectionDeleteName(''); setSectionDeleteError(''); }}
              disabled={sectionDeleteBusy}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={sectionDeleteBusy || sectionDeleteName !== sectionDeleteItem.name}
              className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {sectionDeleteBusy ? 'جارٍ الحذف…' : 'تأكيد حذف البيانات'}
            </button>
          </div>
        </form>
      </section>
    </div>}
  </section>;
}

function PlanItem({ type, onRename, onDelete }: {
  type: CustomPlanType;
  onRename: (name: string) => Promise<void>;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(type.name);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await onRename(name);
      setEditing(false);
    } catch (reason) {
      console.error('Custom plan rename failed', reason);
      setError(reason instanceof z.ZodError ? reason.issues[0]?.message ?? 'تحقق من الاسم.' : describeDatabaseError(reason));
    } finally {
      setSaving(false);
    }
  }

  return <div className="grid gap-2 border-b border-slate-100 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
    <div>
      {editing
        ? <form onSubmit={(event) => void saveName(event)} className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={`plan-name-${type.id}`}>اسم الخطة</label>
          <input id={`plan-name-${type.id}`} autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={120} className="min-w-52 rounded-lg border border-slate-300 px-3 py-2" />
          <button type="submit" disabled={saving} className="rounded-lg bg-brand-700 px-3 py-2 font-semibold text-white disabled:opacity-50">{saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
          <button type="button" disabled={saving} onClick={() => { setName(type.name); setError(''); setEditing(false); }} className="rounded-lg border border-slate-300 px-3 py-2">إلغاء</button>
        </form>
        : <div className="flex flex-wrap items-center gap-2">
          <span>{type.name} · {type.group_key === 'monthly' ? 'شهرية' : 'عامة'} · {type.cadence === 'monthly' ? 'شهرية' : 'سنوية'}</span>
          <button type="button" onClick={() => { setName(type.name); setError(''); setEditing(true); }} className="text-brand-700 underline">إعادة تسمية</button>
        </div>}
      {!type.is_active && <span className="mt-1 inline-block w-fit rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">غير مفعّلة</span>}
      {error && <p role="alert" className="mt-1 text-rose-700">{error}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={onDelete} className="text-xs text-rose-700 underline">حذف نهائي</button>
    </div>
  </div>;
}

function PlanSectionItem({ item, canRename, canDeleteData, disabled, preparingData, deletingData, onRename, onToggle, onDeleteData }: {
  item: PlanVisibilityItem;
  canRename: boolean;
  canDeleteData: boolean;
  disabled: boolean;
  preparingData: boolean;
  deletingData: boolean;
  onRename: (name: string) => Promise<void>;
  onToggle: (active: boolean) => Promise<void>;
  onDeleteData: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await onRename(name);
      setEditing(false);
    } catch (reason) {
      console.error('Plan section rename failed', reason);
      setError(reason instanceof z.ZodError ? reason.issues[0]?.message ?? 'تحقق من الاسم.' : describeDatabaseError(reason));
    } finally {
      setSaving(false);
    }
  }

  return <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 py-3 last:border-0">
    <div className="min-w-0">
      {editing
        ? <form onSubmit={(event) => void saveName(event)} className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor={`section-name-${item.targetId}`}>اسم القسم</label>
          <input id={`section-name-${item.targetId}`} autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={120} className="min-w-52 rounded-lg border border-slate-300 px-3 py-2" />
          <button type="submit" disabled={saving || disabled} className="rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? 'جارٍ الحفظ…' : 'حفظ'}</button>
          <button type="button" disabled={saving} onClick={() => { setName(item.name); setError(''); setEditing(false); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">إلغاء</button>
        </form>
        : <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-800">{item.name}</span>
          {canRename && <button type="button" disabled={disabled} onClick={() => { setName(item.name); setError(''); setEditing(true); }} className="text-sm text-brand-700 underline disabled:opacity-50">إعادة تسمية</button>}
        </div>}
      <p className="text-xs text-slate-500">قسم ثابت</p>
      {error && <p role="alert" className="mt-1 text-sm text-rose-700">{error}</p>}
    </div>
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
      <span className={`text-xs font-semibold ${item.isActive ? 'text-emerald-700' : 'text-slate-500'}`}>
        {item.isActive ? 'مفعّلة' : 'معطّلة'}
      </span>
      {canDeleteData && <button
        type="button"
        disabled={disabled || preparingData || deletingData}
        onClick={onDeleteData}
        aria-busy={preparingData || deletingData}
        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-semibold text-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Trash2 size={14} aria-hidden="true" />
        {preparingData ? 'جارٍ تجهيز النسخة…' : deletingData ? 'جارٍ الحذف…' : 'حذف بيانات القسم'}
      </button>}
      <button
        type="button"
        role="switch"
        aria-checked={item.isActive}
        aria-label={`${item.isActive ? 'إيقاف' : 'تفعيل'} ${item.name}`}
        disabled={disabled}
        onClick={() => void onToggle(!item.isActive)}
        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60 ${item.isActive ? 'bg-emerald-600' : 'bg-slate-400'}`}
      >
        <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${item.isActive ? 'right-0.5' : 'left-0.5'}`} />
      </button>
    </div>
  </div>;
}
