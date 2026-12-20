import { normalizeTicketText } from './ticketAnalysis';
import { ticketStatusGroup } from './ticketImport';

export const DIRECT_FINE_LABEL = 'غرامة مباشرة';
export const DIRECT_FINE_HINT = 'بلاغ نظافة أُنشئ بين 6:00 و7:30 صباحًا، ويُعد غرامة مباشرة حسب العقد.';

const CLEANING_PLAN_CATEGORY = normalizeTicketText('كفاءة خطة النظافة');
const WINDOW_START_MINUTE = 6 * 60;
const WINDOW_END_MINUTE = 7 * 60 + 30;
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * Contract rule: a cleaning-plan ticket created from 06:00 to 07:30 Riyadh time (both minutes
 * included) is a direct fine. Cancelled tickets are excluded; resolving a ticket does not clear it.
 */
export function isDirectFineTicket(ticket: {
  category_key: string;
  created_at: string;
  status_raw: string;
}): boolean {
  if (normalizeTicketText(ticket.category_key) !== CLEANING_PLAN_CATEGORY) return false;
  if (ticketStatusGroup(ticket.status_raw) === 'cancelled') return false;
  const createdAt = Date.parse(ticket.created_at);
  if (!Number.isFinite(createdAt)) return false;
  const riyadh = new Date(createdAt + RIYADH_OFFSET_MS);
  const minute = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  return minute >= WINDOW_START_MINUTE && minute <= WINDOW_END_MINUTE;
}
