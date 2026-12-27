import { z } from 'zod';
import type { ParsedRatingFile, RatingAnalysis, RatingSummary } from '../domain/ticketRatings';
import { fetchAllPages, supabase } from './supabase';

const summarySchema: z.ZodType<RatingSummary> = z.object({
  tickets: z.number(),
  rated: z.number(),
  unrated: z.number(),
  ratedPercent: z.number(),
  average: z.number().nullable(),
  satisfied: z.number(),
  low: z.number(),
  schools: z.number(),
  schoolsWithRated: z.number(),
  schoolsWithUnrated: z.number(),
  schoolsNeverRated: z.number(),
});
const fileSchema: z.ZodType<ParsedRatingFile> = z.object({
  tickets: z.array(z.object({
    caseId: z.string(),
    createdAt: z.string(),
    status: z.string(),
    zone: z.string(),
    ministryNo: z.string(),
    schoolName: z.string(),
    category: z.string(),
    description: z.string(),
    rating: z.number().nullable(),
  })),
  totalRows: z.number(),
  otherZones: z.number(),
  excludedStatuses: z.array(z.object({ status: z.string(), count: z.number() })),
  duplicates: z.number(),
  invalidRatings: z.number(),
});
const reportSchema = z.object({
  id: z.string(),
  uploaded_at: z.string(),
  file_name: z.string(),
  first_date: z.string().nullable(),
  last_date: z.string().nullable(),
  summary: summarySchema,
});

export type RatingReport = z.infer<typeof reportSchema>;

function requireClient() {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  return supabase;
}

/** Newest period first, without the tickets themselves. */
export async function loadRatingReports(): Promise<RatingReport[]> {
  const client = requireClient();
  return z.array(reportSchema).parse(await fetchAllPages<unknown>((from, to) => client.from('ticket_rating_reports')
    .select('id,uploaded_at,file_name,first_date,last_date,summary')
    .order('last_date', { ascending: false, nullsFirst: false })
    .order('uploaded_at', { ascending: false })
    .order('id')
    .range(from, to)));
}

export async function loadRatingReportFile(id: string): Promise<ParsedRatingFile> {
  const { data, error } = await requireClient().from('ticket_rating_reports').select('file').eq('id', id).single();
  if (error) throw new Error(error.message);
  return fileSchema.parse(data.file);
}

export async function saveRatingReport(
  fileName: string,
  file: ParsedRatingFile,
  analysis: RatingAnalysis,
): Promise<string> {
  const { data, error } = await requireClient().from('ticket_rating_reports').insert({
    file_name: fileName,
    first_date: analysis.firstDate,
    last_date: analysis.lastDate,
    summary: analysis.summary,
    file,
  }).select('id').single();
  if (error) throw new Error(error.message);
  return z.object({ id: z.string() }).parse(data).id;
}

/** The database keeps a full copy of the deleted report in the audit log. */
export async function deleteRatingReport(id: string): Promise<void> {
  const { error } = await requireClient().rpc('delete_ticket_rating_report', { p_report_id: id });
  if (error) throw new Error(error.message);
}
