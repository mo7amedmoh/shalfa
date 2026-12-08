import type { ReactNode } from 'react';

export interface ReportHeaderProps {
  kicker: string;
  title: string;
  subtitle: string;
  updatedAt: string;
  summaryMetrics?: ReactNode;
}

export function ReportHeader({ kicker, title, subtitle, updatedAt, summaryMetrics }: ReportHeaderProps) {
  return (
    <header className="report-design-header report-keep">
      <div className="report-header-content">
        <img className="report-design-logo" src="/brand/logo.png" alt="شلفا" />
        <div className={`report-header-title ${summaryMetrics ? 'report-header-title-with-metrics' : ''}`}>
          <div className="report-header-kicker">{kicker}</div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        {summaryMetrics && <div className="report-header-summary-metrics">{summaryMetrics}</div>}
        <div className="report-last-update">
          <span className="report-last-update-label">آخر تحديث للبيانات</span>
          <strong><bdi dir="ltr">{updatedAt}</bdi></strong>
        </div>
      </div>
    </header>
  );
}
