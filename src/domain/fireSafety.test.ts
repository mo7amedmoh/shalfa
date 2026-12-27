import { describe, expect, it } from 'vitest';
import {
  alarmCoverageStatus, alarmTypeStatus, boxesStatus, componentStatus, countFacet, expiryStatus,
  googleSheetId, hasExtinguisherNotes, isFireVisitSheet, matchesSchoolSearch, parseFireSystems,
  parseFireVisits, refillStatus, resolveMaintenanceDate, resolveVisitDates, suppressionStatus,
} from './fireSafety';

const serial = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000 + 25_569;

describe('visit dates', () => {
  it('keeps a six-month validity as entered', () => {
    const { expiresAt } = resolveVisitDates(serial('2026-12-24'), serial('2027-06-24'));
    expect(expiresAt).toEqual({ value: '2027-06-24', original: '2027-06-24', status: 'ok' });
  });

  it('corrects swapped day and month and keeps the original', () => {
    const { checkedAt, expiresAt } = resolveVisitDates(serial('2026-01-12'), serial('2027-01-06'));
    expect(checkedAt).toEqual({ value: '2026-12-01', original: '2026-01-12', status: 'corrected' });
    expect(expiresAt).toEqual({ value: '2027-06-01', original: '2027-01-06', status: 'corrected' });
  });

  it('corrects only the swapped side when the other is symmetric', () => {
    const { checkedAt, expiresAt } = resolveVisitDates(serial('2026-12-12'), serial('2027-12-06'));
    expect(checkedAt.status).toBe('ok');
    expect(expiresAt).toMatchObject({ value: '2027-06-12', status: 'corrected' });
  });

  it('flags periods that swapping cannot explain without changing them', () => {
    const { checkedAt, expiresAt } = resolveVisitDates(serial('2026-12-22'), serial('2027-12-22'));
    expect(checkedAt).toMatchObject({ value: '2026-12-22', status: 'review' });
    expect(expiresAt).toMatchObject({ value: '2027-12-22', status: 'review' });
  });
});

describe('maintenance dates', () => {
  it('never changes an ambiguous date, only flags it', () => {
    expect(resolveMaintenanceDate(serial('2027-05-02'))).toMatchObject({ value: '2027-05-02', status: 'review' });
  });
  it('reads day/month text and flags unreadable text', () => {
    expect(resolveMaintenanceDate('16/1/2027')).toMatchObject({ value: '2027-01-16', status: 'ok' });
    expect(resolveMaintenanceDate('10L2L2027')).toEqual({ value: null, original: '10L2L2027', status: 'review' });
    expect(resolveMaintenanceDate(null).status).toBe('missing');
  });
});

describe('sheet parsing', () => {
  const visits = [
    ['المجموعة', 'المدرسة', 'نوع وعدد الطفايات', null, null, 'تاريخ الفحص/ التعبئة', 'تاريخ نهاية الصلاحية', 'صناديق الحريق', null, 'ملاحظات'],
    [null, null, 'CO2', 'FM200', 'بودرة', null, null, 'يعمل', 'لا يعمل', null],
    [1, ' الابتدائية 308 ', 4, 0, 19, serial('2026-12-16'), serial('2027-06-16'), 8, 1, null],
    [2, null, null, null, null, null, null, null, null, null],
  ];

  it('reads visit rows and skips empty ones', () => {
    expect(isFireVisitSheet(visits)).toBe(true);
    const rows = parseFireVisits(visits);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ schoolName: 'الابتدائية 308', co2: 4, powder: 19, boxesWorking: 8, boxesFaulty: 1 });
  });

  it('reads system rows with the misspelled source headers', () => {
    const [row] = parseFireSystems([
      ['الرقم الوزراي', 'اسم المدرسه', 'طفايات الحريق ', null, null, null, 'نظام انذار الحريق ', null, 'نظام مكافحة الحريق ', null, null],
      [null, null, 'حالة الطفايات ', 'العدد', 'تاريخ الصيانة القادمه', 'الملاحظات ', 'نوع النظام ', 'حالة النظام ', 'حالة مضخات الحريق  ', 'صناديق الإطفاء', 'شبكة المواسير'],
      [11756, 'متوسطة المروج', 'صالحة', 20, '16/1/2027', 'تحتاج طفايات ', 'عادى ', 'يغطي أجزاء من المبنى ', 'مجدو ل صيانة ', 'تعمل بشكل جيد ', 'لا يوجد نظام '],
    ]);
    expect(row).toMatchObject({ ministryNo: '11756', extinguisherCount: 20, pumps: 'مجدو ل صيانة' });
  });

  it('names the columns that are missing', () => {
    expect(() => parseFireVisits([visits[0], [null, null, 'CO2', 'FM200']])).toThrow('بودرة');
  });
});

describe('statuses', () => {
  it('groups spelling variants', () => {
    expect(['مجدولة صيانة', 'مجدوله صيانة ', 'مجدو ل صيانة '].map(componentStatus)).toEqual(Array(3).fill('مجدول صيانة'));
    expect(componentStatus('جيدة ')).toBe('يعمل / تمت');
    expect(componentStatus('تحتاج إحلال و تجديد ')).toBe('يحتاج إحلال');
    expect(componentStatus('KSP')).toBe('بلا بيانات');
    expect(alarmTypeStatus('عادى ')).toBe('عادي');
    expect(alarmTypeStatus('لايوجد نظام ')).toBe('لا يوجد نظام');
    expect(alarmCoverageStatus('كافي و يغطي كامل المبنى ')).toBe('يغطي كامل المبنى');
  });

  it('counts a school without suppression only when pumps and pipes are both absent', () => {
    const none = 'لا يوجد نظام';
    expect(suppressionStatus({ pumps: none, pipes: none, boxes: 'تعمل بشكل جيد' })).toBe('لا يوجد نظام إطفاء');
    expect(suppressionStatus({ pumps: none, pipes: 'تعمل بشكل جيد', boxes: '' })).toBe('يوجد نظام إطفاء');
    expect(suppressionStatus({ pumps: '', pipes: '', boxes: '' })).toBe('بلا بيانات');
  });

  it('reads notes, boxes and refills', () => {
    expect(hasExtinguisherNotes('تحتاج طفايات ')).toBe(true);
    expect(hasExtinguisherNotes('لاتحتاج  طفايات ')).toBe(false);
    expect(boxesStatus({ boxesWorking: 0, boxesFaulty: 0 })).toBe('جاري العمل عليها');
    expect(boxesStatus({ boxesWorking: 8, boxesFaulty: 1 })).toBe('يوجد معطل');
    expect(refillStatus({ co2: null, fm200: null, powder: null })).toBe('لم تتم التعبئة');
  });

  it('buckets expiry at the boundaries', () => {
    const today = '2026-12-27';
    expect(['2026-12-26', '2026-12-27', '2027-01-26', '2027-01-27', '2027-03-27', '2027-03-28'].map((date) => expiryStatus(date, today)))
      .toEqual(['منتهية', 'تنتهي خلال 30 يومًا', 'تنتهي خلال 30 يومًا', 'من 31 إلى 90 يومًا', 'من 31 إلى 90 يومًا', 'أكثر من 90 يومًا']);
  });

  it('counts facets and searches loosely', () => {
    expect(countFacet(['a', 'b', 'a'], (value) => value)[0]).toEqual({ label: 'a', count: 2, percent: 67 });
    expect(matchesSchoolSearch({ schoolName: 'متوسطة الأمين' }, 'متوسطه الامين')).toBe(true);
  });

  it('accepts only Google Sheets links', () => {
    expect(googleSheetId('https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwxyz/edit?x=1')).toBe('abcdefghijklmnopqrstuvwxyz');
    expect(googleSheetId('https://example.com/spreadsheets/d/abcdefghijklmnopqrstuvwxyz')).toBeNull();
  });
});
