import { describe, expect, it } from 'vitest';
import {
  dashboardWorkforceCategoryRows,
  dashboardWorkforceOtherTechnicianCount,
  dashboardWorkforceSupervisorTable,
  dashboardWorkforceJobTitleCount,
  dashboardWorkforceSupervisorCount,
  dashboardWorkforceSummarySchema,
} from './dashboardWorkforceSummary';

const summary = dashboardWorkforceSummarySchema.parse({
  employees: {
    active_total: 12,
    active_by_category: { supervisor: 2, technician: 4, cleaner: 3 },
    job_title_counts: {
      carpenter: 1,
      hvac_technician: 2,
      plumber: 0,
      electrician: 1,
      painter: 0,
      tiler: 0,
      water_pump_technician: 0,
      mechanical_technician: 0,
      fire_safety_technician: 0,
    },
    job_title_counts_are_technicians: true,
    cleaner_assignments: 3,
  },
  schools: {
    active_total: 20,
    with_maintenance_supervisor: 1,
    with_cleaning_supervisor: 2,
    with_gatekeeper: 15,
  },
  supervisors: [
    { short_name: 'مشرف ١', maintenance_school_count: 2, cleaning_school_count: 0 },
    { short_name: 'مشرف ٢', maintenance_school_count: 0, cleaning_school_count: 1 },
  ],
});

describe('dashboard workforce summary', () => {
  it('builds a stable category chart and fills categories missing from the response with zero', () => {
    const categories = dashboardWorkforceCategoryRows(summary);
    expect(categories).toHaveLength(7);
    expect(categories.find(({ category }) => category === 'technician')).toMatchObject({
      label: 'فني',
      count: 4,
    });
    expect(categories.find(({ category }) => category === 'engineer')?.count).toBe(0);
  });

  it('provides job-title counts and counts supervisors assigned to each service', () => {
    expect(dashboardWorkforceJobTitleCount(summary, 'hvac_technician')).toBe(2);
    expect(dashboardWorkforceSupervisorCount(summary, 'maintenance')).toBe(1);
    expect(dashboardWorkforceSupervisorCount(summary, 'cleaning')).toBe(1);
    expect(dashboardWorkforceOtherTechnicianCount(summary)).toBe(0);
  });

  it('sorts supervisors by school load, aggregates zero-load supervisors, and calculates totals', () => {
    const withVariedLoads = dashboardWorkforceSummarySchema.parse({
      ...summary,
      supervisors: [
        { short_name: 'مشرف أقل', maintenance_school_count: 1, cleaning_school_count: 0 },
        { short_name: 'مشرف أكثر', maintenance_school_count: 2, cleaning_school_count: 2 },
        { short_name: 'بلا مدارس ١', maintenance_school_count: 0, cleaning_school_count: 0 },
        { short_name: 'مشرف وسط', maintenance_school_count: 0, cleaning_school_count: 2 },
        { short_name: 'بلا مدارس ٢', maintenance_school_count: 0, cleaning_school_count: 0 },
      ],
    });

    expect(dashboardWorkforceSupervisorTable(withVariedLoads)).toEqual({
      rows: [
        {
          key: 'مشرف أكثر-1',
          name: 'مشرف أكثر',
          maintenance_school_count: 2,
          cleaning_school_count: 2,
          school_count: 4,
        },
        {
          key: 'مشرف وسط-3',
          name: 'مشرف وسط',
          maintenance_school_count: 0,
          cleaning_school_count: 2,
          school_count: 2,
        },
        {
          key: 'مشرف أقل-0',
          name: 'مشرف أقل',
          maintenance_school_count: 1,
          cleaning_school_count: 0,
          school_count: 1,
        },
      ],
      zeroSchoolCount: 2,
      total: { maintenance_school_count: 3, cleaning_school_count: 4 },
    });
  });

  it('calculates the remaining technician count after exclusive specialties', () => {
    const withUnclassifiedTechnicians = dashboardWorkforceSummarySchema.parse({
      ...summary,
      employees: {
        ...summary.employees,
        active_by_category: { ...summary.employees.active_by_category, technician: 7 },
      },
    });

    expect(dashboardWorkforceOtherTechnicianCount(withUnclassifiedTechnicians)).toBe(3);
  });

  it('labels unnamed supervisors that still carry a load and groups supervisors without schools', () => {
    const withUnnamedSupervisors = dashboardWorkforceSummarySchema.parse({
      ...summary,
      supervisors: [
        { short_name: null, maintenance_school_count: 0, cleaning_school_count: 0 },
        { short_name: '', maintenance_school_count: 2, cleaning_school_count: 0 },
      ],
    });

    expect(dashboardWorkforceSupervisorTable(withUnnamedSupervisors)).toMatchObject({
      rows: [{ key: 'unnamed-supervisor-1', name: 'اسم مختصر غير مسجل', school_count: 2 }],
      zeroSchoolCount: 1,
    });
  });

  it('rejects malformed or negative summary counts', () => {
    expect(() => dashboardWorkforceSummarySchema.parse({
      ...summary,
      employees: { ...summary.employees, active_total: -1 },
    })).toThrow();
  });

  it('accepts older RPC responses without specialty counts and marks them unavailable', () => {
    const legacyEmployees = Object.fromEntries(
      Object.entries(summary.employees).filter(([key]) => key !== 'job_title_counts'),
    );
    const legacySummary = dashboardWorkforceSummarySchema.parse({
      ...summary,
      employees: legacyEmployees,
    });

    expect(legacySummary.profession_counts_available).toBe(false);
    expect(dashboardWorkforceJobTitleCount(legacySummary, 'carpenter')).toBeNull();
    expect(dashboardWorkforceOtherTechnicianCount(legacySummary)).toBeNull();
  });
});
