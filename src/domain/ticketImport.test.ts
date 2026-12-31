import { describe, expect, it } from 'vitest';
import { isKnownTicketStatus, isOpenTicketStatus, parseTicketRows, ticketStatusGroup } from './ticketImport';

const headers = {
  caseId: 'مُعرّف الحالة',
  priority: 'الأولوية',
  status: 'الحالة',
  createdAt: 'تاريخ الإنشاء',
  slm: 'حالة SLM',
  description: 'الوصف',
  layer3: 'الطبقة 3 للفئة',
  schoolNumber: 'رقم المدرسة',
  buildingName: 'اسم المبنى',
  reopened: 'معاد فتحها',
  schoolType: 'نوع المدرسة',
  needsAttention: 'بحاجة إلى الانتباه',
};

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    [headers.caseId]: 'CASE-1',
    [headers.priority]: 'حَرِج',
    [headers.status]: 'قيد التنفيذ',
    [headers.createdAt]: '26\u200f/10\u200f/2026, 8:09:15 ص',
    [headers.slm]: 'ضمن المهلة الزمنية',
    [headers.description]: '<p>بلاغ</p><br>وصف <strong>مهم</strong>',
    [headers.layer3]: 'أعمال كهربائية',
    [headers.schoolNumber]: 'S-M٠٠١٢',
    [headers.buildingName]: 'مدرسة النور',
    [headers.reopened]: 'صواب',
    [headers.schoolType]: 'ابتدائية',
    [headers.needsAttention]: 'صواب',
    ...overrides,
  };
}

describe('parseTicketRows', () => {
  it('classifies resolved and cancelled statuses as non-open and treats other values as open', () => {
    expect([
      ticketStatusGroup('مغلق'),
      ticketStatusGroup('تم حله'),
      ticketStatusGroup('ملغى'),
      ticketStatusGroup('قيد التنفيذ'),
      ticketStatusGroup('حالة جديدة'),
    ]).toEqual(['closed', 'closed', 'cancelled', 'open', 'open']);
    expect(isOpenTicketStatus('مغلق')).toBe(false);
    expect(isOpenTicketStatus('تم حله')).toBe(false);
    expect(isOpenTicketStatus('ملغى')).toBe(false);
    expect(isOpenTicketStatus('قيد التنفيذ')).toBe(true);
    expect(isOpenTicketStatus('حالة جديدة')).toBe(true);
    expect(isKnownTicketStatus('حالة جديدة')).toBe(false);
  });

  it('parses October rows when optional layer 2 and resolution date columns are absent', () => {
    const result = parseTicketRows([row()]);

    expect(result.rejectedRows).toEqual([]);
    expect(result.tickets).toHaveLength(1);
    expect(result.tickets[0]).toMatchObject({
      case_id: 'CASE-1',
      priority_key: 'حرج',
      priority_id: null,
      slm_status: 'within',
      created_at: '2026-10-26T08:09:15+03:00',
      resolved_at: null,
      description: 'بلاغ\nوصف مهم',
      layer2_raw: null,
      layer2_key: null,
      layer3_raw: 'أعمال كهربائية',
      layer3_key: 'اعمال كهربائية',
      school_no_raw: '12',
      reopened: true,
      needs_attention: true,
      ticketStatusGroup: 'open',
    });
  });

  it('parses a complete November row and converts noon and midnight in Riyadh time', () => {
    const result = parseTicketRows([row({
      [headers.caseId]: 'CASE-2',
      [headers.priority]: 'مرتفع',
      [headers.status]: 'مغلق',
      [headers.createdAt]: '٢٦\u200f/١١\u200f/٢٠٢٦, ١٢:٣٠:٠٠ م',
      [headers.slm]: 'قابل للاختراق',
      [headers.description]: 'نص عادي',
      [headers.layer3]: 'صيانة الأعمال الكهربائية',
      [headers.schoolNumber]: 'S-100',
      [headers.reopened]: 'لا',
      [headers.schoolType]: 'متوسطة',
      [headers.needsAttention]: 'صواب',
      'الطبقة 2 للفئة': 'أعمال الصيانة',
      'تاريخ الحل': '٢٦\u200f/١١\u200f/٢٠٢٦, ١٢:٣٠:٠٠ ص',
    })]);

    expect(result.rejectedRows).toEqual([]);
    expect(result.tickets[0]).toMatchObject({
      case_id: 'CASE-2',
      priority_key: 'مرتفع',
      slm_status: 'warning',
      created_at: '2026-11-26T12:30:00+03:00',
      resolved_at: '2026-11-26T00:30:00+03:00',
      layer2_raw: 'أعمال الصيانة',
      layer2_key: 'اعمال الصيانة',
      layer3_key: 'صيانة الاعمال الكهربائية',
      school_no_raw: '100',
      reopened: false,
      needs_attention: true,
      ticketStatusGroup: 'closed',
    });
  });

  it('classifies breached SLA and cancelled or unknown statuses', () => {
    const result = parseTicketRows([
      row({ [headers.slm]: 'تم اختراقه', [headers.status]: 'ملغى' }),
      row({
        [headers.caseId]: 'CASE-3',
        [headers.slm]: 'حالة غير معروفة',
        [headers.status]: 'حالة غير معروفة',
      }),
    ]);

    expect(result.tickets.map(({ slm_status, ticketStatusGroup }) => ({ slm_status, ticketStatusGroup }))).toEqual([
      { slm_status: 'breached', ticketStatusGroup: 'cancelled' },
      { slm_status: 'unknown', ticketStatusGroup: 'open' },
    ]);
  });

  it('rejects invalid rows with reasons and continues processing valid rows', () => {
    const result = parseTicketRows([
      row({ [headers.caseId]: '' }),
      row({ [headers.caseId]: 'CASE-INVALID-DATE', [headers.createdAt]: '31/02/2026, 8:00:00 ص' }),
      row({ [headers.caseId]: '', [headers.createdAt]: 'تاريخ غير صالح' }),
      row({ [headers.caseId]: 'CASE-VALID' }),
    ]);

    expect(result.tickets.map(({ case_id }) => case_id)).toEqual(['CASE-VALID']);
    expect(result.rejectedRows).toEqual([
      { sourceRow: 2, case_id: '', reasons: ['missing_case_id'] },
      { sourceRow: 3, case_id: 'CASE-INVALID-DATE', reasons: ['invalid_created_at'] },
      { sourceRow: 4, case_id: '', reasons: ['missing_case_id', 'invalid_created_at'] },
    ]);
  });

  it('strips HTML, turns br tags into line breaks, trims, and limits descriptions to 2000 characters', () => {
    const result = parseTicketRows([row({
      [headers.description]: `<div>${'س'.repeat(2001)}</div><br />تم`,
    })]);

    expect(result.tickets[0].description).toHaveLength(2000);
    expect(result.tickets[0].description).toBe('س'.repeat(2000));
  });

  it('reads the modification date and reports when the column is missing', () => {
    expect(parseTicketRows([row()])).toMatchObject({ modifiedColumnMissing: true, tickets: [{ modified_at: null }] });
    for (const header of ['تاريخ التعديل', '(عدم التعديل) تاريخ التعديل', 'Modified On']) {
      expect(parseTicketRows([row({ [header]: '27/10/2026, 1:05:00 م' })])).toMatchObject({
        modifiedColumnMissing: false, tickets: [{ modified_at: '2026-10-27T13:05:00+03:00' }],
      });
    }
  });
});
