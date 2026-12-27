import { describe, expect, it } from 'vitest';
import {
  analyzeTicketRatings, dominantRatingSchool, parseRatingRows, ratingOutreach, UNASSIGNED_SUPERVISOR,
  type RatingSchoolReference,
} from './ticketRatings';

let sequence = 0;
function row(values: Record<string, unknown> = {}) {
  sequence += 1;
  return {
    'رقم البلاغ': `CASE-${sequence}`,
    'تاريخ الإنشاء': '2026-12-24 09:12',
    'الحالة': 'تم الحل',
    'Zone / المحافظة': 'Zone 6',
    'الرقم الوزاري': 100,
    'المدرسة': 'مدرسة أ',
    'التصنيف (المستوى الثالث)': 'صيانة الأعمال الصحية',
    'الوصف': '',
    'التقييم': '',
    ...values,
  };
}
const references: RatingSchoolReference[] = [
  { ministryNo: 'M0100', name: 'مدرسة أ', supervisorId: 's1', supervisorName: 'أحمد' },
  { ministryNo: '200', name: 'مدرسة ب', supervisorId: 's1', supervisorName: 'أحمد' },
  { ministryNo: '300', name: 'مدرسة ج', supervisorId: 's2', supervisorName: 'خالد' },
  { ministryNo: '400', name: 'مدرسة د', supervisorId: null, supervisorName: null },
];
const analyze = (rows: Record<string, unknown>[]) => analyzeTicketRatings(parseRatingRows(rows).tickets, references);

describe('parseRatingRows', () => {
  it('keeps only Zone 6', () => {
    const parsed = parseRatingRows([row(), row({ 'Zone / المحافظة': 'Zone 9' }), row({ 'Zone / المحافظة': 'محافظة الخرج' })]);
    expect(parsed.tickets).toHaveLength(1);
    expect(parsed.otherZones).toBe(2);
  });

  it('leaves out assigned, in-progress and cancelled tickets and reports them', () => {
    const statuses = ['تم التعيين', 'مسند', 'قيد التنفيذ', 'ملغى', 'مغلق', 'بانتظار موافقة الاستشاري'];
    const parsed = parseRatingRows(statuses.map((status) => row({ 'الحالة': status })));
    expect(parsed.tickets.map(({ status }) => status)).toEqual(['مغلق', 'بانتظار موافقة الاستشاري']);
    expect(parsed.excludedStatuses.map(({ status }) => status)).toEqual(statuses.slice(0, 4));
  });

  it('reads an empty cell as not rated and a number as a rating', () => {
    const parsed = parseRatingRows(['', null, 5, '1', '٤', 'نص', 9].map((rating) => row({ 'التقييم': rating })));
    expect(parsed.tickets.map(({ rating }) => rating)).toEqual([null, null, 5, 1, 4, null, null]);
    expect(parsed.invalidRatings).toBe(2);
  });

  it('counts a repeated ticket number once', () => {
    const parsed = parseRatingRows([row({ 'رقم البلاغ': 'X' }), row({ 'رقم البلاغ': 'X' })]);
    expect(parsed.tickets).toHaveLength(1);
    expect(parsed.duplicates).toBe(1);
  });

  it('names the missing columns', () => {
    expect(() => parseRatingRows([{ 'رقم البلاغ': '1', 'الحالة': 'مغلق' }])).toThrow('التقييم');
    expect(() => parseRatingRows([])).toThrow();
  });
});

describe('analyzeTicketRatings', () => {
  it('matches the ministry number with or without the letter M on either side', () => {
    const analysis = analyze([row({ 'الرقم الوزاري': 100 }), row({ 'الرقم الوزاري': 'M200' }), row({ 'الرقم الوزاري': 'm0300' })]);
    expect(analysis.tickets.map(({ supervisorName }) => supervisorName)).toEqual(['أحمد', 'أحمد', 'خالد']);
  });

  it('counts a partly rated school on both sides, but not as a school that never rated', () => {
    const analysis = analyze([
      row({ 'التقييم': 5 }), row(), row({ 'الرقم الوزاري': 200 }), row({ 'الرقم الوزاري': 200 }),
    ]);
    expect(analysis.supervisors.find(({ name }) => name === 'أحمد')).toMatchObject({
      tickets: 4, rated: 1, unrated: 3, ratedPercent: 25, schools: 2, schoolsWithRated: 1, schoolsWithUnrated: 2, schoolsNeverRated: 1,
    });
  });

  it('keeps supervisors without tickets and shows unassigned schools', () => {
    const analysis = analyze([row({ 'الرقم الوزاري': 400 }), row({ 'الرقم الوزاري': 999, 'المدرسة': 'غير معروفة' })]);
    expect(analysis.supervisors.map(({ name, tickets }) => [name, tickets])).toEqual([
      [UNASSIGNED_SUPERVISOR, 2], ['أحمد', 0], ['خالد', 0],
    ]);
    expect(analysis.schools.find(({ key }) => key === '999')).toMatchObject({ known: false, name: 'غير معروفة' });
  });

  it('computes the average, satisfied and low ratings', () => {
    const analysis = analyze([5, 4, 3, 1, ''].map((rating) => row({ 'التقييم': rating })));
    expect(analysis.summary).toMatchObject({ average: 3.25, satisfied: 2, low: 1, rated: 4, unrated: 1 });
    expect(analysis.distribution.map(({ count }) => count)).toEqual([1, 1, 1, 0, 1]);
  });

  it('works out the outreach gain and the dominant school', () => {
    const analysis = analyze([
      row({ 'التقييم': 5 }), row({ 'التقييم': 5 }), row({ 'التقييم': 5 }),
      row({ 'الرقم الوزاري': 200, 'التقييم': 4 }), row({ 'الرقم الوزاري': 200 }),
      row({ 'الرقم الوزاري': 300 }), row({ 'الرقم الوزاري': 300 }), row({ 'الرقم الوزاري': 300 }),
    ]);
    expect(ratingOutreach(analysis, 1)).toMatchObject({ tickets: 3, percentAfter: 87.5 });
    expect(dominantRatingSchool(analysis)).toMatchObject({ school: { key: '100' }, percent: 75 });
  });

  it('handles a file without Zone 6 tickets', () => {
    expect(analyze([row({ 'Zone / المحافظة': 'Zone 1' })]).summary).toMatchObject({ tickets: 0, ratedPercent: 0, average: null });
  });
});
