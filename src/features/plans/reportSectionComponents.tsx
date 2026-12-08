import {
  BarRow,
  ReportCard,
  ReportHeader,
  ReportMetricGrid,
  ReportPercentDonut,
  ReportProgressRow,
  ReportTable,
} from '../../lib/reportKit';
import type { ReportData, ReportSupervisor } from './reportData';

export type ReportSectionProps = ReportData;

const number = (value: number, format: (value: string | number) => string) => format(value);
const percent = (value: number, format: (value: string | number) => string) => `${format(value.toFixed(1))}%`;

const SectionCard = ReportCard;

export function HeaderSection({ monthLabel, asOfLabel, lastUpdate }: ReportData) {
  return <ReportHeader
    kicker="تقرير متابعة الخطة الشهرية"
    title={monthLabel}
    subtitle={`مدارس الرياض · حتى يوم ${asOfLabel}`}
    updatedAt={lastUpdate}
  />;
}

export function ServicesSection({ services, totalService, formatNumber }: ReportData) {
  return <SectionCard title="ملخص الخدمات">
    <div className="report-service-row report-service-heading"><div>الخدمة</div><div>الزيارات (منجز / متبقي)</div><div>التقارير (منجز / متبقي)</div><div>الإنجاز العام</div></div>
    {services.map((service) => <ReportProgressRow key={service.id} {...service} label={service.label} percentTone={service.pillTone} formatNumber={formatNumber} />)}
    <ReportProgressRow {...totalService} label={totalService.label} percentTone={totalService.pillTone} formatNumber={formatNumber} isTotal />
    <div className="report-legend"><span><i className="green" /> الزيارات</span><span><i className="navy" /> التقارير</span></div>
    <p className="report-formula">الإنجاز العام = (الزيارات + التقارير) ÷ (2 × المخطط)</p>
  </SectionCard>;
}

export function SummarySection({ summaryCards, formatNumber }: ReportData) {
  return <ReportMetricGrid cards={summaryCards} formatNumber={formatNumber} />;
}

export function SupervisorsSection({ supervisors, formatNumber }: ReportData) {
  return <SectionCard title="الزيارات حسب المشرف — الصيانة" className="report-supervisors-card">
    <div className="report-supervisor-legend"><span><i className="green" /> منجز</span><span><i className="red" /> متأخر</span><span><i className="empty" /> متبقي</span></div>
    {supervisors.length ? supervisors.map((supervisor) => <SupervisorRow key={supervisor.id} supervisor={supervisor} formatNumber={formatNumber} />) : <p className="report-empty">لا توجد بيانات مشرفين للصيانة.</p>}
  </SectionCard>;
}

function SupervisorRow({ supervisor, formatNumber }: { supervisor: ReportSupervisor; formatNumber: ReportData['formatNumber'] }) {
  return <BarRow name={supervisor.name} donePercent={supervisor.donePercent} latePercent={supervisor.latePercent} value={`${number(supervisor.visited, formatNumber)} / ${number(supervisor.planned, formatNumber)}`} />;
}

export function CumulativeSection({ chart }: ReportData) {
  const actualPoints = chart.points.filter((point) => point.actualVisible).map((point) => `${point.x},${point.yActual}`).join(' ');
  const plannedPoints = chart.points.map((point) => `${point.x},${point.yPlanned}`).join(' ');
  return <SectionCard title="تراكمي الزيارات — الصيانة" className="report-cumulative-card">
    <div className="report-legend report-chart-legend"><span><i className="navy" /> المخطط</span><span><i className="green" /> الفعلي</span><span><i className="dash" /> التوقع</span></div>
    <svg className="report-line-chart" viewBox="0 0 1000 310" preserveAspectRatio="none" role="img" aria-label="تراكمي الزيارات">
      <g fill="none" stroke="#e5eaf2" strokeWidth="1">{chart.yTicks.map((tick) => <line key={tick.y} x1="70" y1={tick.y} x2="950" y2={tick.y} fill="none" stroke="#e5eaf2" />)}</g>
      <polyline points={plannedPoints} fill="none" stroke="#21366a" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      <polyline points={actualPoints} fill="none" stroke="#2f9b72" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      {chart.forecastPoints && <line x1={chart.todayX} y1={chart.todayY} x2="950" y2={chart.forecastY} fill="none" stroke="#8390a7" strokeWidth="2" strokeDasharray="7 6" />}
      <line x1={chart.todayX} y1="30" x2={chart.todayX} y2="260" fill="none" stroke="#b7c1d3" strokeWidth="1.5" strokeDasharray="4 4" />
      <rect x={chart.todayX - 95} y="2" width="190" height="42" rx="21" fill="#21366a" />
      <text x={chart.todayX} y="30" textAnchor="middle" fill="#ffffff" fontSize="22" fontFamily="Cairo, sans-serif">اليوم {chart.todayLabel}</text>
      {chart.yTicks.map((tick) => <text key={`y-${tick.y}`} x="58" y={tick.y + 7} textAnchor="end" fill="#68728a" fontSize="22" fontFamily="Cairo, sans-serif">{tick.label}</text>)}
      {chart.xLabels.map((label) => <text key={label.x} x={label.x} y="294" textAnchor="middle" fill="#68728a" fontSize="22" fontFamily="Cairo, sans-serif">{label.label}</text>)}
    </svg>
  </SectionCard>;
}

export function ReportsSection({ reports, formatNumber }: ReportData) {
  return <SectionCard title="ملخص التقارير — كل الخدمات" className="report-reports-card">
    <div className="report-donut-layout"><div className="report-donut-summary"><ReportPercentDonut value={reports.percent} label="تم رفعها" formatValue={(value) => percent(value, formatNumber)} /><div className="report-donut-key"><div><i className="green" /> تم الرفع <b>{number(reports.uploaded, formatNumber)}</b></div><div><i className="empty" /> لم يتم الرفع <b>{number(reports.remaining, formatNumber)}</b></div><small>من إجمالي {number(reports.total, formatNumber)} تقرير مخطط</small></div></div><div className="report-service-report-list">{reports.byService.map((service) => <div key={service.id}><span>{service.label}</span><b dir="ltr">{number(service.uploaded, formatNumber)} / {number(service.planned, formatNumber)}</b></div>)}</div></div>
  </SectionCard>;
}

export function LateItemsSection({ lateItems, formatNumber }: ReportData) {
  const visibleItems = lateItems.slice(0, 30);
  const remaining = Math.max(0, lateItems.length - visibleItems.length);
  return <SectionCard title="متابعة متأخرات الصيانة">
    {visibleItems.length ? <div className="report-export-table"><ReportTable className="w-full text-sm"><colgroup><col className="report-late-school-column" /><col className="report-late-service-column" /><col className="report-late-kind-column" /><col className="report-late-date-column" /><col className="report-late-days-column" /><col className="report-late-supervisor-column" /></colgroup><thead><tr><th>المدرسة</th><th>الخدمة</th><th>المتأخر</th><th>بداية التأخر</th><th>مدة التأخر</th><th>المشرف</th></tr></thead><tbody>{visibleItems.map((item) => <tr key={item.id}><td>{item.schoolName}</td><td>{item.service}</td><td>{item.kind}</td><td><bdi dir="ltr">{formatNumber(`${item.lateSince.slice(8, 10)}/${item.lateSince.slice(5, 7)}/${item.lateSince.slice(0, 4)}`)}</bdi></td><td>{formatNumber(item.daysLate)} يوم</td><td>{item.supervisorName}</td></tr>)}</tbody></ReportTable>{remaining > 0 && <p className="report-export-more">+{formatNumber(remaining)} أخرى</p>}</div> : <p className="report-empty">لا توجد عناصر متأخرة.</p>}
  </SectionCard>;
}

export function CleaningSupervisorsSection({ cleaningSupervisors, formatNumber }: ReportData) {
  return <SectionCard title="الزيارات حسب المشرف — النظافة" className="report-supervisors-card">
    <div className="report-supervisor-legend"><span><i className="green" /> منجز</span><span><i className="red" /> متأخر</span><span><i className="empty" /> متبقي</span></div>
    {cleaningSupervisors.length
      ? cleaningSupervisors.map((supervisor) => <SupervisorRow key={supervisor.id} supervisor={supervisor} formatNumber={formatNumber} />)
      : <p className="report-empty">لا توجد بيانات مشرفين للنظافة.</p>}
  </SectionCard>;
}
