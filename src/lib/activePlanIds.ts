import { z } from 'zod';
import { isPlanTypeSectionActive, planSectionSchema, type PlanSection } from '../domain/planSections';
import { fetchAllPages, supabase } from './supabase';

const planSectionsSchema = z.array(planSectionSchema);

export async function loadPlanSections(): Promise<PlanSection[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('plan_sections')
    .select('key,kind,display_name,is_active,sort_order,updated_at')
    .order('sort_order')
    .order('key');
  if (error) throw error;
  return planSectionsSchema.parse(data);
}

export async function loadActivePlanIds(
  table: 'monthly_plans' | 'general_plans',
  sections?: readonly PlanSection[],
): Promise<string[]> {
  if (!supabase) throw new Error('يلزم إعداد Supabase.');
  const sectionRows = sections ?? await loadPlanSections();
  const plans = await fetchAllPages((from, to) => supabase!.from(table)
    .select('id,plan_type')
    .eq('is_active', true)
    .order('id')
    .range(from, to));
  const kind = table === 'monthly_plans' ? 'monthly' : 'general';
  return plans
    .filter((plan) => isPlanTypeSectionActive(kind, plan.plan_type, sectionRows))
    .map((plan) => plan.id);
}
