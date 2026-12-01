import type { TicketAnalysis } from './ticketAnalysis';

export type TicketKpiSnapshot = {
  sla_warning: number;
  sla_breached: number;
  critical_open: number;
  avg_resolution_hours: number;
};

type TicketKpiAnalysisValues = Pick<TicketAnalysis, 'criticalOpen' | 'averageResolutionHours'> & {
  sla: Pick<TicketAnalysis['sla'], 'warning' | 'breached'>;
};

export function ticketKpiSnapshotFromAnalysis(
  analysis: TicketKpiAnalysisValues,
): TicketKpiSnapshot | null {
  const { warning, breached } = analysis.sla;
  const { criticalOpen, averageResolutionHours } = analysis;
  const counts = [warning, breached, criticalOpen];

  if (
    !counts.every((value) => Number.isSafeInteger(value) && value >= 0)
    || averageResolutionHours === null
    || !Number.isFinite(averageResolutionHours)
    || averageResolutionHours < 0
  ) {
    return null;
  }

  return {
    sla_warning: warning,
    sla_breached: breached,
    critical_open: criticalOpen,
    avg_resolution_hours: averageResolutionHours,
  };
}
