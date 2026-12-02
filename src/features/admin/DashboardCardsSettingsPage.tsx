import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  dashboardCardOptions,
  dashboardCardLayoutSections,
  defaultDashboardCardOrder,
  defaultDashboardCardSettings,
  isDashboardCardSectionVisible,
  setDashboardCardSectionVisibility,
  type DashboardCardId,
  type DashboardCardSettings,
} from '../../domain/dashboardCards';
import { dashboardWorkforceJobOptions, type DashboardWorkforceJobId } from '../../domain/dashboardWorkforceSummary';
import { loadDashboardCardSettings, saveDashboardCardSettings } from '../../lib/dashboardCards';

const queryKey = ['dashboard-card-settings'];
const dashboardSectionCardIds = new Set<DashboardCardId>(dashboardCardLayoutSections.flatMap(({ cardIds }) => cardIds));
const standaloneDashboardCardOptions = dashboardCardOptions.filter(({ id }) => !dashboardSectionCardIds.has(id));

export function DashboardCardsSettingsPage() {
  const client = useQueryClient();
  const { data: saved, isLoading, error } = useQuery({
    queryKey,
    queryFn: loadDashboardCardSettings,
  });
  const [settings, setSettings] = useState<DashboardCardSettings>(defaultDashboardCardSettings);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (saved) setSettings(saved);
  }, [saved]);

  const save = useMutation({
    mutationFn: saveDashboardCardSettings,
    onSuccess: async () => {
      setMessage('تم حفظ تخصيص لوحة التحكم.');
      await client.invalidateQueries({ queryKey });
    },
    onError: (saveError: Error) => setMessage(`تعذر الحفظ: ${saveError.message}`),
  });

  function toggleCard(id: DashboardCardId, visible: boolean) {
    setSettings((current) => ({
      ...current,
      hiddenIds: visible
        ? current.hiddenIds.filter((hiddenId) => hiddenId !== id)
        : [...current.hiddenIds, id],
    }));
    setMessage('');
  }

  function toggleSection(id: DashboardCardSettings['order'][number], visible: boolean) {
    setSettings((current) => setDashboardCardSectionVisibility(current, id, visible));
    setMessage('');
  }

  function moveSection(id: DashboardCardSettings['order'][number], direction: -1 | 1) {
    setSettings((current) => {
      const index = current.order.indexOf(id);
      const targetIndex = index + direction;
      if (index < 0 || targetIndex < 0 || targetIndex >= current.order.length) return current;

      const order = [...current.order];
      const sectionAtIndex = order[index];
      const sectionAtTarget = order[targetIndex];
      if (!sectionAtIndex || !sectionAtTarget) return current;
      order[index] = sectionAtTarget;
      order[targetIndex] = sectionAtIndex;
      return { ...current, order };
    });
    setMessage('');
  }

  function resetCardOrder() {
    setSettings((current) => ({ ...current, order: [...defaultDashboardCardOrder] }));
    setMessage('');
  }

  function toggleWorkforceJob(id: DashboardWorkforceJobId, visible: boolean) {
    setSettings((current) => ({
      ...current,
      hiddenWorkforceJobs: visible
        ? current.hiddenWorkforceJobs.filter((hiddenId) => hiddenId !== id)
        : [...current.hiddenWorkforceJobs, id],
    }));
    setMessage('');
  }

  return (
    <section className="card grid gap-5 p-5 md:p-6">
      <div>
        <h2 className="text-xl font-bold text-brand-900">تخصيص لوحة التحكم</h2>
        <p className="mt-1 text-sm leading-7 text-slate-500">
          اختر البطاقات التي تريد إتاحتها للمستخدمين. ستظهر كل بطاقة للمستخدم فقط إذا كانت صلاحيات دوره تسمح بها.
        </p>
      </div>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">تعذر تحميل التخصيص: {error.message}</p>}
      {isLoading ? <p role="status">جارٍ تحميل إعدادات لوحة التحكم…</p> : (
        <fieldset className="grid gap-3">
          <legend className="sr-only">ترتيب أقسام لوحة التحكم</legend>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-500">رتّب أقسام لوحة التحكم. يمكن تفعيل كل بطاقة أو إخفاؤها بشكل مستقل أدناه.</p>
            <button
              type="button"
              onClick={resetCardOrder}
              disabled={save.isPending}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              الترتيب الافتراضي
            </button>
          </div>
          <ol className="grid gap-2">
            {settings.order.map((id, index) => {
              const section = dashboardCardLayoutSections.find((option) => option.id === id);
              if (!section) return null;
              const sectionVisible = isDashboardCardSectionVisible(id, settings);
              return (
                <li key={id} className="grid gap-3 rounded-lg border border-slate-200 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="grid gap-1">
                      <span className="font-semibold text-slate-800">{section.label}</span>
                      <span className="text-xs text-slate-500">{section.width === 'full' ? 'عرض كامل' : 'نصف عرض'}</span>
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`text-xs ${sectionVisible ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {sectionVisible ? 'تشغيل' : 'إيقاف'}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={sectionVisible}
                        aria-label={`${sectionVisible ? 'إخفاء' : 'إظهار'} قسم ${section.label}`}
                        disabled={save.isPending}
                        onClick={() => toggleSection(id, !sectionVisible)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${sectionVisible ? 'bg-emerald-600' : 'bg-slate-300'}`}
                      >
                        <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-all ${sectionVisible ? 'right-1' : 'right-6'}`} />
                      </button>
                      <button
                        type="button"
                        aria-label={`نقل ${section.label} لأعلى`}
                        title="أعلى"
                        disabled={save.isPending || index === 0}
                        onClick={() => moveSection(id, -1)}
                        className="rounded-md border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronUp size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`نقل ${section.label} لأسفل`}
                        title="أسفل"
                        disabled={save.isPending || index === settings.order.length - 1}
                        onClick={() => moveSection(id, 1)}
                        className="rounded-md border border-slate-300 p-1.5 text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronDown size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  {'individualVisibility' in section && section.individualVisibility && (
                    <ul className="grid gap-2 border-t border-slate-100 pt-3">
                      {section.cardIds.map((cardId) => {
                        const card = dashboardCardOptions.find(({ id: optionId }) => optionId === cardId);
                        if (!card) return null;
                        const cardVisible = !settings.hiddenIds.includes(cardId);
                        return (
                          <li key={cardId} className="flex flex-wrap items-center justify-between gap-2 ps-3">
                            <span className="grid gap-0.5">
                              <span className="text-sm font-medium text-slate-700">{card.label}</span>
                              <span className="text-xs text-slate-500">تُعرض حسب صلاحيات المستخدم: {card.permissionHint}</span>
                            </span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={cardVisible}
                              aria-label={`${cardVisible ? 'إيقاف' : 'تشغيل'} ${card.label}`}
                              disabled={save.isPending}
                              onClick={() => toggleCard(cardId, !cardVisible)}
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${cardVisible ? 'bg-emerald-600' : 'bg-slate-300'}`}
                            >
                              <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-all ${cardVisible ? 'right-1' : 'right-6'}`} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
        </fieldset>
      )}
      {!isLoading && !error && (
        <fieldset className="grid gap-3 border-t border-slate-200 pt-5">
          <legend className="text-sm font-bold text-brand-900">بطاقات أخرى</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {standaloneDashboardCardOptions.map(({ id, label, permissionHint }) => {
              const enabled = !settings.hiddenIds.includes(id);
              return (
                <div key={id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
                  <span className="grid gap-1">
                    <span className="text-sm font-semibold text-slate-700">{label}</span>
                    <span className="text-xs text-slate-500">تُعرض حسب صلاحيات المستخدم: {permissionHint}</span>
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`text-xs ${enabled ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {enabled ? 'تشغيل' : 'إيقاف'}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={`${enabled ? 'إيقاف' : 'تشغيل'} ${label}`}
                      disabled={save.isPending}
                      onClick={() => toggleCard(id, !enabled)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${enabled ? 'bg-emerald-600' : 'bg-slate-300'}`}
                    >
                      <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-all ${enabled ? 'right-1' : 'right-6'}`} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>
      )}
      {!isLoading && !error && (
        <fieldset className="grid gap-3 border-t border-slate-200 pt-5">
          <legend className="text-sm font-bold text-brand-900">وظائف ملخص القوى العاملة</legend>
          <p className="text-xs leading-6 text-slate-500">
            شغّل الوظائف التي تريد إظهار بطاقاتها في ملخص القوى العاملة على لوحة التحكم.
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {dashboardWorkforceJobOptions.map(({ id, label }) => {
              const enabled = !settings.hiddenWorkforceJobs.includes(id);
              return (
                <div key={id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
                  <span className="text-sm font-semibold text-slate-700">{label}</span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className={`text-xs ${enabled ? 'text-emerald-700' : 'text-slate-500'}`}>
                      {enabled ? 'تشغيل' : 'إيقاف'}
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={`${enabled ? 'إيقاف' : 'تشغيل'} ${label}`}
                      disabled={save.isPending}
                      onClick={() => toggleWorkforceJob(id, !enabled)}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${enabled ? 'bg-emerald-600' : 'bg-slate-300'}`}
                    >
                      <span className={`absolute top-1 h-4 w-4 rounded-full bg-white transition-all ${enabled ? 'right-1' : 'right-6'}`} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </fieldset>
      )}
      <div>
        <button
          type="button"
          disabled={isLoading || Boolean(error) || save.isPending}
          onClick={() => save.mutate(settings)}
          className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
        >
          {save.isPending ? 'جارٍ الحفظ…' : 'حفظ تخصيص لوحة التحكم'}
        </button>
        {message && <p role="status" className="mt-3 text-sm text-slate-700">{message}</p>}
      </div>
    </section>
  );
}
