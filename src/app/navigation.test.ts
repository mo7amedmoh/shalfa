import { describe, expect, it } from 'vitest';
import { permissionKeys, type PermissionKey } from '../domain/permissions';
import type { PlanSection } from '../domain/planSections';
import { filterNavigation, navigation } from './navigation';

describe('sidebar navigation', () => {
  it('does not include the supervisor sheet migration page', () => {
    const visiblePaths = filterNavigation(navigation, new Set(permissionKeys))
      .flatMap((entry) => [
        ...(entry.path ? [entry.path] : []),
        ...(entry.children ?? []).map((child) => child.path),
      ]);

    expect(visiblePaths).not.toContain('/workforce/supervisor-migration');
  });

  it('uses configured fixed section names in navigation', () => {
    const sections: PlanSection[] = [{
      key: 'maintenance',
      kind: 'monthly',
      display_name: 'الصيانة والتكييف',
      is_active: true,
      sort_order: 1,
      updated_at: '',
    }];
    const monthlyPlans = filterNavigation(navigation, new Set(permissionKeys), [], sections)
      .find((entry) => entry.label === 'الخطط الشهرية');

    expect(monthlyPlans?.children?.find((child) => child.path === '/plans/maintenance')?.label)
      .toBe('الصيانة والتكييف');
  });

  it('shows ticket follow-up pages only to users with tickets.view', () => {
    const withView = filterNavigation(navigation, new Set<PermissionKey>(['tickets.view']));
    const withoutView = filterNavigation(
      navigation,
      new Set<PermissionKey>(permissionKeys.filter((key) => key !== 'tickets.view')),
    );
    const withImportOnly = filterNavigation(navigation, new Set<PermissionKey>(['tickets.import']));

    expect(withView.find((entry) => entry.label === 'متابعة البلاغات')?.children)
      .toEqual([
        { label: 'البلاغات المفتوحة', path: '/tickets/open', permission: 'tickets.view' },
        { label: 'تحليل البلاغات', path: '/tickets/analysis', permission: 'tickets.view' },
        { label: 'تحليل المهام', path: '/tickets/tasks', permission: 'tickets.view' },
        { label: 'متابعة التقييمات', path: '/tickets/ratings', permission: 'tickets.view' },
        { label: 'قاعدة بيانات البلاغات', path: '/tickets/database', permission: 'tickets.view' },
      ]);
    expect(withoutView.some((entry) => entry.label === 'متابعة البلاغات')).toBe(false);
    expect(withImportOnly.some((entry) => entry.label === 'متابعة البلاغات')).toBe(false);
  });
});
