import { describe, expect, it } from 'vitest';
import {
  analyzeTicketsByPeriod,
  compareTicketPeriodAnalysis,
  getPreviousTicketPeriodRange,
  analyzeTicketResponsibilityCompliance,
  analyzeTicketResponsibilityGroups,
  analyzeTopTicketSchools,
  analyzeRepeatedTickets,
  analyzeBreachedTickets,
  analyzeTicketCategoryCompliance,
  calculateTicketKpiCompliance,
  analyzeTicketHeatmap,
  analyzeTicketLocationBreakdowns,
  analyzeSupervisorTicketLoad,
  calculateMonthlyTicketCompliance,
  calculateTicketComplianceBeforeManualExceptions,
  calculateClosedTicketResolutionAverageHours,
  type TicketPeriodRecord,
} from './ticketPeriodAnalysis';

const now = new Date('2026-12-04T12:00:00.000Z');
const priorities = [
  { id: 'critical', key: 'حرج', receive_hours: 1, resolve_hours: 2, warning_pct: 75 },
  { id: 'medium', key: 'متوسط', receive_hours: 12, resolve_hours: 24, warning_pct: 75 },
];
const categories = [{ key: 'صيانة', responsibility: 'maintenance' as const }];
const supervisors: [] = [];
const range = { fromDate: '2026-12-01', toDate: '2026-12-31' };

function ticket(overrides: Partial<TicketPeriodRecord> = {}): TicketPeriodRecord {
  return {
    id: 'ticket-1',
    status_raw: 'قيد التنفيذ',
    priority_id: 'critical',
    priority_key: 'حرج',
    category_key: 'صيانة',
    school_id: null,
    created_at: '2026-12-04T10:00:00+03:00',
    slm_raw: 'ضمن المهلة الزمنية',
    ...overrides,
  };
}

describe('ticket period analysis', () => {
  it('calculates the immediately preceding period with the same number of days', () => {
    expect(getPreviousTicketPeriodRange({
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
    })).toEqual({
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
    });
  });

  it('compares ticket totals and compliance with the previous period', () => {
    expect(compareTicketPeriodAnalysis(
      { total: 30, open: 8, closed: 22, breached: 3, priorityCounts: {}, compliancePercent: 90 },
      { total: 20, open: 10, closed: 10, breached: 5, priorityCounts: {}, compliancePercent: 75 },
    )).toEqual({
      totalDelta: 10,
      openDelta: -2,
      closedDelta: 12,
      breachedDelta: -2,
      complianceDelta: 15,
    });
  });

  it('averages resolution time only for closed tickets with a stored resolved_at', () => {
    const average = calculateClosedTicketResolutionAverageHours([
      ticket({
        status_raw: 'تم حله',
        created_at: '2026-12-04T10:00:00+03:00',
        resolved_at: '2026-12-04T12:00:00+03:00',
      }),
      ticket({
        status_raw: 'مغلق',
        created_at: '2026-12-04T10:00:00+03:00',
        resolved_at: null,
      }),
      ticket({
        status_raw: 'قيد التنفيذ',
        resolved_at: '2026-12-04T12:00:00+03:00',
      }),
      ticket({
        status_raw: 'تم حله',
        manual_resolved: true,
        created_at: '2026-12-04T10:00:00+03:00',
        resolved_at: '2026-12-04T11:00:00+03:00',
      }),
    ]);
    expect(average).toBe(2);
  });

  it('returns unavailable when closed tickets have no valid resolved_at', () => {
    expect(calculateClosedTicketResolutionAverageHours([
      ticket({ status_raw: 'تم حله', resolved_at: null }),
    ])).toBeNull();
  });

  it('returns zero counts and a null compliance percentage for an empty period', () => {
    expect(analyzeTicketsByPeriod([], range, priorities, categories, supervisors, now)).toEqual({
      total: 0,
      open: 0,
      closed: 0,
      breached: 0,
      priorityCounts: { حرج: 0, متوسط: 0 },
      compliancePercent: null,
    });
  });

  describe('task ticket period analysis', () => {
    const taskPriorities = [
      { id: 'critical', key: 'حرج', receive_hours: 1, resolve_hours: 2, warning_pct: 75 },
    ];
    const taskCategories = [
      { key: 'صيانة', responsibility: 'maintenance' as const },
      { key: 'نظافة', responsibility: 'cleaning' as const },
      { key: 'مصاعد', responsibility: 'contractor_elevators' as const },
      { key: 'سلامة', responsibility: 'contractor_safety' as const },
    ];
    const assignments = [
      {
        school_id: 'school-1',
        maintenance_supervisor_id: 'm-1',
        maintenance_supervisor_name: 'مشرف صيانة 1',
        cleaning_supervisor_id: 'c-1',
        cleaning_supervisor_name: 'مشرف نظافة 1',
      },
    ];

    it('calculates responsibility compliance and treats manual resolution as closed but compliant', () => {
      const tickets = [
        ticket({ id: 'maintenance-open', school_id: 'school-1', category_key: 'صيانة', created_at: '2026-12-04T06:00:00+03:00' }),
        ticket({ id: 'cleaning-ok', school_id: 'school-1', category_key: 'نظافة', status_raw: 'تم حله', slm_raw: 'ضمن المهلة الزمنية' }),
        ticket({ id: 'manual', school_id: 'school-1', category_key: 'صيانة', manual_resolved: true, slm_raw: 'تم اختراقه' }),
      ];

      const result = analyzeTicketResponsibilityCompliance(
        tickets, range, taskPriorities, taskCategories, assignments, now,
      );

      expect(result).toEqual([
        { responsible: 'مشرف صيانة 1', total: 2, open: 1, closed: 1, breached: 1, compliancePercent: 50 },
        { responsible: 'مشرف نظافة 1', total: 1, open: 0, closed: 1, breached: 0, compliancePercent: 100 },
      ]);
    });

    it('includes contractor and unassigned tickets so responsible totals equal the period total', () => {
      const categories = [
        ...taskCategories,
        { key: 'غير مصنف', responsibility: 'none' as const },
      ];
      const tickets = [
        ticket({ id: 'assigned', school_id: 'school-1' }),
        ticket({ id: 'contractor', category_key: 'مصاعد', responsibility_override: 'contractor_elevators' }),
        ticket({ id: 'unassigned-category', category_key: 'غير مصنف' }),
        ticket({ id: 'unassigned-supervisor', school_id: 'school-2' }),
        ticket({ id: 'cancelled', status_raw: 'ملغي' }),
      ];

      const responsibilities = analyzeTicketResponsibilityCompliance(
        tickets, range, taskPriorities, categories, assignments, now,
      );
      const load = analyzeSupervisorTicketLoad(
        tickets, range, taskPriorities, categories, assignments, now,
      );
      const periodTotal = analyzeTicketsByPeriod(
        tickets, range, taskPriorities, categories, assignments, now,
      ).total;

      expect(responsibilities.find(({ responsible }) => responsible === 'مقاول المصاعد')?.total).toBe(1);
      expect(responsibilities.find(({ responsible }) => responsible === 'غير مسند')?.total).toBe(2);
      expect(responsibilities.reduce((total, item) => total + item.total, 0)).toBe(periodTotal);
      expect(load.reduce((total, item) => total + item.ticketCount, 0)).toBe(periodTotal);
      expect(load.find(({ supervisor }) => supervisor === 'مقاول المصاعد')?.ticketCount).toBe(1);
      expect(load.find(({ supervisor }) => supervisor === 'غير مسند')?.ticketCount).toBe(2);
      expect(periodTotal).toBe(4);
    });

    it('groups tickets into five responsibility types whose totals and breaches match the period', () => {
      const categories = [
        ...taskCategories,
        { key: 'غير مصنف', responsibility: 'none' as const },
      ];
      const tickets = [
        ticket({ id: 'maintenance', school_id: 'school-1', status_raw: 'تم حله', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'cleaning', school_id: 'school-1', category_key: 'نظافة', status_raw: 'تم حله' }),
        ticket({ id: 'contractor-elevators', category_key: 'مصاعد', status_raw: 'تم حله', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'contractor-safety', category_key: 'سلامة', status_raw: 'تم حله' }),
        ticket({ id: 'unassigned-category', category_key: 'غير مصنف', status_raw: 'تم حله' }),
        ticket({ id: 'unassigned-supervisor', school_id: 'school-2', status_raw: 'تم حله' }),
        ticket({ id: 'cancelled', status_raw: 'ملغي' }),
      ];

      const groups = analyzeTicketResponsibilityGroups(
        tickets, range, taskPriorities, categories, assignments, now,
      );
      const period = analyzeTicketsByPeriod(
        tickets, range, taskPriorities, categories, assignments, now,
      );

      expect(groups.map(({ id, total, breached }) => ({ id, total, breached }))).toEqual([
        { id: 'maintenance', total: 1, breached: 1 },
        { id: 'cleaning', total: 1, breached: 0 },
        { id: 'contractor_safety', total: 1, breached: 0 },
        { id: 'contractor_elevators', total: 1, breached: 1 },
        { id: 'unassigned', total: 2, breached: 0 },
      ]);
      expect(groups.find(({ id }) => id === 'maintenance')?.supervisorCount).toBe(1);
      expect(groups.find(({ id }) => id === 'cleaning')?.supervisorCount).toBe(1);
      expect(groups.reduce((total, group) => total + group.total, 0)).toBe(period.total);
      expect(groups.reduce((total, group) => total + group.breached, 0)).toBe(period.breached);
    });

    it('lists top schools and shows tickets for a school without a supervisor as غير مسند', () => {
      const tickets = [
        ticket({ id: 'a', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة' }),
        ticket({ id: 'b', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'نظافة' }),
        ticket({ id: 'c', school_id: null, school_name: null, category_key: 'نظافة' }),
      ];

      expect(analyzeTopTicketSchools(
        tickets, range, taskPriorities, taskCategories, assignments, [], now,
      )).toEqual([
        { schoolId: 'school-1', schoolName: 'مدرسة النور', supervisor: 'مشرف صيانة 1', count: 2 },
        { schoolId: null, schoolName: 'غير مسند', supervisor: 'غير مسند', count: 1 },
      ]);
    });

    it('groups repeated tickets by school and layer 3 within 30 days', () => {
      const tickets = [
        ticket({ id: 'a', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2026-12-01T08:00:00+03:00' }),
        ticket({ id: 'b', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2026-12-20T08:00:00+03:00' }),
        ticket({ id: 'outside', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2026-11-01T08:00:00+03:00' }),
      ];
      const repeatRange = { fromDate: '2026-12-01', toDate: '2026-12-31' };

      expect(analyzeRepeatedTickets(
        tickets, repeatRange, taskPriorities, taskCategories, assignments, [], 30, now,
      )).toEqual([
        {
          schoolId: 'school-1',
          schoolName: 'مدرسة النور',
          category: 'صيانة',
          count: 2,
          ticketIds: ['a', 'b'],
        },
      ]);
    });

    it('shows three tickets in 30 days as repeated and does not group a pair separated by more than 30 days', () => {
      const repeatedTickets = [
        ticket({ id: 'r1', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2026-12-01T08:00:00+03:00' }),
        ticket({ id: 'r2', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2026-12-15T08:00:00+03:00' }),
        ticket({ id: 'r3', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2026-12-31T08:00:00+03:00' }),
      ];
      const repeatedRange = { fromDate: '2026-12-01', toDate: '2026-12-31' };
      expect(analyzeRepeatedTickets(
        repeatedTickets, repeatedRange, taskPriorities, taskCategories, assignments, [], 30, now,
      )[0]).toMatchObject({
        schoolName: 'مدرسة النور',
        category: 'صيانة',
        count: 3,
        ticketIds: ['r1', 'r2', 'r3'],
      });

      const distantTickets = [
        ticket({ id: 'd1', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2026-12-01T08:00:00+03:00' }),
        ticket({ id: 'd2', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', created_at: '2027-01-02T08:00:00+03:00' }),
      ];
      expect(analyzeRepeatedTickets(
        distantTickets,
        { fromDate: '2026-12-01', toDate: '2027-01-31' },
        taskPriorities,
        taskCategories,
        assignments,
        [],
        30,
        now,
      )).toEqual([]);
    });

    it('analyzes breached tickets by school and category', () => {
      const tickets = [
        ticket({ id: 'a', school_id: 'school-1', school_name: 'مدرسة النور', category_key: 'صيانة', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'b', school_id: null, category_key: 'نظافة', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'manual', school_id: 'school-1', category_key: 'مصاعد', manual_resolved: true, slm_raw: 'تم اختراقه' }),
      ];

      expect(analyzeBreachedTickets(
        tickets, range, taskPriorities, taskCategories, assignments, [], now,
      )).toEqual({
        bySchool: [
          { schoolId: 'school-1', schoolName: 'مدرسة النور', count: 1 },
          { schoolId: null, schoolName: 'غير مسند', count: 1 },
        ],
        byCategory: [
          { category: 'صيانة', count: 1 },
          { category: 'نظافة', count: 1 },
        ],
      });
    });

    it('calculates cumulative KPI compliance from the configured start date', () => {
      const tickets = [
        ticket({ id: 'before', created_at: '2026-09-15T08:00:00+03:00', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'within-ok', created_at: '2026-10-15T08:00:00+03:00', status_raw: 'مغلق', slm_raw: 'ضمن المهلة الزمنية' }),
        ticket({ id: 'within-breach', created_at: '2026-11-15T08:00:00+03:00', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
      ];

      expect(calculateTicketKpiCompliance(
        tickets,
        '2026-10-01',
        '2026-12-31',
        taskPriorities,
        taskCategories,
        assignments,
        now,
      )).toEqual({ total: 2, breached: 1, compliancePercent: 50 });
    });

    it('sorts category compliance from least compliant to most compliant', () => {
      const tickets = [
        ticket({ id: 'a', category_key: 'صيانة', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'b', category_key: 'نظافة', status_raw: 'تم حله', slm_raw: 'ضمن المهلة الزمنية' }),
        ticket({ id: 'c', category_key: 'مصاعد', manual_resolved: true, slm_raw: 'تم اختراقه' }),
      ];

      expect(analyzeTicketCategoryCompliance(
        tickets, range, taskPriorities, taskCategories, assignments, now,
      )).toEqual([
        { category: 'صيانة', total: 1, breached: 1, compliancePercent: 0 },
        { category: 'مصاعد', total: 1, breached: 0, compliancePercent: 100 },
        { category: 'نظافة', total: 1, breached: 0, compliancePercent: 100 },
      ]);
    });

    it('groups ticket creation times into Riyadh day and hour heatmap cells', () => {
      const tickets = [
        ticket({ id: 'sat-9', created_at: '2026-12-05T06:00:00+03:00', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'sat-9b', created_at: '2026-12-05T06:30:00+03:00' }),
        ticket({ id: 'fri-10', created_at: '2026-12-11T07:00:00+03:00' }),
      ];

      const result = analyzeTicketHeatmap(
        tickets, range, taskPriorities, taskCategories, assignments, now,
      );

      expect(result.cells.find(({ dayIndex, hour }) => dayIndex === 0 && hour === 6)).toMatchObject({
        count: 2,
        breached: 1,
      });
      expect(result.peakHour).toEqual({ hour: 6, count: 2 });
      expect(result.peakDay).toEqual({ dayIndex: 0, dayLabel: 'السبت', count: 2 });
      expect(result.fridayCount).toBe(1);
    });

    it('breaks down totals and breaches by school and neighbourhood', () => {
      const tickets = [
        ticket({ id: 'a', school_name: 'مدرسة النور', school_neighbourhood: 'حي الشمال', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
        ticket({ id: 'b', school_name: 'مدرسة النور', school_neighbourhood: 'حي الشمال', status_raw: 'مغلق', slm_raw: 'ضمن المهلة الزمنية' }),
        ticket({ id: 'c', school_name: 'مدرسة الأمل', school_neighbourhood: 'حي الجنوب', status_raw: 'مغلق', slm_raw: 'تم اختراقه' }),
      ];

      expect(analyzeTicketLocationBreakdowns(
        tickets, range, taskPriorities, taskCategories, assignments, 'school', now,
      )).toEqual([
        { name: 'مدرسة النور', total: 2, breached: 1, breachPercent: 50 },
        { name: 'مدرسة الأمل', total: 1, breached: 1, breachPercent: 100 },
      ]);
      expect(analyzeTicketLocationBreakdowns(
        tickets, range, taskPriorities, taskCategories, assignments, 'neighbourhood', now,
      )).toEqual([
        { name: 'حي الشمال', total: 2, breached: 1, breachPercent: 50 },
        { name: 'حي الجنوب', total: 1, breached: 1, breachPercent: 100 },
      ]);
    });

    it('calculates school load and ticket rate for every assigned supervisor', () => {
      const tickets = [
        ticket({ id: 'a', school_id: 'school-1', category_key: 'صيانة' }),
        ticket({ id: 'b', school_id: 'school-1', category_key: 'نظافة' }),
        ticket({ id: 'c', school_id: null, category_key: 'مصاعد' }),
      ];

      expect(analyzeSupervisorTicketLoad(
        tickets, range, taskPriorities, taskCategories, assignments, now,
      )).toEqual([
        { supervisor: 'مشرف صيانة 1', schoolCount: 1, ticketCount: 1, ticketsPerSchool: 1 },
        { supervisor: 'مشرف نظافة 1', schoolCount: 1, ticketCount: 1, ticketsPerSchool: 1 },
        { supervisor: 'مقاول المصاعد', schoolCount: 0, ticketCount: 1, ticketsPerSchool: null },
      ]);
    });

    it('excludes annex-shared schools from the supervisor school count', () => {
      const eligibleSchools = [
        ...['مستقل', 'مستقل', 'مستقل'].map((buildingType, index) => ({
          id: index === 0 ? 'school-1' : `independent-${index}`,
          sourceFields: { 'نوع المبنى': buildingType },
          supervisorNames: ['مشرف صيانة 1'],
        })),
        ...['مشترك اساسي', 'مشترك أساسي'].map((buildingType, index) => ({
          id: `shared-${index}`,
          sourceFields: { 'نوع المبنى': buildingType },
          supervisorNames: ['مشرف صيانة 1'],
        })),
        ...['مشترك ملحق', 'مشترك ملحق'].map((buildingType, index) => ({
          id: `annex-${index}`,
          sourceFields: { 'نوع المبنى': buildingType },
          supervisorNames: ['مشرف صيانة 1'],
        })),
      ];
      const tickets = [ticket({ id: 'a', school_id: 'school-1', category_key: 'صيانة' })];

      expect(analyzeSupervisorTicketLoad(
        tickets,
        range,
        taskPriorities,
        taskCategories,
        assignments,
        now,
        eligibleSchools,
      ).find(({ supervisor }) => supervisor === 'مشرف صيانة 1')).toMatchObject({
        schoolCount: 5,
        ticketCount: 1,
        ticketsPerSchool: 0.2,
      });
    });

    it('returns empty results for a period without tickets', () => {
      const emptyRange = { fromDate: '2027-01-01', toDate: '2027-01-31' };
      expect(analyzeTicketResponsibilityCompliance([], emptyRange, taskPriorities, taskCategories, assignments, now)).toEqual([]);
      expect(analyzeTopTicketSchools([], emptyRange, taskPriorities, taskCategories, assignments, [], now)).toEqual([]);
      expect(analyzeRepeatedTickets([], emptyRange, taskPriorities, taskCategories, assignments, [], 30, now)).toEqual([]);
      expect(analyzeBreachedTickets([], emptyRange, taskPriorities, taskCategories, assignments, [], now)).toEqual({
        bySchool: [],
        byCategory: [],
      });
    });
  });

  it('counts a closed ticket as breached only when its saved SLM text says so', () => {
    const result = analyzeTicketsByPeriod(
      [ticket({ status_raw: 'مغلق', slm_raw: 'تم اختراقه' })],
      range,
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(result).toMatchObject({
      total: 1,
      open: 0,
      closed: 1,
      breached: 1,
      compliancePercent: 0,
    });
  });

  it('uses the calculated SLA to detect an overdue open ticket', () => {
    const result = analyzeTicketsByPeriod(
      [ticket({ created_at: '2026-12-04T06:00:00+03:00' })],
      range,
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(result).toMatchObject({
      total: 1,
      open: 1,
      closed: 0,
      breached: 1,
      compliancePercent: 0,
    });
  });

  it('counts an open manual-resolution exception as closed and never breached', () => {
    const result = analyzeTicketsByPeriod(
      [ticket({
        status_raw: 'قيد التنفيذ',
        created_at: '2026-12-04T06:00:00+03:00',
        slm_raw: 'تم اختراقه',
        manual_resolved: true,
      })],
      range,
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(result).toMatchObject({
      total: 1,
      open: 0,
      closed: 1,
      breached: 0,
      compliancePercent: 100,
    });
  });

  it('calculates compliance before manual exceptions by reopening manually resolved tickets', () => {
    const tickets = [
      ...Array.from({ length: 141 }, (_, index) => ticket({
        id: `within-${index}`,
        status_raw: 'مغلق',
        created_at: '2026-11-15T08:00:00+03:00',
        slm_raw: 'ضمن المهلة الزمنية',
      })),
      ticket({
        id: 'breached',
        status_raw: 'مغلق',
        created_at: '2026-11-15T08:00:00+03:00',
        slm_raw: 'تم اختراقه',
      }),
      ticket({
        id: 'manual',
        status_raw: 'مغلق',
        created_at: '2026-11-15T08:00:00+03:00',
        slm_raw: 'ضمن المهلة الزمنية',
        manual_resolved: true,
      }),
    ];

    expect(calculateTicketComplianceBeforeManualExceptions(
      tickets,
      { fromDate: '2026-11-01', toDate: '2026-11-30' },
      priorities,
      categories,
      supervisors,
      new Date('2026-12-04T12:00:00.000Z'),
    )).toEqual({
      total: 143,
      breached: 1,
      compliancePercent: (142 / 143) * 100,
    });
  });

  it('filters timestamps by the Riyadh calendar date', () => {
    const result = analyzeTicketsByPeriod(
      [
        ticket({ id: 'inside', status_raw: 'مغلق', created_at: '2026-11-30T21:05:00.000Z' }),
        ticket({ id: 'outside', status_raw: 'مغلق', created_at: '2026-11-30T20:59:59.000Z' }),
      ],
      { fromDate: '2026-12-01', toDate: '2026-12-01' },
      priorities,
      categories,
      supervisors,
      now,
    );

    expect(result).toMatchObject({ total: 1, closed: 1, priorityCounts: { حرج: 1 } });
  });

  it('excludes cancelled tickets and returns monthly compliance including empty months', () => {
    const tickets = [
      ticket({ id: 'cancelled', status_raw: 'ملغى', slm_raw: 'تم اختراقه' }),
      ticket({
        id: 'closed',
        status_raw: 'تم حله',
        priority_key: 'متوسط',
        created_at: '2026-12-12T00:30:00+03:00',
        slm_raw: 'ضمن المهلة الزمنية',
      }),
    ];
    const monthRange = { fromDate: '2026-11-15', toDate: '2027-01-03' };

    expect(analyzeTicketsByPeriod(tickets, range, priorities, categories, supervisors, now))
      .toMatchObject({
        total: 1,
        open: 0,
        closed: 1,
        breached: 0,
        priorityCounts: { حرج: 0, متوسط: 1 },
        compliancePercent: 100,
      });
    expect(calculateMonthlyTicketCompliance(
      tickets,
      monthRange,
      priorities,
      categories,
      supervisors,
      now,
    )).toEqual([
      { month: '2026-11', total: 0, breached: 0, compliancePercent: null },
      { month: '2026-12', total: 1, breached: 0, compliancePercent: 100 },
      { month: '2027-01', total: 0, breached: 0, compliancePercent: null },
    ]);
  });
});
