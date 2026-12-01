import { useCallback, useEffect, useState } from 'react';
import { normalizeImportName } from '../../domain/imports';
import { getUnlinkedPlanNames } from '../../domain/planNameLinking';
import { isSupervisorEligibleEmployee } from '../../domain/workforce';
import { supabase } from '../../lib/supabase';
import { loadActivePlanIds } from '../../lib/activePlanIds';
import { usePermission } from '../../app/permissionContext';

type Person = { id: string; full_name: string };
type Unlinked = { name: string; employee: Person | null };

export function PlanNameLinkingPage() {
  const [items, setItems] = useState<Unlinked[]>([]);
  const [employees, setEmployees] = useState<Person[]>([]);
  const [message, setMessage] = useState('');
  const canManage = usePermission('settings.view');
  const load = useCallback(async () => {
    if (!supabase || !canManage) return;
    const [monthlyPlanIds, generalPlanIds] = await Promise.all([
      loadActivePlanIds('monthly_plans'),
      loadActivePlanIds('general_plans'),
    ]);
    const [monthly, general, staff, aliases] = await Promise.all([
      monthlyPlanIds.length
        ? supabase.from('monthly_plan_rows').select('supervisor_id,supervisor_name').in('plan_id', monthlyPlanIds).is('supervisor_id', null).not('supervisor_name', 'is', null)
        : Promise.resolve({ data: [], error: null }),
      generalPlanIds.length
        ? supabase.from('general_plan_rows').select('supervisor_name').in('plan_id', generalPlanIds).not('supervisor_name', 'is', null)
        : Promise.resolve({ data: [], error: null }),
      supabase.from('employees').select('id,full_name,category,job_title').order('full_name'),
      supabase.from('supervisor_aliases').select('alias_normalised'),
    ]);
    if (monthly.error || general.error || staff.error || aliases.error) throw monthly.error ?? general.error ?? staff.error ?? aliases.error;
    const names = [...(monthly.data ?? []), ...(general.data ?? [])]
      .map((row) => String(row.supervisor_name ?? '').trim())
      .filter(Boolean);
    const uniqueNames = getUnlinkedPlanNames(names, (aliases.data ?? []).map((alias) => alias.alias_normalised));
    const eligibleSupervisors = (staff.data ?? [])
      .filter((employee) => isSupervisorEligibleEmployee({
        category: employee.category,
        jobTitle: employee.job_title,
      }))
      .map(({ id, full_name }) => ({ id, full_name }));
    setEmployees(eligibleSupervisors);
    setItems(uniqueNames.map((name) => {
      const key = normalizeImportName(name);
      return { name, employee: eligibleSupervisors.find((candidate) => normalizeImportName(candidate.full_name) === key) ?? null };
    }));
  }, [canManage]);
  useEffect(() => { void load().catch((error: Error) => setMessage(error.message)); }, [load]);
  async function link(item: Unlinked, employeeId: string) {
    if (!supabase || !canManage) return;
    const { error } = await supabase.from('supervisor_aliases').upsert({ alias_normalised: normalizeImportName(item.name), employee_id: employeeId });
    if (error) { setMessage(error.message); return; }
    const { error: relinkError } = await supabase.rpc('relink_plan_names');
    if (relinkError) { setMessage(`حُفظ الاسم لكن تعذرت إعادة ربط صفوف الخطط: ${relinkError.message}`); return; }
    setMessage('تم ربط الاسم وإعادة ربط صفوف الخطط.');
    await load();
  }
  if (!canManage) return <section className="card p-6">هذه الشاشة متاحة لمدير النظام ومدير المشروع.</section>;
  return <section className="card grid gap-4 p-5"><div><h2 className="text-xl font-bold">ربط الأسماء بالموظفين</h2><p className="text-sm text-slate-500">الأسماء غير المرتبطة لا تمنع الاستيراد.</p></div>
    <button type="button" className="justify-self-start rounded-lg border px-3 py-2 text-sm" onClick={async () => { for (const item of items.filter((candidate) => candidate.employee)) await link(item, item.employee!.id); }}>ربط كل التطابقات الدقيقة</button>
    {items.length === 0 ? <p className="text-sm text-slate-500">لا توجد أسماء غير مرتبطة.</p> : <div className="table-scroll"><table><thead><tr><th>الاسم</th><th>اقتراح الموظف</th><th>إجراء</th></tr></thead><tbody>{items.map((item) => <tr key={item.name}><td>{item.name}</td><td>{item.employee?.full_name ?? 'لا يوجد اقتراح'}</td><td><select defaultValue={item.employee?.id ?? ''} onChange={(event) => { if (event.target.value) void link(item, event.target.value); }}><option value="">اختر موظفاً</option>{employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.full_name}</option>)}</select></td></tr>)}</tbody></table></div>}
    {message && <p role="status" className="text-sm">{message}</p>}</section>;
}
