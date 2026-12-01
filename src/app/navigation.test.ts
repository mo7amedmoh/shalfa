import { describe, expect, it } from 'vitest';
import { permissionKeys } from '../domain/permissions';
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
});
