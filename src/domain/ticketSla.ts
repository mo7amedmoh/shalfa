import type { CurrentSchoolSupervisors } from './schoolSupervisors';
import { isOpenTicketStatus } from './ticketImport';
import { normalizeTicketText } from './ticketAnalysis';
import { resolveTicketResponsible } from './ticketResponsibility';

export type TicketCategoryResponsibility =
  | 'maintenance'
  | 'cleaning'
  | 'contractor_elevators'
  | 'contractor_safety'
  | 'none';

export interface TicketSlaRecord {
  id: string;
  status_raw: string;
  priority_id: string | null;
  priority_key: string;
  category_key: string;
  responsibility_override?: 'maintenance' | 'cleaning' | 'contractor_elevators' | 'contractor_safety' | null;
  school_id: string | null;
  created_at: string | Date;
  manual_resolved?: boolean;
}

export interface TicketPrioritySlaSetting {
  id: string;
  key: string;
  receive_hours: number;
  resolve_hours: number;
  warning_pct: number;
}

export interface TicketCategorySlaSetting {
  key: string;
  responsibility: TicketCategoryResponsibility;
}

export interface TicketSlaResult {
  ticketId: string;
  assignee: string | null;
  remainingTime: {
    hours: number;
    minutes: number;
    isNegative: boolean;
  };
  slaStatus: 'ضمن المهلة' | 'تحذير' | 'مخترق';
  deadlineAt: Date;
}

function getPrioritySetting(
  ticket: TicketSlaRecord,
  priorities: readonly TicketPrioritySlaSetting[],
): TicketPrioritySlaSetting {
  const priority = ticket.priority_id
    ? priorities.find(({ id }) => id === ticket.priority_id)
    : priorities.find(({ key }) => normalizeTicketText(key) === normalizeTicketText(ticket.priority_key));
  if (!priority) throw new Error(`تعذر العثور على إعداد مهلة الأولوية للبلاغ ${ticket.id}.`);
  if (!Number.isFinite(priority.receive_hours) || priority.receive_hours <= 0
    || !Number.isFinite(priority.resolve_hours) || priority.resolve_hours <= 0
    || !Number.isInteger(priority.warning_pct) || priority.warning_pct < 0 || priority.warning_pct > 100) {
    throw new Error(`إعدادات المهلة غير صالحة للأولوية ${priority.key}.`);
  }
  return priority;
}

function getCreatedAt(value: string | Date, ticketId: string): Date {
  const createdAt = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(createdAt.getTime())) throw new Error(`تاريخ إنشاء البلاغ ${ticketId} غير صالح.`);
  return createdAt;
}

export function calculateOpenTicketSla(
  tickets: readonly TicketSlaRecord[],
  priorities: readonly TicketPrioritySlaSetting[],
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
  now: Date = new Date(),
): TicketSlaResult[] {
  if (Number.isNaN(now.getTime())) throw new Error('وقت التقييم غير صالح.');

  return tickets
    .filter(({ status_raw, manual_resolved }) => isOpenTicketStatus(status_raw, manual_resolved))
    .map((ticket) => {
      const priority = getPrioritySetting(ticket, priorities);
      const createdAt = getCreatedAt(ticket.created_at, ticket.id);
      const deadlineAt = new Date(createdAt.getTime() + priority.resolve_hours * 60 * 60 * 1000);
      const remainingMs = deadlineAt.getTime() - now.getTime();
      const totalMinutes = Math.ceil(Math.abs(remainingMs) / 60_000);
      const allowedHoursMs = priority.resolve_hours * 60 * 60 * 1000;
      const warningRemainingPct = 100 - priority.warning_pct;
      const slaStatus = remainingMs <= 0
        ? 'مخترق'
        : remainingMs < allowedHoursMs * warningRemainingPct / 100
          ? 'تحذير'
          : 'ضمن المهلة';

      return {
        ticketId: ticket.id,
        assignee: resolveTicketResponsible(ticket, categories, currentSupervisors).assignee,
        remainingTime: {
          hours: Math.floor(totalMinutes / 60),
          minutes: totalMinutes % 60,
          isNegative: remainingMs < 0,
        },
        slaStatus,
        deadlineAt,
      };
    });
}
