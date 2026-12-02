import { useId, useState } from 'react';
import {
  ChevronDown,
  Cog,
  Droplets,
  Hammer,
  LayoutGrid,
  MoreHorizontal,
  Paintbrush,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Waves,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  dashboardWorkforceCategoryRows,
  dashboardWorkforceJobCount,
  dashboardWorkforceJobOptions,
  dashboardWorkforceSupervisorTable,
  type DashboardWorkforceJobId,
  type DashboardWorkforceSummary,
} from '../../domain/dashboardWorkforceSummary';

type Props = {
  summary: DashboardWorkforceSummary | null;
  loading: boolean;
  error: Error | null;
  hiddenWorkforceJobs: readonly DashboardWorkforceJobId[];
  formatNumber: (value: string | number) => string;
};

const professionIcons: Record<DashboardWorkforceJobId, typeof Sparkles> = {
  cleaning_supervisor: Sparkles,
  maintenance_supervisor: Wrench,
  carpenter: Hammer,
  hvac_technician: Snowflake,
  plumber: Droplets,
  electrician: Zap,
  painter: Paintbrush,
  tiler: LayoutGrid,
  water_pump_technician: Waves,
  mechanical_technician: Cog,
  fire_safety_technician: ShieldCheck,
  other: MoreHorizontal,
};
const professionCardSpecs = dashboardWorkforceJobOptions.map(({ id, label }) => ({
  id,
  label,
  Icon: professionIcons[id],
  count: (summary: DashboardWorkforceSummary) => dashboardWorkforceJobCount(summary, id),
}));

const categoryMaximum = (rows: ReturnType<typeof dashboardWorkforceCategoryRows>) =>
  Math.max(...rows.map((row) => row.count), 0);

export function DashboardWorkforceSummaryPanel({
  summary,
  loading,
  error,
  hiddenWorkforceJobs,
  formatNumber,
}: Props) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const supervisorTable = summary ? dashboardWorkforceSupervisorTable(summary) : null;
  const visibleProfessionCards = professionCardSpecs.filter(({ id }) => !hiddenWorkforceJobs.includes(id));
  const supervisorCards = visibleProfessionCards.filter(({ id }) =>
    id === 'cleaning_supervisor' || id === 'maintenance_supervisor',
  );
  const technicianCards = visibleProfessionCards.filter(({ id }) =>
    id !== 'cleaning_supervisor' && id !== 'maintenance_supervisor',
  );

  return (
    <section className="card dashboard-card-enter grid gap-4 p-4 sm:p-5" aria-label="ملخص القوى العاملة">
      <header className="dashboard-section-head mb-0">
        <div>
          <h2>ملخص القوى العاملة</h2>
          <p>أعداد الموظفين والتغطية الحالية</p>
        </div>
      </header>
      {loading ? (
        <p role="status" className="text-sm text-slate-500">جارٍ تحميل ملخص القوى العاملة…</p>
      ) : error ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          تعذر تحميل ملخص القوى العاملة: {error.message}
        </p>
      ) : summary ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <SummaryMetric label="موظفون نشطون" value={summary.employees.active_total} formatNumber={formatNumber} />
            <SummaryMetric label="مدارس نشطة" value={summary.schools.active_total} formatNumber={formatNumber} />
            <SummaryMetric label="تكليفات عمال النظافة" value={summary.employees.cleaner_assignments} formatNumber={formatNumber} />
            <SummaryMetric label="مدارس بمشرف صيانة" value={summary.schools.with_maintenance_supervisor} formatNumber={formatNumber} />
            <SummaryMetric label="مدارس بمشرف نظافة" value={summary.schools.with_cleaning_supervisor} formatNumber={formatNumber} />
            <SummaryMetric label="مدارس ببواب مرتبط" value={summary.schools.with_gatekeeper} formatNumber={formatNumber} />
          </div>

          <button
            type="button"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            onClick={() => setDetailsOpen((open) => !open)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-brand-800 transition hover:border-brand-300 hover:bg-slate-50"
          >
            {detailsOpen ? 'إخفاء التفاصيل' : 'عرض التفاصيل'}
            <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />
          </button>

          {detailsOpen && (
            <div id={detailsId} className="grid gap-4">
              {!summary.profession_counts_available && (
                <p role="status" className="text-xs text-amber-800">
                  أعداد التخصصات غير متاحة بعد؛ يلزم تحديث دالة workforce_summary في قاعدة البيانات.
                </p>
              )}

              {supervisorCards.length > 0 && (
                <section className="grid gap-2">
                  <h3 className="text-sm font-bold text-brand-900">المشرفون</h3>
                  <ProfessionCards cards={supervisorCards} summary={summary} formatNumber={formatNumber} />
                </section>
              )}

              {technicianCards.length > 0 && (
                <section className="grid gap-2">
                  <h3 className="text-sm font-bold text-brand-900">الفنيون حسب التخصص</h3>
                  <ProfessionCards cards={technicianCards} summary={summary} formatNumber={formatNumber} />
                </section>
              )}

              <div className="grid gap-4 xl:grid-cols-2">
                <article className="min-w-0 rounded-xl border border-slate-200 p-3 sm:p-4">
                  <h3 className="mb-3 text-sm font-bold text-brand-900">توزيع الموظفين النشطين حسب الفئة</h3>
                  <CategoryBarChart summary={summary} formatNumber={formatNumber} />
                </article>

                <article className="min-w-0 rounded-xl border border-slate-200 p-3 sm:p-4">
                  <h3 className="mb-3 text-sm font-bold text-brand-900">حمل كل مشرف حسب الخدمة</h3>
                  <table className="w-full text-right text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th scope="col" className="p-2 font-semibold">المشرف</th>
                        <th scope="col" className="p-2 font-semibold">مدارس الصيانة</th>
                        <th scope="col" className="p-2 font-semibold">مدارس النظافة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {supervisorTable?.rows.map((supervisor) => (
                        <tr key={supervisor.key} className="border-t border-slate-100">
                          <th scope="row" className="p-2 font-semibold text-slate-700">{supervisor.name}</th>
                          <td className="p-2 text-slate-600">{formatNumber(supervisor.maintenance_school_count)}</td>
                          <td className="p-2 text-slate-600">{formatNumber(supervisor.cleaning_school_count)}</td>
                        </tr>
                      ))}
                      {Boolean(supervisorTable?.zeroSchoolCount) && (
                        <tr className="border-t border-slate-100 text-slate-500">
                          <th scope="row" className="p-2 font-medium">
                            مشرفون بلا مدارس ({formatNumber(supervisorTable?.zeroSchoolCount ?? 0)})
                          </th>
                          <td className="p-2">0</td>
                          <td className="p-2">0</td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot className="border-t-2 border-brand-200 bg-slate-50 font-bold text-brand-900">
                      <tr>
                        <th scope="row" className="p-2">الإجمالي</th>
                        <td className="p-2">{formatNumber(supervisorTable?.total.maintenance_school_count ?? 0)}</td>
                        <td className="p-2">{formatNumber(supervisorTable?.total.cleaning_school_count ?? 0)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </article>
              </div>
            </div>
          )}

        </>
      ) : (
        <p className="text-sm text-slate-500">لا توجد بيانات ملخص للقوى العاملة.</p>
      )}
    </section>
  );
}

function ProfessionCards({
  cards,
  summary,
  formatNumber,
}: {
  cards: typeof professionCardSpecs;
  summary: DashboardWorkforceSummary;
  formatNumber: Props['formatNumber'];
}) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
      {cards.map(({ id, label, Icon, count }) => {
        const value = count(summary);
        return (
          <article key={id} className="dashboard-workforce-summary-role rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex min-h-9 items-start gap-2">
              <Icon size={18} aria-hidden="true" className="shrink-0 text-brand-700" />
              <h4 className="text-xs font-semibold leading-5 text-slate-600">{label}</h4>
            </div>
            <strong className="mt-2 block text-2xl font-extrabold text-brand-900">
              {value === null ? '—' : formatNumber(value)}
            </strong>
          </article>
        );
      })}
    </div>
  );
}

function SummaryMetric({
  label,
  value,
  formatNumber,
}: {
  label: string;
  value: number;
  formatNumber: Props['formatNumber'];
}) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <span className="block text-[11px] leading-5 text-slate-500">{label}</span>
      <strong className="block text-lg font-bold text-brand-900">{formatNumber(value)}</strong>
    </div>
  );
}

function CategoryBarChart({
  summary,
  formatNumber,
}: {
  summary: DashboardWorkforceSummary;
  formatNumber: Props['formatNumber'];
}) {
  const rows = dashboardWorkforceCategoryRows(summary);
  const maximum = categoryMaximum(rows);

  return (
    <div
      role="img"
      aria-label="رسم أعمدة لتوزيع الموظفين النشطين حسب الفئة"
      className="grid grid-cols-4 items-end gap-2 sm:grid-cols-7"
    >
      {rows.map(({ category, label, count }) => (
        <div key={category} className="flex min-w-0 flex-col items-center gap-1">
          <span className="text-xs font-bold text-slate-700">{formatNumber(count)}</span>
          <div className="flex h-24 w-full items-end justify-center rounded-t bg-slate-50">
            <span
              className="w-3/5 rounded-t bg-brand-600 transition-[height]"
              style={{ height: maximum ? `${(count / maximum) * 100}%` : '0%' }}
              title={`${label}: ${formatNumber(count)}`}
            />
          </div>
          <span className="w-full truncate text-center text-[10px] text-slate-500" title={label}>{label}</span>
        </div>
      ))}
    </div>
  );
}
