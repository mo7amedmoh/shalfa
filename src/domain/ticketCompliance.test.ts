import { describe, expect, it } from 'vitest';
import { getTicketComplianceTone, REPORT_COMPLIANCE_THRESHOLDS } from './ticketCompliance';

describe('ticket compliance thresholds', () => {
  it('uses the report thresholds for compliance tones', () => {
    expect(REPORT_COMPLIANCE_THRESHOLDS).toEqual({ excellent: 98, warning: 95 });
    expect(getTicketComplianceTone(98)).toBe('good');
    expect(getTicketComplianceTone(97.9)).toBe('warning');
    expect(getTicketComplianceTone(95)).toBe('warning');
    expect(getTicketComplianceTone(94.9)).toBe('breached');
    expect(getTicketComplianceTone(null)).toBe('neutral');
  });
});
