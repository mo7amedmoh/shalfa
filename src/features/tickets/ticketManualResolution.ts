import { supabase } from '../../lib/supabase';

export type TicketManualResolutionAction = 'set' | 'clear';

export async function saveTicketManualResolution(
  ticketId: string,
  action: TicketManualResolutionAction,
  reason: string,
): Promise<void> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const { error } = await supabase.rpc('set_ticket_manual_resolution', {
    p_ticket_id: ticketId,
    p_manual_resolved: action === 'set',
    p_reason: reason.trim(),
  });
  if (error) throw error;
}

export async function saveTicketManualResolutions(
  ticketIds: readonly string[],
  reason: string,
): Promise<void> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  if (!ticketIds.length) throw new Error('يجب تحديد بلاغ واحد على الأقل.');
  const { error } = await supabase.rpc('set_tickets_manual_resolution', {
    p_ticket_ids: [...ticketIds],
    p_reason: reason.trim(),
  });
  if (error) throw error;
}
