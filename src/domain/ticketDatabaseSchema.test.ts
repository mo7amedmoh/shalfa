import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ticketCategoryRowSchema,
  ticketDatabaseRowSchema,
  ticketLayerMapRowSchema,
  ticketPriorityRowSchema,
} from './ticketDatabaseSchema';
import { APP_SCHEMA_COLUMNS, APP_SCHEMA_SELECT } from '../lib/schemaColumns';

const migration = readFileSync(
  new URL('../../supabase/migrations/202612020004_ticket_tracking.sql', import.meta.url),
  'utf8',
);
const manualResolutionMigration = readFileSync(
  new URL('../../supabase/migrations/202612040003_ticket_manual_resolution.sql', import.meta.url),
  'utf8',
);

describe('ticket database schemas', () => {
  it('parses the selected rows using actual migration columns and the priority primary key', () => {
    const priority = ticketPriorityRowSchema.parse({
      id: '00000000-0000-4000-8000-000000000001',
      key: 'حرج',
      resolve_hours: 2,
    });
    const category = ticketCategoryRowSchema.parse({
      id: '00000000-0000-4000-8000-000000000002',
      key: 'كفاءة شبكة الكهرباء',
      label: 'كفاءة شبكة الكهرباء',
      sort_order: 1,
      responsibility: 'maintenance',
    });
    const layer = ticketLayerMapRowSchema.parse({
      id: '00000000-0000-4000-8000-000000000003',
      kind: 'layer3',
      raw_key: 'اعمال كهربائية',
    });
    const ticket = ticketDatabaseRowSchema.parse({
      id: '00000000-0000-4000-8000-000000000004',
      case_id: 'CASE-1',
      priority_key: priority.key,
      priority_id: priority.id,
      status_raw: 'قيد التنفيذ',
      slm_raw: 'ضمن المهلة الزمنية',
      slm_status: 'within',
      created_at: '2026-10-26T08:09:15+03:00',
      resolved_at: null,
      modified_at: null,
      description: 'بلاغ',
      layer2_raw: null,
      layer2_key: null,
      layer3_raw: 'أعمال كهربائية',
      layer3_key: layer.raw_key,
      school_id: null,
      school_no_raw: '12',
      last_uploaded_at: '2026-12-03T00:00:00Z',
      manual_resolved: false,
      manual_resolved_reason: null,
      manual_resolved_by: null,
      manual_resolved_at: null,
    });

    expect(ticket.priority_id).toBe(priority.id);
    expect(category.key).toBe('كفاءة شبكة الكهرباء');
    expect(migration).toMatch(/create table public\.ticket_priorities\s*\(\s*id uuid primary key/);
    expect(migration).toMatch(/priority_id uuid references public\.ticket_priorities\(id\)/);
    expect(APP_SCHEMA_SELECT.ticketPriorities).toBe('id,key,resolve_hours');
    expect(manualResolutionMigration).toContain('create trigger tickets_preserve_manual_resolution');
    expect(manualResolutionMigration).toContain('set_ticket_manual_resolution');
    expect(manualResolutionMigration).toContain('set_tickets_manual_resolution');
    expect(manualResolutionMigration).toContain('list_manual_resolved_tickets');
    expect(manualResolutionMigration).toContain("public.has_permission('tickets.view')");
    expect(manualResolutionMigration).toMatch(/current_user is distinct from\s*\(\s*select pg_catalog\.pg_get_userbyid\(proowner\)/);
  });

  it('keeps schema-verification columns aligned with all ticket tracking tables', () => {
    expect(APP_SCHEMA_COLUMNS.ticket_priorities).toContain('id');
    expect(APP_SCHEMA_COLUMNS.ticket_categories).toContain('responsibility');
    expect(APP_SCHEMA_COLUMNS.ticket_layer_map).toContain('raw_key');
    expect(APP_SCHEMA_COLUMNS.tickets).toContain('priority_id');
    expect(APP_SCHEMA_SELECT.ticketCategories).toContain('responsibility');
    expect(APP_SCHEMA_SELECT.ticketLayerMap).toBe('id,kind,raw_key');
    expect(APP_SCHEMA_SELECT.ticketDatabasePreview).toContain('priority_id');
  });
});
