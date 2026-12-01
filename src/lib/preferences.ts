import { z } from 'zod';
import { supabase } from './supabase';
import { APP_SCHEMA_SELECT } from './schemaColumns';

export const preferencesSchema = z.object({
  numerals: z.enum(['latin', 'arabic_indic']),
  date_format: z.enum(['dd/mm/yyyy', 'yyyy/mm/dd']),
  rows_per_page: z.number().int().min(10).max(100),
  report_layout: z.array(z.object({ id: z.string(), visible: z.boolean() })).optional(),
  cleaner_placement_view: z.enum(['placement', 'index']),
});

const persistedPreferencesSchema = z.object({
  numerals: z.enum(['latin', 'arabic_indic']).optional(),
  date_format: z.string().optional(),
  rows_per_page: z.number().int().optional(),
  page_size: z.number().int().optional(),
  cleaner_placement_view: z.enum(['editable', 'compact', 'placement', 'index']).optional(),
}).passthrough();

export type UserPreferences = z.infer<typeof preferencesSchema>;
export const defaultPreferences: UserPreferences = {
  numerals: 'latin',
  date_format: 'dd/mm/yyyy',
  rows_per_page: 25,
  cleaner_placement_view: 'placement',
};

export function normalizePreferences(value: unknown): UserPreferences {
  const persisted = persistedPreferencesSchema.parse(value);
  const dateFormat = persisted.date_format === 'yyyy/mm/dd' || persisted.date_format === 'dd/mm/yyyy'
    ? persisted.date_format
    : defaultPreferences.date_format;
  return preferencesSchema.parse({
    numerals: persisted.numerals ?? defaultPreferences.numerals,
    date_format: dateFormat,
    rows_per_page: persisted.rows_per_page ?? persisted.page_size ?? defaultPreferences.rows_per_page,
    cleaner_placement_view: persisted.cleaner_placement_view === 'index'
      ? 'index'
      : persisted.cleaner_placement_view === 'placement' || persisted.cleaner_placement_view === 'editable' || persisted.cleaner_placement_view === 'compact'
        ? 'placement'
        : defaultPreferences.cleaner_placement_view,
      report_layout: Array.isArray((persisted as { report_layout?: unknown }).report_layout)
        ? z.array(z.object({ id: z.string(), visible: z.boolean() })).parse((persisted as { report_layout: unknown }).report_layout)
        : undefined,
    });
}

export async function loadUserPreferences(userId: string): Promise<UserPreferences> {
  if (!supabase) return defaultPreferences;
  const { data, error } = await supabase.from('profiles').select(APP_SCHEMA_SELECT.profilePrefs).eq('id', userId).maybeSingle();
  if (error) throw error;
  return data ? normalizePreferences(data.prefs) : defaultPreferences;
}
