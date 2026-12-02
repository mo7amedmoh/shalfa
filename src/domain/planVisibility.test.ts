import { describe, expect, it } from 'vitest';
import { buildPlanVisibilityGroups, canDeletePlanSection, canManagePlanVisibility } from './planVisibility';
import type { CustomPlanType } from './customPlans';
import type { PlanSection } from './planSections';

const section = (key: string, kind: PlanSection['kind'], is_active: boolean): PlanSection => ({
  key,
  kind,
  display_name: key,
  is_active,
  sort_order: null,
  updated_at: '2026-12-01T00:00:00Z',
});

const customType = (id: string, group_key: CustomPlanType['group_key'], is_active: boolean): CustomPlanType => ({
  id,
  name: id,
  cadence: 'monthly',
  scope: 'all_in_scope',
  track_visit_report: false,
  group_key,
  created_at: '2026-12-01T00:00:00Z',
  is_active,
});

describe('buildPlanVisibilityGroups', () => {
  it('combines fixed sections and custom types under their monthly or general group', () => {
    const groups = buildPlanVisibilityGroups(
      [section('maintenance', 'monthly', false), section('tank_washing', 'general', true)],
      [customType('monthly-custom', 'monthly', true), customType('general-custom', 'general', false)],
    );

    expect(groups.map(({ label }) => label)).toEqual(['شهرية', 'عامة']);
    expect(groups[0]?.items.map(({ name, source, isActive }) => [name, source, isActive])).toEqual([
      ['maintenance', 'section', false],
      ['monthly-custom', 'custom', true],
    ]);
    expect(groups[0]?.items.map(({ targetId }) => targetId)).toEqual(['maintenance', 'monthly-custom']);
    expect(groups[1]?.items.map(({ name, source, isActive }) => [name, source, isActive])).toEqual([
      ['tank_washing', 'section', true],
      ['general-custom', 'custom', false],
    ]);
  });

  it('only allows administrators and project managers to change visibility', () => {
    expect(canManagePlanVisibility('admin')).toBe(true);
    expect(canManagePlanVisibility('project_manager')).toBe(true);
    expect(canManagePlanVisibility('area_engineer')).toBe(false);
    expect(canManagePlanVisibility('viewer')).toBe(false);
  });

  it('only allows administrators and project managers to delete disabled fixed sections', () => {
    expect(canDeletePlanSection('admin', false)).toBe(true);
    expect(canDeletePlanSection('project_manager', false)).toBe(true);
    expect(canDeletePlanSection('admin', true)).toBe(false);
    expect(canDeletePlanSection('project_manager', true)).toBe(false);
    expect(canDeletePlanSection('area_engineer', false)).toBe(false);
    expect(canDeletePlanSection('viewer', false)).toBe(false);
  });
});
