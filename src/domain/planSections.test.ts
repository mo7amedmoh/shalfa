import { describe, expect, it } from 'vitest';
import { activePlanTypes, isPlanSectionActive, isPlanTypeSectionActive, type PlanSection } from './planSections';

const section = (key: string, kind: PlanSection['kind'], is_active: boolean): PlanSection => ({
  key,
  kind,
  display_name: key,
  is_active,
  sort_order: null,
  updated_at: '2026-01-01T00:00:00Z',
});

describe('plan section activation', () => {
  it('treats a section without a row as active and filters explicitly disabled sections', () => {
    const sections = [section('maintenance', 'monthly', false)];

    expect(isPlanSectionActive('cleaning', sections)).toBe(true);
    expect(isPlanTypeSectionActive('monthly', 'maintenance', sections)).toBe(false);
    expect(activePlanTypes('monthly', ['maintenance', 'cleaning'], sections)).toEqual(['cleaning']);
  });

  it('maps the stored sewage plan type to its fixed section key', () => {
    const sections = [section('sewage_waste', 'general', false)];

    expect(isPlanTypeSectionActive('general', 'sewage_removal', sections)).toBe(false);
    expect(isPlanTypeSectionActive('general', 'water_supply', sections)).toBe(true);
  });
});
