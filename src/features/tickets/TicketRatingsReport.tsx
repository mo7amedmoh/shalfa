import { forwardRef, type ReactNode } from 'react';
import { formatArabicCount } from '../../domain/arabicCount';
import {
  LOW_RATING_MAX, RATING_LABELS, ratingOutreach, RATINGS_ZONE, type RatingAnalysis, type SupervisorRatings,
} from '../../domain/ticketRatings';
import { ReportCard, ReportHeader, ReportMetricGrid, ReportPage } from '../../lib/reportKit';
import {
  chartNameLines, RATED_COLOR, RATING_FILLS, RESPONSIBILITY_NOTE, SCHOOL_FORMS, SCHOOLS_COLOR, supervisorPanels, TICKET_FORMS,
} from './ticketRatingPresentation';

type Props = {
  analysis: RatingAnalysis;
  period: string;
  updatedAt: string;
  formatNumber: (value: number | string) => string;
  /** The short version shared as a picture. */
  compact?: boolean;
};

function Section({ id, className = 'tar-full', children }: { id: string; className?: string; children: ReactNode }) {
  return <section data-section-id={id} className={`report-section-wrapper tar-section ${className}`}>{children}</section>;
}

function Bar({ percent, color }: { percent: number; color: string }) {
  return (
    <span className="block h-2 overflow-hidden rounded-full bg-[#e8ecf5]">
      <span className="block h-full rounded-full" style={{ width: `${percent}%`, background: color }} />
    </span>
  );
}

/** Static twin of the page charts: right-to-left columns with the value above each one. */
function SupervisorColumns({ supervisors, maximum, ticketsLabel, schoolsLabel, read, formatNumber }: {
  supervisors: readonly SupervisorRatings[];
  maximum: number;
  ticketsLabel: string;
  schoolsLabel: string;
  read: (row: SupervisorRatings) => { tickets: number; schools: number };
  formatNumber: Props['formatNumber'];
}) {
  const width = 740;
  const base = 142;
  const step = width / supervisors.length;
  const bar = Math.min(24, step * 0.32);
  return (
    <>
      <svg viewBox={`0 0 ${width} 176`} style={{ display: 'block', width: '100%', height: 'auto', overflow: 'visible' }} role="img" aria-label={`${ticketsLabel} و${schoolsLabel} لكل مشرف`}>
        <line x1="0" y1={base} x2={width} y2={base} stroke="#cbd5e1" />
        {supervisors.map((row, index) => {
          const center = width - step * (index + 0.5);
          const values = read(row);
          return (
            <g key={row.key}>
              {[{ value: values.tickets, x: center + 1, color: RATED_COLOR }, { value: values.schools, x: center - bar - 1, color: SCHOOLS_COLOR }].map(({ value, x, color }) => {
                const height = (value / maximum) * 118;
                return (
                  <g key={color}>
                    <rect x={x} y={base - height} width={bar} height={height} fill={color} rx={Math.min(3, height / 2)} />
                    <text x={x + bar / 2} y={base - height - 5} textAnchor="middle" fontSize="12" fontWeight="700" fill="#1b2540">{formatNumber(value)}</text>
                  </g>
                );
              })}
              <text textAnchor="middle" fontSize="10.5" fontWeight="600" fill="#1b2540">
                {chartNameLines(row.name).map((line, lineIndex) => <tspan key={line} x={center} y={158 + lineIndex * 13}>{line}</tspan>)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="mt-2 flex justify-center gap-6 text-[11.5px] text-[#5d6680]">
        {[[RATED_COLOR, ticketsLabel], [SCHOOLS_COLOR, schoolsLabel]].map(([color, label]) => (
          <span key={label} className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />{label}</span>
        ))}
      </div>
    </>
  );
}

function SupervisorPanels(props: Omit<Parameters<typeof SupervisorColumns>[0], 'maximum'>) {
  const maximum = Math.max(1, ...props.supervisors.map((row) => props.read(row).tickets));
  return supervisorPanels(props.supervisors).map(({ title, rows }) => (
    <div key={title} className="pt-2">
      <h3 className="mb-3 text-[12px] font-bold text-[#5d6680]">{title}</h3>
      {rows.some((row) => props.read(row).tickets > 0)
        ? <SupervisorColumns {...props} supervisors={rows} maximum={maximum} />
        : <p className="text-[12px] text-[#1b2540]">{props.ticketsLabel}: {props.formatNumber(0)} عند الجميع.</p>}
    </div>
  ));
}

export const TicketRatingsReport = forwardRef<HTMLDivElement, Props>(function TicketRatingsReport(
  { analysis, period, updatedAt, formatNumber, compact = false },
  ref,
) {
  const { summary, supervisors } = analysis;
  const percent = (value: number) => `${formatNumber(Math.round(value * 10) / 10)}%`;
  const average = (value: number | null) => (value === null ? '—' : formatNumber(value.toFixed(2)));
  const tickets = (count: number) => formatArabicCount(count, formatNumber, TICKET_FORMS);
  const metric = (label: string, value: string, hint: string, tone: string) => ({
    label, value, tone, content: <><b>{value}</b><small>{hint}</small></>,
  });
  const columns = 'grid grid-cols-[1.25fr_0.6fr_0.6fr_0.7fr_1.7fr_0.7fr_0.9fr] items-center gap-2';
  const neverRated = supervisors
    .map((supervisor) => ({
      supervisor,
      schools: analysis.responsibleSchools.filter((school) => school.supervisorKey === supervisor.key && school.rated === 0),
    }))
    .filter(({ schools }) => schools.length > 0);
  const outreach = ratingOutreach(analysis);
  const lowTickets = analysis.tickets.filter(({ rating }) => rating !== null && rating <= LOW_RATING_MAX);

  return (
    <ReportPage ref={ref} dir="rtl" className="ticket-analysis-report">
      <Section id="header" className="tar-full tar-header-section">
        <ReportHeader
          kicker={`متابعة التقييمات · ${RATINGS_ZONE}`}
          title={period}
          subtitle="تقييم المدارس للبلاغات عند كل مشرف ومقاول"
          updatedAt={updatedAt}
        />
      </Section>

      <Section id="metrics">
        <ReportMetricGrid
          className="tar-metrics !grid-cols-4"
          cards={[
            metric('نسبة البلاغات المقيّمة', percent(summary.ratedPercent), `${formatNumber(summary.rated)} من ${formatNumber(summary.tickets)}`, 'amber'),
            metric('متوسط التقييم من 5', average(summary.average), `${formatNumber(summary.low)} تقييم منخفض`, 'green'),
            metric('مدارس قيّمت', formatNumber(summary.schoolsWithRated), `من ${formatArabicCount(summary.schools, formatNumber, SCHOOL_FORMS)} لديها بلاغات`, 'blue'),
            metric('مدارس لم تقيّم أي بلاغ', formatNumber(summary.schoolsNeverRated), `${tickets(summary.unrated)} بلا تقييم في كل المدارس`, 'red'),
          ]}
        />
      </Section>

      {!compact && (
        <>
          <Section id="rated">
            <ReportCard title="المدارس التي قيّمت">
              <SupervisorPanels
                supervisors={supervisors}
                ticketsLabel="عدد البلاغات المقيّمة"
                schoolsLabel="المدارس المقيّمة"
                read={(row) => ({ tickets: row.rated, schools: row.schoolsWithRated })}
                formatNumber={formatNumber}
              />
            </ReportCard>
          </Section>
          <Section id="unrated">
            <ReportCard title="المدارس التي لم تقيّم" description="المدرسة التي قيّمت بعض بلاغاتها فقط تُحسب في رسمي «قيّمت» و«لم تقيّم».">
              <SupervisorPanels
                supervisors={supervisors}
                ticketsLabel="عدد البلاغات غير المقيّمة"
                schoolsLabel="المدارس غير المقيّمة"
                read={(row) => ({ tickets: row.unrated, schools: row.schoolsWithUnrated })}
                formatNumber={formatNumber}
              />
            </ReportCard>
          </Section>
        </>
      )}

      <Section id="supervisor-comparison">
        <ReportCard title="مقارنة المشرفين والمقاولين" description={compact ? undefined : RESPONSIBILITY_NOTE}>
          <div className="pt-2 text-[12px] text-[#1b2540]">
            <div className={`${columns} border-b border-[#e3e8f2] pb-1.5 text-[10.5px] font-semibold text-[#5d6680]`}>
              <span>المسؤول</span><span>البلاغات</span><span>مقيّمة</span><span>غير مقيّمة</span><span>نسبة التقييم</span><span>المتوسط</span><span>لم تقيّم أي بلاغ</span>
            </div>
            {supervisors.filter(({ tickets: count }) => !compact || count > 0).map((row) => (
              <div key={row.key} className={`${columns} min-h-[27px] border-b border-[#eef1f7] last:border-b-0`}>
                <strong className="py-0.5 leading-4">{row.name}{row.role !== row.name && <small className="block font-normal text-[#5d6680]">{row.role}</small>}</strong>
                <span>{formatNumber(row.tickets)}</span>
                <span>{formatNumber(row.rated)}</span>
                <span>{formatNumber(row.unrated)}</span>
                {row.tickets ? (
                  <span className="grid grid-cols-[minmax(0,1fr)_3rem] items-center gap-2"><Bar percent={row.ratedPercent} color={RATED_COLOR} />{percent(row.ratedPercent)}</span>
                ) : <span className="text-[#5d6680]">لا بلاغات</span>}
                <span>{average(row.average)}</span>
                <span>{row.tickets ? `${formatNumber(row.schoolsNeverRated)} من ${formatNumber(row.schools)}` : '—'}</span>
              </div>
            ))}
          </div>
        </ReportCard>
      </Section>

      {compact && outreach.schools.length > 0 && (
        <Section id="outreach">
          <ReportCard
            title="أولوية التواصل"
            description={`تقييم بلاغات هذه المدارس المتبقية (${formatNumber(outreach.tickets)}) يرفع النسبة من ${percent(summary.ratedPercent)} إلى ${percent(outreach.percentAfter)}.`}
          >
            <ol className="text-[12.5px] text-[#1b2540]">
              {outreach.schools.map((school) => (
                <li key={school.key} className="grid min-h-[27px] grid-cols-[minmax(0,1fr)_15rem_7rem] items-center gap-3 border-b border-[#eef1f7] last:border-b-0">
                  <strong>{school.name}</strong><span>{school.pendingWith.join('، ')}</span><span>{tickets(school.unrated)} بلا تقييم</span>
                </li>
              ))}
            </ol>
          </ReportCard>
        </Section>
      )}

      {!compact && (
        <>
          {neverRated.length > 0 && (
            <Section id="schools">
              <ReportCard title="المدارس التي لم تقيّم أي بلاغ عند كل مسؤول">
                <div className="columns-2 gap-8 pt-2 text-[12px] text-[#1b2540]">
                  {neverRated.map(({ supervisor, schools }) => (
                    <div key={supervisor.key} className="mb-4 break-inside-avoid">
                      <h3 className="border-b border-[#c5cfe5] pb-1 text-[12.5px] font-bold text-[#21366a]">{supervisor.name} ({formatNumber(schools.length)}){supervisor.role !== supervisor.name && <small className="ms-2 font-normal text-[#5d6680]">{supervisor.role}</small>}</h3>
                      {schools.map((school) => (
                        <p key={school.key} className="flex justify-between gap-3 border-b border-[#eef1f7] py-1 last:border-b-0">
                          <span>{school.name} <small className="text-[#5d6680]">{school.ministryNo}</small></span>
                          <span className="whitespace-nowrap text-[#5d6680]">{tickets(school.tickets)}</span>
                        </p>
                      ))}
                    </div>
                  ))}
                </div>
              </ReportCard>
            </Section>
          )}
          <Section id="breakdown">
            <div className="tar-two">
              <ReportCard title="توزيع التقييمات">
                <div className="grid gap-2 pt-2 text-[12px] text-[#1b2540]">
                  {analysis.distribution.map(({ rating, label, count }) => {
                    const share = summary.rated ? (count / summary.rated) * 100 : 0;
                    return (
                      <div key={rating} className="grid grid-cols-[6.5rem_minmax(0,1fr)_4.5rem] items-center gap-2">
                        <span>{formatNumber(rating)} · {label}</span><Bar percent={share} color={RATING_FILLS[rating]} />
                        <span className="whitespace-nowrap text-end">{formatNumber(count)} ({percent(share)})</span>
                      </div>
                    );
                  })}
                </div>
              </ReportCard>
              <ReportCard title="نسبة التقييم حسب التصنيف">
                <div className="grid gap-2 pt-2 text-[12px] text-[#1b2540]">
                  {analysis.categories.map((category) => (
                    <div key={category.name} className="grid grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_5.5rem] items-center gap-2">
                      <span>{category.name}</span><Bar percent={category.ratedPercent} color={RATED_COLOR} />
                      <span className="whitespace-nowrap text-end">{percent(category.ratedPercent)} ({formatNumber(category.rated)}/{formatNumber(category.tickets)})</span>
                    </div>
                  ))}
                </div>
              </ReportCard>
            </div>
          </Section>
          {lowTickets.length > 0 && (
            <Section id="low">
              <ReportCard title="تقييمات منخفضة تحتاج متابعة">
                {lowTickets.map((ticket) => (
                  <div key={ticket.caseId} className="border-b border-[#eef1f7] py-2 text-[12px] leading-5 text-[#1b2540] last:border-b-0">
                    <strong>{ticket.schoolName} · {ticket.supervisorName}</strong>
                    <p className="text-[#a3281d]">{formatNumber(ticket.rating ?? 0)} من 5 ({RATING_LABELS[ticket.rating ?? 0]}) · {ticket.category} · <bdi dir="ltr">{ticket.caseId}</bdi></p>
                    <p className="text-[#5d6680]">{ticket.description}</p>
                  </div>
                ))}
              </ReportCard>
            </Section>
          )}
        </>
      )}
    </ReportPage>
  );
});
