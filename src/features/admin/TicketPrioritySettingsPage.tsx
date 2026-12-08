import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { usePermission } from '../../app/permissionContext';
import { supabase } from '../../lib/supabase';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { TicketLayerSettingsPanel } from './TicketLayerSettingsPanel';
import {
  loadTicketPriorityRules,
  saveTicketPriorityRules,
  type TicketPriorityRule,
} from '../../domain/ticketPriorityRules';

const prioritySchema = z.object({
  id: z.string().uuid(),
  key: z.string(),
  label: z.string(),
  sort_order: z.number().int(),
  receive_hours: z.number().positive(),
  resolve_hours: z.number().positive(),
  warning_pct: z.number().int().min(0).max(100),
});

const priorityRowsSchema = z.array(prioritySchema).length(4);
const kpiSettingsSchema = z.object({ ticket_kpi_start_date: z.string().nullable() });
const valuesSchema = z.array(z.object({
  id: z.string().uuid(),
  receiveHours: z.number().positive(),
  resolveHours: z.number().positive(),
  warningRemainingPct: z.number().int().min(0).max(100),
})).length(4);

type Priority = z.infer<typeof prioritySchema>;
type PriorityFormValue = {
  id: string;
  receiveHours: string;
  resolveHours: string;
  warningRemainingPct: string;
};

async function loadPriorities(): Promise<Priority[]> {
  if (!supabase) throw new Error('يلزم إعداد Supabase.');
  const { data, error } = await supabase.from('ticket_priorities')
    .select('id,key,label,sort_order,receive_hours,resolve_hours,warning_pct')
    .order('sort_order');
  if (error) throw error;
  return priorityRowsSchema.parse(data);
}

function toFormValues(priorities: readonly Priority[]): PriorityFormValue[] {
  return priorities.map((priority) => ({
    id: priority.id,
    receiveHours: String(priority.receive_hours),
    resolveHours: String(priority.resolve_hours),
    warningRemainingPct: String(100 - priority.warning_pct),
  }));
}

export function TicketPrioritySettingsPage() {
  const canEdit = usePermission('tickets.settings');
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'priorities' | 'rules' | 'layers'>('priorities');
  const priorities = useQuery({
    queryKey: ['ticket-priority-slas'],
    queryFn: loadPriorities,
  });
  const [values, setValues] = useState<PriorityFormValue[]>([]);
  const [message, setMessage] = useState('');
  const [kpiStartDate, setKpiStartDate] = useState('2026-10-01');
  const kpiSettings = useQuery({
    queryKey: ['ticket-kpi-settings'],
    queryFn: async () => {
      if (!supabase) throw new Error('يلزم إعداد Supabase.');
      const { data, error } = await supabase
        .from('app_settings')
        .select(APP_SCHEMA_SELECT.appSettingsTicketKpi)
        .eq('id', 1)
        .maybeSingle();
      if (error) throw error;
      if (data === null) return '2026-10-01';
      const parsed = kpiSettingsSchema.safeParse(data);
      if (!parsed.success) throw new Error('إعداد تاريخ بداية احتساب KPI غير صالح.');
      return parsed.data.ticket_kpi_start_date || '2026-10-01';
    },
  });
  useEffect(() => {
    if (kpiSettings.data) setKpiStartDate(kpiSettings.data);
  }, [kpiSettings.data]);
  const priorityRules = useQuery({
    queryKey: ['ticket-priority-rules'],
    queryFn: loadTicketPriorityRules,
  });
  const [ruleDrafts, setRuleDrafts] = useState<TicketPriorityRule[]>([]);
  useEffect(() => {
    if (priorityRules.data) setRuleDrafts(priorityRules.data);
  }, [priorityRules.data]);

  const saveRules = useMutation({
    mutationFn: async (rules: TicketPriorityRule[]) => {
      if (!canEdit) throw new Error('تعديل إعدادات البلاغات غير مصرح.');
      await saveTicketPriorityRules(rules);
    },
    onSuccess: async () => {
      setMessage('تم حفظ قواعد الأولوية.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ticket-priority-rules'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-alert'] }),
        queryClient.invalidateQueries({ queryKey: ['open-ticket-references'] }),
      ]);
    },
    onError: (error: Error) => setMessage(`تعذر الحفظ: ${error.message}`),
  });

  useEffect(() => {
    if (priorities.data) setValues(toFormValues(priorities.data));
  }, [priorities.data]);

  const save = useMutation({
    mutationFn: async (settings: z.infer<typeof valuesSchema>) => {
      if (!supabase || !canEdit) throw new Error('تعديل إعدادات البلاغات غير مصرح.');
      const { error } = await supabase.rpc('save_ticket_priority_slas', {
        p_settings: settings.map((setting) => ({
          id: setting.id,
          receive_hours: setting.receiveHours,
          resolve_hours: setting.resolveHours,
          warning_remaining_pct: setting.warningRemainingPct,
        })),
      });

      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage('تم حفظ مهلات الأولويات وتسجيل التعديل في سجل التدقيق.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ticket-priority-slas'] }),
        queryClient.invalidateQueries({ queryKey: ['open-ticket-references'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-page'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-audit-log'] }),
      ]);
    },
    onError: (error: Error) => setMessage(`تعذر الحفظ: ${error.message}`),
  });

  const saveKpiStartDate = useMutation({
    mutationFn: async () => {
      if (!supabase || !canEdit) throw new Error('تعديل إعدادات البلاغات غير مصرح.');
      const { error } = await supabase.from('app_settings')
        .update({ ticket_kpi_start_date: kpiStartDate })
        .eq('id', 1);
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage('تم حفظ تاريخ بداية احتساب KPI.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ticket-kpi-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['ticket-period-analysis'] }),
        queryClient.invalidateQueries({ queryKey: ['open-ticket-references'] }),
      ]);
    },
    onError: (error: Error) => setMessage(`تعذر حفظ تاريخ KPI: ${error.message}`),
  });

  function setField(index: number, field: keyof Omit<PriorityFormValue, 'id'>, value: string) {
    setValues((current) => current.map((row, rowIndex) => (
      rowIndex === index ? { ...row, [field]: value } : row
    )));
    setMessage('');
  }

  function saveValues() {
    const parsed = valuesSchema.safeParse(values.map((value) => ({
      id: value.id,
      receiveHours: value.receiveHours.trim() === '' ? Number.NaN : Number(value.receiveHours),
      resolveHours: value.resolveHours.trim() === '' ? Number.NaN : Number(value.resolveHours),
      warningRemainingPct: value.warningRemainingPct.trim() === ''
        ? Number.NaN
        : Number(value.warningRemainingPct),
    })));
    if (!parsed.success) {
      setMessage('أدخل مهلة استلام وحل موجبة، ونسبة تحذير صحيحة من 0 إلى 100.');
      return;
    }
    save.mutate(parsed.data);
  }

  return (
    <div className="grid gap-5">
      <section>
        <p className="text-sm text-slate-500">إعداد مهلات متابعة البلاغات حسب الأولوية</p>
        <h2 className="mt-1 text-2xl font-bold text-brand-900">إعدادات البلاغات</h2>
      </section>
      <section className="card grid gap-5 p-5 md:p-6">
        <div role="tablist" aria-label="تبويبات إعدادات البلاغات" className="flex border-b border-slate-200">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'priorities'}
            aria-controls="ticket-priorities-panel"
            onClick={() => setActiveTab('priorities')}
            className={`border-b-2 px-4 py-2 text-sm font-bold ${activeTab === 'priorities' ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500'}`}
          >
            الأولويات
          </button>
          <button
            type="button"
            role="tab"
            id="ticket-layers-tab"
            aria-selected={activeTab === 'layers'}
            aria-controls="ticket-layers-panel"
            onClick={() => setActiveTab('layers')}
            className={`border-b-2 px-4 py-2 text-sm font-bold ${activeTab === 'layers' ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500'}`}
          >
            نصوص الطبقات
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'rules'}
            aria-controls="ticket-priority-rules-panel"
            onClick={() => setActiveTab('rules')}
            className={`border-b-2 px-4 py-2 text-sm font-bold ${activeTab === 'rules' ? 'border-brand-700 text-brand-800' : 'border-transparent text-slate-500'}`}
          >
            قواعد الأولوية
          </button>
        </div>
        {activeTab === 'priorities' && <div id="ticket-priorities-panel" role="tabpanel" className="grid gap-4">
          <p className="text-sm leading-6 text-slate-600">
            حدّد مهلة الاستلام والحل بالساعات، ونسبة الوقت المتبقي التي يبدأ عندها التحذير.
          </p>
          {priorities.error && (
            <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
              تعذر تحميل الأولويات: {priorities.error.message}
            </p>
          )}
          {priorities.isLoading ? <p role="status">جارٍ تحميل الأولويات…</p> : (
            <div className="table-scroll">
              <table className="min-w-[700px] text-sm">
                <thead>
                  <tr>
                    <th scope="col">الأولوية</th>
                    <th scope="col">مهلة الاستلام (ساعة)</th>
                    <th scope="col">مهلة الحل (ساعة)</th>
                    <th scope="col">التحذير عند بقاء (%)</th>
                  </tr>
                </thead>
                <tbody>
                  {priorities.data?.map((priority, index) => (
                    <tr key={priority.id}>
                      <th scope="row" className="whitespace-nowrap">{priority.label}</th>
                      <td>
                        <input
                          type="number"
                          min="0.000001"
                          step="any"
                          required
                          value={values[index]?.receiveHours ?? ''}
                          aria-label={`مهلة الاستلام لأولوية ${priority.label} بالساعات`}
                          onChange={(event) => setField(index, 'receiveHours', event.target.value)}
                          className="w-32 rounded-lg border border-slate-300 px-3 py-2 font-normal"
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0.000001"
                          step="any"
                          required
                          value={values[index]?.resolveHours ?? ''}
                          aria-label={`مهلة الحل لأولوية ${priority.label} بالساعات`}
                          onChange={(event) => setField(index, 'resolveHours', event.target.value)}
                          className="w-32 rounded-lg border border-slate-300 px-3 py-2 font-normal"
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          required
                          value={values[index]?.warningRemainingPct ?? ''}
                          aria-label={`نسبة التحذير لأولوية ${priority.label}`}
                          onChange={(event) => setField(index, 'warningRemainingPct', event.target.value)}
                          className="w-32 rounded-lg border border-slate-300 px-3 py-2 font-normal"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div>
            <button
              type="button"
              disabled={priorities.isLoading || !priorities.data || save.isPending}
              onClick={saveValues}
              className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {save.isPending ? 'جارٍ الحفظ…' : 'حفظ الأولويات'}
            </button>
            {message && <p role={message.startsWith('تعذر') ? 'alert' : 'status'} className="mt-3 text-sm text-slate-700">{message}</p>}
          </div>
          <div className="grid gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="grid gap-1 text-sm font-semibold text-slate-800">
              بداية احتساب KPI للبلاغات
              <span className="text-xs font-normal text-slate-500">الفترة السابقة لهذا التاريخ تُعد فترة سماح ولا تدخل في الالتزام التراكمي.</span>
              <input
                type="date"
                value={kpiStartDate}
                onChange={(event) => setKpiStartDate(event.target.value)}
                disabled={!canEdit || kpiSettings.isPending}
                className="w-fit rounded-lg border border-slate-300 px-3 py-2"
              />
            </label>
            <button
              type="button"
              onClick={() => saveKpiStartDate.mutate()}
              disabled={!canEdit || saveKpiStartDate.isPending || !kpiStartDate}
              className="rounded-lg border border-brand-300 px-4 py-2 text-sm font-bold text-brand-800 disabled:opacity-50"
            >
              {saveKpiStartDate.isPending ? 'جارٍ الحفظ…' : 'حفظ تاريخ KPI'}
            </button>
            {kpiSettings.error && <p role="alert" className="text-sm text-rose-800">تعذر تحميل إعداد تاريخ KPI: {kpiSettings.error.message}</p>}
          </div>
        </div>}
      </section>
      {activeTab === 'rules' && (
        <div id="ticket-priority-rules-panel" role="tabpanel" className="card grid gap-4 p-5 md:p-6">
          <p className="text-sm leading-6 text-slate-600">
            تتحقق المطابقة من وصف البلاغ بعد تطبيع الهمزات والتشكيل. هذه قواعد نصية فقط دون ذكاء اصطناعي.
          </p>
          {priorityRules.isLoading ? <p role="status">جارٍ تحميل قواعد الأولوية…</p> : (
            <div className="table-scroll">
              <table className="min-w-[760px] text-sm">
                <thead>
                  <tr>
                    <th scope="col">الكلمات المفتاحية، مفصولة بفواصل</th>
                    <th scope="col">الأولوية المتوقعة الدنيا</th>
                    <th scope="col">إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  {ruleDrafts.map((rule, index) => (
                    <tr key={rule.id}>
                      <td>
                        <input
                          value={rule.keywords.join('، ')}
                          onChange={(event) => setRuleDrafts((current) => current.map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, keywords: event.target.value.split(/[,،]/).map((keyword) => keyword.trim()).filter(Boolean) }
                              : item))}
                          className="w-full min-w-[390px] rounded-lg border border-slate-300 px-3 py-2"
                          aria-label="الكلمات المفتاحية"
                        />
                      </td>
                      <td>
                        <select
                          value={rule.expectedPriority}
                          onChange={(event) => setRuleDrafts((current) => current.map((item, itemIndex) =>
                            itemIndex === index ? { ...item, expectedPriority: event.target.value } : item))}
                          className="rounded-lg border border-slate-300 px-3 py-2"
                        >
                          {['حرج', 'مرتفع', 'متوسط', 'منخفض'].map((priority) => (
                            <option key={priority} value={priority}>{priority}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          onClick={() => setRuleDrafts((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                          className="rounded-lg border border-rose-200 px-3 py-2 font-bold text-rose-700"
                        >
                          حذف
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setRuleDrafts((current) => [...current, {
                id: `rule-${Date.now()}`,
                keywords: [],
                expectedPriority: 'حرج',
              }])}
              className="rounded-lg border border-brand-200 px-4 py-2 text-sm font-bold text-brand-800"
            >
              إضافة قاعدة
            </button>
            <button
              type="button"
              disabled={saveRules.isPending}
              onClick={() => {
                const invalid = ruleDrafts.some((rule) => !rule.keywords.length);
                if (invalid) {
                  setMessage('أدخل كلمة مفتاحية واحدة على الأقل لكل قاعدة.');
                  return;
                }
                saveRules.mutate(ruleDrafts);
              }}
              className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
            >
              {saveRules.isPending ? 'جارٍ الحفظ…' : 'حفظ قواعد الأولوية'}
            </button>
          </div>
          {message && <p role={message.startsWith('تعذر') || message.startsWith('أدخل') ? 'alert' : 'status'} className="text-sm text-slate-700">{message}</p>}
        </div>
      )}
      {activeTab === 'layers' && <div id="ticket-layers-panel" role="tabpanel" aria-labelledby="ticket-layers-tab">
        <TicketLayerSettingsPanel />
      </div>}
    </div>
  );
}
