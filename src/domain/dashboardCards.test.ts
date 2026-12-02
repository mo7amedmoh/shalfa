import { describe, expect, it } from 'vitest';
import { dashboardAccessForPermissions } from './dashboardAccess';
import {
  dashboardCardOptions,
  dashboardCardLayoutSections,
  defaultDashboardCardOrder,
  defaultDashboardCardSettings,
  dashboardCardSectionsInOrder,
  groupDashboardCardSections,
  isDashboardCardSectionVisible,
  isDashboardCardVisible,
  normalizeDashboardCardOrder,
  normalizeDashboardCardSettings,
  setDashboardCardSectionVisibility,
  type DashboardCardLayoutSectionId,
  type DashboardCardSettings,
} from './dashboardCards';
import type { PermissionKey } from './permissions';

describe('dashboard card customization', () => {
  it('defaults to all cards and removes unknown or duplicate hidden ids', () => {
    expect(normalizeDashboardCardSettings({ hiddenIds: ['plan-summary', 'plan-summary', 'unknown'] }))
      .toEqual({
        hiddenIds: ['plan-summary'],
        hiddenSectionIds: [],
        hiddenWorkforceJobs: [],
        order: defaultDashboardCardOrder,
      });
    expect(defaultDashboardCardSettings).toEqual({
      hiddenIds: [],
      hiddenSectionIds: [],
      hiddenWorkforceJobs: [],
      order: defaultDashboardCardOrder,
    });
  });

  it('rejects malformed saved settings', () => {
    expect(() => normalizeDashboardCardSettings({ hiddenIds: 'plan-summary' })).toThrow();
  });

  it('never shows a selected card when the current user lacks its permission', () => {
    const permissions = new Set<PermissionKey>(['plans.view']);
    const access = dashboardAccessForPermissions(permissions);
    expect(isDashboardCardVisible('plan-summary', defaultDashboardCardSettings, access, permissions)).toBe(true);
    expect(isDashboardCardVisible('inventory-shortage', defaultDashboardCardSettings, access, permissions)).toBe(false);
    expect(isDashboardCardVisible('recent-activity', defaultDashboardCardSettings, access, permissions)).toBe(false);
  });

  it('hides selected cards without changing permission checks for other cards', () => {
    const permissions = new Set<PermissionKey>(['plans.view', 'plans.create_delete']);
    const access = dashboardAccessForPermissions(permissions);
    const settings: DashboardCardSettings = {
      hiddenIds: ['action-late-visits'],
      hiddenSectionIds: [],
      hiddenWorkforceJobs: [],
      order: defaultDashboardCardOrder,
    };
    expect(isDashboardCardVisible('action-late-visits', settings, access, permissions)).toBe(false);
    expect(isDashboardCardVisible('plan-summary', settings, access, permissions)).toBe(true);
  });

  it('normalizes saved workforce job switches and remains compatible with existing settings', () => {
    expect(normalizeDashboardCardSettings({
      hiddenIds: [],
      hiddenWorkforceJobs: ['plumber', 'plumber', 'unknown'],
    })).toEqual({
      hiddenIds: [],
      hiddenSectionIds: [],
      hiddenWorkforceJobs: ['plumber'],
      order: defaultDashboardCardOrder,
    });
    expect(normalizeDashboardCardSettings({ hiddenIds: [] }))
      .toEqual({ hiddenIds: [], hiddenSectionIds: [], hiddenWorkforceJobs: [], order: defaultDashboardCardOrder });
  });

  it('normalizes independently hidden section ids and ignores unknown ones', () => {
    expect(normalizeDashboardCardSettings({
      hiddenIds: [],
      hiddenSectionIds: ['section-plan-summary', 'unknown-section', 'section-plan-summary'],
    }).hiddenSectionIds).toEqual(['section-plan-summary']);
    expect(() => normalizeDashboardCardSettings({ hiddenIds: [], hiddenSectionIds: 'section-plan-summary' })).toThrow();
  });

  it('falls back to the default order unless every current section appears exactly once', () => {
    expect(normalizeDashboardCardOrder(undefined)).toEqual(defaultDashboardCardOrder);
    expect(normalizeDashboardCardSettings({ hiddenIds: [] }).order).toEqual(defaultDashboardCardOrder);
    expect(normalizeDashboardCardOrder(dashboardCardOptions.map(({ id }) => id))).toEqual(defaultDashboardCardOrder);
    expect(normalizeDashboardCardOrder(defaultDashboardCardOrder.slice(0, -1))).toEqual(defaultDashboardCardOrder);
    expect(normalizeDashboardCardOrder([
      'section-service-progress',
      'deleted-section',
      'section-plan-summary',
      'section-service-progress',
    ])).toEqual(defaultDashboardCardOrder);

    const customizedOrder = [
      ...defaultDashboardCardOrder.slice(1),
      defaultDashboardCardOrder[0],
    ];
    expect(normalizeDashboardCardOrder(customizedOrder)).toEqual(customizedOrder);
  });

  it('ignores legacy card ids in the saved order', () => {
    const legacyOrder = [
      'action-kpi-pending',
      'service-progress',
      'action-late-visits',
      'report-follower',
    ];

    expect(normalizeDashboardCardOrder(legacyOrder)).toEqual(defaultDashboardCardOrder);
  });

  it('exposes the requested section order and nested visibility switches in dashboard settings', () => {
    expect(dashboardCardLayoutSections.map(({ label }) => label)).toEqual([
      'ملخص الخطة',
      'متابعة اليوم',
      'أداء الخدمات',
      'ملخص أداء البلاغات',
      'التزام المشرفين',
      'تغطية القوى العاملة',
      'المدارس التي تحتاج دعمًا',
      'العقود والمخرجات',
      'ملخص القوى العاملة',
      'آخر النشاطات',
    ]);
    expect(dashboardCardLayoutSections
      .filter((section) => 'individualVisibility' in section && section.individualVisibility)
      .map(({ id, cardIds }) => ({ id, cardIds }))).toEqual([
      {
        id: 'section-daily-follow-up',
        cardIds: [
          'action-late-visits',
          'action-visit-no-report',
          'action-cleaner-shortage',
          'action-deliverables-due',
          'action-kpi-pending',
        ],
      },
      { id: 'section-service-progress', cardIds: ['service-progress'] },
      {
        id: 'section-report-kpi-summary',
        cardIds: [
          'ticket-kpi-sla-warning',
          'ticket-kpi-sla-breached',
          'ticket-kpi-critical-open',
          'ticket-kpi-resolution-hours',
        ],
      },
    ]);
  });

  it('orders layout sections without rearranging cards within a section', () => {
    const customizedOrder: DashboardCardLayoutSectionId[] = [
      'section-contracts-summary',
      'section-schools-support',
      'section-daily-follow-up',
      ...defaultDashboardCardOrder.filter((id) =>
        id !== 'section-contracts-summary'
          && id !== 'section-schools-support'
          && id !== 'section-daily-follow-up',
      ),
    ];
    const sections = dashboardCardSectionsInOrder(customizedOrder);

    expect(sections.slice(0, 3).map(({ id, width }) => ({ id, width }))).toEqual([
      { id: 'section-contracts-summary', width: 'half' },
      { id: 'section-schools-support', width: 'half' },
      { id: 'section-daily-follow-up', width: 'full' },
    ]);
    expect(sections.find(({ id }) => id === 'section-daily-follow-up')?.cardIds).toEqual([
      'action-late-visits',
      'action-visit-no-report',
      'action-cleaner-shortage',
      'action-deliverables-due',
      'action-kpi-pending',
    ]);
  });

  it('groups only consecutive half-width sections and leaves a lone half section full width', () => {
    const customizedOrder: DashboardCardLayoutSectionId[] = [
      'section-contracts-summary',
      'section-plan-summary',
      'section-schools-support',
      ...defaultDashboardCardOrder.filter((id) =>
        id !== 'section-contracts-summary' && id !== 'section-plan-summary' && id !== 'section-schools-support',
      ),
    ];

    const groups = groupDashboardCardSections(customizedOrder);
    expect(groups.slice(0, 3).map(({ width, sections }) => ({
      width,
      ids: sections.map(({ id }) => id),
    }))).toEqual([
      { width: 'half', ids: ['section-contracts-summary'] },
      { width: 'full', ids: ['section-plan-summary'] },
      { width: 'half', ids: ['section-schools-support'] },
    ]);
    const pairedGroup = groups.find(({ sections }) =>
      sections.some(({ id }) => id === 'section-supervisor-performance'),
    );
    expect(pairedGroup?.width).toBe('half');
    expect(pairedGroup?.sections.map(({ id }) => id)).toEqual([
      'section-supervisor-performance',
      'section-workforce-coverage',
    ]);
  });

  it('covers every configured card in the layout and keeps the default visual sequence', () => {
    const layoutCardIds = dashboardCardLayoutSections.flatMap(({ cardIds }) => cardIds);
    expect(new Set(layoutCardIds).size).toBe(layoutCardIds.length);
    expect(layoutCardIds).toEqual(expect.arrayContaining([
      'plan-summary',
      'action-late-visits',
      'action-visit-no-report',
      'action-cleaner-shortage',
      'action-deliverables-due',
      'action-kpi-pending',
      'service-progress',
      'ticket-kpi-sla-warning',
      'ticket-kpi-sla-breached',
      'ticket-kpi-critical-open',
      'ticket-kpi-resolution-hours',
      'supervisor-performance',
      'workforce-coverage',
      'schools-support',
      'contracts-summary',
      'workforce-summary',
      'recent-activity',
    ]));
    expect(dashboardCardOptions.map(({ id }) => id)).toEqual(expect.arrayContaining(layoutCardIds));
    expect(dashboardCardSectionsInOrder(defaultDashboardCardOrder).map(({ id }) => id)).toEqual([
      'section-plan-summary',
      'section-daily-follow-up',
      'section-service-progress',
      'section-report-kpi-summary',
      'section-supervisor-performance',
      'section-workforce-coverage',
      'section-schools-support',
      'section-contracts-summary',
      'section-workforce-summary',
      'section-recent-activity',
    ]);
  });

  it('toggles a whole section independently from its nested card visibility switches', () => {
    const original: DashboardCardSettings = {
      hiddenIds: ['action-late-visits'],
      hiddenSectionIds: [],
      hiddenWorkforceJobs: [],
      order: defaultDashboardCardOrder,
    };
    const hidden = setDashboardCardSectionVisibility(original, 'section-daily-follow-up', false);
    expect(hidden.hiddenSectionIds).toEqual(['section-daily-follow-up']);
    expect(hidden.hiddenIds).toEqual(['action-late-visits']);
    expect(isDashboardCardSectionVisible('section-daily-follow-up', hidden)).toBe(false);

    const restored = setDashboardCardSectionVisibility(hidden, 'section-daily-follow-up', true);
    expect(restored.hiddenSectionIds).toEqual([]);
    expect(restored.hiddenIds).toEqual(['action-late-visits']);
    expect(isDashboardCardSectionVisible('section-daily-follow-up', restored)).toBe(true);

    const singletonHidden = setDashboardCardSectionVisibility(
      { ...original, hiddenIds: ['plan-summary'] },
      'section-plan-summary',
      false,
    );
    expect(isDashboardCardSectionVisible('section-plan-summary', singletonHidden)).toBe(false);
    expect(setDashboardCardSectionVisibility(singletonHidden, 'section-plan-summary', true).hiddenIds).toEqual([]);
    const permissions = new Set<PermissionKey>(['plans.view']);
    expect(isDashboardCardVisible(
      'plan-summary',
      setDashboardCardSectionVisibility(original, 'section-plan-summary', false),
      dashboardAccessForPermissions(permissions),
      permissions,
    )).toBe(false);
  });

  it('registers report KPI snapshot cards and respects each card visibility setting', () => {
    const ids = [
      'ticket-kpi-sla-warning',
      'ticket-kpi-sla-breached',
      'ticket-kpi-critical-open',
      'ticket-kpi-resolution-hours',
    ] as const;
    const permissions = new Set<PermissionKey>(['plans.view']);
    const access = dashboardAccessForPermissions(permissions);

    for (const id of ids) {
      expect(normalizeDashboardCardSettings({ hiddenIds: [id] }).hiddenIds).toEqual([id]);
      expect(isDashboardCardVisible(id, defaultDashboardCardSettings, access, permissions)).toBe(true);
      expect(isDashboardCardVisible(id, {
        hiddenIds: [id],
        hiddenSectionIds: [],
        hiddenWorkforceJobs: [],
        order: defaultDashboardCardOrder,
      }, access, permissions)).toBe(false);
    }
  });

  it('registers workforce summary for workforce viewers and respects its visibility setting', () => {
    const permissions = new Set<PermissionKey>(['workforce.view']);
    const access = dashboardAccessForPermissions(permissions);

    expect(isDashboardCardVisible('workforce-summary', defaultDashboardCardSettings, access, permissions)).toBe(true);
    expect(isDashboardCardVisible(
      'workforce-summary',
      {
        hiddenIds: ['workforce-summary'],
        hiddenSectionIds: [],
        hiddenWorkforceJobs: [],
        order: defaultDashboardCardOrder,
      },
      access,
      permissions,
    )).toBe(false);
    expect(isDashboardCardVisible('workforce-summary', defaultDashboardCardSettings, access, new Set())).toBe(false);
  });
});
