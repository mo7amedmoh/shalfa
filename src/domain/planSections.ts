import { z } from 'zod';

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

export function isPlanSectionActive(key: string, sections: readonly PlanSection[]): boolean {
  return sections.find((section) => section.key === key)?.is_active ?? true;
}

export function isPlanTypeSectionActive(
  kind: PlanSectionKind,
  planType: string,
  sections: readonly PlanSection[],
): boolean {
  const sectionKey = kind === 'general' && planType === 'sewage_removal' ? 'sewage_waste' : planType;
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
