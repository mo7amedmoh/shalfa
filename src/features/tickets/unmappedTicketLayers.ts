import { z } from 'zod';
import { fetchAllPages, supabase } from '../../lib/supabase';

const unmappedLayerSchema = z.object({
  id: z.string().uuid().nullable(),
  kind: z.enum(['layer2', 'layer3']),
  raw_key: z.string(),
  display_text: z.string(),
  category_id: z.string().uuid().nullable(),
  responsibility_override: z.enum(['maintenance', 'cleaning', 'contractor_elevators', 'contractor_safety']).nullable(),
  ticket_count: z.coerce.number().int().nonnegative(),
  is_mapped: z.boolean(),
});

export type UnmappedTicketLayer = Pick<
  z.infer<typeof unmappedLayerSchema>,
  'kind' | 'display_text' | 'ticket_count'
>;

export async function loadUnmappedTicketLayers(): Promise<UnmappedTicketLayer[]> {
  const client = supabase;
  if (!client) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const rows = await fetchAllPages<unknown>((from, to) => (
    client.rpc('get_ticket_layer_settings').range(from, to)
  ));
  return z.array(unmappedLayerSchema).parse(rows)
    .filter((row) => !row.is_mapped)
    .map(({ kind, display_text, ticket_count }) => ({ kind, display_text, ticket_count }));
}
