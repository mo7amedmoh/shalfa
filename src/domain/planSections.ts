import { z } from 'zod';
import { normalisePlanName } from './customPlans';

export const planSectionSchema = z.object({
  key: z.string(),
  kind: z.enum(['monthly', 'general']),
  display_name: z.string(),
  is_active: z.boolean(),
  sort_order: z.number().int().nullable(),
  updated_at: z.string(),
});

export type PlanSection = z.infer<typeof planSectionSchema>;
export type PlanSectionKind = PlanSection['kind'];

export const defaultPlanSectionNames: Readonly<Record<string, string>> = {
  maintenance: 'خطة الصيانة',
  cleaning: 'خطة النظافة',
  security_safety: 'خطة الأمن والسلامة',
  elevators: 'خطة المصاعد',
  gardening: 'البستنة',
  landscaping: 'التنسيق',
  sewage_waste: 'نزح مخلفات الصرف الصحي',
  water_supply: 'توريد المياه',
  tank_washing: 'غسيل الخزانات',
  pest_control: 'مكافحة الآفات ورش المبيدات',
  annual_readiness: 'خطط الاستعداد السنوية',
};

function sectionKeyForPlanType(planType: string): string {
  return planType === 'sewage_removal' ? 'sewage_waste' : planType;
}

export function isPlanTypeInSection(sectionKey: string, planType: string): boolean {
  return sectionKeyForPlanType(planType) === sectionKey;
}

export function getPlanSectionDisplayName(
  key: string,
  sections: readonly PlanSection[],
): string {
  const sectionKey = sectionKeyForPlanType(key);
  return sections.find((section) => section.key === sectionKey)?.display_name
    ?? defaultPlanSectionNames[sectionKey]
    ?? key;
}

export function assertUniquePlanSectionName(
  name: string,
  sections: readonly PlanSection[],
  customNames: readonly string[],
  ignoreKey?: string,
): string {
  const trimmedName = name.trim();
  const normalised = normalisePlanName(trimmedName);
  if (!normalised) throw new Error('اسم القسم مطلوب.');
  if (sections.some((section) =>
    section.key !== ignoreKey && normalisePlanName(section.display_name) === normalised,
  ) || customNames.some((customName) => normalisePlanName(customName) === normalised)) {
    throw new Error('يوجد قسم أو خطة مخصصة بهذا الاسم.');
  }
  return trimmedName;
}

export function isPlanSectionActive(key: string, sections: readonly PlanSection[]): boolean {
  return sections.find((section) => section.key === key)?.is_active ?? true;
}

export function isPlanTypeSectionActive(
  kind: PlanSectionKind,
  planType: string,
  sections: readonly PlanSection[],
): boolean {
  const sectionKey = sectionKeyForPlanType(planType);
  const section = sections.find((item) => item.key === sectionKey);
  return !section || section.kind !== kind || section.is_active;
}

export function activePlanTypes<T extends string>(
  kind: PlanSectionKind,
  planTypes: readonly T[],
  sections: readonly PlanSection[],
): T[] {
  return planTypes.filter((planType) => isPlanTypeSectionActive(kind, planType, sections));
}

export function planSectionStatusKey(sections: readonly PlanSection[]): string {
  const statuses = sections
    .map(({ key, kind, is_active }) => ({ key, kind, is_active }))
    .sort((left, right) => left.key.localeCompare(right.key));
  return JSON.stringify(statuses);
}
