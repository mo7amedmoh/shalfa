import { describe, expect, it } from 'vitest';
import { buildTicketImportPreview } from './ticketImportPreview';
import { parseTicketRows } from './ticketImport';

const row = (overrides: Record<string, unknown> = {}) => ({
  'مُعرّف الحالة': 'CASE-1',
  'الأولوية': 'مرتفع',
  'الحالة': 'قيد التنفيذ',
  'تاريخ الإنشاء': '26/10/2026, 8:09:15 ص',
  'حالة SLM': 'ضمن المهلة الزمنية',
  'الوصف': 'وصف البلاغ',
  'الطبقة 2 للفئة': 'أعمال الصيانة',
  'الطبقة 3 للفئة': 'أعمال كهربائية',
  'رقم المدرسة': 'S-M٠٠١٢',
  'اسم المبنى': 'مدرسة النور',
  'معاد فتحها': 'لا',
  'نوع المدرسة': 'ابتدائية',
  'بحاجة إلى الانتباه': 'لا',
  ...overrides,
});

const schools = [{ id: 'school-12', ministry_key: '12', plan_scope: true }];

describe('buildTicketImportPreview', () => {
  it('classifies new, changed, unchanged, and rejected rows without writes', () => {
    const parsed = parseTicketRows([
      row({ 'مُعرّف الحالة': 'CASE-NEW' }),
      row(),
      row({ 'مُعرّف الحالة': 'CASE-SAME' }),
      row({ 'مُعرّف الحالة': '' }),
    ]);
    const preview = buildTicketImportPreview({
      parsed,
      existingTickets: [
        {
          case_id: 'CASE-1',
          priority_key: 'منخفض',
          status_raw: 'قيد التنفيذ',
          slm_raw: 'ضمن المهلة الزمنية',
          created_at: '2026-10-25T00:00:00+03:00',
          resolved_at: null,
          description: 'وصف البلاغ',
          layer2_key: 'اعمال الصيانة',
          layer3_key: 'اعمال كهربائية',
          school_id: 'school-12',
          school_no_raw: '12',
        },
        {
          case_id: 'CASE-SAME',
          priority_key: 'مرتفع',
          status_raw: 'قيد التنفيذ',
          slm_raw: 'ضمن المهلة الزمنية',
          created_at: '2026-10-25T00:00:00+03:00',
          resolved_at: null,
          description: 'وصف البلاغ',
          layer2_key: 'اعمال الصيانة',
          layer3_key: 'اعمال كهربائية',
          school_id: 'school-12',
          school_no_raw: '12',
        },
      ],
      schools,
      priorities: [{ id: 'priority-high', key: 'مرتفع' }],
      layerMappings: [
        { kind: 'layer2', raw_key: 'اعمال الصيانة' },
        { kind: 'layer3', raw_key: 'اعمال كهربائية' },
      ],
    });

    expect(preview.totalRows).toBe(4);
    expect(preview.newRows.map(({ ticket }) => ticket.case_id)).toEqual(['CASE-NEW']);
    expect(preview.updatedRows[0]).toMatchObject({ ticket: { case_id: 'CASE-1' }, changes: ['الأولوية'] });
    expect(preview.unchangedRows.map(({ ticket }) => ticket.case_id)).toEqual(['CASE-SAME']);
    expect(preview.rejectedRows).toHaveLength(1);
    expect(preview.unmatchedSchools).toEqual([]);
    expect(preview.fileIsOlder).toBe(false);
  });

  it('reports unmatched ministry keys, unmapped values, and an older file range', () => {
    const parsed = parseTicketRows([row({
      'الأولوية': 'حرج',
      'الحالة': 'حالة جديدة',
      'الطبقة 2 للفئة': 'طبقة جديدة',
      'الرقم الوزاري': undefined,
      'رقم المدرسة': '999',
      'تاريخ الإنشاء': '01/10/2026, 8:09:15 ص',
    })]);
    const preview = buildTicketImportPreview({
      parsed,
      existingTickets: [{
        case_id: 'CASE-OLD',
        priority_key: 'مرتفع',
        status_raw: 'مغلق',
        slm_raw: 'منتهي',
        created_at: '2026-11-01T00:00:00+03:00',
        resolved_at: null,
        description: '',
        layer2_key: null,
        layer3_key: null,
        school_id: null,
        school_no_raw: '77',
      }],
      schools,
      priorities: [{ id: 'priority-high', key: 'مرتفع' }],
      layerMappings: [{ kind: 'layer3', raw_key: 'اعمال كهربائية' }],
    });

    expect(preview.unmatchedSchools).toEqual([{ value: '999', count: 1 }]);
    expect(preview.unknownStatuses).toEqual([{ value: 'حالة جديدة', count: 1 }]);
    expect(preview.unknownPriorities).toEqual([{ value: 'حرج', count: 1 }]);
    expect(preview.unknownLayers).toEqual([{ value: 'طبقة جديدة', kind: 'layer2', count: 1 }]);
    expect(preview.fileDateRange?.first).toBe('2026-10-01T08:09:15+03:00');
    expect(preview.latestDatabaseDate).toBe('2026-11-01T00:00:00+03:00');
    expect(preview.fileIsOlder).toBe(true);
  });

  it('uses the plan-import ministry_key matching rule when a key maps to duplicate schools', () => {
    const parsed = parseTicketRows([row()]);
    const preview = buildTicketImportPreview({
      parsed,
      existingTickets: [],
      schools: [
        ...schools,
        { id: 'school-outside-scope', ministry_key: '12', plan_scope: false },
      ],
      priorities: [{ id: 'priority-high', key: 'مرتفع' }],
      layerMappings: [],
    });

    expect(preview.unmatchedSchools).toEqual([]);
  });
});
