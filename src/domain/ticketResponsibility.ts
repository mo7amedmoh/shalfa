import { normalizeTicketText } from './ticketAnalysis';
import type { CurrentSchoolSupervisors } from './schoolSupervisors';
import type { TicketCategoryResponsibility, TicketCategorySlaSetting } from './ticketSla';

export interface TicketResponsibilityRecord {
  id?: string;
  category_key: string;
  responsibility_override?: 'maintenance' | 'cleaning' | 'contractor_elevators' | 'contractor_safety' | null;
  school_id: string | null;
  fallbackSupervisor?: string | null;
}

export interface TicketResponsibleDetails {
  responsibility: TicketCategoryResponsibility;
  assignee: string | null;
  responsible: string;
  role: string;
}

const WATER_SERVICES_CATEGORY = normalizeTicketText('كفاءة خدمات توفر المياه للمباني');
const UNASSIGNED_NAME = 'غير مسند';

export const TICKET_RESPONSIBLE_LABELS = {
  maintenance: 'مشرف صيانة',
  cleaning: 'مشرف نظافة',
  contractor_safety: 'مقاول الأمن والسلامة',
  contractor_elevators: 'مقاول المصاعد',
  none: UNASSIGNED_NAME,
} as const;

export function resolveTicketResponsible(
  ticket: TicketResponsibilityRecord,
  categories: readonly TicketCategorySlaSetting[],
  currentSupervisors: readonly CurrentSchoolSupervisors[],
): TicketResponsibleDetails {
  const category = categories.find(
    ({ key }) => normalizeTicketText(key) === normalizeTicketText(ticket.category_key),
  );
  if (!category) {
    throw new Error(`تعذر العثور على إعداد الفئة للبلاغ ${ticket.id ?? ticket.category_key}.`);
  }

  const responsibility = ticket.responsibility_override ?? (
    normalizeTicketText(category.key) === WATER_SERVICES_CATEGORY
      ? 'maintenance'
      : category.responsibility
  );

  if (responsibility === 'contractor_elevators' || responsibility === 'contractor_safety') {
    const contractor = TICKET_RESPONSIBLE_LABELS[responsibility];
    return {
      responsibility,
      assignee: contractor,
      responsible: contractor,
      role: contractor,
    };
  }
  if (responsibility === 'none') {
    return {
      responsibility,
      assignee: null,
      responsible: UNASSIGNED_NAME,
      role: TICKET_RESPONSIBLE_LABELS.none,
    };
  }

  const assignment = ticket.school_id
    ? currentSupervisors.find(({ school_id }) => school_id === ticket.school_id)
    : undefined;
  const assignedSupervisor = responsibility === 'cleaning'
    ? assignment?.cleaning_supervisor_name?.trim() || null
    : assignment?.maintenance_supervisor_name?.trim() || null;
  const assignee = assignedSupervisor ?? (ticket.fallbackSupervisor?.trim() || null);
  return {
    responsibility,
    assignee,
    responsible: assignee ?? UNASSIGNED_NAME,
    role: TICKET_RESPONSIBLE_LABELS[responsibility],
  };
}
