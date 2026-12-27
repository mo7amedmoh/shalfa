import { z } from 'zod';
import {
  googleSheetId, isFireSystemSheet, isFireVisitSheet, parseFireSystems, parseFireVisits,
  type FireSafetyMatrix, type FireSystemRow, type FireVisitRow,
} from '../domain/fireSafety';
import { supabase } from './supabase';
import { loadXlsx } from './xlsx';

const dateSchema = z.object({
  value: z.string().nullable(),
  original: z.string(),
  status: z.enum(['ok', 'corrected', 'review', 'missing']),
});
const visitSchema: z.ZodType<FireVisitRow> = z.object({
  sequence: z.number(),
  schoolName: z.string(),
  co2: z.number().nullable(),
  fm200: z.number().nullable(),
  powder: z.number().nullable(),
  checkedAt: dateSchema,
  expiresAt: dateSchema,
  boxesWorking: z.number().nullable(),
  boxesFaulty: z.number().nullable(),
});
const systemSchema: z.ZodType<FireSystemRow> = z.object({
  sequence: z.number(),
  ministryNo: z.string(),
  schoolName: z.string(),
  extinguisherCount: z.number().nullable(),
  nextMaintenance: dateSchema,
  extinguisherNotes: z.string(),
  alarmType: z.string(),
  alarmCoverage: z.string(),
  pumps: z.string(),
  boxes: z.string(),
  pipes: z.string(),
});
const snapshotSchema = z.object({
  synced_at: z.string(),
  systems: z.array(systemSchema),
  visits: z.array(visitSchema),
});
const sourcesSchema = z.object({ systems_url: z.string(), visits_url: z.string() });

export type FireSafetySnapshot = z.infer<typeof snapshotSchema>;
export type FireSafetySources = z.infer<typeof sourcesSchema>;

function requireClient() {
  if (!supabase) throw new Error('لم يتم إعداد الاتصال بقاعدة البيانات.');
  return supabase;
}

export async function loadFireSafetySnapshot(): Promise<FireSafetySnapshot | null> {
  const { data, error } = await requireClient().from('fire_safety_snapshots')
    .select('synced_at,systems,visits')
    .order('synced_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? snapshotSchema.parse(data) : null;
}

export async function loadFireSafetySources(): Promise<FireSafetySources | null> {
  const { data, error } = await requireClient().from('fire_safety_sources')
    .select('systems_url,visits_url')
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? sourcesSchema.parse(data) : null;
}

export async function parseFireSafetyWorkbook(data: ArrayBuffer): Promise<FireSafetyMatrix[]> {
  const XLSX = await loadXlsx();
  const workbook = XLSX.read(data, { type: 'array' });
  return workbook.SheetNames.map((name) => XLSX.utils.sheet_to_json<FireSafetyMatrix[number]>(
    workbook.Sheets[name],
    { header: 1, raw: true, defval: null, blankrows: false },
  ));
}

async function fetchSheet(link: string, label: string): Promise<FireSafetyMatrix[]> {
  const id = googleSheetId(link.trim());
  if (!id) throw new Error(`رابط ${label} ليس رابط Google Sheet صالحًا.`);
  const response = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, { cache: 'no-store' })
    .catch(() => null);
  if (!response?.ok) throw new Error(`تعذرت قراءة ${label}. تأكد أن الشيت متاح للقراءة لمن لديه الرابط.`);
  return parseFireSafetyWorkbook(await response.arrayBuffer());
}

export async function syncFireSafety(sources: FireSafetySources): Promise<{ systems: number; visits: number }> {
  const client = requireClient();
  const [systemSheets, visitSheets] = await Promise.all([
    fetchSheet(sources.systems_url, 'تقرير الأمن والسلامة'),
    fetchSheet(sources.visits_url, 'كشف زيارة الطفايات'),
  ]);
  const systemSheet = systemSheets.find(isFireSystemSheet);
  const visitSheet = visitSheets.find(isFireVisitSheet);
  if (!systemSheet) throw new Error('رابط التقرير لا يحتوي على جدول أنظمة السلامة. تأكد من ترتيب الرابطين.');
  if (!visitSheet) throw new Error('رابط الكشف لا يحتوي على جدول الطفايات وصناديق الحريق. تأكد من ترتيب الرابطين.');
  const systems = parseFireSystems(systemSheet);
  const visits = parseFireVisits(visitSheet);
  if (!systems.length || !visits.length) throw new Error('أحد الشيتين لا يحتوي على مدارس؛ لم يُحفظ شيء.');

  const { data: auth } = await client.auth.getUser();
  if (!auth.user) throw new Error('انتهت الجلسة. سجّل الدخول مرة أخرى.');
  const { error: sourceError } = await client.from('fire_safety_sources').upsert({
    id: true,
    systems_url: sources.systems_url.trim(),
    visits_url: sources.visits_url.trim(),
    updated_by: auth.user.id,
    updated_at: new Date().toISOString(),
  });
  if (sourceError) throw new Error(sourceError.message);
  const { error } = await client.from('fire_safety_snapshots').insert({ systems, visits });
  if (error) throw new Error(error.message);
  return { systems: systems.length, visits: visits.length };
}
