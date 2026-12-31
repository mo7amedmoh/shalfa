import { z } from 'zod';

export const ticketPriorityRowSchema = z.object({
  id: z.string(),
  key: z.string(),
  resolve_hours: z.number(),
});

export const ticketCategoryRowSchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  sort_order: z.number(),
  responsibility: z.enum(['maintenance', 'cleaning', 'contractor_elevators', 'contractor_safety', 'none']),
});

export const ticketLayerMapRowSchema = z.object({
  id: z.string(),
  kind: z.enum(['layer2', 'layer3']),
  raw_key: z.string(),
});

export const ticketDatabaseRowSchema = z.object({
  id: z.string(),
  case_id: z.string(),
  priority_key: z.string(),
  priority_id: z.string().nullable(),
  status_raw: z.string(),
  slm_raw: z.string(),
  slm_status: z.enum(['within', 'warning', 'breached', 'unknown']),
  created_at: z.string(),
  resolved_at: z.string().nullable(),
  modified_at: z.string().nullable(),
  description: z.string(),
  layer2_raw: z.string().nullable(),
  layer2_key: z.string().nullable(),
  layer3_raw: z.string().nullable(),
  layer3_key: z.string().nullable(),
  school_id: z.string().nullable(),
  school_no_raw: z.string().nullable(),
  last_uploaded_at: z.string(),
  manual_resolved: z.boolean(),
  manual_resolved_reason: z.string().nullable(),
  manual_resolved_by: z.string().nullable(),
  manual_resolved_at: z.string().nullable(),
});
