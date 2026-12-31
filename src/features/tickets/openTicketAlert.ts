import { z } from 'zod';
import { calculateOpenTicketSla, type TicketSlaRecord } from '../../domain/ticketSla';
import { ticketCategoryRowSchema, ticketDatabaseRowSchema } from '../../domain/ticketDatabaseSchema';
import { resolveTicketLayerCategory } from '../../domain/ticketLayerClassification';
import { APP_SCHEMA_SELECT } from '../../lib/schemaColumns';
import { loadCurrentSchoolSupervisors } from '../../lib/schoolSupervisors';
import { fetchAllPages, supabase } from '../../lib/supabase';
import { checkTicketPriority, loadTicketPriorityRules, type TicketPriorityCheck } from '../../domain/ticketPriorityRules';

const prioritySchema = z.object({
  id: z.string(),
  key: z.string(),
  receive_hours: z.number(),
  resolve_hours: z.number(),
  warning_pct: z.number(),
});

const layerMappingSchema = z.object({
  kind: z.enum(['layer2', 'layer3']),
  raw_key: z.string(),
  category_id: z.string().nullable(),
  override_category_id: z.string().nullable(),
  responsibility_override: z.enum(['maintenance', 'cleaning', 'contractor_elevators', 'contractor_safety']).nullable(),
});

export type OpenTicketAlertItem = {
  id: string;
  caseId: string;
  schoolName: string;
  assignee: string | null;
  deadlineAt: Date;
  remainingTime: { hours: number; minutes: number; isNegative: boolean };
  slaStatus: 'تحذير' | 'مخترق';
  priorityCheck: TicketPriorityCheck;
};

export type OpenTicketAlert = {
  count: number;
  items: OpenTicketAlertItem[];
};

export async function loadOpenTicketAlert(): Promise<OpenTicketAlert> {
  if (!supabase) throw new Error('إعداد الاتصال بقاعدة البيانات غير مكتمل.');
  const client = supabase;
  const [priorities, categories, mappings, schools, supervisors, ticketRows, priorityRules] = await Promise.all([
    fetchAllPages<unknown>((from, to) => client.from('ticket_priorities')
      .select('id,key,receive_hours,resolve_hours,warning_pct').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_categories')
      .select(APP_SCHEMA_SELECT.ticketCategories).order('sort_order').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('ticket_layer_map')
      .select('kind,raw_key,category_id,override_category_id,responsibility_override').range(from, to)),
    fetchAllPages<unknown>((from, to) => client.from('schools')
      .select('id,name,ministry_no').range(from, to)),
    loadCurrentSchoolSupervisors(),
    fetchAllPages<unknown>((from, to) => client.from('tickets')
      .select(APP_SCHEMA_SELECT.ticketDatabasePreview).range(from, to)),
    loadTicketPriorityRules(),
  ]);

  const parsedPriorities = z.array(prioritySchema).parse(priorities);
  const parsedCategories = z.array(ticketCategoryRowSchema).parse(categories);
  const parsedMappings = z.array(layerMappingSchema).parse(mappings);
  const parsedSchools = z.array(z.object({ id: z.string(), name: z.string().nullable(), ministry_no: z.string().nullable() })).parse(schools);
  const parsedTickets = z.array(ticketDatabaseRowSchema).parse(ticketRows);
  const schoolsById = new Map(parsedSchools.map((school) => [school.id, school]));

  const slaRecords: TicketSlaRecord[] = parsedTickets.map((ticket) => {
    const categoryMapping = resolveTicketLayerCategory(ticket, parsedMappings, parsedCategories);
    return {
      id: ticket.case_id,
      status_raw: ticket.status_raw,
      priority_id: ticket.priority_id,
      priority_key: ticket.priority_key,
      category_key: categoryMapping.categoryKey,
      responsibility_override: categoryMapping.responsibilityOverride,
      school_id: ticket.school_id,
      created_at: ticket.created_at,
      manual_resolved: ticket.manual_resolved,
      slm_raw: ticket.slm_raw,
      modified_at: ticket.modified_at,
      last_uploaded_at: ticket.last_uploaded_at,
    };
  });

  const now = new Date();
  const slas = calculateOpenTicketSla(slaRecords, parsedPriorities, parsedCategories, supervisors, now);
  const ticketsByCaseId = new Map(parsedTickets.map((ticket) => [ticket.case_id, ticket]));
  const items = slas
    .filter((sla): sla is typeof sla & { slaStatus: 'تحذير' | 'مخترق' } =>
      sla.slaStatus === 'تحذير' || sla.slaStatus === 'مخترق')
    .map((sla): OpenTicketAlertItem => {
      const ticket = ticketsByCaseId.get(sla.ticketId);
      const school = ticket?.school_id ? schoolsById.get(ticket.school_id) : undefined;
      const priorityLabel = ticket?.priority_id
        ? parsedPriorities.find((priority) => priority.id === ticket.priority_id)?.key ?? ticket.priority_key
        : ticket?.priority_key ?? '';
      return {
        id: ticket?.id ?? '',
        caseId: sla.ticketId,
        schoolName: school?.name || ticket?.school_no_raw || 'غير محددة',
        assignee: sla.assignee,
        deadlineAt: sla.deadlineAt,
        remainingTime: sla.remainingTime,
        slaStatus: sla.slaStatus,
        priorityCheck: checkTicketPriority(ticket?.description ?? '', priorityLabel, priorityRules),
      };
    })
    .sort((left, right) => left.deadlineAt.getTime() - right.deadlineAt.getTime()
      || left.caseId.localeCompare(right.caseId));

  return { count: items.length, items: items.slice(0, 5) };
}
