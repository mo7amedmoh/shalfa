export const REPORT_COMPLIANCE_THRESHOLDS = {
  excellent: 98,
  warning: 95,
} as const;

export type TicketComplianceTone = 'good' | 'warning' | 'breached' | 'neutral';

export function getTicketComplianceTone(value: number | null): TicketComplianceTone {
  if (value === null) return 'neutral';
  if (value >= REPORT_COMPLIANCE_THRESHOLDS.excellent) return 'good';
  if (value >= REPORT_COMPLIANCE_THRESHOLDS.warning) return 'warning';
  return 'breached';
}
