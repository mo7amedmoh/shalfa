import type { CustomPlanType } from './customPlans';
import type { PlanSection, PlanSectionKind } from './planSections';

export type PlanVisibilityItem = {
  id: string;
  targetId: string;
  name: string;
  group: PlanSectionKind;
  isActive: boolean;
  source: 'section' | 'custom';
};

export type PlanVisibilityGroup = {
  kind: PlanSectionKind;
  label: string;
  items: PlanVisibilityItem[];
};

export function canManagePlanVisibility(role: string): boolean {
  return role === 'admin' || role === 'project_manager';
}

export function canDeletePlanSection(role: string, isActive: boolean): boolean {
  return !isActive && canManagePlanVisibility(role);
}

export function buildPlanVisibilityGroups(
  sections: readonly PlanSection[],
  customTypes: readonly CustomPlanType[],
): PlanVisibilityGroup[] {
  return ([
    { kind: 'monthly', label: 'شهرية' },
    { kind: 'general', label: 'عامة' },
  ] as const).map(({ kind, label }) => ({
    kind,
    label,
    items: [
      ...sections.filter((section) => section.kind === kind).map((section) => ({
        id: `section:${section.key}`,
        targetId: section.key,
        name: section.display_name,
        group: kind,
        isActive: section.is_active,
        source: 'section' as const,
      })),
      ...customTypes.filter((type) => type.group_key === kind).map((type) => ({
        id: `custom:${type.id}`,
        targetId: type.id,
        name: type.name,
        group: kind,
        isActive: type.is_active,
        source: 'custom' as const,
      })),
    ],
  }));
}
