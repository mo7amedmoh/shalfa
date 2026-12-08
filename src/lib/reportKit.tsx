import { forwardRef, type CSSProperties, type ReactNode } from 'react';
export { ReportHeader } from './reportKit/ReportHeader';

export interface ReportSummaryMetric {
  label: string;
  value: string | number;
  tone: string;
  content?: ReactNode;
}

export const ReportPage = forwardRef<HTMLDivElement, {
  children: ReactNode;
  className?: string;
  dir?: 'ltr' | 'rtl';
}>(
  function ReportPage({ children, className = '', dir }, ref) {
    return <div ref={ref} className={`report-design-page ${className}`} dir={dir}>{children}</div>;
  },
);

export function CardTitle({
  title,
  description,
}: {
  title: ReactNode;
  description?: string;
}) {
  return (
    <>
      <h2 className="report-design-title">{title}</h2>
      {description && <p className="report-design-description">{description}</p>}
    </>
  );
}

export function ReportCard({
  title,
  description,
  children,
  className = '',
}: {
  title: ReactNode;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`report-design-card ${description ? 'report-design-card-with-description' : ''} ${className}`}>
      <CardTitle title={title} description={description} />
      {children}
    </section>
  );
}

export const ReportSectionCard = ReportCard;

export function ReportMetricGrid({
  cards,
  formatNumber,
  className = '',
}: {
  cards: readonly ReportSummaryMetric[];
  formatNumber?: (value: string | number) => string;
  className?: string;
}) {
  return (
    <div className={`report-summary-grid ${className}`}>
      {cards.map((card) => (
        <KpiCard key={card.label} metric={card} formatNumber={formatNumber} />
      ))}
    </div>
  );
}

export function KpiCard({
  metric,
  formatNumber,
}: {
  metric: ReportSummaryMetric;
  formatNumber?: (value: string | number) => string;
}) {
  return (
    <article className={`report-summary-card ${metric.tone}`}>
      <span>{metric.label}</span>
      {metric.content ?? <b>{formatNumber ? formatNumber(metric.value) : metric.value}</b>}
    </article>
  );
}

export const ReportMetricCard = KpiCard;

type BarRowProps = {
  name: string;
  nameTitle?: string;
  nameAriaLabel?: string;
  nameDescription?: ReactNode;
  value: ReactNode;
  secondaryValue?: ReactNode;
  layout?: 'supervisor' | 'category' | 'breach';
  barLabel?: string;
  score?: ReactNode;
  onClick?: () => void;
  clickLabel?: string;
} & (
  | { barPercent: number; barTone: 'critical' | 'high' | 'medium' | 'low' }
  | { breachPercent: number }
  | { donePercent: number; latePercent: number }
);

const priorityBarColors = {
  critical: '#c0392b',
  high: '#d79527',
  medium: '#0284c7',
  low: '#17825a',
} as const;

export function BarRow(props: BarRowProps) {
  const { name, nameDescription, value, layout = 'supervisor', score } = props;
  const isCategory = layout === 'category';
  const isBreach = layout === 'breach';
  const hasSecondaryValue = isCategory && props.secondaryValue !== undefined;
  const { onClick, clickLabel } = props;
  return (
    <div
      className={`${isBreach ? 'ticket-breach-row' : isCategory ? 'ticket-category-row' : 'report-supervisor-row'} ${hasSecondaryValue ? 'ticket-category-row-with-breach' : ''} ${onClick ? 'report-row-clickable' : ''}`}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? clickLabel : undefined}
      onClick={onClick}
      onKeyDown={onClick ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick();
        }
      } : undefined}
    >
      {isBreach ? (
        <div className="ticket-breach-school">
          <strong>{name}</strong>
          {nameDescription && <small>{nameDescription}</small>}
        </div>
      ) : (
        <strong title={props.nameTitle ?? name} aria-label={props.nameAriaLabel ?? name}>
          {name}
          {nameDescription && <small className="ticket-supervisor-workload">{nameDescription}</small>}
        </strong>
      )}
      <div
        className={isBreach ? 'ticket-breach-track' : isCategory ? 'ticket-category-bar' : 'report-supervisor-track'}
        role={isCategory || isBreach ? 'img' : undefined}
        aria-label={isCategory || isBreach ? props.barLabel : undefined}
      >
        {'breachPercent' in props ? (
          <i style={{ width: `${props.breachPercent}%` }} />
        ) : 'barPercent' in props ? (
          <i style={{ width: `${props.barPercent}%`, backgroundColor: priorityBarColors[props.barTone] }} />
        ) : (
          <>
            <i className={isCategory ? 'compliant' : 'green'} style={{ width: `${props.donePercent}%` }} />
            <i className={isCategory ? 'breached' : 'red'} style={{ width: `${props.latePercent}%` }} />
          </>
        )}
      </div>
      {isBreach ? (
        <span className="ticket-breach-count" dir="ltr">{value}</span>
      ) : isCategory ? (
        <>
          <small className="ticket-category-total" dir="ltr">{value}</small>
          {hasSecondaryValue && <small className="ticket-category-total ticket-category-breached-value" dir="ltr">{props.secondaryValue}</small>}
        </>
      ) : (
        <small dir="ltr">{value}</small>
      )}
      {!isBreach && score}
    </div>
  );
}

export function ScorePill({
  tone,
  children,
  className = '',
}: {
  tone: string;
  children: ReactNode;
  className?: string;
}) {
  return <span className={`report-percent ${tone} ${className}`}>{children}</span>;
}

export function ReportProgressBar({
  value,
  tone = 'green',
}: {
  value: number;
  tone?: 'green' | 'navy' | 'red';
}) {
  return (
    <div className="report-design-bar">
      <i className={`report-design-fill ${tone}`} style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}

export function ReportProgressRow({
  label,
  planned,
  visited,
  visitRemaining,
  visitPercent,
  reportsDone,
  reportRemaining,
  reportPercent,
  overallPercent,
  percentTone,
  formatNumber,
  isTotal = false,
}: {
  label: string;
  planned: number;
  visited: number;
  visitRemaining: number;
  visitPercent: number;
  reportsDone: number;
  reportRemaining: number;
  reportPercent: number;
  overallPercent: number;
  percentTone: string;
  formatNumber: (value: string | number) => string;
  isTotal?: boolean;
}) {
  if (!isTotal && planned === 0) {
    return (
      <div className="report-service-row report-service-no-plan">
        <div className="report-service-name"><strong>{label}</strong><small>لا توجد خطة</small></div>
        <div className="report-service-empty">لا توجد خطة</div>
        <div className="report-service-empty">لا توجد خطة</div>
        <ScorePill tone="neutral">—</ScorePill>
      </div>
    );
  }

  return (
    <div className={`report-service-row ${isTotal ? 'report-service-total' : ''}`}>
      <div className="report-service-name"><strong>{label}</strong><small>{formatNumber(planned)} زيارة مخططة</small></div>
      <div>
        <div className="report-numbers"><b className="green-text">{formatNumber(visited)}</b> منجز <b>{formatNumber(visitRemaining)}</b> متبقي</div>
        <ReportProgressBar value={visitPercent} />
      </div>
      <div>
        <div className="report-numbers"><b className="green-text">{formatNumber(reportsDone)}</b> منجز <b>{formatNumber(reportRemaining)}</b> متبقي</div>
        <ReportProgressBar value={reportPercent} tone="navy" />
      </div>
      <ScorePill tone={percentTone}>{formatNumber(overallPercent.toFixed(1))}%</ScorePill>
    </div>
  );
}

export function ReportPercentDonut({
  value,
  label,
  formatValue,
  size = 'large',
  fixedSvg = false,
}: {
  value: number;
  label: string;
  formatValue: (value: number) => string;
  size?: 'large' | 'small';
  fixedSvg?: boolean;
}) {
  if (size === 'small') {
    return (
      <div
        className="ticket-priority-disc"
        style={{
          '--ticket-priority-color': '#17825a',
          '--ticket-priority-pct': `${value}%`,
        } as CSSProperties}
      >
        <strong>{formatValue(value)}</strong>
      </div>
    );
  }

  if (fixedSvg) {
    const progress = Math.max(0, Math.min(100, value));
    const circumference = 2 * Math.PI * 50;
    return (
      <svg
        className="report-donut-svg"
        width="120"
        height="120"
        viewBox="0 0 120 120"
        role="img"
        aria-label={`${label} ${formatValue(value)}`}
      >
        <circle cx="60" cy="60" r="50" fill="none" stroke="#c0392b" strokeWidth="14" />
        <circle
          cx="60"
          cy="60"
          r="50"
          fill="none"
          stroke="#1a8a5c"
          strokeWidth="14"
          strokeDasharray={`${(circumference * progress) / 100} ${circumference}`}
          transform="rotate(-90 60 60)"
        />
        <text x="60" y="66" textAnchor="middle" fill="#21366a" fontSize="20" fontWeight="800">
          {formatValue(value)}
        </text>
      </svg>
    );
  }

  return (
    <div className="report-donut" style={{ '--report-pct': `${value}%` } as CSSProperties}>
      <strong>{formatValue(value)}</strong>
      <span>{label}</span>
    </div>
  );
}

export function ReportTable({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <table className={className}>{children}</table>;
}
