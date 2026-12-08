import type { CurrentSchoolSupervisors } from './schoolSupervisors';
import type {
  TicketLayerCategoryMapping,
  TicketLayerKeys,
} from './ticketLayerClassification';
import { resolveTicketResponsible } from './ticketResponsibility';
import type { TicketCategoryResponsibility } from './ticketSla';

export interface TaskAssignmentTicket extends TicketLayerKeys {
  category_key: string;
  responsibility_override?: 'maintenance' | 'cleaning' | 'contractor_elevators' | 'contractor_safety' | null;
  school_id: string | null;
}

export interface TaskAssignmentReferences {
  categories: readonly {
    id: string;
    key: string;
    responsibility: TicketCategoryResponsibility;
  }[];
  layerMappings: readonly TicketLayerCategoryMapping[];
  currentSupervisors: readonly CurrentSchoolSupervisors[];
}

function getResponsibleDetails(
  ticket: TaskAssignmentTicket,
  references: TaskAssignmentReferences,
 ) {
  return resolveTicketResponsible(ticket, references.categories, references.currentSupervisors);
}

export function getTaskResponsibleDetails(
  ticket: TaskAssignmentTicket,
  references: TaskAssignmentReferences,
): { name: string; role: string } {
  const details = getResponsibleDetails(ticket, references);
  return {
    name: details.responsible,
    role: details.role,
  };
}

export function getTaskUnassignedReason(
  ticket: TaskAssignmentTicket,
  references: TaskAssignmentReferences,
): string | null {
  const details = getResponsibleDetails(ticket, references);
  if (details.responsible !== 'غير مسند') return null;
  const hasUnmappedLayer = (
    ticket.layer2_key !== null
    && !references.layerMappings.some(({ kind, raw_key }) => kind === 'layer2' && raw_key === ticket.layer2_key)
  ) || (
    ticket.layer3_key !== null
    && !references.layerMappings.some(({ kind, raw_key }) => kind === 'layer3' && raw_key === ticket.layer3_key)
  );
  if (hasUnmappedLayer) return 'نص طبقة غير مربوط';
  return details.responsibility === 'none'
    ? 'الفئة لا تتطلب مسؤولًا'
    : 'مدرسة بلا مشرف';
}
