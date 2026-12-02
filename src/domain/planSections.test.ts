import { describe, expect, it } from 'vitest';
import {
  activePlanTypes,
  assertUniquePlanSectionName,
  getPlanSectionDisplayName,
  isPlanSectionActive,
  isPlanTypeInSection,
  isPlanTypeSectionActive,
  type PlanSection,
} from './planSections';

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
    expect(isPlanTypeInSection('sewage_waste', 'sewage_removal')).toBe(true);
    expect(isPlanTypeInSection('sewage_waste', 'water_supply')).toBe(false);
  });

  it('uses the database display name, defaults missing sections, and rejects duplicate names across both plan kinds', () => {
    const sections = [
      { ...section('maintenance', 'monthly', true), display_name: 'خطة الصيانة المعدلة' },
      { ...section('gardening', 'general', true), display_name: 'البستنة' },
    ];

    expect(getPlanSectionDisplayName('maintenance', sections)).toBe('خطة الصيانة المعدلة');
    expect(getPlanSectionDisplayName('cleaning', sections)).toBe('خطة النظافة');
    expect(getPlanSectionDisplayName('sewage_removal', sections)).toBe('نزح مخلفات الصرف الصحي');
    expect(assertUniquePlanSectionName('  قسم جديد  ', sections, ['خطة خاصة'], 'maintenance')).toBe('قسم جديد');
    expect(() => assertUniquePlanSectionName('  البستنة  ', sections, [], 'maintenance')).toThrow('يوجد قسم أو خطة مخصصة بهذا الاسم.');
    expect(() => assertUniquePlanSectionName('خطة خاصة', sections, ['خطة خاصة'], 'maintenance')).toThrow('يوجد قسم أو خطة مخصصة بهذا الاسم.');
    expect(() => assertUniquePlanSectionName('   ', sections, [], 'maintenance')).toThrow('اسم القسم مطلوب.');
  });
});
