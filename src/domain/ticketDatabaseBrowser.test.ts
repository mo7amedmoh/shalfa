import { describe, expect, it } from 'vitest';
import {
  buildTicketBrowserRows,
  DEFAULT_TICKET_BROWSER_FILTERS,
  defaultTicketBrowserColumnSettings,
  defaultTicketBrowserDisplayColumnSettings,
  filterTicketBrowserRows,
  moveTicketBrowserColumn,
  normalizeTicketBrowserColumnSettings,
  normalizeTicketBrowserDisplayColumnSettings,
  ticketBrowserCellText,
  TICKET_BROWSER_COLUMNS,
  type StoredTicketInput,
  type TicketBrowserReferences,
} from './ticketDatabaseBrowser';

const references: TicketBrowserReferences = {
  priorities: [
    { id: 'p-critical', key: 'حرج', label: 'حرج', receive_hours: 1, resolve_hours: 2, warning_pct: 25 },
    { id: 'p-medium', key: 'متوسط', label: 'متوسط', receive_hours: 12, resolve_hours: 24, warning_pct: 25 },
  ],
  categories: [
    { id: 'c-plumbing', key: 'كفاءة دورات المياة', responsibility: 'maintenance' },
    { id: 'c-lift', key: 'المصاعد', responsibility: 'contractor_elevators' },
    { id: 'c-none', key: 'غير مصنف', responsibility: 'none' },
  ],
  layerMappings: [
    { kind: 'layer3', raw_key: 'تسريب', display_text: 'تسريب مياه', category_id: 'c-plumbing', override_category_id: null, responsibility_override: null },
    { kind: 'layer3', raw_key: 'مصعد', display_text: 'عطل مصعد', category_id: 'c-lift', override_category_id: null, responsibility_override: null },
  ],
  schools: [{ id: 's1', name: 'ابتدائية الأمل', ministry_no: '12345', neighbourhood: 'النرجس' }],
  currentSupervisors: [{
    school_id: 's1',
    maintenance_supervisor_id: 'e1',
    maintenance_supervisor_name: 'خالد أحمد',
    cleaning_supervisor_id: null,
    cleaning_supervisor_name: null,
  }],
};

function ticket(overrides: Partial<StoredTicketInput>): StoredTicketInput {
  return {
    id: overrides.case_id ?? 'T1',
    case_id: 'T1',
    priority_id: 'p-medium',
    priority_key: 'متوسط',
    status_raw: 'مغلق',
    slm_raw: '',
    created_at: '2026-10-05T06:00:00Z',
    resolved_at: '2026-10-05T09:00:00Z',
    description: 'تسريب في دورة المياه',
    layer2_raw: null,
    layer2_key: null,
    layer3_raw: 'تسريب',
    layer3_key: 'تسريب',
    school_id: 's1',
    school_no_raw: '12345',
    manual_resolved: false,
    manual_resolved_reason: null,
    ...overrides,
  };
}

const now = new Date('2026-10-10T06:00:00Z');

describe('buildTicketBrowserRows', () => {
  it('applies the analysis rules for status, compliance and responsible', () => {
    const rows = buildTicketBrowserRows([
      ticket({ case_id: 'closed-ok' }),
      ticket({ case_id: 'closed-breached', slm_raw: 'تم اختراقه' }),
      ticket({ case_id: 'open-breached', status_raw: 'قيد التنفيذ', resolved_at: null }),
      ticket({ case_id: 'cancelled', status_raw: 'ملغى' }),
      ticket({ case_id: 'manual', status_raw: 'قيد التنفيذ', manual_resolved: true, manual_resolved_reason: 'عطل المنصة' }),
      ticket({ case_id: 'lift', layer3_key: 'مصعد', layer3_raw: 'مصعد' }),
      ticket({ case_id: 'unknown-priority', status_raw: 'قيد التنفيذ', priority_id: null, priority_key: 'غريب' }),
    ], references, now);
    const byId = Object.fromEntries(rows.map((row) => [row.ticket.case_id, row]));

    expect(byId['closed-ok']).toMatchObject({ status: 'closed', compliance: 'within', responsible: 'خالد أحمد', resolutionHours: 3 });
    expect(byId['closed-breached'].compliance).toBe('breached');
    expect(byId['open-breached']).toMatchObject({ status: 'open', compliance: 'breached', resolutionHours: null });
    expect(byId.cancelled).toMatchObject({ status: 'cancelled', compliance: 'excluded' });
    expect(byId.manual).toMatchObject({ status: 'manual', compliance: 'within' });
    expect(byId.lift).toMatchObject({ responsible: 'مقاول المصاعد', classification: 'عطل مصعد' });
    expect(byId['unknown-priority'].compliance).toBe('unknown');
    expect(byId['closed-ok']).toMatchObject({ schoolName: 'ابتدائية الأمل', ministryNo: '12345', neighbourhood: 'النرجس' });
  });
});

describe('filterTicketBrowserRows', () => {
  const rows = buildTicketBrowserRows([
    ticket({ case_id: 'A', created_at: '2026-09-30T22:00:00Z' }),
    ticket({ case_id: 'B', created_at: '2026-10-20T06:00:00Z', slm_raw: 'تم اختراقه' }),
    ticket({ case_id: 'C', created_at: '2026-11-02T06:00:00Z', status_raw: 'ملغى', school_id: null, school_no_raw: '999' }),
  ], references, now);

  it('filters by Riyadh date, status, compliance, school and text', () => {
    const october = filterTicketBrowserRows(rows, { ...DEFAULT_TICKET_BROWSER_FILTERS, fromDate: '2026-10-01', toDate: '2026-10-31' });
    expect(october.map(({ ticket: item }) => item.case_id)).toEqual(['B', 'A']);
    expect(filterTicketBrowserRows(rows, { ...DEFAULT_TICKET_BROWSER_FILTERS, status: 'not-cancelled' })).toHaveLength(2);
    expect(filterTicketBrowserRows(rows, { ...DEFAULT_TICKET_BROWSER_FILTERS, compliance: 'breached' })[0].ticket.case_id).toBe('B');
    expect(filterTicketBrowserRows(rows, { ...DEFAULT_TICKET_BROWSER_FILTERS, school: 'الامل' })).toHaveLength(2);
    expect(filterTicketBrowserRows(rows, { ...DEFAULT_TICKET_BROWSER_FILTERS, school: '999' })).toHaveLength(1);
    expect(filterTicketBrowserRows(rows, { ...DEFAULT_TICKET_BROWSER_FILTERS, search: 'c' })).toHaveLength(1);
  });
});

describe('direct fines', () => {
  it('flags and filters early-morning cleaning tickets', () => {
    const rows = buildTicketBrowserRows([
      ticket({ case_id: 'fine', layer3_key: 'نظافة', created_at: '2026-10-05T04:00:00Z' }),
      ticket({ case_id: 'late', layer3_key: 'نظافة', created_at: '2026-10-05T09:00:00Z' }),
      ticket({ case_id: 'plumbing', created_at: '2026-10-05T04:00:00Z' }),
    ], {
      ...references,
      categories: [...references.categories, { id: 'c-clean', key: 'كفاءة خطة النظافة', responsibility: 'cleaning' }],
      layerMappings: [...references.layerMappings, { kind: 'layer3', raw_key: 'نظافة', display_text: 'نظافة', category_id: 'c-clean', override_category_id: null, responsibility_override: null }],
    }, now);
    const fines = filterTicketBrowserRows(rows, { ...DEFAULT_TICKET_BROWSER_FILTERS, directFineOnly: true });
    expect(fines.map(({ ticket: item }) => item.case_id)).toEqual(['fine']);
  });
});

describe('column settings', () => {
  it('keeps the ticket id visible and restores missing columns', () => {
    const settings = normalizeTicketBrowserColumnSettings([
      { label: 'الوصف', visible: true },
      { label: 'معرّف البلاغ', visible: false },
      { label: 'غير موجود', visible: true },
    ]);
    expect(settings[0]).toEqual({ label: 'الوصف', visible: true });
    expect(settings[1]).toEqual({ label: 'معرّف البلاغ', visible: true });
    expect(settings).toHaveLength(TICKET_BROWSER_COLUMNS.length);
    expect(normalizeTicketBrowserColumnSettings('x')).toEqual(defaultTicketBrowserColumnSettings());
  });

  it('uses the open tickets layout for table columns', () => {
    const settings = normalizeTicketBrowserDisplayColumnSettings([{ label: 'البلاغ', visible: false }]);
    expect(settings[0]).toEqual({ label: 'البلاغ', visible: true });
    expect(defaultTicketBrowserDisplayColumnSettings().find(({ label }) => label === 'حالة SLM')?.visible).toBe(false);
  });

  it('moves a column within bounds', () => {
    const settings = defaultTicketBrowserColumnSettings();
    expect(moveTicketBrowserColumn(settings, 0, 1)[1].label).toBe('معرّف البلاغ');
    expect(moveTicketBrowserColumn(settings, 0, -1)).toEqual(settings);
  });

  it('formats cell text for export', () => {
    const [row] = buildTicketBrowserRows([ticket({})], references, now);
    const format = { dateTime: (value: string) => value.slice(0, 10), number: (value: number) => String(value) };
    expect(ticketBrowserCellText(row, 'الحالة', format)).toBe('مغلق');
    expect(ticketBrowserCellText(row, 'مدة الحل (ساعة)', format)).toBe('3');
    expect(ticketBrowserCellText(row, 'تاريخ الإنشاء', format)).toBe('2026-10-05');
  });
});
