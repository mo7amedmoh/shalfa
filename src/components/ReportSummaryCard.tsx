export function ReportSummaryCard({ label, value, tone = '' }: { label: string; value: string; tone?: string }) {
  return <div className={`report-summary-card ${tone}`}><span>{label}</span><b>{value}</b></div>;
}
