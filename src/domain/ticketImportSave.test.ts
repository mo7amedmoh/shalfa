import { describe, expect, it, vi } from 'vitest';
import { buildTicketDatabaseStats, buildTicketImportPreview } from './ticketImportPreview';
import { buildTicketUpsertRows, upsertTicketRowsInBatches } from './ticketImportSave';
import { parseTicketRows } from './ticketImport';

function row(caseId: string) {
  return {
    'مُعرّف الحالة': caseId,
    'الأولوية': 'مرتفع',
    'الحالة': 'قيد التنفيذ',
    'تاريخ الإنشاء': '26/10/2026, 8:09:15 ص',
    'حالة SLM': 'ضمن المهلة الزمنية',
    'الوصف': 'وصف البلاغ',
    'الطبقة 2 للفئة': 'أعمال الصيانة',
    'الطبقة 3 للفئة': 'أعمال كهربائية',
    'رقم المدرسة': 'S-M0012',
    'اسم المبنى': 'مدرسة النور',
    'معاد فتحها': 'لا',
    'نوع المدرسة': 'ابتدائية',
    'بحاجة إلى الانتباه': 'لا',
  };
}

function makePreview() {
  return buildTicketImportPreview({
    parsed: parseTicketRows([row('NEW'), row('UPDATED'), row('SAME')]),
    existingTickets: [{
      case_id: 'UPDATED',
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
    }, {
      case_id: 'SAME',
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
    }],
    schools: [{ id: 'school-12', ministry_key: '12', plan_scope: true }],
    priorities: [{ id: 'priority-high', key: 'مرتفع' }, { id: 'priority-low', key: 'منخفض' }],
    layerMappings: [
      { kind: 'layer2', raw_key: 'اعمال الصيانة' },
      { kind: 'layer3', raw_key: 'اعمال كهربائية' },
    ],
  });
}

describe('ticket import saving', () => {
  it('builds write rows only for new and changed tickets with resolved school and priority ids', () => {
    const preview = makePreview();
    const rows = buildTicketUpsertRows([...preview.newRows, ...preview.updatedRows, ...preview.unchangedRows], '2026-12-03T00:00:00.000Z');

    expect(preview.newRows.map(({ status }) => status)).toEqual(['new']);
    expect(preview.updatedRows.map(({ status }) => status)).toEqual(['updated']);
    expect(preview.unchangedRows.map(({ status }) => status)).toEqual(['unchanged']);
    expect(rows.map(({ case_id }) => case_id)).toEqual(['NEW', 'UPDATED']);
    expect(rows[0]).toMatchObject({
      school_id: 'school-12',
      priority_id: 'priority-high',
      last_uploaded_at: '2026-12-03T00:00:00.000Z',
    });
    expect(rows[0]).not.toHaveProperty('first_uploaded_at');
    expect(rows[0]).not.toHaveProperty('ticketStatusGroup');
  });

  it('never sends manual-resolution fields in import upserts', () => {
    const preview = makePreview();
    const rows = buildTicketUpsertRows([...preview.newRows, ...preview.updatedRows], '2026-12-03T00:00:00.000Z');

    for (const row of rows) {
      expect(row).not.toHaveProperty('manual_resolved');
      expect(row).not.toHaveProperty('manual_resolved_reason');
      expect(row).not.toHaveProperty('manual_resolved_by');
      expect(row).not.toHaveProperty('manual_resolved_at');
    }
  });

  it('saves unknown layer text unchanged instead of rejecting its ticket', () => {
    const parsed = parseTicketRows([{
      ...row('NEW-LAYER'),
      'الطبقة 3 للفئة': 'نص طبقة جديد',
    }]);
    const preview = buildTicketImportPreview({
      parsed,
      existingTickets: [],
      schools: [],
      priorities: [],
      layerMappings: [{ kind: 'layer2', raw_key: 'اعمال الصيانة' }],
    });
    const [savedRow] = buildTicketUpsertRows(preview.newRows, '2026-12-03T00:00:00.000Z');

    expect(preview.rejectedRows).toHaveLength(0);
    expect(preview.unknownLayers).toEqual([{ value: 'نص طبقة جديد', kind: 'layer3', count: 1 }]);
    expect(savedRow).toMatchObject({
      layer3_raw: 'نص طبقة جديد',
      layer3_key: 'نص طبقة جديد',
    });
  });

  it('upserts in batches of 500', async () => {
    const preview = makePreview();
    const source = [...preview.newRows, ...preview.updatedRows];
    const rows = buildTicketUpsertRows(
      Array.from({ length: 501 }, (_, index) => ({
        ...source[index % source.length],
        ticket: { ...source[index % source.length].ticket, case_id: `CASE-${index}` },
      })),
      '2026-12-03T00:00:00.000Z',
    );
    const batchSizes: number[] = [];
    const upsertBatch = vi.fn(async (batch: readonly unknown[]) => {
      batchSizes.push(batch.length);
      return { error: null };
    });

    expect(await upsertTicketRowsInBatches(rows, upsertBatch)).toBe(501);
    expect(batchSizes).toEqual([500, 1]);
  });

  it('reports the saved count if a later batch fails', async () => {
    const preview = makePreview();
    const rows = buildTicketUpsertRows(
      Array.from({ length: 501 }, (_, index) => ({
        ...preview.newRows[0],
        ticket: { ...preview.newRows[0].ticket, case_id: `CASE-${index}` },
      })),
      '2026-12-03T00:00:00.000Z',
    );
    let calls = 0;
    await expect(upsertTicketRowsInBatches(rows, async () => {
      calls += 1;
      return { error: calls === 2 ? new Error('write failed') : null };
    })).rejects.toMatchObject({ savedRecords: 500, message: expect.stringContaining('write failed') });
  });

  it('builds current database statistics and flags unmapped saved values', () => {
    const stats = buildTicketDatabaseStats({
      tickets: ['قيد التنفيذ', 'مغلق', 'تم حله', 'ملغى', 'حالة جديدة'].map((status_raw, index) => ({
        case_id: `CASE-${index}`,
        priority_key: 'حرج',
        status_raw,
        slm_raw: 'ضمن المهلة الزمنية',
        created_at: '2026-10-25T00:00:00+03:00',
        resolved_at: null,
        description: '',
        layer2_key: null,
        layer2_raw: null,
        layer3_key: 'طبقة جديدة',
        layer3_raw: 'طبقة جديدة',
        school_id: null,
        school_no_raw: null,
        last_uploaded_at: '2026-12-03T00:00:00.000Z',
      })),
      priorities: [{ id: 'priority-high', key: 'مرتفع' }],
      layerMappings: [],
    });

    expect(stats).toMatchObject({
      total: 5,
      open: 2,
      lastUploadAt: '2026-12-03T00:00:00.000Z',
      oldestCreatedAt: '2026-10-25T00:00:00+03:00',
      newestCreatedAt: '2026-10-25T00:00:00+03:00',
      unknownPriorities: [{ value: 'حرج', count: 5 }],
      unknownStatuses: [{ value: 'حالة جديدة', count: 1 }],
      unknownLayers: [{ value: 'طبقة جديدة', kind: 'layer3', count: 5 }],
    });
  });
});
