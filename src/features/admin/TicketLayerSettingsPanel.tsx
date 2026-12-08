import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { normalizeTicketText } from '../../domain/ticketAnalysis';
import { ticketCategoryRowSchema } from '../../domain/ticketDatabaseSchema';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { UnmappedTicketLayersAlert } from '../tickets/UnmappedTicketLayersAlert';

const responsibilitySchema = z.enum(['maintenance', 'cleaning', 'contractor_safety', 'contractor_elevators']);
const layerSettingSchema = z.object({
  id: z.string().uuid().nullable(),
  kind: z.enum(['layer2', 'layer3']),
  raw_key: z.string(),
  display_text: z.string(),
  category_id: z.string().uuid().nullable(),
  responsibility_override: responsibilitySchema.nullable(),
  ticket_count: z.coerce.number().int().nonnegative(),
  is_mapped: z.boolean(),
});
const layerSettingsSchema = z.array(layerSettingSchema);
const categoriesSchema = z.array(ticketCategoryRowSchema);

type ResponsibilityOverride = z.infer<typeof responsibilitySchema>;
type LayerSetting = z.infer<typeof layerSettingSchema>;
type Category = z.infer<typeof ticketCategoryRowSchema>;
type LayerDraft = { categoryId: string; responsibilityOverride: ResponsibilityOverride | '' };
type LayerKind = LayerSetting['kind'];

const emptyCategories: Category[] = [];
const emptyLayerSettings: LayerSetting[] = [];
const layerKindLabels: Record<LayerKind, string> = { layer2: 'الطبقة 2', layer3: 'الطبقة 3' };
const responsibilityLabels: Record<ResponsibilityOverride, string> = {
  maintenance: 'مشرف صيانة',
  cleaning: 'مشرف نظافة',
  contractor_safety: 'مقاول الأمن والسلامة',
  contractor_elevators: 'مقاول المصاعد',
};

async function loadLayerSettings() {
  const client = supabase;
  if (!client) throw new Error('يلزم إعداد Supabase.');
  const [settingRows, categoryRows] = await Promise.all([
    fetchAllPages<unknown>((from, to) => client.rpc('get_ticket_layer_settings').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_categories')
      .select('id,key,label,sort_order,responsibility')
      .order('sort_order').range(from, to)),
  ]);
  return {
    settings: layerSettingsSchema.parse(settingRows),
    categories: categoriesSchema.parse(categoryRows),
  };
}

function layerRowKey(row: Pick<LayerSetting, 'kind' | 'raw_key'>): string {
  return `${row.kind}|${row.raw_key}`;
}

function fallbackCategory(row: LayerSetting, categories: readonly Category[]): Category | undefined {
  return categories.find(({ id }) => id === row.category_id)
    ?? categories.find(({ key }) => normalizeTicketText(key) === normalizeTicketText(row.raw_key))
    ?? categories.find(({ key }) => normalizeTicketText(key) === normalizeTicketText('غير مصنف'));
}

function responsibilityForCategory(category: Category | undefined): ResponsibilityOverride | '' {
  if (!category || category.responsibility === 'none') return '';
  return category.responsibility;
}

function initialDrafts(settings: readonly LayerSetting[], categories: readonly Category[]): Record<string, LayerDraft> {
  return Object.fromEntries(settings.map((row) => {
    const category = fallbackCategory(row, categories);
    return [layerRowKey(row), {
      categoryId: category?.id ?? '',
      responsibilityOverride: row.responsibility_override ?? '',
    }];
  }));
}

export function TicketLayerSettingsPanel() {
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ['ticket-layer-settings'],
    queryFn: loadLayerSettings,
    staleTime: 5 * 60 * 1000,
  });
  const [drafts, setDrafts] = useState<Record<string, LayerDraft>>({});
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState<'all' | LayerKind>('all');
  const [adding, setAdding] = useState(false);
  const [newKind, setNewKind] = useState<LayerKind>('layer3');
  const [newText, setNewText] = useState('');
  const [newCategoryId, setNewCategoryId] = useState('');
  const [newResponsibility, setNewResponsibility] = useState<ResponsibilityOverride | ''>('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (data.data) setDrafts(initialDrafts(data.data.settings, data.data.categories));
  }, [data.data]);

  const save = useMutation({
    mutationFn: async (input: {
      id: string | null;
      kind: LayerKind;
      rawKey: string;
      displayText: string;
      categoryId: string;
      responsibilityOverride: ResponsibilityOverride | null;
    }) => {
      if (!supabase) throw new Error('يلزم إعداد Supabase.');
      const { error } = await supabase.rpc('save_ticket_layer_mapping', {
        p_id: input.id,
        p_kind: input.kind,
        p_raw_key: input.rawKey,
        p_display_text: input.displayText,
        p_category_id: input.categoryId,
        p_responsibility_override: input.responsibilityOverride,
      });
      if (error) throw error;
    },
    onSuccess: async (_result, input) => {
      setMessage(input.id ? 'تم حفظ تعديل النص وتسجيله في سجل التدقيق.' : 'تمت إضافة النص وتسجيله في سجل التدقيق.');
      setAdding(false);
      setNewText('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['ticket-layer-settings'] }),
        queryClient.invalidateQueries({ queryKey: ['unmapped-ticket-layers'] }),
        queryClient.invalidateQueries({ queryKey: ['open-ticket-references'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-page'] }),
        queryClient.invalidateQueries({ queryKey: ['open-tickets-summary'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-audit-log'] }),
      ]);
    },
    onError: (error: Error) => setMessage(`تعذر الحفظ: ${error.message}`),
  });

  const categories = data.data?.categories ?? emptyCategories;
  const rows = data.data?.settings ?? emptyLayerSettings;
  const filteredRows = useMemo(() => {
    const query = normalizeTicketText(search.trim());
    return rows.filter((row) => {
      const draft = drafts[layerRowKey(row)];
      const categoryId = draft?.categoryId || fallbackCategory(row, categories)?.id || '';
      return (kindFilter === 'all' || row.kind === kindFilter)
        && (categoryFilter === 'all' || categoryId === categoryFilter)
        && (!query || normalizeTicketText(row.display_text).includes(query)
          || normalizeTicketText(row.raw_key).includes(query));
    });
  }, [categoryFilter, categories, drafts, kindFilter, rows, search]);

  function setDraft(row: LayerSetting, field: keyof LayerDraft, value: string) {
    const key = layerRowKey(row);
    setDrafts((current) => ({
      ...current,
      [key]: {
        ...(current[key] ?? { categoryId: '', responsibilityOverride: '' }),
        [field]: value,
      },
    }));
    setMessage('');
  }

  function saveRow(row: LayerSetting) {
    const draft = drafts[layerRowKey(row)];
    if (!draft?.categoryId) {
      setMessage('اختر فئة للنص قبل الحفظ.');
      return;
    }
    save.mutate({
      id: row.id,
      kind: row.kind,
      rawKey: row.raw_key,
      displayText: row.display_text,
      categoryId: draft.categoryId,
      responsibilityOverride: draft.responsibilityOverride || null,
    });
  }

  function addText() {
    const displayText = newText.trim();
    const rawKey = normalizeTicketText(displayText);
    if (!displayText || !rawKey || !newCategoryId) {
      setMessage('أدخل نص الطبقة واختر الفئة.');
      return;
    }
    if (rows.some((row) => row.kind === newKind && row.raw_key === rawKey)) {
      setMessage('هذا النص معروف بالفعل؛ عدّل صفه الحالي بدل إضافته مرة أخرى.');
      return;
    }
    save.mutate({
      id: null,
      kind: newKind,
      rawKey,
      displayText,
      categoryId: newCategoryId,
      responsibilityOverride: newResponsibility || null,
    });
  }

  return (
    <section className="card grid gap-4 p-5 md:p-6">
      <div>
        <h3 className="text-xl font-bold text-brand-900">نصوص الطبقات</h3>
        <p className="mt-1 text-sm leading-6 text-slate-600">
          تُحفظ الفئة المختارة كتجاوز للنص دون تعديل الفئات أو الربط الأصلي. لا يمكن حذف النصوص من هذه الصفحة.
        </p>
      </div>
      <UnmappedTicketLayersAlert layers={rows.filter((row) => !row.is_mapped)} />
      {data.error && (
        <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تحميل نصوص الطبقات: {data.error.message}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1 text-sm font-semibold">
          بحث بالنص
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="اكتب جزءًا من النص"
            className="rounded-lg border border-slate-300 px-3 py-2 font-normal"
          />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          الطبقة
          <select value={kindFilter} onChange={(event) => setKindFilter(event.target.value as 'all' | LayerKind)} className="rounded-lg border border-slate-300 px-3 py-2 font-normal">
            <option value="all">كل الطبقات</option>
            <option value="layer2">الطبقة 2</option>
            <option value="layer3">الطبقة 3</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          الفئة
          <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 font-normal">
            <option value="all">كل الفئات</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {data.isLoading ? 'جارٍ تحميل النصوص…' : `عدد النصوص: ${filteredRows.length}`}
        </p>
        <button
          type="button"
          onClick={() => { setAdding((current) => !current); setMessage(''); }}
          className="rounded-lg border border-brand-700 px-3 py-2 text-sm font-bold text-brand-700"
        >
          {adding ? 'إلغاء الإضافة' : 'إضافة نص'}
        </button>
      </div>
      {adding && (
        <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-sm font-semibold">
            الطبقة
            <select value={newKind} onChange={(event) => setNewKind(event.target.value as LayerKind)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal">
              <option value="layer2">الطبقة 2</option>
              <option value="layer3">الطبقة 3</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            النص كما في الملف
            <input value={newText} onChange={(event) => setNewText(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal" />
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            الفئة
            <select value={newCategoryId} onChange={(event) => setNewCategoryId(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal">
              <option value="">اختر الفئة</option>
              {categories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-semibold">
            المسؤول
            <select value={newResponsibility} onChange={(event) => setNewResponsibility(event.target.value as ResponsibilityOverride | '')} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-normal">
              <option value="">حسب الفئة</option>
              {Object.entries(responsibilityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <button type="button" disabled={save.isPending} onClick={addText} className="justify-self-start rounded-lg bg-brand-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50 sm:col-span-2 lg:col-span-4">
            {save.isPending ? 'جارٍ الحفظ…' : 'إضافة النص'}
          </button>
        </div>
      )}
      {data.isLoading ? <p role="status">جارٍ تحميل الجدول…</p> : (
        <div className="table-scroll">
          <table className="min-w-[900px] text-sm">
            <thead>
              <tr>
                <th scope="col">الطبقة</th>
                <th scope="col">النص كما يأتي من الملف</th>
                <th scope="col">الفئة</th>
                <th scope="col">المسؤول</th>
                <th scope="col">عدد البلاغات</th>
                <th scope="col">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => {
                const draft = drafts[layerRowKey(row)] ?? { categoryId: '', responsibilityOverride: '' };
                const selectedCategory = categories.find(({ id }) => id === draft.categoryId);
                const effectiveResponsibility = draft.responsibilityOverride
                  || responsibilityForCategory(selectedCategory);
                return (
                  <tr key={layerRowKey(row)}>
                    <td className="whitespace-nowrap">{layerKindLabels[row.kind]}</td>
                    <td className="max-w-80 break-words">{row.display_text}</td>
                    <td>
                      <select
                        value={draft.categoryId}
                        onChange={(event) => setDraft(row, 'categoryId', event.target.value)}
                        aria-label={`الفئة لنص ${row.display_text}`}
                        className="min-w-40 rounded-lg border border-slate-300 px-2 py-1.5"
                      >
                        <option value="">اختر الفئة</option>
                        {categories.map((category) => <option key={category.id} value={category.id}>{category.label}</option>)}
                      </select>
                    </td>
                    <td>
                      <div className="grid gap-1">
                        <span className="text-xs text-slate-500">
                          الحالي: {effectiveResponsibility ? responsibilityLabels[effectiveResponsibility] : 'غير محدد'}
                        </span>
                        <select
                          value={draft.responsibilityOverride}
                          onChange={(event) => setDraft(row, 'responsibilityOverride', event.target.value)}
                          aria-label={`المسؤول لنص ${row.display_text}`}
                          className="min-w-40 rounded-lg border border-slate-300 px-2 py-1.5"
                        >
                          <option value="">حسب الفئة</option>
                          {Object.entries(responsibilityLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </div>
                    </td>
                    <td className="text-center">{row.ticket_count.toLocaleString('ar')}</td>
                    <td>
                      <button
                        type="button"
                        disabled={save.isPending}
                        onClick={() => saveRow(row)}
                        className="rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
                      >
                        حفظ
                      </button>
                    </td>
                  </tr>
                );
              })}
              {!filteredRows.length && <tr><td colSpan={6} className="py-4 text-center text-slate-500">لا توجد نصوص مطابقة.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {message && <p role={message.startsWith('تعذر') ? 'alert' : 'status'} className="text-sm text-slate-700">{message}</p>}
    </section>
  );
}
