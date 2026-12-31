import type { CurrentSchoolSupervisors } from './schoolSupervisors';
import { isOpenTicketStatus, ticketSlmStatus } from './ticketImport';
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
  slm_raw?: string;
  modified_at?: string | null;
  last_uploaded_at?: string | null;
}

/** The platform says the SLA was renewed, but the modification date was not uploaded. */
export const MISSING_MODIFIED_DATE_STATUS = 'يلزم تاريخ التعديل';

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
  slaStatus: 'ضمن المهلة' | 'تحذير' | 'مخترق' | typeof MISSING_MODIFIED_DATE_STATUS;
  deadlineAt: Date;
  /** Set when the deadline counts from a modification instead of the creation date. */
  renewedAt: Date | null;
  /** Within SLA because the platform said so at the last upload; there is no remaining time to show. */
  withinByPlatform: boolean;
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

export interface TicketSlaWindow {
  basis: 'created' | 'modified' | 'platform' | 'missing-modified-date';
  startAt: Date;
  deadlineAt: Date;
}

/**
 * The SLA runs from the creation date. A ticket the platform still reported as within SLA when it
 * was uploaded, although that deadline had passed, was modified: its SLA runs from the modification.
 * If that renewed deadline had passed at upload too, the platform's "within SLA" is trusted: the
 * ticket is not breached and its real deadline is unknown.
 */
export function resolveTicketSlaWindow(
  ticket: Pick<TicketSlaRecord, 'id' | 'created_at' | 'slm_raw' | 'modified_at' | 'last_uploaded_at'>,
  resolveHours: number,
): TicketSlaWindow {
  const allowedMs = resolveHours * 60 * 60 * 1000;
  const createdAt = getCreatedAt(ticket.created_at, ticket.id);
  const fromCreation = { startAt: createdAt, deadlineAt: new Date(createdAt.getTime() + allowedMs) };
  const uploadedAt = Date.parse(ticket.last_uploaded_at ?? '');
  if (ticketSlmStatus(ticket.slm_raw ?? '') !== 'within'
    || !Number.isFinite(uploadedAt)
    || fromCreation.deadlineAt.getTime() > uploadedAt) return { basis: 'created', ...fromCreation };

  const modifiedAt = Date.parse(ticket.modified_at ?? '');
  if (!Number.isFinite(modifiedAt) || modifiedAt <= createdAt.getTime() || modifiedAt > uploadedAt) {
    return { basis: 'missing-modified-date', ...fromCreation };
  }
  return {
    basis: modifiedAt + allowedMs > uploadedAt ? 'modified' : 'platform',
    startAt: new Date(modifiedAt),
    deadlineAt: new Date(modifiedAt + allowedMs),
  };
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
    .map((ticket): TicketSlaResult => {
      const priority = getPrioritySetting(ticket, priorities);
      const { basis, startAt, deadlineAt } = resolveTicketSlaWindow(ticket, priority.resolve_hours);
      const assignee = resolveTicketResponsible(ticket, categories, currentSupervisors).assignee;
      if (basis === 'missing-modified-date' || basis === 'platform') {
        return {
          ticketId: ticket.id,
          assignee,
          remainingTime: { hours: 0, minutes: 0, isNegative: false },
          slaStatus: basis === 'platform' ? 'ضمن المهلة' : MISSING_MODIFIED_DATE_STATUS,
          deadlineAt,
          renewedAt: basis === 'platform' ? startAt : null,
          withinByPlatform: basis === 'platform',
        };
      }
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
        assignee,
        remainingTime: {
          hours: Math.floor(totalMinutes / 60),
          minutes: totalMinutes % 60,
          isNegative: remainingMs < 0,
        },
        slaStatus,
        deadlineAt,
        renewedAt: basis === 'modified' ? startAt : null,
        withinByPlatform: false,
      };
    });
}
