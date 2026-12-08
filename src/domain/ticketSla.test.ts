import { describe, expect, it } from 'vitest';
import { calculateOpenTicketSla, type TicketSlaRecord } from './ticketSla';
import type { CurrentSchoolSupervisors } from './schoolSupervisors';

const now = new Date('2026-12-04T12:00:00.000Z');
const priorities = [
  { id: 'critical', key: 'حرج', receive_hours: 1, resolve_hours: 2, warning_pct: 75 },
  { id: 'high', key: 'مرتفع', receive_hours: 2, resolve_hours: 4, warning_pct: 75 },
  { id: 'medium', key: 'متوسط', receive_hours: 12, resolve_hours: 24, warning_pct: 75 },
  { id: 'low', key: 'منخفض', receive_hours: 24, resolve_hours: 48, warning_pct: 75 },
];
const categories = [
  { key: 'صيانة', responsibility: 'maintenance' as const },
  { key: 'نظافة', responsibility: 'cleaning' as const },
  { key: 'مصاعد', responsibility: 'contractor_elevators' as const },
  { key: 'سلامة', responsibility: 'contractor_safety' as const },
  { key: 'كفاءة خدمات توفر المياه للمباني', responsibility: 'none' as const },
];
const supervisors: CurrentSchoolSupervisors[] = [{
  school_id: 'school-1',
  maintenance_supervisor_id: 'maintenance-1',
  maintenance_supervisor_name: 'مشرف الصيانة',
  cleaning_supervisor_id: 'cleaning-1',
  cleaning_supervisor_name: 'مشرف النظافة',
}];

function ticket(overrides: Partial<TicketSlaRecord> = {}): TicketSlaRecord {
  return {
    id: 'ticket-1',
    status_raw: 'قيد التنفيذ',
    priority_id: 'critical',
    priority_key: 'حرج',
    category_key: 'صيانة',
    school_id: 'school-1',
    created_at: now.toISOString(),
    ...overrides,
  };
}

describe('calculateOpenTicketSla', () => {
  it('uses the configured resolution time for every priority', () => {
    const results = calculateOpenTicketSla(
      priorities.map((priority) => ticket({
        id: priority.id,
        priority_id: priority.id,
        priority_key: priority.key,
        created_at: new Date(now.getTime() - 60 * 60 * 1000),
      })),
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(results.map(({ remainingTime, slaStatus }) => ({ remainingTime, slaStatus }))).toEqual([
      { remainingTime: { hours: 1, minutes: 0, isNegative: false }, slaStatus: 'ضمن المهلة' },
      { remainingTime: { hours: 3, minutes: 0, isNegative: false }, slaStatus: 'ضمن المهلة' },
      { remainingTime: { hours: 23, minutes: 0, isNegative: false }, slaStatus: 'ضمن المهلة' },
      { remainingTime: { hours: 47, minutes: 0, isNegative: false }, slaStatus: 'ضمن المهلة' },
    ]);
  });

  it('marks overdue tickets as breached and preserves the negative remaining time', () => {
    const [result] = calculateOpenTicketSla(
      [ticket({ created_at: new Date(now.getTime() - 3 * 60 * 60 * 1000) })],
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(result.remainingTime).toEqual({ hours: 1, minutes: 0, isNegative: true });
    expect(result.slaStatus).toBe('مخترق');
  });

  it('excludes manually resolved tickets from open SLA calculations', () => {
    const results = calculateOpenTicketSla(
      [ticket({
        created_at: new Date(now.getTime() - 3 * 60 * 60 * 1000),
        manual_resolved: true,
      })],
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(results).toEqual([]);
  });

  it('assigns the category supervisor and leaves the assignee empty when the school has none', () => {
    const results = calculateOpenTicketSla(
      [
        ticket({ id: 'maintenance' }),
        ticket({ id: 'cleaning', category_key: 'نظافة' }),
        ticket({ id: 'unassigned', school_id: 'school-2' }),
      ],
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(results.map(({ assignee }) => assignee)).toEqual([
      'مشرف الصيانة',
      'مشرف النظافة',
      null,
    ]);
  });

  it('assigns contractor categories to their specific contractors and water-services work to maintenance', () => {
    const results = calculateOpenTicketSla(
      [
        ticket({ id: 'elevators', category_key: 'مصاعد' }),
        ticket({ id: 'safety', category_key: 'سلامة' }),
        ticket({ id: 'water-services', category_key: 'كفاءة خدمات توفر المياه للمباني' }),
      ],
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(results.map(({ assignee }) => assignee)).toEqual([
      'مقاول المصاعد',
      'مقاول الأمن والسلامة',
      'مشرف الصيانة',
    ]);
  });

  it('uses a responsibility override for a specific layer mapping', () => {
    const results = calculateOpenTicketSla(
      [
        ticket({ id: 'cleaning-override', responsibility_override: 'cleaning' }),
        ticket({ id: 'contractor-override', responsibility_override: 'contractor_elevators' }),
      ],
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(results.map(({ assignee }) => assignee)).toEqual(['مشرف النظافة', 'مقاول المصاعد']);
  });

  it('omits resolved tickets and warns only when less than 25% of the deadline remains', () => {
    const [atBoundary, inWarning, resolved] = calculateOpenTicketSla(
      [
        ticket({ id: 'boundary', created_at: new Date(now.getTime() - 90 * 60 * 1000) }),
        ticket({ id: 'warning', created_at: new Date(now.getTime() - 91 * 60 * 1000) }),
        ticket({ id: 'resolved', status_raw: 'تم حله' }),
      ],
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(atBoundary.slaStatus).toBe('ضمن المهلة');
    expect(inWarning.slaStatus).toBe('تحذير');
    expect(resolved).toBeUndefined();
  });

  it('uses the saved warning percentage while preserving the configured resolution deadline', () => {
    const [atBoundary, inWarning] = calculateOpenTicketSla(
      [
        ticket({ created_at: new Date(now.getTime() - 60 * 60 * 1000) }),
        ticket({ id: 'warning', created_at: new Date(now.getTime() - 61 * 60 * 1000) }),
      ],
      [{ ...priorities[0], warning_pct: 50 }],
      categories,
      supervisors,
      now,
    );

    expect(atBoundary.slaStatus).toBe('ضمن المهلة');
    expect(inWarning.slaStatus).toBe('تحذير');
    expect(atBoundary.deadlineAt).toEqual(new Date(now.getTime() + 60 * 60 * 1000));
  });

  it('excludes closed and cancelled statuses while keeping in-progress and new statuses open', () => {
    const results = calculateOpenTicketSla(
      [
        ticket({ id: 'closed', status_raw: 'مغلق' }),
        ticket({ id: 'resolved', status_raw: 'تم حله' }),
        ticket({ id: 'cancelled', status_raw: 'ملغى' }),
        ticket({ id: 'in-progress', status_raw: 'قيد التنفيذ' }),
        ticket({ id: 'new-status', status_raw: 'حالة جديدة' }),
      ],
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(results.map(({ ticketId }) => ticketId)).toEqual(['in-progress', 'new-status']);
  });
});
