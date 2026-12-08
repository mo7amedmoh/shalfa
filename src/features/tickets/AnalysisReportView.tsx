import { forwardRef, type KeyboardEvent, type ReactNode } from 'react';
import { getTicketComplianceTone } from '../../domain/ticketCompliance';
import type { analyzeTicketHeatmap, MonthlyTicketCompliance } from '../../domain/ticketPeriodAnalysis';
import {
  CATEGORY_COMPLIANCE_SCALE_MAX,
  CATEGORY_COMPLIANCE_SCALE_MIN,
  scaleCompliancePercent,
  shortPersonName,
  sortByLeastCompliant,
} from '../../domain/ticketReportPresentation';
import {
  BarRow,
  ReportCard,
  ReportHeader,
  ReportMetricGrid,
  ReportPage,
  ReportPercentDonut,
  ScorePill,
} from '../../lib/reportKit';

const HEATMAP_DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'];

function heatmapColorForRatio(ratio: number): string {
  const stops = [
    [187, 247, 208],
    [253, 224, 71],
    [251, 146, 60],
    [220, 38, 38],
  ];
  const position = Math.max(0, Math.min(1, ratio)) * (stops.length - 1);
  const leftIndex = Math.floor(position);
  const rightIndex = Math.min(leftIndex + 1, stops.length - 1);
  const progress = position - leftIndex;
  const color = stops[leftIndex].map((channel, index) => (
    Math.round(channel + (stops[rightIndex][index] - channel) * progress)
  ));
  return `rgb(${color.join(', ')})`;
}

export interface AnalysisReportGroupRow {
  id: string;
  label: string;
  description?: string;
  total: number;
  breached: number;
  compliancePercent: number | null;
}

export interface AnalysisReportMetric {
  label: string;
  value: string;
  hint: string;
  tone: string;
}

export interface AnalysisReportSupervisor {
  name: string;
  total: number;
  breached: number;
  ticketsPerSchool: number | null;
}

export interface AnalysisReportBreachRow {
  name: string;
  total: number;
  breached: number;
  breachPercent: number;
  ministryNumber?: string | null;
  supervisorName?: string | null;
}

export interface AnalysisReportCategory {
  category: string;
  total: number;
  breached: number;
  compliancePercent: number | null;
}

export interface AnalysisReportViewProps {
  kicker: string;
  title: string;
  subtitle: string;
  updatedAt: string;
  total: number;
  breached: number;
  compliancePercent: number | null;
  groups: readonly AnalysisReportGroupRow[];
  metrics: readonly AnalysisReportMetric[];
  supervisorGroups: readonly { id: string; label: string; rows: readonly AnalysisReportSupervisor[] }[];
  monthlyRows: readonly MonthlyTicketCompliance[];
  kpiStartMonth: string;
  currentMonth: string;
  kpiStartDateLabel: string;
  cumulativeValue: string;
  cumulativeError?: string;
  categories: readonly AnalysisReportCategory[];
  heatmap: ReturnType<typeof analyzeTicketHeatmap> | null;
  breachedSchools: readonly AnalysisReportBreachRow[];
  breachedNeighbourhoods: readonly AnalysisReportBreachRow[];
  visibility: Readonly<Record<string, boolean>>;
  formatNumber: (value: number | string) => string;
  formatMonth: (month: string) => string;
  onGroupSelect?: (group: AnalysisReportGroupRow) => void;
  onSupervisorSelect?: (name: string) => void;
  onCategorySelect?: (category: string) => void;
  onSchoolSelect?: (name: string) => void;
  onNeighbourhoodSelect?: (name: string) => void;
}

function clickableProps(onSelect: (() => void) | undefined, label: string) {
  if (!onSelect) return {};
  return {
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': label,
    onClick: onSelect,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onSelect();
      }
    },
  };
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="tar-tag">{children}</span>;
}

function BreachList({
  rows,
  formatNumber,
  formatPercent,
  kind,
  onSelect,
}: {
  rows: readonly AnalysisReportBreachRow[];
  formatNumber: (value: number | string) => string;
  formatPercent: (value: number | null) => string;
  kind: 'school' | 'neighbourhood';
  onSelect?: (name: string) => void;
}) {
  const maximumBreached = Math.max(...rows.map((row) => row.breached), 1);
  return (
    <div className="tar-breach-list">
      {rows.map((row) => (
        <div
          className={`tar-breach-row ${onSelect ? 'report-row-clickable' : ''}`}
          key={row.name}
          {...clickableProps(onSelect ? () => onSelect(row.name) : undefined, `بلاغات ${row.name}`)}
        >
          <div className="tar-breach-label">
            <strong title={row.name}>{row.name}</strong>
            {kind === 'school' ? (
              <small>
                الرقم الوزاري <bdi dir="ltr">{row.ministryNumber ?? '—'}</bdi>
                {row.supervisorName ? <> · {shortPersonName(row.supervisorName)}</> : null}
              </small>
            ) : (
              <small>نسبة المخترق {formatPercent(row.breachPercent)}</small>
            )}
          </div>
          <div className="tar-breach-track" aria-hidden="true">
            <i style={{ width: `${(row.breached / maximumBreached) * 100}%` }} />
          </div>
          <bdi className="tar-breach-count" dir="ltr">
            {formatNumber(row.breached)} / {formatNumber(row.total)}
          </bdi>
        </div>
      ))}
    </div>
  );
}

function TrendChart({
  rows,
  kpiStartMonth,
  currentMonth,
  formatNumber,
  formatPercent,
  formatMonth,
}: {
  rows: readonly MonthlyTicketCompliance[];
  kpiStartMonth: string;
  currentMonth: string;
  formatNumber: (value: number | string) => string;
  formatPercent: (value: number | null) => string;
  formatMonth: (month: string) => string;
}) {
  const width = 360;
  const axisWidth = 34;
  const plotLeft = 0;
  const plotRight = width - axisWidth;
  const pointInset = 30;
  const chartTop = 22;
  const chartBottom = 96;
  const values = rows.map((item) => item.compliancePercent).filter((value): value is number => value !== null);
  const floor = values.length > 0 && values.every((value) => value >= 80) ? 80 : 0;
  const firstX = plotLeft + pointInset;
  const lastX = plotRight - pointInset;
  const step = rows.length > 1 ? (lastX - firstX) / (rows.length - 1) : 0;
  const xFor = (index: number) => (rows.length === 1 ? (firstX + lastX) / 2 : firstX + index * step);
  const yFor = (value: number) => chartBottom - (value - floor) * (chartBottom - chartTop) / (100 - floor);
  const points = rows.flatMap((item, index) => (item.compliancePercent === null
    ? []
    : [{ x: xFor(index), y: yFor(item.compliancePercent), item }]));
  const line = points.map(({ x, y }) => `${x},${y}`).join(' ');
  const area = points.length
    ? `${points[0].x},${chartBottom} ${line} ${points[points.length - 1].x},${chartBottom}`
    : '';
  const graceCount = rows.filter((item) => item.month < kpiStartMonth).length;
  const halfStep = (step || lastX - firstX) / 2;
  const graceRight = graceCount > 0 ? Math.min(plotRight, xFor(graceCount - 1) + halfStep) : plotLeft;
  const monthLabel = (month: string) => `${formatMonth(month)}${month === currentMonth ? ' (جزئي)' : ''}`;

  return (
    <>
      <svg className="tar-trend-chart" viewBox={`0 0 ${width} 142`} role="img" aria-label="رسم اتجاه الالتزام الشهري">
        <defs>
          <linearGradient id="tar-trend-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#21366a" stopOpacity="0.2" />
            <stop offset="100%" stopColor="#21366a" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {graceCount > 0 && (
          <>
            <rect x={plotLeft} y="14" width={Math.max(0, graceRight - plotLeft)} height={chartBottom - 14} fill="#e2e8f0" opacity="0.55" />
            <text x={graceRight - 6} y="25" textAnchor="end" fill="#64748b" fontSize="11">فترة سماح</text>
          </>
        )}
        {[floor, (floor + 100) / 2, 100].map((value) => (
          <g key={value}>
            <line x1={plotLeft} x2={plotRight} y1={yFor(value)} y2={yFor(value)} stroke={value === 100 ? '#1a8a5c' : '#dbe3f1'} strokeDasharray="4 4" />
            <text x={width - 2} y={yFor(value) + 4} textAnchor="end" fill="#64748b" fontSize="11">{formatNumber(value)}%</text>
          </g>
        ))}
        {area && <polygon points={area} fill="url(#tar-trend-area)" />}
        {line && <polyline points={line} fill="none" stroke="#21366a" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
        {points.map(({ x, y, item }) => (
          <g key={`point-${item.month}`}>
            <circle cx={x} cy={y} r="5" fill="#21366a" />
            <text x={x} y={y - 9} textAnchor="middle" fill="#21366a" fontSize="12" fontWeight="700">
              {formatPercent(item.compliancePercent)}
            </text>
          </g>
        ))}
        {rows.map((item, index) => (
          <g key={`label-${item.month}`}>
            <text x={xFor(index)} y="114" textAnchor="middle" fill="#5d6680" fontSize="11">{monthLabel(item.month)}</text>
            <text x={xFor(index)} y="132" textAnchor="middle" fill="#c0392b" fontSize="11" fontWeight="700">
              {formatNumber(item.breached)} مخترق
            </text>
          </g>
        ))}
      </svg>
      <div className="tar-trend-endpoints">
        <span>{monthLabel(rows[0].month)} · {formatPercent(rows[0].compliancePercent)}</span>
        <b>{monthLabel(rows[rows.length - 1].month)} · {formatPercent(rows[rows.length - 1].compliancePercent)}</b>
      </div>
    </>
  );
}

export const AnalysisReportView = forwardRef<HTMLDivElement, AnalysisReportViewProps>(function AnalysisReportView(
  props,
  ref,
) {
  const {
    formatNumber,
    visibility,
    heatmap,
  } = props;
  const isVisible = (id: string) => visibility[id] !== false;
  const formatPercent = (value: number | null) => (value === null ? '—' : `${formatNumber(Number(value.toFixed(1)))}%`);
  const maxGroupTotal = Math.max(0, ...props.groups.map(({ total }) => total));
  const categories = sortByLeastCompliant(props.categories);
  const heatmapMaximum = Math.max(...(heatmap?.cells.map((cell) => cell.count) ?? [0]), 1);
  const showHeatmap = Boolean(heatmap?.cells.some((cell) => cell.count > 0));

  return (
    <ReportPage ref={ref} dir="rtl" className="ticket-analysis-report">
      <section data-section-id="header" className="report-section-wrapper tar-section tar-full tar-header-section">
        <ReportHeader
          kicker={props.kicker}
          title={props.title}
          subtitle={props.subtitle}
          updatedAt={props.updatedAt}
          summaryMetrics={(
            <ReportMetricGrid
              className="tar-header-metrics"
              cards={[
                { label: 'الالتزام', value: formatPercent(props.compliancePercent), tone: 'green' },
                { label: 'الإجمالي', value: formatNumber(props.total), tone: 'navy' },
                { label: 'المخترق', value: formatNumber(props.breached), tone: 'red' },
              ]}
            />
          )}
        />
      </section>

      {isVisible('section-summary') && (
        <section id="section-summary" data-section-id="cards" className="report-section-wrapper tar-section tar-full tar-cards-section">
          <ReportCard
            title={<>ملخص الأداء <Tag>{formatNumber(props.groups.length)} جهات</Tag></>}
            description="البلاغات حسب الجهة المسؤولة (بعد استبعاد الملغاة)"
            className="tar-summary-card"
          >
            <div className="tar-summary-head" role="row">
              <span>الجهة</span>
              <span>حجم البلاغات والمخترق منها</span>
              <span>الإجمالي</span>
              <span>المخترق</span>
              <span>الالتزام</span>
            </div>
            {props.groups.map((group) => {
              const totalBarPercent = maxGroupTotal ? (group.total / maxGroupTotal) * 100 : 0;
              const breachedBarPercent = group.total ? totalBarPercent * group.breached / group.total : 0;
              return (
                <BarRow
                  key={group.id}
                  layout="category"
                  name={group.label}
                  nameDescription={group.description}
                  value={formatNumber(group.total)}
                  secondaryValue={formatNumber(group.breached)}
                  donePercent={totalBarPercent - breachedBarPercent}
                  latePercent={breachedBarPercent}
                  barLabel={`${formatNumber(group.total)} إجمالي، ${formatNumber(group.breached)} مخترق`}
                  onClick={props.onGroupSelect ? () => props.onGroupSelect!(group) : undefined}
                  clickLabel={`بلاغات ${group.label}`}
                  score={(
                    <ScorePill tone={getTicketComplianceTone(group.compliancePercent)} className="ticket-compliance-disc">
                      {formatPercent(group.compliancePercent)}
                    </ScorePill>
                  )}
                />
              );
            })}
            <div className="tar-summary-total" role="row">
              <strong>الإجمالي</strong>
              <span aria-hidden="true" />
              <b dir="ltr">{formatNumber(props.total)}</b>
              <b className="tar-red" dir="ltr">{formatNumber(props.breached)}</b>
              <ScorePill tone="neutral" className="ticket-compliance-disc tar-total-score">
                {formatPercent(props.compliancePercent)}
              </ScorePill>
            </div>
          </ReportCard>
          <ReportMetricGrid
            className="tar-metrics"
            cards={props.metrics.map(({ label, value, hint, tone }) => ({
              label,
              value,
              tone,
              content: <><b>{value}</b><small>{hint}</small></>,
            }))}
          />
        </section>
      )}

      {isVisible('section-supervisors') && (
        <section id="section-supervisors" data-section-id="supervisors" className="report-section-wrapper tar-section tar-full">
          <div className="tar-two">
            {props.supervisorGroups.map(({ id, label, rows }) => {
              const maxTotal = Math.max(...rows.map(({ total }) => total), 1);
              return (
                <ReportCard
                  key={id}
                  title={<>{label} <Tag>{formatNumber(rows.length)} مشرفين</Tag></>}
                  description="المدارس المؤهلة = مستقل + مشترك أساسي"
                  className="tar-supervisor-card"
                >
                  <div className="tar-supervisor-head">
                    <span />
                    <span />
                    <span>مخترق / إجمالي</span>
                    <span>بلاغ / مدرسة</span>
                  </div>
                  {rows.length ? rows.map((item) => {
                    const totalPercent = (item.total / maxTotal) * 100;
                    const breachPercent = (item.breached / maxTotal) * 100;
                    return (
                      <BarRow
                        key={item.name}
                        layout="category"
                        name={shortPersonName(item.name)}
                        nameTitle={item.name}
                        nameAriaLabel={item.name}
                        value={`${formatNumber(item.breached)} / ${formatNumber(item.total)}`}
                        donePercent={Math.max(0, totalPercent - breachPercent)}
                        latePercent={breachPercent}
                        barLabel={`${item.name}: ${formatNumber(item.breached)} مخترق من ${formatNumber(item.total)}`}
                        onClick={props.onSupervisorSelect ? () => props.onSupervisorSelect!(item.name) : undefined}
                        clickLabel={`بلاغات ${item.name}`}
                        score={(
                          <bdi className="tar-supervisor-rate" dir="ltr">
                            {item.ticketsPerSchool === null ? '—' : formatNumber(Number(item.ticketsPerSchool.toFixed(1)))}
                          </bdi>
                        )}
                      />
                    );
                  }) : <p className="tar-empty">لا توجد بيانات.</p>}
                </ReportCard>
              );
            })}
          </div>
        </section>
      )}

      {isVisible('section-trend') && props.monthlyRows.length > 0 && (
        <section id="section-trend" data-section-id="trend" className="report-section-wrapper tar-section">
          <ReportCard
            title={<>اتجاه الالتزام <Tag>{formatNumber(props.monthlyRows.length)} أشهر</Tag></>}
            description="نسبة الالتزام الشهرية"
            className="tar-trend-card"
          >
            <TrendChart
              rows={props.monthlyRows}
              kpiStartMonth={props.kpiStartMonth}
              currentMonth={props.currentMonth}
              formatNumber={formatNumber}
              formatPercent={formatPercent}
              formatMonth={props.formatMonth}
            />
          </ReportCard>
        </section>
      )}

      <section data-section-id="compliance" className="report-section-wrapper tar-section">
        <ReportCard
          title="نسبة الالتزام"
          description="البلاغات غير المخترقة ÷ إجمالي البلاغات"
          className="tar-compliance-card"
        >
          <div className="tar-compliance">
            <ReportPercentDonut
              value={props.compliancePercent ?? 0}
              label="نسبة الالتزام"
              fixedSvg
              formatValue={() => formatPercent(props.compliancePercent)}
            />
            <div className="tar-compliance-key">
              <div><i className="green" />ضمن المهلة <b>{formatNumber(props.total - props.breached)}</b></div>
              <div><i className="red" />مخترق <b>{formatNumber(props.breached)}</b></div>
              <div className="tar-cumulative">
                <span>الالتزام التراكمي منذ {props.kpiStartDateLabel}</span>
                {props.cumulativeError
                  ? <p role="alert">تعذر تحميل الالتزام التراكمي: {props.cumulativeError}</p>
                  : <b>{props.cumulativeValue}</b>}
              </div>
            </div>
          </div>
        </ReportCard>
      </section>

      {isVisible('section-categories') && categories.length > 0 && (
        <section id="section-categories" data-section-id="categories" className="report-section-wrapper tar-section tar-full">
          <ReportCard
            title={<>تحليل الفئات <Tag>{formatNumber(categories.length)} فئات</Tag></>}
            description={`نسبة الالتزام لكل فئة، الأقل التزامًا أولًا؛ الشريط بمقياس من ${formatNumber(CATEGORY_COMPLIANCE_SCALE_MIN)}% إلى ${formatNumber(CATEGORY_COMPLIANCE_SCALE_MAX)}%`}
            className="tar-category-report"
          >
            <div className="tar-category-grid">
              {categories.map((item) => {
                const tone = getTicketComplianceTone(item.compliancePercent);
                return (
                  <article
                    key={item.category}
                    className={`tar-category-card tone-${tone} ${props.onCategorySelect ? 'report-row-clickable' : ''}`}
                    {...clickableProps(
                      props.onCategorySelect ? () => props.onCategorySelect!(item.category) : undefined,
                      `بلاغات فئة ${item.category}`,
                    )}
                  >
                    <div className="tar-category-top">
                      <ScorePill tone={tone} className="ticket-compliance-disc tar-category-score">
                        {formatPercent(item.compliancePercent)}
                      </ScorePill>
                      <span>{formatNumber(item.breached)} مخترق</span>
                    </div>
                    <div className="tar-category-name" title={item.category}>{item.category}</div>
                    <b className="tar-category-count">
                      {formatNumber(item.total)}<small>بلاغ</small>
                    </b>
                    <div
                      className="tar-category-bar"
                      role="img"
                      aria-label={`${item.category}: التزام ${formatPercent(item.compliancePercent)} بمقياس ${formatNumber(CATEGORY_COMPLIANCE_SCALE_MIN)}–${formatNumber(CATEGORY_COMPLIANCE_SCALE_MAX)}%`}
                    >
                      <i style={{ width: `${scaleCompliancePercent(item.compliancePercent)}%` }} />
                    </div>
                  </article>
                );
              })}
            </div>
          </ReportCard>
        </section>
      )}

      {isVisible('section-timing') && heatmap && showHeatmap && (
        <section id="section-timing" data-section-id="timing" className="report-section-wrapper tar-section tar-full">
          <ReportCard
            title="تراكم البلاغات حسب اليوم والساعة"
            description="وقت إنشاء البلاغ بتوقيت الرياض"
            className="tar-timing-card"
          >
            <div className="tar-peaks">
              <article className="tar-peak-hour">
                <span>ساعة الذروة</span>
                <strong>{heatmap.peakHour
                  ? <><bdi dir="ltr">{String(heatmap.peakHour.hour).padStart(2, '0')}:00</bdi> · {formatNumber(heatmap.peakHour.count)} بلاغ</>
                  : '—'}</strong>
              </article>
              <article className="tar-peak-day">
                <span>أكثر يوم بلاغات</span>
                <strong>{heatmap.peakDay
                  ? <>{heatmap.peakDay.dayLabel} · {formatNumber(heatmap.peakDay.count)} بلاغ</>
                  : '—'}</strong>
              </article>
              <article className="tar-peak-friday">
                <span>بلاغات الجمعة</span>
                <strong>{formatNumber(heatmap.fridayCount)} بلاغ</strong>
              </article>
            </div>
            <div className="tar-heatmap" dir="ltr" role="table" aria-label="الخريطة الحرارية لعدد البلاغات حسب اليوم والساعة">
              <div className="tar-heatmap-row tar-heatmap-hours" role="row">
                <span role="columnheader" />
                {Array.from({ length: 24 }, (_, hour) => (
                  <span key={hour} role="columnheader" dir="ltr">{String(hour).padStart(2, '0')}</span>
                ))}
              </div>
              {HEATMAP_DAYS.map((day, dayIndex) => (
                <div key={day} className={`tar-heatmap-row ${dayIndex === 6 ? 'is-friday' : ''}`} role="row">
                  <span className="tar-heatmap-day" role="rowheader">{day}</span>
                  {Array.from({ length: 24 }, (_, hour) => {
                    const cell = heatmap.cells.find((item) => item.dayIndex === dayIndex && item.hour === hour);
                    const count = cell?.count ?? 0;
                    const ratio = count / heatmapMaximum;
                    return (
                      <span
                        key={hour}
                        role="cell"
                        className={`tar-heatmap-cell ${count ? '' : 'is-empty'}`}
                        title={`${day} ${String(hour).padStart(2, '0')}:00 — ${formatNumber(count)} بلاغ؛ ${formatNumber(cell?.breached ?? 0)} مخترق`}
                        style={count ? {
                          backgroundColor: heatmapColorForRatio(ratio),
                          color: ratio >= 0.96 ? '#fff' : '#334155',
                        } : undefined}
                      >
                        {count ? formatNumber(count) : ''}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="tar-heatmap-key" aria-label="مفتاح كثافة الخريطة الحرارية">
              <span>قليل</span>
              <i aria-hidden="true" />
              <span>كثير</span>
            </div>
          </ReportCard>
        </section>
      )}

      {isVisible('section-schools') && props.breachedSchools.length > 0 && (
        <section id="section-schools" data-section-id="breached-schools" className="report-section-wrapper tar-section">
          <ReportCard
            title={<>أعلى المدارس اختراقًا <Tag>أعلى {formatNumber(props.breachedSchools.length)}</Tag></>}
            description="مخترق / إجمالي بلاغات المدرسة"
            className="tar-breach-card"
          >
            <BreachList
              rows={props.breachedSchools}
              kind="school"
              formatNumber={formatNumber}
              formatPercent={formatPercent}
              onSelect={props.onSchoolSelect}
            />
          </ReportCard>
        </section>
      )}

      {isVisible('section-schools') && props.breachedNeighbourhoods.length > 0 && (
        <section data-section-id="breached-neighbourhoods" className="report-section-wrapper tar-section">
          <ReportCard
            title={<>أعلى الأحياء اختراقًا <Tag>أعلى {formatNumber(props.breachedNeighbourhoods.length)}</Tag></>}
            description="مخترق / إجمالي بلاغات الحي"
            className="tar-breach-card"
          >
            <BreachList
              rows={props.breachedNeighbourhoods}
              kind="neighbourhood"
              formatNumber={formatNumber}
              formatPercent={formatPercent}
              onSelect={props.onNeighbourhoodSelect}
            />
          </ReportCard>
        </section>
      )}
    </ReportPage>
  );
});
