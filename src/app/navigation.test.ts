import { describe, expect, it } from 'vitest';
import { permissionKeys } from '../domain/permissions';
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
});
