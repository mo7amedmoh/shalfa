import { z } from 'zod';
import { supabase } from '../lib/supabase';
import { APP_SCHEMA_SELECT } from '../lib/schemaColumns';

export type TicketPriorityCheck =
  | { type: 'low'; message: 'أولوية منخفضة عن المتوقع'; expectedPriority: string; matchedKeyword: string }
  | { type: 'over'; message: 'أولوية قد تكون مبالغًا فيها'; matchedKeyword: null; expectedPriority: null }
  | null;

export type TicketPriorityRule = {
  id: string;
  keywords: string[];
  expectedPriority: string;
};

export const ticketPriorityRuleSchema = z.object({
  id: z.string(),
  keywords: z.array(z.string()).default([]),
  expectedPriority: z.string(),
});

export const defaultTicketPriorityRules: TicketPriorityRule[] = [{
  id: 'critical-safety',
  keywords: ['ماس كهربائي', 'صعق', 'حريق', 'تسريب غاز'],
  expectedPriority: 'حرج',
}];

export function normalizePriorityText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeTicketPriorityRules(value: unknown): TicketPriorityRule[] {
  if (!Array.isArray(value)) return defaultTicketPriorityRules;
  const parsed = z.array(ticketPriorityRuleSchema).safeParse(value);
  return parsed.success ? parsed.data.map((rule) => ({
    ...rule,
    keywords: rule.keywords.map((keyword) => keyword.trim()).filter(Boolean),
  })).filter((rule) => rule.keywords.length > 0) : defaultTicketPriorityRules;
}

export async function loadTicketPriorityRules(): Promise<TicketPriorityRule[]> {
  if (!supabase) return defaultTicketPriorityRules;
  const { data, error } = await supabase.from('app_config')
    .select(APP_SCHEMA_SELECT.appConfigValue)
    .eq('key', 'ticket_priority_rules')
    .maybeSingle();
  if (error) throw error;
  return normalizeTicketPriorityRules(data?.value);
}

export async function saveTicketPriorityRules(rules: readonly TicketPriorityRule[]): Promise<void> {
  if (!supabase) throw new Error('يلزم إعداد Supabase.');
  const { error } = await supabase.from('app_config').upsert({
    key: 'ticket_priority_rules',
    value: rules,
  });
  if (error) throw error;
}

const priorityRank: Record<string, number> = {
  منخفض: 1,
  متوسط: 2,
  مرتفع: 3,
  حرج: 4,
};

export function checkTicketPriority(
  description: string,
  priorityLabel: string,
  rules: readonly TicketPriorityRule[],
): TicketPriorityCheck {
  const normalizedDescription = normalizePriorityText(description);
  const normalizedPriority = normalizePriorityText(priorityLabel);

  for (const rule of rules) {
    const matchedKeyword = rule.keywords.find((keyword) => {
      const normalizedKeyword = normalizePriorityText(keyword);
      return normalizedKeyword && normalizedDescription.includes(normalizedKeyword);
    });
    if (!matchedKeyword) continue;
    const expected = normalizePriorityText(rule.expectedPriority);
    if ((priorityRank[normalizedPriority] ?? 0) < (priorityRank[expected] ?? 0)) {
      return {
        type: 'low',
        message: 'أولوية منخفضة عن المتوقع',
        expectedPriority: rule.expectedPriority,
        matchedKeyword,
      };
    }
  }

  const matchesAnyRule = rules.some((rule) => rule.keywords.some((keyword) =>
    normalizedDescription.includes(normalizePriorityText(keyword))));
  if (normalizedPriority === 'حرج' && !matchesAnyRule) {
    return {
      type: 'over',
      message: 'أولوية قد تكون مبالغًا فيها',
      matchedKeyword: null,
      expectedPriority: null,
    };
  }
  return null;
}
