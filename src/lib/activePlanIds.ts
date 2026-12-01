import { fetchAllPages, supabase } from './supabase';

export async function loadActivePlanIds(table: 'monthly_plans' | 'general_plans'): Promise<string[]> {
  if (!supabase) throw new Error('يلزم إعداد Supabase.');
  const plans = await fetchAllPages((from, to) => supabase!.from(table)
    .select('id')
    .eq('is_active', true)
    .order('id')
    .range(from, to));
  return plans.map((plan) => plan.id);
}
