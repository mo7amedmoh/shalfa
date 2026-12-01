import { describe, expect, it } from 'vitest';
import { ticketKpiSnapshotFromAnalysis } from './ticketKpiSnapshot';

const analysis = (overrides: {
  warning?: number;
  breached?: number;
  criticalOpen?: number;
  averageResolutionHours?: number | null;
} = {}) => ({
  sla: { warning: overrides.warning ?? 2, breached: overrides.breached ?? 3 },
  criticalOpen: overrides.criticalOpen ?? 4,
  averageResolutionHours: overrides.averageResolutionHours === undefined ? 5.5 : overrides.averageResolutionHours,
});

describe('ticketKpiSnapshotFromAnalysis', () => {
  it('returns only the four KPI values and permits a decimal average', () => {
    expect(ticketKpiSnapshotFromAnalysis(analysis())).toEqual({
      sla_warning: 2,
      sla_breached: 3,
      critical_open: 4,
      avg_resolution_hours: 5.5,
    });
  });

  it('rejects missing, invalid, fractional count, and negative values', () => {
    expect(ticketKpiSnapshotFromAnalysis(analysis({ averageResolutionHours: null }))).toBeNull();
    expect(ticketKpiSnapshotFromAnalysis(analysis({ warning: 1.5 }))).toBeNull();
    expect(ticketKpiSnapshotFromAnalysis(analysis({ breached: -1 }))).toBeNull();
    expect(ticketKpiSnapshotFromAnalysis(analysis({ criticalOpen: Number.NaN }))).toBeNull();
    expect(ticketKpiSnapshotFromAnalysis(analysis({ averageResolutionHours: -0.1 }))).toBeNull();
    expect(ticketKpiSnapshotFromAnalysis(analysis({ averageResolutionHours: Number.POSITIVE_INFINITY }))).toBeNull();
  });
});
